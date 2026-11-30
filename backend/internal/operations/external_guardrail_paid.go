package operations

import (
	"fmt"
	"math"
	"sync"
	"time"

	"gorm.io/gorm"
)

var (
	externalInFlightSpendMu  sync.Mutex
	externalInFlightSpendCNY = map[string]float64{}
)

// ReserveExternalQuotedPaidGuardrail covers paid media operations that obtain a
// quote before task admission. It combines the caller approval policy with the
// workspace external-spend caps and reserves in-flight spend for concurrent calls.
func ReserveExternalQuotedPaidGuardrail(
	db *gorm.DB,
	userID string,
	caller Caller,
	quotedCNY float64,
	now time.Time,
) (*float64, func(), error) {
	if caller.EffectiveApprovalMode() == ApprovalModeAsk {
		return nil, nil, PermissionDenied(
			"generation_approval_required",
			"当前凭据设为「每次问我」，禁止外部 Agent 直接发起付费媒体处理；可先免费询价或调整连接审批策略",
		)
	}
	cfg := GetExternalGenerationGuardrail(db, userID)
	if cfg.Mode == ExternalGuardrailModePropose {
		return nil, nil, PermissionDenied(
			"external_generation_propose_only",
			"当前工作区已限制外部 Agent 直接发起付费媒体处理；可先免费询价或调整护栏设置",
		)
	}
	amount := roundCNY(quotedCNY)
	hasQuote := !math.IsNaN(amount) && !math.IsInf(amount, 0) && amount > 0
	if cfg.MaxPerCallCNY <= 0 && cfg.DailyBudgetCNY <= 0 {
		if hasQuote {
			return &amount, nil, nil
		}
		return nil, nil, nil
	}
	if !hasQuote {
		return nil, nil, PreconditionFailed(
			"external_budget_price_unknown",
			"当前启用了外部 Agent 付费额度上限，但本次媒体处理没有有效报价，已阻止提交",
			map[string]any{"maxPerCallCny": cfg.MaxPerCallCNY, "dailyBudgetCny": cfg.DailyBudgetCNY},
		)
	}
	if cfg.MaxPerCallCNY > 0 && amount > cfg.MaxPerCallCNY {
		return nil, nil, PreconditionFailed(
			"external_per_call_budget_exceeded",
			fmt.Sprintf("本次外部媒体处理预估 ¥%.2f，超过单次上限 ¥%.2f", amount, cfg.MaxPerCallCNY),
			map[string]any{"estimatedCny": amount, "maxPerCallCny": cfg.MaxPerCallCNY},
		)
	}
	if cfg.DailyBudgetCNY <= 0 {
		return &amount, nil, nil
	}

	externalInFlightSpendMu.Lock()
	spent := roundCNY(TodayExternalEstimatedSpendCNY(db, userID, now) + externalInFlightSpendCNY[userID])
	if roundCNY(spent+amount) > cfg.DailyBudgetCNY {
		externalInFlightSpendMu.Unlock()
		return nil, nil, PreconditionFailed(
			"external_daily_budget_exceeded",
			fmt.Sprintf("今日外部生成与媒体处理已预估消耗 ¥%.2f，加上本次 ¥%.2f 将超过每日上限 ¥%.2f", spent, amount, cfg.DailyBudgetCNY),
			map[string]any{"estimatedCny": amount, "todaySpentCny": spent, "dailyBudgetCny": cfg.DailyBudgetCNY},
		)
	}
	externalInFlightSpendCNY[userID] = roundCNY(externalInFlightSpendCNY[userID] + amount)
	externalInFlightSpendMu.Unlock()

	var once sync.Once
	release := func() {
		once.Do(func() {
			externalInFlightSpendMu.Lock()
			next := roundCNY(externalInFlightSpendCNY[userID] - amount)
			if next <= 0 {
				delete(externalInFlightSpendCNY, userID)
			} else {
				externalInFlightSpendCNY[userID] = next
			}
			externalInFlightSpendMu.Unlock()
		})
	}
	return &amount, release, nil
}

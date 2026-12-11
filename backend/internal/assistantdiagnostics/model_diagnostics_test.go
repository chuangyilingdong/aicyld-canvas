package assistantdiagnostics

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"infinite-canvas/backend/internal/model"
)

func diagnosticsDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "diagnostics.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.AssistantModelRoute{}, &model.AssistantTurn{}); err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	return db
}

func writeDiagnosticsLedger(t *testing.T, dir string, rows []map[string]any) {
	t.Helper()
	body := make([]byte, 0, len(rows)*256)
	for _, row := range rows {
		line, err := json.Marshal(row)
		if err != nil {
			t.Fatal(err)
		}
		body = append(body, line...)
		body = append(body, '\n')
	}
	if err := os.WriteFile(filepath.Join(dir, "agent-requests.jsonl"), body, 0600); err != nil {
		t.Fatal(err)
	}
}

func diagnosticsRoute(turnID, userID, channelID, modelKey, modelName string, createdAt time.Time) model.AssistantModelRoute {
	return model.AssistantModelRoute{
		TurnID: turnID, UserID: userID, RequestedModel: modelKey, ResolvedModelKey: modelKey,
		ResolvedModel: modelName, ChannelID: channelID, ChannelName: channelID + " 渠道", Protocol: "chat-completion", CreatedAt: createdAt,
	}
}

func TestAssistantModelDiagnosticsJoinsTurnsAndAggregatesOutcomes(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	db := diagnosticsDB(t)
	routes := []model.AssistantModelRoute{
		diagnosticsRoute("aaaa1111aaaa2222", "user-a", "channel-a", "channel-a::gpt", "gpt-upstream", now.Add(-3*time.Minute)),
		diagnosticsRoute("bbbb1111bbbb2222", "user-a", "channel-a", "channel-a::gpt", "gpt-upstream", now.Add(-2*time.Minute)),
		diagnosticsRoute("cccc1111cccc2222", "user-b", "channel-b", "channel-b::deepseek", "deepseek-upstream", now.Add(-time.Minute)),
	}
	if err := db.Create(&routes).Error; err != nil {
		t.Fatal(err)
	}
	turns := []model.AssistantTurn{
		{TurnID: routes[0].TurnID, UserID: "user-a", CanvasID: "canvas-a", State: "settled", CreatedAt: now.Add(-4 * time.Minute), UpdatedAt: now.Add(-2 * time.Minute)},
		{TurnID: routes[1].TurnID, UserID: "user-a", CanvasID: "canvas-a", State: "settled", CreatedAt: now.Add(-3 * time.Minute), UpdatedAt: now.Add(-time.Minute)},
		{TurnID: routes[2].TurnID, UserID: "user-b", CanvasID: "canvas-b", State: "open", CreatedAt: now.Add(-2 * time.Minute), UpdatedAt: now},
	}
	if err := db.Create(&turns).Error; err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	rows := []map[string]any{
		{"id": "a-dispatch", "at": now.Add(-3 * time.Minute).Format(time.RFC3339Nano), "turnId": routes[0].TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-a", "model": "gpt-upstream", "dispatchIndex": 1},
		{"id": "a-settle", "at": now.Add(-3*time.Minute + time.Second).Format(time.RFC3339Nano), "turnId": routes[0].TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-a", "model": "gpt-upstream", "dispatchIndex": 1, "status": "ok", "reason": "http_200", "httpStatus": 200, "durationMs": 100, "firstByteMs": 20},
		{"id": "b-dispatch", "at": now.Add(-2 * time.Minute).Format(time.RFC3339Nano), "turnId": routes[1].TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-b", "model": "gpt-upstream", "dispatchIndex": 1},
		{"id": "b-settle", "at": now.Add(-2*time.Minute + time.Second).Format(time.RFC3339Nano), "turnId": routes[1].TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-b", "model": "gpt-upstream", "dispatchIndex": 1, "status": "error", "reason": "http_429", "httpStatus": 429, "durationMs": 200, "firstByteMs": 40},
		{"id": "c-dispatch", "at": now.Add(-time.Minute).Format(time.RFC3339Nano), "turnId": routes[2].TurnID, "canvasId": "canvas-b", "sessionId": "durable:66666666-7777-8888-9999-000000000000", "requestId": "req-c", "model": "deepseek-upstream", "dispatchIndex": 1},
		{"id": "c-settle", "at": now.Add(-time.Minute + time.Second).Format(time.RFC3339Nano), "turnId": routes[2].TurnID, "canvasId": "canvas-b", "sessionId": "durable:66666666-7777-8888-9999-000000000000", "requestId": "req-c", "model": "deepseek-upstream", "dispatchIndex": 1, "status": "error", "reason": "http_503", "httpStatus": 503, "durationMs": 300, "firstByteMs": 50},
	}
	writeDiagnosticsLedger(t, dir, rows)

	result, err := New(dir).AssistantModelDiagnostics(db, ModelDiagnosticsQuery{From: now.Add(-time.Hour), To: now.Add(time.Hour), Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if result.Summary.Requests != 3 || result.Summary.Succeeded != 1 || result.Summary.Failed != 2 {
		t.Fatalf("summary = %+v", result.Summary)
	}
	if result.Summary.SuccessRate != 0.3333 || result.Summary.ErrorCategories["rate_limited"] != 1 || result.Summary.ErrorCategories["provider_unavailable"] != 1 {
		t.Fatalf("summary categories = %+v", result.Summary)
	}
	if len(result.Groups) != 2 || result.Groups[0].Requests != 2 || result.Groups[0].UserID != "user-a" {
		t.Fatalf("groups = %+v", result.Groups)
	}
	turn, err := New(dir).AssistantModelDiagnostics(db, ModelDiagnosticsQuery{From: now.Add(-time.Hour), To: now.Add(time.Hour), TurnID: routes[1].TurnID, Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if turn.Turn == nil || !turn.Turn.Locked || turn.Turn.RequestedModel != "channel-a::gpt" || turn.Turn.ResolvedModel != "gpt-upstream" || turn.Turn.ChannelID != "channel-a" {
		t.Fatalf("turn route = %+v", turn.Turn)
	}
	if len(turn.Turn.Attempts) != 1 || turn.Turn.Attempts[0].Reason != "http_429" || turn.Turn.Attempts[0].Category != "rate_limited" {
		t.Fatalf("turn attempts = %+v", turn.Turn.Attempts)
	}
	if result.Coverage.Status != "complete" || result.Coverage.LedgerFiles != 1 || result.Coverage.LedgerRecords != 6 {
		t.Fatalf("coverage = %+v", result.Coverage)
	}
}

func TestAssistantModelDiagnosticsAlerts(t *testing.T) {
	now := time.Now().UTC()
	attempts := []ModelDiagnosticsAttempt{
		{Status: "failed", HTTPStatus: 429, Category: "rate_limited", FirstByteMs: 10, DispatchedAt: now.Add(-4 * time.Second)},
		{Status: "failed", HTTPStatus: 503, Category: "provider_unavailable", FirstByteMs: 31000, DispatchedAt: now.Add(-3 * time.Second)},
		{Status: "failed", HTTPStatus: 502, Category: "provider_unavailable", FirstByteMs: 32000, DispatchedAt: now.Add(-2 * time.Second)},
		{Status: "failed", HTTPStatus: 500, Category: "provider_unavailable", FirstByteMs: 33000, DispatchedAt: now.Add(-time.Second)},
	}
	alerts := modelDiagnosticsAlerts(attempts)
	seen := map[string]bool{}
	for _, alert := range alerts {
		seen[alert.Code] = true
	}
	if !seen["provider_5xx_streak"] || !seen["first_byte_latency_streak"] || !seen["provider_rate_limit_ratio"] {
		t.Fatalf("alerts = %+v", alerts)
	}
}

func TestAssistantModelDiagnosticsRejectsUnsafeLedgerValues(t *testing.T) {
	now := time.Now().UTC()
	db := diagnosticsDB(t)
	route := diagnosticsRoute("aaaa1111aaaa2222", "user-a", "channel-a", "channel-a::gpt", "gpt-upstream", now)
	if err := db.Create(&route).Error; err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	writeDiagnosticsLedger(t, dir, []map[string]any{
		{"id": "safe", "at": now.Format(time.RFC3339Nano), "turnId": route.TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-a", "model": "gpt-upstream", "dispatchIndex": 1, "status": "error", "reason": "provider_rate_limited", "httpStatus": 429, "durationMs": 100},
		{"id": "unsafe", "at": now.Format(time.RFC3339Nano), "turnId": "PRIVATE_PROMPT token", "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-b", "model": "gpt-upstream", "dispatchIndex": 1, "status": "error", "reason": "provider_rate_limited"},
	})
	result, err := New(dir).AssistantModelDiagnostics(db, ModelDiagnosticsQuery{From: now.Add(-time.Hour), To: now.Add(time.Hour)})
	if err != nil {
		t.Fatal(err)
	}
	if result.Coverage.InvalidRecords != 1 || result.Coverage.Status != "partial" {
		t.Fatalf("coverage = %+v", result.Coverage)
	}
	raw, _ := json.Marshal(result)
	if strings.Contains(string(raw), "PRIVATE_PROMPT") || strings.Contains(string(raw), "token=") || strings.Contains(string(raw), "apiKey") {
		t.Fatalf("unsafe ledger value leaked: %s", raw)
	}
}

func TestAssistantModelDiagnosticsMergesLateResponseReasonWithoutLosingFetchTiming(t *testing.T) {
	now := time.Now().UTC()
	db := diagnosticsDB(t)
	route := diagnosticsRoute("aaaa1111aaaa2222", "user-a", "channel-a", "channel-a::gpt", "gpt-upstream", now)
	if err := db.Create(&route).Error; err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	writeDiagnosticsLedger(t, dir, []map[string]any{
		{"id": "dispatch", "at": now.Add(-time.Second).Format(time.RFC3339Nano), "turnId": route.TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-a", "model": "gpt-upstream", "dispatchIndex": 1},
		{"id": "settled", "at": now.Format(time.RFC3339Nano), "turnId": route.TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-a", "model": "gpt-upstream", "dispatchIndex": 1, "status": "error", "reason": "http_429", "httpStatus": 429, "durationMs": 321, "firstByteMs": 88},
		{"id": "later-hint", "at": now.Add(time.Millisecond).Format(time.RFC3339Nano), "turnId": route.TurnID, "canvasId": "canvas-a", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "req-a", "model": "gpt-upstream", "dispatchIndex": 1, "status": "error", "reason": "provider_quota_exhausted"},
	})
	result, err := New(dir).AssistantModelDiagnostics(db, ModelDiagnosticsQuery{From: now.Add(-time.Hour), To: now.Add(time.Hour)})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Recent) != 1 {
		t.Fatalf("attempts = %+v", result.Recent)
	}
	attempt := result.Recent[0]
	if attempt.Reason != "provider_quota_exhausted" || attempt.DurationMs != 321 || attempt.FirstByteMs != 88 || attempt.Status != "failed" {
		t.Fatalf("merged attempt = %+v", attempt)
	}
}

func TestAssistantModelDiagnosticsExcludesAcceptanceDataByDefault(t *testing.T) {
	now := time.Now().UTC()
	db := diagnosticsDB(t)
	normal := diagnosticsRoute("aaaa1111aaaa2222", "normal-user", "normal-channel", "normal-channel::gpt", "gpt-upstream", now.Add(-2*time.Minute))
	acceptance := diagnosticsRoute("bbbb1111bbbb2222", "sso_cmxbdgymr0ainb841p9yv51jo", "aicyld-codex-fault-233", "aicyld-codex-fault-233::fault", "fault-upstream", now.Add(-time.Minute))
	if err := db.Create(&[]model.AssistantModelRoute{normal, acceptance}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&[]model.AssistantTurn{
		{TurnID: normal.TurnID, UserID: normal.UserID, CanvasID: "canvas-normal", State: "settled", CreatedAt: now.Add(-3 * time.Minute), UpdatedAt: now},
		{TurnID: acceptance.TurnID, UserID: acceptance.UserID, CanvasID: "canvas-acceptance", State: "settled", CreatedAt: now.Add(-2 * time.Minute), UpdatedAt: now},
	}).Error; err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	writeDiagnosticsLedger(t, dir, []map[string]any{
		{"id": "normal-dispatch", "at": now.Add(-2 * time.Minute).Format(time.RFC3339Nano), "turnId": normal.TurnID, "canvasId": "canvas-normal", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "normal", "model": "gpt-upstream", "dispatchIndex": 1},
		{"id": "normal-settle", "at": now.Add(-2*time.Minute + time.Second).Format(time.RFC3339Nano), "turnId": normal.TurnID, "canvasId": "canvas-normal", "sessionId": "durable:11111111-2222-3333-4444-555555555555", "requestId": "normal", "model": "gpt-upstream", "dispatchIndex": 1, "status": "ok", "reason": "http_200", "httpStatus": 200, "durationMs": 100},
		{"id": "acceptance-dispatch", "at": now.Add(-time.Minute).Format(time.RFC3339Nano), "turnId": acceptance.TurnID, "canvasId": "canvas-acceptance", "sessionId": "durable:66666666-7777-8888-9999-000000000000", "requestId": "acceptance", "model": "fault-upstream", "dispatchIndex": 1},
		{"id": "acceptance-settle", "at": now.Add(-time.Minute + time.Second).Format(time.RFC3339Nano), "turnId": acceptance.TurnID, "canvasId": "canvas-acceptance", "sessionId": "durable:66666666-7777-8888-9999-000000000000", "requestId": "acceptance", "model": "fault-upstream", "dispatchIndex": 1, "status": "error", "reason": "provider_rate_limited", "httpStatus": 429, "durationMs": 200},
	})
	defaultResult, err := New(dir).AssistantModelDiagnostics(db, ModelDiagnosticsQuery{From: now.Add(-time.Hour), To: now.Add(time.Hour)})
	if err != nil {
		t.Fatal(err)
	}
	if defaultResult.Summary.Requests != 1 || defaultResult.Filter.ExcludedAttempts != 1 || defaultResult.Groups[0].UserID != "normal-user" {
		t.Fatalf("default filter = summary:%+v filter:%+v groups:%+v", defaultResult.Summary, defaultResult.Filter, defaultResult.Groups)
	}
	included, err := New(dir).AssistantModelDiagnostics(db, ModelDiagnosticsQuery{From: now.Add(-time.Hour), To: now.Add(time.Hour), IncludeAcceptance: true})
	if err != nil {
		t.Fatal(err)
	}
	if included.Summary.Requests != 2 || included.Filter.ExcludedAttempts != 0 {
		t.Fatalf("include acceptance = summary:%+v filter:%+v", included.Summary, included.Filter)
	}
	detail, err := New(dir).AssistantModelDiagnostics(db, ModelDiagnosticsQuery{From: now.Add(-time.Hour), To: now.Add(time.Hour), TurnID: acceptance.TurnID})
	if err != nil {
		t.Fatal(err)
	}
	if detail.Turn == nil || !detail.Turn.Acceptance || detail.Turn.AcceptanceReason != "p0_test_account" || len(detail.Turn.Attempts) != 1 || !detail.Turn.Attempts[0].Acceptance {
		t.Fatalf("acceptance turn detail = %+v", detail.Turn)
	}
}

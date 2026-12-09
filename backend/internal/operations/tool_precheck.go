package operations

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/mandate"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/topaz"
)

type ToolQuote struct {
	Points       int
	CNY          float64
	Kinds        []string
	Nodes        []string
	Summary      string
	TargetDigest string
	Details      map[string]any
}

func EvaluatePaidToolPrecheckInTx(
	tx *gorm.DB,
	domain Domain,
	processor MediaProcessor,
	userID string,
	req ToolPrecheckRequest,
) (ToolPrecheckResult, error) {
	opName := strings.TrimSpace(req.OpName)
	if opName == "" {
		opName = strings.TrimSpace(req.ToolName)
	}
	canvasID := strings.TrimSpace(req.CanvasID)
	sessionID := strings.TrimSpace(req.SessionID)
	turnID := strings.TrimSpace(req.TurnID)
	callID := strings.TrimSpace(req.CallID)
	if sessionID == "" && turnID != "" && tx != nil {
		var turn model.AssistantTurn
		if tx.Select("durable_session_id").Where("turn_id = ? AND user_id = ?", turnID, userID).First(&turn).Error == nil {
			sessionID = strings.TrimSpace(turn.DurableSessionID)
		}
	}
	switch opName {
	case "canvas.media.upscale", "canvas.video.smart_erase":
	default:
		return ToolPrecheckResult{Decision: "allow", Reason: "not_paid_tool"}, nil
	}
	var args struct {
		CanvasID string `json:"canvasId"`
	}
	_ = json.Unmarshal(req.Params, &args)
	if value := strings.TrimSpace(args.CanvasID); value != "" {
		canvasID = value
	}
	targetDigest := ""
	proposalID := ""
	if turnID != "" && callID != "" {
		proposalID = DeterministicApprovalProposalID(turnID, callID)
	} else {
		proposalID = "ap-" + payloadDigest(opName + canvasID + callID)[:16]
	}
	if tx != nil {
		existing, err := LookupToolApprovalInTx(tx, userID, proposalID)
		if err != nil {
			return ToolPrecheckResult{}, err
		}
		if existing != nil {
			switch existing.Status {
			case model.ToolApprovalStatusApproved:
				return ToolPrecheckResult{Decision: "allow", Reason: "single_call_approved", ProposalID: existing.ProposalID, Approval: existing}, nil
			case model.ToolApprovalStatusRejected:
				message := strings.TrimSpace(existing.RejectReason)
				if message == "" {
					message = "用户已拒绝该操作"
				}
				return ToolPrecheckResult{Decision: "deny", Reason: "approval_rejected", Message: message, ProposalID: existing.ProposalID, Approval: existing}, nil
			case model.ToolApprovalStatusClosed, model.ToolApprovalStatusConsumed:
				return ToolPrecheckResult{Decision: "deny", Reason: "approval_stale", Message: "该审批已失效，请重新发起", ProposalID: existing.ProposalID, Approval: existing}, nil
			case model.ToolApprovalStatusPending:
				if req.DurableTaskID > 0 && existing.DurableTaskID != req.DurableTaskID {
					existing.DurableTaskID = req.DurableTaskID
					if sessionID != "" {
						existing.SessionID = sessionID
					}
					if err := UpsertToolApprovalInTx(tx, userID, *existing); err != nil {
						return ToolPrecheckResult{}, err
					}
				}
				return ToolPrecheckResult{
					Decision: "approval_required", Reason: existing.Reason, Message: "等待用户确认后再继续",
					ProposalID: existing.ProposalID, EstimatedPoints: existing.EstimatedPoints,
					EstimatedCNY: existing.EstimatedCNY, UnquotedCount: existing.UnquotedCount,
					Kinds: existing.Kinds, Summary: existing.Summary, Approval: existing,
				}, nil
			}
		}
	}

	quote, err := quotePaidTool(domain, processor, userID, req, opName, canvasID)
	if err != nil {
		return ToolPrecheckResult{Decision: "deny", Reason: "tool_quote_failed", Message: err.Error()}, nil
	}
	if quote == nil || (quote.Points <= 0 && quote.CNY <= 0) {
		return ToolPrecheckResult{Decision: "deny", Reason: "tool_quote_unavailable", Message: "该付费操作暂不能取得可靠报价，已阻止执行"}, nil
	}
	if strings.TrimSpace(quote.TargetDigest) == "" {
		return ToolPrecheckResult{Decision: "deny", Reason: "tool_target_unavailable", Message: "该付费操作暂不能确定唯一目标，已阻止执行"}, nil
	}
	targetDigest = quote.TargetDigest

	if tx != nil && canvasID != "" {
		active, activeErr := mandate.New(tx).Active(context.Background(), userID, canvasID, sessionID)
		if activeErr == nil && active != nil && mandateCoversQuote(active, quote) {
			return ToolPrecheckResult{
				Decision: "allow", Reason: "active_mandate", EstimatedPoints: quote.Points,
				EstimatedCNY: floatPointer(quote.CNY), Kinds: quote.Kinds, Summary: quote.Summary,
			}, nil
		}
	}

	rec := ToolApprovalRecord{
		ProposalID: proposalID, CanvasID: canvasID, SessionID: sessionID, TurnID: turnID,
		DurableTaskID: req.DurableTaskID, ToolName: strings.TrimSpace(req.ToolName), OpName: opName, CallID: callID,
		NodeIDs: quote.Nodes, Kinds: quote.Kinds, TargetDigest: targetDigest, Summary: quote.Summary, Details: quote.Details,
		Reason: "approval_required", EstimatedPoints: quote.Points, EstimatedCNY: floatPointer(quote.CNY),
		Status: model.ToolApprovalStatusPending, CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	if tx != nil {
		if err := UpsertToolApprovalInTx(tx, userID, rec); err != nil {
			return ToolPrecheckResult{}, err
		}
	}
	return ToolPrecheckResult{
		Decision: "approval_required", Reason: rec.Reason, Message: "付费操作需要用户确认后继续",
		ProposalID: proposalID, EstimatedPoints: quote.Points, EstimatedCNY: rec.EstimatedCNY,
		Kinds: quote.Kinds, Summary: quote.Summary, Approval: &rec,
	}, nil
}

func mandateCoversQuote(view *mandate.View, quote *ToolQuote) bool {
	if view == nil || quote == nil || view.RemainingPoints < quote.Points {
		return false
	}
	for _, kind := range quote.Kinds {
		allowed := false
		for _, candidate := range view.AllowedKinds {
			if strings.EqualFold(candidate, kind) {
				allowed = true
				break
			}
		}
		if !allowed {
			return false
		}
	}
	return true
}

func floatPointer(value float64) *float64 {
	if value <= 0 {
		return nil
	}
	rounded := roundCNY(value)
	return &rounded
}

func quotePaidTool(domain Domain, processor MediaProcessor, userID string, req ToolPrecheckRequest, opName, canvasID string) (*ToolQuote, error) {
	switch opName {
	case "canvas.media.upscale":
		if processor == nil {
			return nil, fmt.Errorf("当前运行环境不支持超分报价")
		}
		var args canvasMediaUpscaleArgs
		if err := decodeParams(req.Params, &args); err != nil {
			return nil, err
		}
		if strings.TrimSpace(args.CanvasID) == "" || strings.TrimSpace(args.NodeID) == "" {
			return nil, fmt.Errorf("canvasId 和 nodeId 必填")
		}
		node, _, resourceID, err := resolveMediaProcessNode(&Context{UserID: userID, Domain: domain}, args.CanvasID, args.NodeID, "image", "video")
		if err != nil {
			return nil, err
		}
		mode := strings.ToLower(strings.TrimSpace(args.Mode))
		if mode == "" {
			mode = "precision"
		}
		scale := args.Scale
		if scale == 0 {
			scale = 2
		}
		request := topaz.Request{ResourceID: resourceID, Mode: mode, Model: strings.TrimSpace(args.Model), Scale: scale, TargetShortEdge: args.TargetShortEdge, OutputFormat: strings.TrimSpace(args.OutputFormat), EnhancementStrength: strings.TrimSpace(args.EnhancementStrength), ClientOperationID: "quote", NodeID: args.NodeID}
		quote, err := processor.EstimateMediaUpscale(generation.WithCallMeta(context.Background(), generation.CallMeta{UserID: userID}), userID, request)
		if err != nil {
			return nil, err
		}
		modelSummary := strings.TrimSpace(request.Model)
		if modelSummary == "" {
			modelSummary = "平台默认 AI 超分模型"
		}
		return &ToolQuote{
			Points: quotePoints(quote), CNY: quoteCNY(quote), Kinds: []string{model.MandateKindMediaUpscale}, Nodes: []string{args.NodeID},
			Summary: fmt.Sprintf("%s · AI超分", digestString(node, "title")), TargetDigest: mediaUpscaleTargetDigest(canvasID, args.NodeID, resourceID, request),
			Details: map[string]any{"modelSummary": modelSummary, "models": []string{modelSummary}, "mode": mode, "scale": scale, "outputFormat": request.OutputFormat},
		}, nil
	case "canvas.video.smart_erase":
		if processor == nil {
			return nil, fmt.Errorf("当前运行环境不支持智能擦除报价")
		}
		var args canvasVideoSmartEraseArgs
		if err := decodeParams(req.Params, &args); err != nil {
			return nil, err
		}
		if strings.TrimSpace(args.CanvasID) == "" || strings.TrimSpace(args.NodeID) == "" {
			return nil, fmt.Errorf("canvasId 和 nodeId 必填")
		}
		node, _, resourceID, err := resolveMediaProcessNode(&Context{UserID: userID, Domain: domain}, args.CanvasID, args.NodeID, "video")
		if err != nil {
			return nil, err
		}
		eraseType := strings.ToLower(strings.TrimSpace(args.EraseType))
		if eraseType == "" {
			eraseType = "subtitle"
		}
		request := generation.SubtitleEraseRequest{ResourceID: resourceID, EraseType: eraseType, EraseMethod: args.EraseMethod, SubtitleModel: args.SubtitleModel, WatermarkModel: args.WatermarkModel, PrivacyModel: args.PrivacyModel, PrivacyTargets: append([]string(nil), args.PrivacyTargets...), Region: args.Region, OCRExtract: args.OCRExtract, SubtitleLang: args.SubtitleLang, SubtitleFormat: args.SubtitleFormat, Translate: args.Translate, TranslateDstLang: args.TranslateDstLang, ClientOperationID: "quote", NodeID: args.NodeID}
		if err := generation.ValidateSmartEraseRequestCapabilities(&request, processor.VideoSubtitleEraseCapabilities(context.Background())); err != nil {
			return nil, err
		}
		quote, err := processor.EstimateVideoSubtitleErase(generation.WithCallMeta(context.Background(), generation.CallMeta{UserID: userID}), userID, request)
		if err != nil {
			return nil, err
		}
		kind := model.MandateKindMediaErase
		models := []string{}
		for _, candidate := range []string{request.SubtitleModel, request.WatermarkModel, request.PrivacyModel} {
			if value := strings.TrimSpace(candidate); value != "" {
				models = append(models, value)
			}
		}
		models = sortedUniqueStrings(models)
		modelSummary := strings.Join(models, " / ")
		if modelSummary == "" {
			modelSummary = "平台默认智能擦除模型"
			models = []string{modelSummary}
		}
		return &ToolQuote{
			Points: quotePoints(quote), CNY: quoteCNY(quote), Kinds: []string{kind}, Nodes: []string{args.NodeID},
			Summary: fmt.Sprintf("%s · %s", digestString(node, "title"), smartEraseLabel(eraseType)), TargetDigest: videoSmartEraseTargetDigest(canvasID, args.NodeID, resourceID, request),
			Details: map[string]any{"modelSummary": modelSummary, "models": models, "eraseType": eraseType, "eraseMethod": request.EraseMethod, "subtitleLang": request.SubtitleLang, "translate": request.Translate},
		}, nil
	default:
		return nil, fmt.Errorf("未知付费操作: %s", opName)
	}
}

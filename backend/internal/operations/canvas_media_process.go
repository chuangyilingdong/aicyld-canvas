package operations

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/mandate"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/topaz"
)

// MediaProcessor exposes the existing canvas media-processing services to the
// shared operation layer. Provider protocols stay in app/generation/topaz.
type MediaProcessor interface {
	MediaUpscaleCapabilities(ctx context.Context) map[string]any
	EstimateMediaUpscale(ctx context.Context, user string, request topaz.Request) (map[string]any, error)
	CreateMediaUpscale(ctx context.Context, user string, request topaz.Request) (*model.Task, error)
	VideoSubtitleEraseCapabilities(ctx context.Context) map[string]any
	EstimateVideoSubtitleErase(ctx context.Context, user string, request generation.SubtitleEraseRequest) (map[string]any, error)
	CreateVideoSubtitleErase(ctx context.Context, user string, request generation.SubtitleEraseRequest) (*model.Task, error)
}

type canvasMediaUpscaleArgs struct {
	CanvasID            string  `json:"canvasId"`
	NodeID              string  `json:"nodeId"`
	ExpectedRevision    *int64  `json:"expectedRevision,omitempty"`
	EstimateOnly        bool    `json:"estimateOnly,omitempty"`
	Mode                string  `json:"mode,omitempty"`
	Model               string  `json:"model,omitempty"`
	Scale               float64 `json:"scale,omitempty"`
	TargetShortEdge     int     `json:"targetShortEdge,omitempty"`
	OutputFormat        string  `json:"outputFormat,omitempty"`
	EnhancementStrength string  `json:"enhancementStrength,omitempty"`
	Title               string  `json:"title,omitempty"`
}

type canvasVideoSmartEraseArgs struct {
	CanvasID         string                          `json:"canvasId"`
	NodeID           string                          `json:"nodeId"`
	ExpectedRevision *int64                          `json:"expectedRevision,omitempty"`
	EstimateOnly     bool                            `json:"estimateOnly,omitempty"`
	EraseType        string                          `json:"eraseType,omitempty"`
	EraseMethod      string                          `json:"eraseMethod,omitempty"`
	SubtitleModel    string                          `json:"subtitleModel,omitempty"`
	WatermarkModel   string                          `json:"watermarkModel,omitempty"`
	PrivacyModel     string                          `json:"privacyModel,omitempty"`
	PrivacyTargets   []string                        `json:"privacyTargets,omitempty"`
	Region           *generation.SubtitleEraseRegion `json:"region,omitempty"`
	OCRExtract       bool                            `json:"ocrExtract,omitempty"`
	SubtitleLang     string                          `json:"subtitleLang,omitempty"`
	SubtitleFormat   string                          `json:"subtitleFormat,omitempty"`
	Translate        bool                            `json:"translate,omitempty"`
	TranslateDstLang string                          `json:"translateDstLang,omitempty"`
	Title            string                          `json:"title,omitempty"`
}

func registerCanvasMediaProcessOps(r *Registry) {
	r.Register(Op{
		AssistantCanvas: true, ReplaySafe: true, SubmitsGeneration: true, ID: "canvas.media.upscale", Category: "media",
		Summary: "对画布图片或视频节点执行 AI 超分；estimateOnly:true 免费询价，正式提交创建并绑定新结果节点",
		Scope:   ScopeCanvas,
		Params: json.RawMessage(`{"type":"object","additionalProperties":false,"properties":{` +
			`"canvasId":{"type":"string"},"nodeId":{"type":"string"},"expectedRevision":{"type":"integer","minimum":0},` +
			`"estimateOnly":{"type":"boolean"},"mode":{"type":"string","enum":["precision","generative"]},` +
			`"model":{"type":"string"},"scale":{"type":"number","minimum":1,"maximum":4},"targetShortEdge":{"type":"integer","minimum":480,"maximum":4320},` +
			`"outputFormat":{"type":"string"},"enhancementStrength":{"type":"string"},"title":{"type":"string"}},"required":["canvasId","nodeId"]}`),
		Handler: opCanvasMediaUpscale,
	})
	r.Register(Op{
		AssistantCanvas: true, ReplaySafe: true, SubmitsGeneration: true, ID: "canvas.video.smart_erase", Category: "media",
		Summary: "对画布视频执行去字幕、去水印或隐私打码；estimateOnly:true 免费询价，正式提交创建并绑定新结果节点",
		Scope:   ScopeCanvas,
		Params: json.RawMessage(`{"type":"object","additionalProperties":false,"properties":{` +
			`"canvasId":{"type":"string"},"nodeId":{"type":"string"},"expectedRevision":{"type":"integer","minimum":0},` +
			`"estimateOnly":{"type":"boolean"},"eraseType":{"type":"string","enum":["subtitle","watermark","privacy"]},` +
			`"eraseMethod":{"type":"string","enum":["auto","custom"]},"subtitleModel":{"type":"string"},"watermarkModel":{"type":"string"},` +
			`"privacyModel":{"type":"string"},"privacyTargets":{"type":"array","items":{"type":"string"}},` +
			`"region":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"width":{"type":"number"},"height":{"type":"number"}},"required":["x","y","width","height"]},` +
			`"ocrExtract":{"type":"boolean"},"subtitleLang":{"type":"string"},"subtitleFormat":{"type":"string"},"translate":{"type":"boolean"},"translateDstLang":{"type":"string"},"title":{"type":"string"}},"required":["canvasId","nodeId"]}`),
		Handler: opCanvasVideoSmartErase,
	})
}

func opCanvasMediaUpscale(ctx *Context, raw json.RawMessage) (any, error) {
	var args canvasMediaUpscaleArgs
	if err := decodeParams(raw, &args); err != nil {
		return nil, err
	}
	if strings.TrimSpace(args.CanvasID) == "" || strings.TrimSpace(args.NodeID) == "" {
		return nil, InvalidArg("invalid_params", "canvasId 和 nodeId 必填")
	}
	if ctx.MediaProcessor == nil {
		return nil, Unsupported("media_processor_unavailable", "当前运行环境不支持 AI 超分")
	}
	node, mediaType, resourceID, err := resolveMediaProcessNode(ctx, args.CanvasID, args.NodeID, "image", "video")
	if err != nil {
		return nil, err
	}
	mode := strings.ToLower(strings.TrimSpace(args.Mode))
	if mode == "" {
		mode = "precision"
	}
	if mode != "precision" && mode != "generative" {
		return nil, InvalidArg("invalid_mode", "mode 仅支持 precision 或 generative")
	}
	scale := args.Scale
	if scale == 0 {
		scale = 2
	}
	if scale < 1 || scale > 4 {
		return nil, InvalidArg("invalid_scale", "scale 必须在 1 到 4 之间")
	}
	request := topaz.Request{
		ResourceID: resourceID, Mode: mode, Model: strings.TrimSpace(args.Model), Scale: scale,
		TargetShortEdge: args.TargetShortEdge, OutputFormat: strings.TrimSpace(args.OutputFormat),
		EnhancementStrength: strings.TrimSpace(args.EnhancementStrength), ClientOperationID: ctx.OperationID,
		NodeID: args.NodeID,
	}
	quote, err := ctx.MediaProcessor.EstimateMediaUpscale(generation.WithCallMeta(ctx.Context, generation.CallMeta{UserID: ctx.UserID}), ctx.UserID, request)
	if err != nil {
		return nil, mapDomainError(err)
	}
	if args.EstimateOnly {
		return map[string]any{"canvasId": args.CanvasID, "nodeId": args.NodeID, "resourceId": resourceID, "mediaType": mediaType,
			"estimateOnly": true, "estimatedCny": quoteCNY(quote), "estimate": quote}, nil
	}
	if args.ExpectedRevision == nil {
		return nil, InvalidArg("missing_expected_revision", "正式提交必须提供 expectedRevision")
	}
	targetDigest := mediaUpscaleTargetDigest(args.CanvasID, args.NodeID, resourceID, request)
	release, settle, err := authorizePaidMediaProcess(ctx, args.CanvasID, args.NodeID, "canvas.media.upscale", model.MandateKindMediaUpscale, quotePoints(quote), quoteCNY(quote), targetDigest)
	if err != nil {
		return nil, err
	}
	if release != nil {
		defer release()
	}
	task, err := ctx.MediaProcessor.CreateMediaUpscale(ctx.Context, ctx.UserID, request)
	if err != nil {
		return nil, mapDomainError(err)
	}
	if settle != nil {
		_ = settle(task.ID)
	}
	title := strings.TrimSpace(args.Title)
	if title == "" {
		title = digestString(node, "title") + " · AI超分"
	}
	return commitMediaProcessNode(ctx, args.CanvasID, args.NodeID, *args.ExpectedRevision, mediaType, title, task, "upscale")
}

func opCanvasVideoSmartErase(ctx *Context, raw json.RawMessage) (any, error) {
	var args canvasVideoSmartEraseArgs
	if err := decodeParams(raw, &args); err != nil {
		return nil, err
	}
	if strings.TrimSpace(args.CanvasID) == "" || strings.TrimSpace(args.NodeID) == "" {
		return nil, InvalidArg("invalid_params", "canvasId 和 nodeId 必填")
	}
	if ctx.MediaProcessor == nil {
		return nil, Unsupported("media_processor_unavailable", "当前运行环境不支持智能擦除")
	}
	node, mediaType, resourceID, err := resolveMediaProcessNode(ctx, args.CanvasID, args.NodeID, "video")
	if err != nil {
		return nil, err
	}
	eraseType := strings.ToLower(strings.TrimSpace(args.EraseType))
	if eraseType == "" {
		eraseType = "subtitle"
	}
	request := generation.SubtitleEraseRequest{
		ResourceID: resourceID, EraseType: eraseType, EraseMethod: args.EraseMethod,
		SubtitleModel: args.SubtitleModel, WatermarkModel: args.WatermarkModel, PrivacyModel: args.PrivacyModel,
		PrivacyTargets: append([]string(nil), args.PrivacyTargets...), Region: args.Region,
		OCRExtract: args.OCRExtract, SubtitleLang: args.SubtitleLang, SubtitleFormat: args.SubtitleFormat,
		Translate: args.Translate, TranslateDstLang: args.TranslateDstLang,
		ClientOperationID: ctx.OperationID, NodeID: args.NodeID,
	}
	if err := generation.ValidateSmartEraseRequestCapabilities(&request, ctx.MediaProcessor.VideoSubtitleEraseCapabilities(ctx.Context)); err != nil {
		return nil, InvalidArg("invalid_smart_erase", err.Error())
	}
	quote, err := ctx.MediaProcessor.EstimateVideoSubtitleErase(generation.WithCallMeta(ctx.Context, generation.CallMeta{UserID: ctx.UserID}), ctx.UserID, request)
	if err != nil {
		return nil, mapDomainError(err)
	}
	if args.EstimateOnly {
		return map[string]any{"canvasId": args.CanvasID, "nodeId": args.NodeID, "resourceId": resourceID, "mediaType": mediaType,
			"eraseType": eraseType, "estimateOnly": true, "estimatedCny": quoteCNY(quote), "estimate": quote}, nil
	}
	if args.ExpectedRevision == nil {
		return nil, InvalidArg("missing_expected_revision", "正式提交必须提供 expectedRevision")
	}
	eraseKind := model.MandateKindMediaErase
	targetDigest := videoSmartEraseTargetDigest(args.CanvasID, args.NodeID, resourceID, request)
	release, settle, err := authorizePaidMediaProcess(ctx, args.CanvasID, args.NodeID, "canvas.video.smart_erase", eraseKind, quotePoints(quote), quoteCNY(quote), targetDigest)
	if err != nil {
		return nil, err
	}
	if release != nil {
		defer release()
	}
	task, err := ctx.MediaProcessor.CreateVideoSubtitleErase(ctx.Context, ctx.UserID, request)
	if err != nil {
		return nil, mapDomainError(err)
	}
	if settle != nil {
		_ = settle(task.ID)
	}
	title := strings.TrimSpace(args.Title)
	if title == "" {
		title = digestString(node, "title") + " · " + smartEraseLabel(eraseType)
	}
	return commitMediaProcessNode(ctx, args.CanvasID, args.NodeID, *args.ExpectedRevision, "video", title, task, "erase")
}

func resolveMediaProcessNode(ctx *Context, canvasID, nodeID string, allowedTypes ...string) (map[string]any, string, string, error) {
	raw, err := ctx.Domain.UserCanvasProject(ctx.UserID, canvasID)
	if err != nil {
		return nil, "", "", mapDomainError(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, "", "", AsError(err)
	}
	node := findDocNode(doc, nodeID)
	if node == nil {
		return nil, "", "", NotFound("node_not_found", "找不到源节点: "+nodeID)
	}
	nodeType := strings.ToLower(strings.TrimSpace(digestString(node, "type")))
	allowed := false
	for _, item := range allowedTypes {
		if nodeType == item {
			allowed = true
			break
		}
	}
	if !allowed {
		return nil, "", "", InvalidArg("invalid_node_type", "该操作不支持当前节点类型: "+nodeType)
	}
	if stringInFold(nodeType, "video") {
		resourceID, err := resolvePrimaryVideoResourceID(ctx, canvasID, nodeID, node)
		return node, nodeType, resourceID, err
	}
	resourceID, err := resolveMediaResource(ctx, mediaArgs{CanvasID: canvasID, NodeID: nodeID})
	return node, nodeType, resourceID, err
}

func stringInFold(value string, candidates ...string) bool {
	for _, item := range candidates {
		if strings.EqualFold(value, item) {
			return true
		}
	}
	return false
}

func quoteCNY(quote map[string]any) float64 {
	for _, key := range []string{"reservation", "estimatedCostCny", "amountCny", "estimatedCny", "priceCny", "costCny", "cost"} {
		if value, ok := quote[key]; ok {
			switch typed := value.(type) {
			case float64:
				if !math.IsNaN(typed) && !math.IsInf(typed, 0) && typed > 0 {
					return roundCNY(typed)
				}
			case int:
				if typed > 0 {
					return roundCNY(float64(typed))
				}
			case int64:
				if typed > 0 {
					return roundCNY(float64(typed))
				}
			}
		}
	}
	return 0
}

func quotePoints(quote map[string]any) int {
	for _, key := range []string{"points", "reservationPoints", "estimatedPoints"} {
		if value, ok := quote[key]; ok {
			switch typed := value.(type) {
			case float64:
				if typed > 0 {
					return int(math.Ceil(typed))
				}
			case int:
				if typed > 0 {
					return typed
				}
			case int64:
				if typed > 0 {
					return int(typed)
				}
			}
		}
	}
	if cny := quoteCNY(quote); cny > 0 {
		return int(math.Ceil(cny))
	}
	return 0
}

func mediaUpscaleTargetDigest(canvasID, nodeID, resourceID string, req topaz.Request) string {
	return ComputeApprovalTargetDigest("canvas.media.upscale", canvasID, []string{nodeID}, map[string]any{
		"resourceId": resourceID, "mode": req.Mode, "model": req.Model, "scale": req.Scale,
		"targetShortEdge": req.TargetShortEdge, "outputFormat": req.OutputFormat,
		"enhancementStrength": req.EnhancementStrength,
	})
}

func videoSmartEraseTargetDigest(canvasID, nodeID, resourceID string, req generation.SubtitleEraseRequest) string {
	params := map[string]any{
		"resourceId": resourceID, "eraseType": req.EraseType, "eraseMethod": req.EraseMethod,
		"subtitleModel": req.SubtitleModel, "watermarkModel": req.WatermarkModel, "privacyModel": req.PrivacyModel,
		"privacyTargets": req.PrivacyTargets, "ocrExtract": req.OCRExtract, "subtitleLang": req.SubtitleLang,
		"subtitleFormat": req.SubtitleFormat, "translate": req.Translate, "translateDstLang": req.TranslateDstLang,
	}
	if req.Region != nil {
		params["region"] = req.Region
	}
	return ComputeApprovalTargetDigest("canvas.video.smart_erase", canvasID, []string{nodeID}, params)
}

func authorizePaidMediaProcess(ctx *Context, canvasID, sourceNodeID, opName, kind string, quotedPoints int, quotedCNY float64, targetDigest string) (func(), func(string) error, error) {
	if ctx.Caller.Kind == CallerAssistant && ctx.Caller.EffectiveApprovalMode() == ApprovalModeAsk {
		if approval, consumeErr := ConsumeApprovedToolApprovalForCallInTx(
			ctx.DB(), ctx.UserID, canvasID, ctx.TurnID, strings.TrimSpace(ctx.OperationID), opName,
			[]string{strings.TrimSpace(sourceNodeID)}, targetDigest,
		); consumeErr != nil {
			return nil, nil, consumeErr
		} else if approval != nil {
			// A single-call approval is itself the paid authorization. Do not
			// require an unrelated production budget pack after it is consumed.
			return nil, nil, nil
		}
		service := mandate.New(ctx.DB())
		reservation, err := service.Reserve(ctx.Context, ctx.UserID, canvasID, "", kind, quotedPoints, ctx.OperationID)
		if err != nil {
			switch {
			case errors.Is(err, mandate.ErrKindDenied):
				return nil, nil, PermissionDenied("mandate_kind_denied", "当前制作预算包不允许此类操作")
			case errors.Is(err, mandate.ErrExhausted):
				return nil, nil, PreconditionFailed("mandate_exhausted", "当前制作预算包余额不足，请补充或新建预算包", map[string]any{"estimatedPoints": quotedPoints})
			default:
				return nil, nil, PreconditionFailed("approval_required", "付费媒体处理需要用户确认或有效制作预算包", map[string]any{"estimatedCny": quotedCNY, "estimatedPoints": quotedPoints})
			}
		}
		release := func() { _ = service.Release(ctx.Context, reservation.ID) }
		settle := func(taskID string) error { return service.Settle(ctx.Context, reservation.ID, taskID) }
		return release, settle, nil
	}
	if ctx.Caller.Kind == CallerExternal {
		_, release, err := ReserveExternalQuotedPaidGuardrail(ctx.DB(), ctx.UserID, ctx.Caller, quotedCNY, time.Now())
		return release, nil, err
	}
	return nil, nil, nil
}

func commitMediaProcessNode(ctx *Context, canvasID, sourceNodeID string, expectedRevision int64, nodeType, title string, task *model.Task, kind string) (any, error) {
	raw, err := ctx.Domain.UserCanvasProject(ctx.UserID, canvasID)
	if err != nil {
		return nil, mapDomainError(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, AsError(err)
	}
	if revision := canvasRevision(doc); revision != expectedRevision {
		return nil, Conflict("revision_conflict", "画布已变化，请重新读取", map[string]any{"currentRevision": revision})
	}
	sum := sha256.Sum256([]byte(kind + ":" + ctx.OperationID))
	suffix := hex.EncodeToString(sum[:8])
	nodeID := "node-" + kind + "-" + suffix
	edgeID := "edge-" + kind + "-" + suffix
	sourceNode := findDocNode(doc, sourceNodeID)
	x, y, width, height := nodeGeometry(sourceNode, nodeType)
	now := time.Now().UTC().Format(time.RFC3339)
	newNode := map[string]any{
		"id": nodeID, "type": nodeType, "title": title, "position": map[string]any{"x": x, "y": y + height + 80},
		"width": width, "height": height, "createdAt": now, "updatedAt": now,
		"metadata": map[string]any{
			"status": "loading", "taskId": task.ID, "generationMode": nodeType,
			"generatedFromNodeId": sourceNodeID, "taskClientOperationId": ctx.OperationID,
			"processingKind": kind,
		},
	}
	nodes := append([]any(nil), canvasNodes(doc)...)
	nodes = append(nodes, newNode)
	doc["nodes"] = nodes
	connections := append([]any(nil), canvasConnections(doc)...)
	connections = append(connections, map[string]any{"id": edgeID, "fromNodeId": sourceNodeID, "toNodeId": nodeID})
	doc["connections"] = connections
	encoded, err := json.Marshal(doc)
	if err != nil {
		return nil, AsError(err)
	}
	summary, _, err := ctx.Domain.CommitUserCanvasDocument(ctx.UserID, canvasID, expectedRevision, encoded)
	if err != nil {
		return nil, mapDomainError(err)
	}
	return map[string]any{"canvasId": canvasID, "sourceNodeId": sourceNodeID, "nodeId": nodeID, "edgeId": edgeID,
		"taskId": task.ID, "revision": summary.Revision, "charged": true,
		"message": fmt.Sprintf("%s任务已提交并创建结果节点", title)}, nil
}

func smartEraseLabel(eraseType string) string {
	switch strings.ToLower(strings.TrimSpace(eraseType)) {
	case "watermark":
		return "去水印"
	case "privacy":
		return "隐私打码"
	default:
		return "去字幕"
	}
}

func canvasConnections(doc map[string]any) []any {
	items, _ := doc["connections"].([]any)
	return items
}

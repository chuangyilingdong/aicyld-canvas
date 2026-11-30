package app

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"strings"

	localasset "infinite-canvas/backend/internal/asset"
	"infinite-canvas/backend/internal/billing"
	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/topaz"
)

const (
	runningHubToolUpscaleOperation  = "media.upscale.runninghub"
	runningHubToolSubtitleOperation = "media.video.subtitle_erase.runninghub"
)

type runningHubCanvasToolModel struct {
	ID              string `json:"id"`
	Label           string `json:"label"`
	Endpoint        string `json:"endpoint"`
	Capability      string `json:"capability"`
	Mode            string `json:"mode,omitempty"`
	ChannelID       string `json:"channelId"`
	ChannelModelKey string `json:"channelModelKey"`
	Protocol        string `json:"protocol"`
	BillingSummary  string `json:"billingSummary"`
}

func (s *Service) runningHubCanvasToolModels(capability string) []runningHubCanvasToolModel {
	if s == nil || s.repo == nil {
		return nil
	}
	channels, err := s.repo.SystemChannels(false)
	if err != nil {
		return nil
	}
	allowed := map[string]string{}
	switch capability {
	case "image":
		allowed[generation.RunningHubImageUpscaleEndpoint] = "runninghub-standard-image"
		allowed[generation.RunningHubSeedreamImageEnhanceEndpoint] = "runninghub-standard-image"
	case "video":
		allowed[generation.RunningHubVideoUpscaleEndpoint] = "runninghub-standard-video"
		allowed[generation.RunningHubLegacyVideoUpscaleEndpoint] = "runninghub-standard-video"
		allowed[generation.RunningHubSubtitleEraseEndpoint] = "runninghub-standard-video"
		allowed[generation.RunningHubSubtitleEraseProEndpoint] = "runninghub-standard-video"
	case "subtitle":
		allowed[generation.RunningHubSubtitleEraseEndpoint] = "runninghub-standard-video"
		allowed[generation.RunningHubSubtitleEraseProEndpoint] = "runninghub-standard-video"
	default:
		return nil
	}
	result := make([]runningHubCanvasToolModel, 0)
	for _, channel := range channels {
		models, listErr := s.repo.ChannelModels(channel.ID, false)
		if listErr != nil {
			continue
		}
		for _, item := range models {
			endpoint := strings.TrimPrefix(strings.TrimSpace(kernel.FirstNonEmpty(item.ProviderModelKey, item.ModelKey)), "/")
			expectedProtocol := allowed[endpoint]
			if !item.Enabled || expectedProtocol == "" || string(item.Protocol) != expectedProtocol {
				continue
			}
			if !runningHubToolSiteMatches(channel.BaseURL, endpoint) {
				continue
			}
			label := strings.TrimSpace(item.DisplayName)
			if label == "" {
				label = endpoint
			}
			result = append(result, runningHubCanvasToolModel{
				ID: item.ModelKey, Label: label, Endpoint: endpoint, Capability: strings.TrimSpace(kernel.FirstNonEmpty(item.Capability, capability)),
				Mode:      runningHubCanvasToolMode(endpoint),
				ChannelID: channel.ID, ChannelModelKey: item.ModelKey, Protocol: expectedProtocol,
				BillingSummary: runningHubToolBillingSummary(endpoint),
			})
		}
	}
	return result
}

func runningHubToolSiteMatches(baseURL, endpoint string) bool {
	parsed, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if endpoint == generation.RunningHubImageUpscaleEndpoint {
		return host == "www.runninghub.ai" || host == "runninghub.ai"
	}
	return host == "www.runninghub.cn" || host == "runninghub.cn"
}

func runningHubCanvasToolMode(endpoint string) string {
	if generation.IsRunningHubImageEnhanceEndpoint(endpoint) {
		return "generative"
	}
	return "precision"
}

func runningHubToolBillingSummary(endpoint string) string {
	switch endpoint {
	case generation.RunningHubImageUpscaleEndpoint:
		return "按超分后的输出像素预扣，完成后按实际账单结算"
	case generation.RunningHubSeedreamImageEnhanceEndpoint:
		return "按图片细节重建请求预扣，完成后按实际账单结算"
	case generation.RunningHubVideoUpscaleEndpoint:
		return "按视频时长和增强档位预扣，完成后按实际账单结算"
	case generation.RunningHubLegacyVideoUpscaleEndpoint:
		return "按视频处理请求预扣，完成后按实际账单结算"
	default:
		return "按源视频实际时长预扣，完成后按实际账单结算"
	}
}

func (s *Service) resolveRunningHubCanvasToolConfig(channelID, channelModelKey, capability string) (generation.Config, *model.ChannelModel, error) {
	modelKey := strings.TrimSpace(channelModelKey)
	if modelKey == "" {
		return generation.Config{}, nil, kernel.BadAuthRequest("请选择 RunningHub 媒体工具模型")
	}
	channelModel, err := s.repo.ChannelModelByKey(strings.TrimSpace(channelID), modelKey)
	if err != nil || channelModel == nil || !channelModel.Enabled {
		return generation.Config{}, nil, kernel.BadAuthRequest("RunningHub 媒体工具模型不存在或已停用")
	}
	expectedProtocol := model.ChannelInterfaceRunningHubStandardVideo
	if capability == "image" {
		expectedProtocol = model.ChannelInterfaceRunningHubStandardImage
	}
	if channelModel.Protocol != expectedProtocol || channelModel.Capability != capability {
		return generation.Config{}, nil, kernel.BadAuthRequest("RunningHub 媒体工具模型能力与素材类型不匹配")
	}
	config, err := s.resolveProviderConfig(providerConfig{
		ChannelID: strings.TrimSpace(channelID), ChannelModelKey: modelKey, Model: modelKey,
	})
	if err != nil {
		return generation.Config{}, nil, err
	}
	endpoint := strings.TrimPrefix(strings.TrimSpace(kernel.FirstNonEmpty(channelModel.ProviderModelKey, channelModel.ModelKey)), "/")
	if config.Model != endpoint || !runningHubToolEndpointAllowed(capability, endpoint) || !runningHubToolSiteMatches(config.BaseURL, endpoint) {
		return generation.Config{}, nil, kernel.BadAuthRequest("所选 RunningHub 模型不是受支持的媒体工具")
	}
	return config, channelModel, nil
}

func runningHubToolEndpointAllowed(capability, endpoint string) bool {
	switch capability {
	case "image":
		return endpoint == generation.RunningHubImageUpscaleEndpoint || generation.IsRunningHubImageEnhanceEndpoint(endpoint)
	case "video":
		return generation.IsRunningHubVideoUpscaleEndpoint(endpoint) ||
			endpoint == generation.RunningHubSubtitleEraseEndpoint ||
			endpoint == generation.RunningHubSubtitleEraseProEndpoint
	default:
		return false
	}
}

func managedToolResource(ctx context.Context, s *Service, userID, resourceID, expectedKind string) (*model.Resource, error) {
	resource, err := s.EnsureResourceMediaMetadata(ctx, userID, strings.TrimSpace(resourceID))
	if err != nil || resource == nil || resource.Status != model.ResourceStatusReady {
		return nil, kernel.BadAuthRequest("输入素材不存在或未就绪")
	}
	if localasset.NormalizeKind(resource.Kind, resource.MimeType) != expectedKind {
		return nil, kernel.BadAuthRequest("RunningHub 媒体工具的素材类型不匹配")
	}
	return resource, nil
}

func runningHubManagedToolBillingFacts(operation string, config generation.Config, resource *model.Resource, scale int, enhancementModel string) billing.ManagedToolFacts {
	endpoint := strings.TrimPrefix(strings.TrimSpace(kernel.FirstNonEmpty(config.ProviderModelKey, config.Model)), "/")
	return billing.ManagedToolFacts{
		Operation: operation, ModelKey: endpoint, DisplayName: endpoint,
		SourceDurationMs: resource.DurationMs, SourceWidth: resource.Width, SourceHeight: resource.Height,
		Scale: scale, EnhancementModel: enhancementModel,
	}
}

func managedToolQuoteGeometry(resource *model.Resource, mediaType string, scale float64) (map[string]any, string) {
	if resource == nil || resource.Width <= 0 || resource.Height <= 0 || scale <= 0 {
		return nil, ""
	}
	width := int(math.Round(float64(resource.Width) * scale))
	height := int(math.Round(float64(resource.Height) * scale))
	output := map[string]any{"width": width, "height": height}
	targetResolution := fmt.Sprintf("%dx%d", width, height)
	if mediaType == "video" {
		output["durationMs"] = resource.DurationMs
		targetResolution = runningHubUpscaleTargetResolution(resource, int(scale))
	}
	return output, targetResolution
}

func managedToolQuoteResponse(quote *billing.BillingQuote, resource *model.Resource, mediaType string, scale float64) map[string]any {
	if quote == nil {
		return nil
	}
	chargeYuan := float64(quote.Points) * quotePointValue(quote)
	source := map[string]any{"width": resource.Width, "height": resource.Height, "durationMs": resource.DurationMs}
	result := map[string]any{
		"mediaType": mediaType, "source": source, "reservation": chargeYuan, "currency": "CNY",
		"points": quote.Points, "estimatedCostCny": quote.EstimatedCostCNY,
		"billingMode": "runninghub_managed_tool", "billingSummary": "预计先扣 " + fmt.Sprintf("%d 积分（¥%.2f）", quote.Points, chargeYuan),
		"generationSubmitted": false, "cloudProcessing": true,
	}
	if output, targetResolution := managedToolQuoteGeometry(resource, mediaType, scale); output != nil {
		result["output"] = output
		result["targetResolution"] = targetResolution
	}
	return result
}

func quotePointValue(quote *billing.BillingQuote) float64 {
	if quote.Points <= 0 {
		return 0
	}
	// The pricing service returns the equivalent charge in its quote breakdown.
	if value, ok := quote.Breakdown["pointValueYuan"].(float64); ok && value > 0 {
		return value
	}
	if value, ok := quote.Breakdown["pointValueYuan"].(int); ok && value > 0 {
		return float64(value)
	}
	return 0.1
}

func runningHubUpscaleInput(ctx context.Context, s *Service, userID string, request topaz.Request) (generation.Input, *model.Resource, *model.ChannelModel, error) {
	var empty generation.Input
	resource, err := s.EnsureResourceMediaMetadata(ctx, userID, strings.TrimSpace(request.ResourceID))
	if err != nil || resource == nil || resource.Status != model.ResourceStatusReady {
		return empty, nil, nil, kernel.BadAuthRequest("输入素材不存在或未就绪")
	}
	kind := localasset.NormalizeKind(resource.Kind, resource.MimeType)
	if kind != "image" && kind != "video" {
		return empty, nil, nil, kernel.BadAuthRequest("超分素材类型无效")
	}
	mode := strings.TrimSpace(request.Mode)
	config, channelModel, err := s.resolveRunningHubCanvasToolConfig(request.ChannelID, request.ChannelModelKey, kind)
	if err != nil {
		return empty, nil, nil, err
	}
	endpoint := config.Model
	if kind == "image" && mode == "precision" && endpoint != generation.RunningHubImageUpscaleEndpoint {
		return empty, nil, nil, kernel.BadAuthRequest("保真增强模式需要 RunningHub Topaz 图片超分模型")
	}
	if kind == "image" && mode == "generative" && !generation.IsRunningHubImageEnhanceEndpoint(endpoint) {
		return empty, nil, nil, kernel.BadAuthRequest("细节重建模式需要 RunningHub 图像增强模型")
	}
	if kind == "image" && mode != "precision" && mode != "generative" {
		return empty, nil, nil, kernel.BadAuthRequest("图片画质提升模式无效")
	}
	if kind == "video" && (mode != "precision" || !generation.IsRunningHubVideoUpscaleEndpoint(endpoint)) {
		return empty, nil, nil, kernel.BadAuthRequest("所选模型不是该素材类型的 RunningHub 超分工具")
	}
	scale := int(request.Scale)
	if request.Scale != float64(scale) {
		return empty, nil, nil, kernel.BadAuthRequest("画布 RunningHub 超分倍率必须为整数")
	}
	if endpoint == generation.RunningHubImageUpscaleEndpoint && scale != 2 && scale != 4 {
		return empty, nil, nil, kernel.BadAuthRequest("画布图片超分仅支持 2x 或 4x")
	}
	if generation.IsRunningHubImageEnhanceEndpoint(endpoint) && scale != 2 {
		return empty, nil, nil, kernel.BadAuthRequest("画布图片细节重建仅支持 2x")
	}
	if generation.IsRunningHubVideoUpscaleEndpoint(endpoint) && (scale < 1 || scale > 4) {
		return empty, nil, nil, kernel.BadAuthRequest("画布视频超分倍率须为 1 至 4 的整数")
	}
	format := strings.ToLower(strings.TrimSpace(request.OutputFormat))
	if kind == "image" && format != "" && format != "png" && format != "jpeg" {
		return empty, nil, nil, kernel.BadAuthRequest("图片输出格式仅支持 PNG 或 JPEG")
	}
	prompt := "RunningHub AI 超分"
	if generation.IsRunningHubImageEnhanceEndpoint(endpoint) {
		prompt = "在不改变主体、构图、文字和画面内容的前提下，仅提升清晰度、细节与纹理质量，输出高质量图片。"
	}
	input := generation.Input{
		Mode: kind, Prompt: prompt, Config: config,
		Upscale:  &generation.UpscaleOptions{Factor: scale, OutputFormat: format},
		Metadata: map[string]any{"managedToolBilling": map[string]any{"enhancementModel": strings.ToLower(strings.TrimSpace(request.EnhancementModel)), "scale": scale}},
	}
	input.Config.Model = channelModel.ModelKey
	input.Config.ProviderModelKey = strings.TrimPrefix(strings.TrimSpace(channelModel.ProviderModelKey), "/")
	media := generation.Media{
		StorageKey: "resource:" + resource.ID, MimeType: resource.MimeType,
		Width: resource.Width, Height: resource.Height, DurationMs: resource.DurationMs,
	}
	if kind == "image" {
		input.ReferenceImages = []generation.Media{media}
		if generation.IsRunningHubImageEnhanceEndpoint(endpoint) {
			size, err := runningHubImageEnhanceSize(resource, scale)
			if err != nil {
				return empty, nil, nil, err
			}
			input.Config.Size = size
			input.Config.ImageOutputFormat = format
			if input.Config.ImageOutputFormat == "" {
				input.Config.ImageOutputFormat = "png"
			}
		}
	} else if endpoint == generation.RunningHubLegacyVideoUpscaleEndpoint {
		input.Config.VQuality = runningHubUpscaleTargetResolution(resource, scale)
		input.ReferenceVideos = []generation.Media{media}
	} else {
		model := strings.ToLower(strings.TrimSpace(request.EnhancementModel))
		if model == "" {
			model = "max"
		}
		if model != "max" && model != "high" && model != "medium" && model != "low" {
			return empty, nil, nil, kernel.BadAuthRequest("视频超分增强档位无效")
		}
		input.Config.Quality = model
		input.Metadata["managedToolBilling"].(map[string]any)["enhancementModel"] = model
		input.ReferenceVideos = []generation.Media{media}
	}
	return input, resource, channelModel, nil
}

func runningHubImageEnhanceSize(resource *model.Resource, scale int) (string, error) {
	if resource == nil || resource.Width <= 0 || resource.Height <= 0 {
		return "", kernel.BadAuthRequest("图片尺寸无效，无法执行细节重建")
	}
	width := resource.Width * scale
	height := resource.Height * scale
	const maxPixels = 8_300_000
	if width*height > maxPixels || width > 3840 || height > 3840 {
		return "", kernel.BadAuthRequest("源图经 2x 细节重建后超过 RunningHub 4K / 830 万像素上限")
	}
	return fmt.Sprintf("%dx%d", width, height), nil
}

func runningHubUpscaleTargetResolution(resource *model.Resource, scale int) string {
	if resource == nil || scale < 1 {
		return "1080p"
	}
	shortEdge := resource.Width
	if resource.Height > 0 && (shortEdge <= 0 || resource.Height < shortEdge) {
		shortEdge = resource.Height
	}
	if shortEdge <= 0 {
		return "1080p"
	}
	target := shortEdge * scale
	switch {
	case target <= 720:
		return "720p"
	case target <= 1080:
		return "1080p"
	case target <= 1440:
		return "2k"
	default:
		return "4k"
	}
}

func runningHubSubtitleInput(ctx context.Context, s *Service, userID string, request generation.SubtitleEraseRequest) (generation.Input, *model.Resource, *model.ChannelModel, error) {
	var empty generation.Input
	resource, err := managedToolResource(ctx, s, userID, request.ResourceID, "video")
	if err != nil {
		return empty, nil, nil, err
	}
	config, channelModel, err := s.resolveRunningHubCanvasToolConfig(request.ChannelID, request.ChannelModelKey, "video")
	if err != nil {
		return empty, nil, nil, err
	}
	if config.Model != generation.RunningHubSubtitleEraseEndpoint && config.Model != generation.RunningHubSubtitleEraseProEndpoint {
		return empty, nil, nil, kernel.BadAuthRequest("所选模型不是 RunningHub 字幕擦除工具")
	}
	if request.EraseMethod != "" && request.EraseMethod != "auto" {
		return empty, nil, nil, kernel.BadAuthRequest("RunningHub 字幕擦除仅支持自动识别模式")
	}
	input := generation.Input{
		Mode: "video", Prompt: "RunningHub 视频去字幕", Config: config,
		SubtitleErase: &generation.SubtitleEraseOptions{EraseMethod: "auto", SubtitleModel: "standard"},
		ReferenceVideos: []generation.Media{{
			StorageKey: "resource:" + resource.ID, MimeType: resource.MimeType,
			Width: resource.Width, Height: resource.Height, DurationMs: resource.DurationMs,
		}},
		Metadata: map[string]any{"managedToolBilling": map[string]any{}},
	}
	input.Config.Model = channelModel.ModelKey
	input.Config.ProviderModelKey = strings.TrimPrefix(strings.TrimSpace(channelModel.ProviderModelKey), "/")
	return input, resource, channelModel, nil
}

func buildManagedToolTaskPayload(input generation.Input, operation, clientOperationID, nodeID string) (map[string]any, error) {
	input.Metadata["source"] = "canvas"
	input.Metadata["operation"] = operation
	input.Metadata["clientOperationId"] = clientOperationID
	input.Metadata["nodeId"] = nodeID
	raw, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, err
	}
	return payload, nil
}

func runningHubToolPointQuote(ctx context.Context, s *Service, userID string, facts billing.ManagedToolFacts, resource *model.Resource, mediaType string, scale float64) (map[string]any, error) {
	if s.billing == nil || !s.billing.Enabled() {
		result := map[string]any{
			"mediaType":   mediaType,
			"source":      map[string]any{"width": resource.Width, "height": resource.Height, "durationMs": resource.DurationMs},
			"reservation": 0, "currency": "CNY", "points": 0, "estimatedCostCny": 0,
			"billingMode": "runninghub_managed_tool", "generationSubmitted": false, "cloudProcessing": true,
		}
		if output, targetResolution := managedToolQuoteGeometry(resource, mediaType, scale); output != nil {
			result["output"] = output
			result["targetResolution"] = targetResolution
		}
		return result, nil
	}
	quote, err := s.billing.QuoteManagedTool(ctx, userID, facts)
	if err != nil {
		return nil, err
	}
	return managedToolQuoteResponse(quote, resource, mediaType, scale), nil
}

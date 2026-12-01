package app

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/billing"
	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/platformchannels"
	localtask "infinite-canvas/backend/internal/task"
)

func TestRunningHubCanvasToolModelDirectoryIsEndpointAndSiteBound(t *testing.T) {
	s, db := newChannelModelTestService(t)
	channels := []model.ModelChannel{
		{ID: "rh-cn", Scope: model.ChannelScopeSystem, Enabled: true, Name: "RunningHub CN", BaseURL: "https://www.runninghub.cn/openapi/v2", APIKey: "cn-key"},
		{ID: "rh-ai", Scope: model.ChannelScopeSystem, Enabled: true, Name: "RunningHub AI", BaseURL: "https://www.runninghub.ai/openapi/v2", APIKey: "ai-key"},
		{ID: "rh-disabled", Scope: model.ChannelScopeSystem, Enabled: false, Name: "Disabled", BaseURL: "https://www.runninghub.cn/openapi/v2", APIKey: "disabled-key"},
	}
	for index := range channels {
		if err := db.Create(&channels[index]).Error; err != nil {
			t.Fatal(err)
		}
	}
	models := []model.ChannelModel{
		{ID: "cn-subtitle", ChannelID: "rh-cn", ModelKey: "subtitle", ProviderModelKey: generation.RunningHubSubtitleEraseEndpoint, DisplayName: "Subtitle Erase", Capability: "video", Protocol: model.ChannelInterfaceRunningHubStandardVideo, Enabled: true},
		{ID: "cn-video", ChannelID: "rh-cn", ModelKey: "video-upscale", ProviderModelKey: generation.RunningHubVideoUpscaleEndpoint, DisplayName: "RH Upscale", Capability: "video", Protocol: model.ChannelInterfaceRunningHubStandardVideo, Enabled: true},
		{ID: "cn-legacy-video", ChannelID: "rh-cn", ModelKey: "rh-video-upscale", ProviderModelKey: generation.RunningHubLegacyVideoUpscaleEndpoint, DisplayName: "RH Video Upscaler", Capability: "video", Protocol: model.ChannelInterfaceRunningHubStandardVideo, Enabled: true},
		{ID: "cn-seedream-image", ChannelID: "rh-cn", ModelKey: "rh-seedream-v5.5-i2i", ProviderModelKey: generation.RunningHubSeedreamImageEnhanceEndpoint, DisplayName: "Seedream v5.5 细节重建", Capability: "image", Protocol: model.ChannelInterfaceRunningHubStandardImage, Enabled: true},
		{ID: "ai-image", ChannelID: "rh-ai", ModelKey: "image-upscale", ProviderModelKey: generation.RunningHubImageUpscaleEndpoint, DisplayName: "Topaz Standard", Capability: "image", Protocol: model.ChannelInterfaceRunningHubStandardImage, Enabled: true},
		{ID: "cn-wrong-site", ChannelID: "rh-cn", ModelKey: "wrong-site", ProviderModelKey: generation.RunningHubImageUpscaleEndpoint, DisplayName: "Wrong Site", Capability: "image", Protocol: model.ChannelInterfaceRunningHubStandardImage, Enabled: true},
		{ID: "cn-unrelated", ChannelID: "rh-cn", ModelKey: "ordinary-video", ProviderModelKey: "bytedance/seedance-2.5/text-to-video", DisplayName: "Ordinary video", Capability: "video", Protocol: model.ChannelInterfaceRunningHubStandardVideo, Enabled: true},
		{ID: "disabled-image", ChannelID: "rh-disabled", ModelKey: "disabled-image", ProviderModelKey: generation.RunningHubImageUpscaleEndpoint, DisplayName: "Disabled image", Capability: "image", Protocol: model.ChannelInterfaceRunningHubStandardImage, Enabled: true},
		{ID: "disabled-model", ChannelID: "rh-cn", ModelKey: "disabled-model", ProviderModelKey: generation.RunningHubVideoUpscaleEndpoint, DisplayName: "Disabled model", Capability: "video", Protocol: model.ChannelInterfaceRunningHubStandardVideo, Enabled: false},
	}
	for index := range models {
		if err := db.Create(&models[index]).Error; err != nil {
			t.Fatal(err)
		}
	}
	video := s.runningHubCanvasToolModels("video")
	if len(video) != 3 {
		t.Fatalf("video tool models = %#v", video)
	}
	endpoints := map[string]bool{}
	for _, item := range video {
		endpoints[item.Endpoint] = true
	}
	for _, endpoint := range []string{generation.RunningHubSubtitleEraseEndpoint, generation.RunningHubVideoUpscaleEndpoint, generation.RunningHubLegacyVideoUpscaleEndpoint} {
		if !endpoints[endpoint] {
			t.Fatalf("video tool models missing %s: %#v", endpoint, video)
		}
	}
	image := s.runningHubCanvasToolModels("image")
	if len(image) != 2 {
		t.Fatalf("image tool models = %#v", image)
	}
	imageModes := map[string]string{}
	for _, item := range image {
		imageModes[item.Endpoint] = item.Mode
	}
	if imageModes[generation.RunningHubImageUpscaleEndpoint] != "precision" || imageModes[generation.RunningHubSeedreamImageEnhanceEndpoint] != "generative" {
		t.Fatalf("image tool modes = %#v", image)
	}
	for _, item := range append(video, image...) {
		if strings.Contains(item.Label, "key") {
			t.Fatalf("public tool model leaked credential: %#v", item)
		}
	}
}

func TestRunningHubUpscaleTargetResolutionTracksSourceAndScale(t *testing.T) {
	for _, tc := range []struct {
		name   string
		width  int
		height int
		scale  int
		want   string
	}{
		{name: "sd to hd", width: 640, height: 360, scale: 2, want: "720p"},
		{name: "portrait hd", width: 720, height: 1280, scale: 2, want: "2k"},
		{name: "full hd", width: 1920, height: 1080, scale: 2, want: "4k"},
		{name: "unknown defaults", scale: 2, want: "1080p"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := runningHubUpscaleTargetResolution(&model.Resource{Width: tc.width, Height: tc.height}, tc.scale)
			if got != tc.want {
				t.Fatalf("target resolution = %s, want %s", got, tc.want)
			}
		})
	}
}

func TestRunningHubImageEnhanceSizeEnforcesRunningHubLimits(t *testing.T) {
	size, err := runningHubImageEnhanceSize(&model.Resource{Width: 960, Height: 540}, 2)
	if err != nil || size != "1920x1080" {
		t.Fatalf("enhance size=%q err=%v", size, err)
	}
	if _, err := runningHubImageEnhanceSize(&model.Resource{Width: 1920, Height: 1080}, 4); err == nil {
		t.Fatal("oversized detail reconstruction was accepted")
	}
}

func TestRunningHubCanvasToolConfigUsesServerChannelRecord(t *testing.T) {
	s, db := newChannelModelTestService(t)
	channel := model.ModelChannel{
		ID: "rh-cn", Scope: model.ChannelScopeSystem, Enabled: true, Name: "RunningHub CN",
		BaseURL: "https://www.runninghub.cn/openapi/v2", APIKey: "server-key",
	}
	if err := db.Create(&channel).Error; err != nil {
		t.Fatal(err)
	}
	profile := mustEncodeModelCapabilityConfig(t, DefaultModelCapabilityConfigForModel(
		string(model.ChannelInterfaceRunningHubStandardVideo), generation.RunningHubVideoUpscaleEndpoint,
	))
	channelModel := model.ChannelModel{
		ID: "video-upscale", ChannelID: channel.ID, ModelKey: "video-upscale",
		ProviderModelKey: generation.RunningHubVideoUpscaleEndpoint,
		DisplayName:      "RH Upscale", Capability: "video",
		Protocol:             model.ChannelInterfaceRunningHubStandardVideo,
		CapabilityConfigJSON: profile, Enabled: true,
	}
	if err := db.Create(&channelModel).Error; err != nil {
		t.Fatal(err)
	}
	config, resolved, err := s.resolveRunningHubCanvasToolConfig(channel.ID, channelModel.ModelKey, "video")
	if err != nil {
		t.Fatal(err)
	}
	if config.Model != generation.RunningHubVideoUpscaleEndpoint ||
		config.APIKey != "server-key" ||
		config.ChannelModelKey != channelModel.ModelKey ||
		resolved.ModelKey != channelModel.ModelKey {
		t.Fatalf("resolved RunningHub tool config=%+v model=%+v", config, resolved)
	}
	for _, tc := range []struct {
		channelID  string
		modelKey   string
		capability string
	}{
		{channel.ID, channelModel.ModelKey, "image"},
		{channel.ID, "missing", "video"},
	} {
		if _, _, err := s.resolveRunningHubCanvasToolConfig(tc.channelID, tc.modelKey, tc.capability); err == nil {
			t.Fatalf("invalid tool selection accepted: %+v", tc)
		}
	}
}

func TestRunningHubCanvasToolAdmissionRebuildsChannelIdentity(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	s.mode = serviceModeHosted
	channel := model.ModelChannel{
		ID: "rh-cn", Scope: model.ChannelScopeSystem, Enabled: true, Name: "RunningHub CN",
		BaseURL: "https://www.runninghub.cn/openapi/v2", APIKey: "trusted-server-key",
	}
	if err := db.Create(&channel).Error; err != nil {
		t.Fatal(err)
	}
	profile := mustEncodeModelCapabilityConfig(t, DefaultModelCapabilityConfigForModel(
		string(model.ChannelInterfaceRunningHubStandardVideo), generation.RunningHubVideoUpscaleEndpoint,
	))
	channelModel := model.ChannelModel{
		ID: "rh-video", ChannelID: channel.ID, ModelKey: "rh-video-upscale",
		ProviderModelKey: generation.RunningHubVideoUpscaleEndpoint,
		DisplayName:      "RH Upscale", Capability: "video",
		Protocol:             model.ChannelInterfaceRunningHubStandardVideo,
		CapabilityConfigJSON: profile, Enabled: true,
	}
	if err := db.Create(&channelModel).Error; err != nil {
		t.Fatal(err)
	}
	input := map[string]any{
		"mode":   "video",
		"prompt": "RunningHub AI 超分",
		"config": map[string]any{
			"channelId": channel.ID, "channelModelKey": channelModel.ModelKey,
			"model": channelModel.ModelKey, "providerModelKey": "forged/endpoint",
			"interfaceType": "openai-videos", "baseUrl": "https://attacker.invalid",
			"apiKey": "forged-key",
		},
		"upscale":         map[string]any{"factor": 2},
		"referenceVideos": []any{map[string]any{"storageKey": "resource:source"}},
	}
	selected, err := localtask.SelectCatalogTask("user", localtask.SelectRequest{
		Input: input, Model: channelModel.ModelKey, Type: "canvas_video",
	}, s.upscaleConfig, s.RequireWorkflowPluginForUser, func() (bool, error) { return false, nil }, s.taskSelectLookup())
	if err != nil {
		t.Fatal(err)
	}
	config := selected.Input["config"].(map[string]any)
	if config["interfaceType"] != string(model.ChannelInterfaceRunningHubStandardVideo) ||
		config["model"] != channelModel.ModelKey ||
		config["providerModelKey"] != generation.RunningHubVideoUpscaleEndpoint ||
		config["baseUrl"] != nil || config["apiKey"] != nil {
		t.Fatalf("system channel identity was not rebuilt: %#v", config)
	}
	var subtitleCapability ModelCapabilityConfig
	foundSubtitle := false
	for _, builtin := range platformchannels.Defaults() {
		for _, profile := range builtin.ModelProfiles {
			if profile.Model != "rh-subtitle-erase-standard" {
				continue
			}
			if err := json.Unmarshal(profile.CapabilityConfig, &subtitleCapability); err != nil {
				t.Fatal(err)
			}
			foundSubtitle = true
		}
	}
	if !foundSubtitle {
		t.Fatal("missing built-in subtitle capability")
	}
	subtitleProfile := mustEncodeModelCapabilityConfig(t, &subtitleCapability)
	subtitleModel := model.ChannelModel{
		ID: "rh-subtitle", ChannelID: channel.ID, ModelKey: "rh-subtitle-erase-standard",
		ProviderModelKey: generation.RunningHubSubtitleEraseEndpoint,
		DisplayName:      "Subtitle Erase", Capability: "video",
		Protocol:             model.ChannelInterfaceRunningHubStandardVideo,
		CapabilityConfigJSON: subtitleProfile, Enabled: true,
	}
	if err := db.Create(&subtitleModel).Error; err != nil {
		t.Fatal(err)
	}
	subtitleInput := map[string]any{
		"mode": "video", "prompt": "RunningHub 视频去字幕",
		"config": map[string]any{
			"channelId": channel.ID, "channelModelKey": subtitleModel.ModelKey,
			"model": subtitleModel.ModelKey, "providerModelKey": generation.RunningHubSubtitleEraseEndpoint,
		},
		"subtitleErase":   map[string]any{"eraseMethod": "auto", "subtitleModel": "standard"},
		"referenceVideos": []any{map[string]any{"storageKey": "resource:source"}},
	}
	if _, err := localtask.SelectCatalogTask("user", localtask.SelectRequest{
		Input: subtitleInput, Model: subtitleModel.ModelKey, Type: "canvas_video",
		Operation: runningHubToolSubtitleOperation,
	}, s.upscaleConfig, s.RequireWorkflowPluginForUser, func() (bool, error) { return false, nil }, s.taskSelectLookup()); err != nil {
		t.Fatalf("subtitle task operation was not mapped to its capability: %v", err)
	}
	forged := map[string]any{
		"mode": "video", "config": map[string]any{
			"channelId": channel.ID, "channelModelKey": channelModel.ModelKey,
			"model": channelModel.ModelKey, "providerModelKey": generation.RunningHubSubtitleEraseEndpoint,
			"interfaceType": string(model.ChannelInterfaceRunningHubStandardImage),
			"baseUrl":       "https://attacker.invalid", "apiKey": "forged-key",
		},
		"upscale": map[string]any{"factor": 2},
	}
	forgedSelection, err := localtask.SelectCatalogTask("user", localtask.SelectRequest{
		Input: forged, Model: channelModel.ModelKey, Type: "canvas_video",
	}, s.upscaleConfig, s.RequireWorkflowPluginForUser, func() (bool, error) { return false, nil }, s.taskSelectLookup())
	if err != nil {
		t.Fatalf("database-owned model was rejected because client forged endpoint or credentials: %v", err)
	}
	resolvedConfig := forgedSelection.Input["config"].(map[string]any)
	if resolvedConfig["providerModelKey"] != generation.RunningHubVideoUpscaleEndpoint ||
		resolvedConfig["interfaceType"] != string(model.ChannelInterfaceRunningHubStandardVideo) ||
		resolvedConfig["baseUrl"] != nil || resolvedConfig["apiKey"] != nil {
		t.Fatalf("client channel fields were not rebuilt from the system record: %#v", resolvedConfig)
	}
}

func TestRunningHubManagedToolBillingFactsUseOwnedResourceAndFrozenRequest(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	s.mode = serviceModeHosted
	channel := model.ModelChannel{
		ID: "rh-cn", Scope: model.ChannelScopeSystem, Enabled: true, Name: "RunningHub CN",
		BaseURL: "https://www.runninghub.cn/openapi/v2", APIKey: "server-key",
	}
	if err := db.Create(&channel).Error; err != nil {
		t.Fatal(err)
	}
	profile := mustEncodeModelCapabilityConfig(t, DefaultModelCapabilityConfigForModel(
		string(model.ChannelInterfaceRunningHubStandardVideo), generation.RunningHubSubtitleEraseEndpoint,
	))
	channelModel := model.ChannelModel{
		ID: "subtitle", ChannelID: channel.ID, ModelKey: "subtitle",
		ProviderModelKey: generation.RunningHubSubtitleEraseEndpoint,
		DisplayName:      "Subtitle Erase", Capability: "video",
		Protocol:             model.ChannelInterfaceRunningHubStandardVideo,
		CapabilityConfigJSON: profile, Enabled: true,
	}
	if err := db.Create(&channelModel).Error; err != nil {
		t.Fatal(err)
	}
	resource := model.Resource{
		ID: "source-video", UserID: "user", Kind: "video", Provider: "local",
		Status: model.ResourceStatusReady, MimeType: "video/mp4", Size: 2048,
		Width: 1920, Height: 1080, DurationMs: 15_250, ObjectKey: "users/user/source.mp4",
	}
	if err := db.Create(&resource).Error; err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(generation.Input{
		Mode: "video", Config: generation.Config{
			ChannelID: channel.ID, ChannelModelKey: channelModel.ModelKey,
			Model: channelModel.ModelKey, InterfaceType: string(channelModel.Protocol),
		},
		SubtitleErase:   &generation.SubtitleEraseOptions{EraseMethod: "auto", SubtitleModel: "standard"},
		ReferenceVideos: []generation.Media{{StorageKey: "resource:" + resource.ID, DurationMs: 999_999}},
	})
	if err != nil {
		t.Fatal(err)
	}
	facts, err := s.managedToolBillingFacts(context.Background(), &model.Task{
		ID: "task", UserID: "user", Type: "canvas_video",
		Operation: runningHubToolSubtitleOperation, InputJSON: string(raw),
	})
	if err != nil {
		t.Fatal(err)
	}
	if facts.ModelKey != generation.RunningHubSubtitleEraseEndpoint || facts.SourceDurationMs != resource.DurationMs {
		t.Fatalf("billing facts trusted the client or wrong endpoint: %+v", facts)
	}
	estimateInput, estimateResource, _, err := runningHubSubtitleInput(context.Background(), s, "user", generation.SubtitleEraseRequest{
		ResourceID: resource.ID, ChannelID: channel.ID, ChannelModelKey: channelModel.ModelKey,
		Provider: "runninghub", EraseMethod: "auto", SubtitleModel: "standard",
	})
	if err != nil {
		t.Fatal(err)
	}
	estimateFacts := runningHubManagedToolBillingFacts(runningHubToolSubtitleOperation, estimateInput.Config, estimateResource, 0, "")
	if estimateFacts.ModelKey != generation.RunningHubSubtitleEraseEndpoint || estimateFacts.SourceDurationMs != resource.DurationMs {
		t.Fatalf("estimate billing lost the provider endpoint: %+v", estimateFacts)
	}

	input := generation.Input{
		Mode: "video",
		Config: generation.Config{
			ChannelID: channel.ID, ChannelModelKey: channelModel.ModelKey,
			Model: generation.RunningHubSubtitleEraseEndpoint, InterfaceType: string(channelModel.Protocol),
		},
		SubtitleErase:   &generation.SubtitleEraseOptions{EraseMethod: "auto"},
		ReferenceVideos: []generation.Media{{StorageKey: "resource:foreign"}},
	}
	raw, _ = json.Marshal(input)
	if _, err := s.managedToolBillingFacts(context.Background(), &model.Task{
		ID: "foreign-task", UserID: "other-user", Operation: runningHubToolSubtitleOperation, InputJSON: string(raw),
	}); err == nil {
		t.Fatal("a foreign user's source resource was accepted for managed-tool billing")
	}
}

func TestRunningHubManagedToolQuoteIncludesVideoOutputGeometry(t *testing.T) {
	resource := &model.Resource{Width: 1920, Height: 1080, DurationMs: 15_250}
	quote := &billing.BillingQuote{
		Points: 98, EstimatedCostCNY: 4.90,
		Breakdown: map[string]any{"pointValueYuan": 0.05},
	}
	response := managedToolQuoteResponse(quote, resource, "video", 2)
	output, ok := response["output"].(map[string]any)
	if !ok || output["width"] != 3840 || output["height"] != 2160 || output["durationMs"] != int64(15_250) {
		t.Fatalf("video quote output = %#v", response["output"])
	}
	if response["targetResolution"] != "4k" {
		t.Fatalf("target resolution = %#v", response["targetResolution"])
	}
	if response["billingSummary"] != "预计先扣 98 积分" {
		t.Fatalf("billing summary must use points: %#v", response["billingSummary"])
	}
	if response["points"] != 98 || response["reservation"] != 4.9 || response["billingMode"] != "runninghub_managed_tool" {
		t.Fatalf("video quote billing contract = %#v", response)
	}
}

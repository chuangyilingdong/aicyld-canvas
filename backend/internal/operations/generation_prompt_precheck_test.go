package operations

import (
	"encoding/json"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/modelcatalog"
)

func hasPromptWarning(warnings []PromptPrecheckWarning, code string) bool {
	for _, warning := range warnings {
		if warning.Code == code {
			return true
		}
	}
	return false
}

func promptPrecheckCatalog() *modelcatalog.CatalogResponse {
	response := modelcatalog.NewCatalogResponse(modelcatalog.CatalogSourceSystem, nil, []modelcatalog.PublicChannelCatalog{
		{
			ID: "custom",
			Models: []modelcatalog.PublicChannelModel{
				{
					ID: "seedance-2.0-fast", ModelKey: "seedance-2.0-fast", Capability: "video",
					CapabilityConfig: map[string]any{"video": map[string]any{
						"duration":   map[string]any{"selection": "range", "min": 4, "max": 10, "default": 6},
						"references": map[string]any{"maxImages": 2, "maxVideos": 1, "maxAudios": 1},
					}},
				},
				{
					ID: "image-model", ModelKey: "image-model", Capability: "image",
					CapabilityConfig: map[string]any{"image": map[string]any{
						"references": map[string]any{"maxImages": 1},
					}},
				},
			},
		},
	})
	return &response
}

func TestPromptPrecheckSeedanceRulesAreAdvisoryAndActionable(t *testing.T) {
	warnings := evaluateGenerationPromptWarnings(promptPrecheckInput{
		NodeID:   "v1",
		Kind:     "video",
		ModelKey: "custom::seedance-2.0-fast",
		Prompt:   "0-3s 沈清轻呼半口气看向老牌匾“永安当铺”。3-6s 窗外雷光一闪。",
		Parameters: map[string]string{
			"seconds":       "6",
			"generateAudio": "true",
		},
	}, map[string]map[string]any{}, nil)
	for _, code := range []string{"seedance20_timestamp_unstable", "seedance20_literal_breath_risk", "seedance20_plaque_direction_missing"} {
		if !hasPromptWarning(warnings, code) {
			t.Fatalf("missing %s in %+v", code, warnings)
		}
	}
	clean := evaluateGenerationPromptWarnings(promptPrecheckInput{
		NodeID:   "v1",
		Kind:     "video",
		ModelKey: "custom::seedance-2.0-fast",
		Prompt:   "镜头1：沈清肩线微沉后抬眼，牌匾从左到右横排书写“永安当铺”，窗面掠过淡冷反光。无背景音乐。",
		Parameters: map[string]string{
			"seconds":       "6",
			"generateAudio": "true",
		},
	}, map[string]map[string]any{}, nil)
	if len(clean) != 0 {
		t.Fatalf("compliant prompt should not warn: %+v", clean)
	}
}

func TestPromptPrecheckUsesCatalogReferenceLimitAndDuration(t *testing.T) {
	owned := map[string]map[string]any{
		"img-1": {"id": "img-1", "type": "image"},
		"img-2": {"id": "img-2", "type": "image"},
		"img-3": {"id": "img-3", "type": "image"},
		"vid-1": {"id": "vid-1", "type": "video"},
		"vid-2": {"id": "vid-2", "type": "video"},
	}
	warnings := evaluateGenerationPromptWarnings(promptPrecheckInput{
		NodeID:           "v1",
		Kind:             "video",
		ModelKey:         "custom::seedance-2.0-fast",
		Prompt:           "镜头1：人物走入雨幕。",
		Parameters:       map[string]string{"seconds": "12", "generateAudio": "false"},
		ReferenceNodeIDs: []string{"img-1", "img-2", "img-3", "vid-1", "vid-2"},
	}, owned, promptPrecheckCatalog())
	for _, code := range []string{"video_duration_exceeded", "video_ref_images_exceeded", "video_ref_videos_exceeded"} {
		if !hasPromptWarning(warnings, code) {
			t.Fatalf("missing %s in %+v", code, warnings)
		}
	}
}

func TestGenerationQuotePromptWarningsUseExplicitQuoteReferenceCounts(t *testing.T) {
	warnings := EvaluateGenerationQuotePromptWarnings(GenerationQuotePromptPrecheckInput{
		NodeID:          "manual-node",
		Kind:            "video",
		ModelKey:        "custom::seedance-2.0-fast",
		Prompt:          "0-3s 人物走入雨幕。",
		Parameters:      map[string]string{"seconds": "12", "generateAudio": "false"},
		ReferenceImages: 3,
		ReferenceVideos: 2,
		ProductionPolicy: &model.ProjectProductionPolicy{
			PrimaryVideoModel: "custom::seedance-2.0-mini",
		},
	}, promptPrecheckCatalog())
	for _, code := range []string{"video_duration_exceeded", "video_ref_images_exceeded", "video_ref_videos_exceeded", "bible_video_model_drift"} {
		if !hasPromptWarning(warnings, code) {
			t.Fatalf("missing %s in %+v", code, warnings)
		}
	}
	if warnings[0].NodeID != "manual-node" {
		t.Fatalf("quote warning must retain the source node id: %+v", warnings[0])
	}
}

func TestPromptPrecheckProjectProductionPolicyDriftAndFirstHandAnchors(t *testing.T) {
	policy := &model.ProjectProductionPolicy{
		PrimaryVideoModel:    "primary::seedance-2.0-fast",
		DraftVideoModel:      "draft::seedance-2.0-mini",
		FirstHandAnchorsOnly: true,
	}
	draftWarnings := evaluateGenerationPromptWarnings(promptPrecheckInput{
		NodeID:           "v-draft",
		Kind:             "video",
		ModelKey:         "another-channel::seedance-2.0-mini",
		Prompt:           "镜头1：推近。",
		Parameters:       map[string]string{"seconds": "6", "generateAudio": "true"},
		ProductionPolicy: policy,
	}, nil, nil)
	if hasPromptWarning(draftWarnings, "bible_video_model_drift") {
		t.Fatalf("locked draft model must not trigger drift warning: %+v", draftWarnings)
	}

	drift := evaluateGenerationPromptWarnings(promptPrecheckInput{
		NodeID:           "v-drift",
		Kind:             "video",
		ModelKey:         "another-channel::kling-video-v3",
		Prompt:           "中近景推进，无背景音乐。",
		Parameters:       map[string]string{"seconds": "6", "generateAudio": "true"},
		ProductionPolicy: policy,
	}, nil, nil)
	if !hasPromptWarning(drift, "bible_video_model_drift") {
		t.Fatalf("expected bible_video_model_drift, got %+v", drift)
	}

	owned := map[string]map[string]any{
		"previous-video": {"id": "previous-video", "type": "video"},
		"derived-frame": {
			"id": "derived-frame", "type": "image",
			"metadata": map[string]any{"derivedKind": "video_frame", "derivedFromNodeId": "previous-video"},
		},
	}
	chained := evaluateGenerationPromptWarnings(promptPrecheckInput{
		NodeID:           "next-image",
		Kind:             "image",
		ModelKey:         "image-model",
		Prompt:           "延续画面",
		ReferenceNodeIDs: []string{"derived-frame"},
		ProductionPolicy: policy,
	}, owned, nil)
	if !hasPromptWarning(chained, "bible_chained_video_ref") {
		t.Fatalf("expected bible_chained_video_ref, got %+v", chained)
	}
}

func TestCanvasNodeConfigureReturnsPromptWarningsBeforePropose(t *testing.T) {
	probe := &configureCatalogProbe{
		configureProbe: &configureProbe{proposeProbe: proposeProbe{doc: proposeCanvas(t, []map[string]any{{
			"id": "n", "type": "video", "title": "镜1",
			"metadata": map[string]any{"model": "custom::seedance-2.0-fast", "prompt": "old", "seconds": "6", "generateAudio": "true"},
		}})}},
		catalog: promptPrecheckCatalog(),
	}
	probe.resolve = func(string, string) (AssistantGenerationModel, error) {
		return AssistantGenerationModel{Display: "Seedance 2.0 Fast", ModelKey: "custom::seedance-2.0-fast", Revision: 1}, nil
	}
	raw, _ := json.Marshal(map[string]any{
		"canvasId": "c1", "nodeId": "n", "kind": "video", "expectedRevision": 4,
		"patch": map[string]any{"prompt": "0-3s 沈清轻呼半口气看向牌匾“永安当铺”。3-6s 抬眼。"},
	})
	result, err := opCanvasNodeConfigure(&Context{UserID: "owner", Domain: probe}, raw)
	if err != nil {
		t.Fatal(err)
	}
	warnings, ok := result.(map[string]any)["promptWarnings"].([]PromptPrecheckWarning)
	if !ok || !hasPromptWarning(warnings, "seedance20_timestamp_unstable") || !hasPromptWarning(warnings, "seedance20_plaque_direction_missing") {
		t.Fatalf("configure must return promptWarnings before paid proposal: %#v", result)
	}
}

func TestGenerationProposeReturnsPromptWarningsWithoutBlocking(t *testing.T) {
	probe := &configureCatalogProbe{
		configureProbe: &configureProbe{proposeProbe: proposeProbe{doc: proposeCanvas(t, []map[string]any{{
			"id": "n", "type": "video", "title": "镜1",
			"metadata": map[string]any{
				"model": "custom::seedance-2.0-fast", "composerContent": "0-3s 沈清轻呼半口气看向牌匾“永安当铺”。3-6s 抬眼。",
				"seconds": "6", "generateAudio": "true",
			},
		}})}},
		catalog: promptPrecheckCatalog(),
	}
	probe.resolve = func(string, string) (AssistantGenerationModel, error) {
		return AssistantGenerationModel{Display: "Seedance 2.0 Fast", ModelKey: "custom::seedance-2.0-fast", Revision: 1}, nil
	}
	result, err := opCanvasGenerationPropose(&Context{UserID: "owner", Domain: probe}, json.RawMessage(`{"canvasId":"c1","nodeIds":["n"],"kind":"video"}`))
	if err != nil {
		t.Fatalf("advisory warnings must not block proposal: %v", err)
	}
	payload := result.(map[string]any)
	warnings, ok := payload["promptWarnings"].([]PromptPrecheckWarning)
	if !ok || !hasPromptWarning(warnings, "seedance20_timestamp_unstable") {
		t.Fatalf("proposal must expose promptWarnings: %#v", payload)
	}
	targets := payload["targets"].([]map[string]any)
	if targetWarnings, ok := targets[0]["promptWarnings"].([]PromptPrecheckWarning); !ok || len(targetWarnings) == 0 {
		t.Fatalf("target must expose its own promptWarnings: %#v", targets[0])
	}
}

package platformchannels

import (
	"encoding/json"
	"testing"
)

func TestRepairNormalizesLegacyImageSizeParameter(t *testing.T) {
	repaired := repairKnownCapability(ModelProfile{
		Model:            "rh-gpt-image-2.5-sunburst-i2i",
		Capability:       "image",
		Protocol:         "runninghub-standard-image",
		ProviderModelKey: "rhart-image-g-2.5-official-token/sunburst/edit",
		CapabilityConfig: json.RawMessage(`{"version":1,"image":{"size":{"parameter":"aspectRatio","values":["16:9"],"default":"16:9","allowCustom":false}}}`),
	})
	var root map[string]any
	if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
		t.Fatal(err)
	}
	size := objectValue(objectValue(root["image"])["size"])
	if size["parameter"] != "aspect_ratio" {
		t.Fatalf("size parameter = %#v", size["parameter"])
	}
}

func TestRepairGPTImage26FamilyAndPresetSizes(t *testing.T) {
	repaired := repairKnownProfile(ModelProfile{
		Model:            "rh-gpt-image-2.6-sunburst-i2i",
		Family:           "Lib Image 2.6 Pro · Sunburst",
		Capability:       "image",
		Protocol:         "runninghub-standard-image",
		ProviderModelKey: "rhart-image-g-2.6-official-token/sunburst/edit",
		CapabilityConfig: json.RawMessage(`{"version":1,"image":{"size":{"parameter":"size","values":["auto","1024x1024"],"default":"1024x1024","allowCustom":false}}}`),
	})
	if repaired.Family != "GPT Image 2.6 高质量" {
		t.Fatalf("family = %q", repaired.Family)
	}
	var root map[string]any
	if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
		t.Fatal(err)
	}
	size := objectValue(objectValue(root["image"])["size"])
	values := stringValues(size["values"])
	for _, expected := range []string{"auto", "1824x1024", "2304x1728", "2560x1440", "3840x2160", "2880x2880"} {
		if !containsString(values, expected) {
			t.Fatalf("GPT Image 2.6 size %q missing from %#v", expected, values)
		}
	}
	if size["default"] != "1024x1024" {
		t.Fatalf("GPT Image 2.6 default size was overwritten: %#v", size)
	}
	if size["allowCustom"] != true {
		t.Fatalf("GPT Image 2.6 custom size disabled: %#v", size)
	}
}

func TestRepairKnownCapabilityRestoresProtocolMediaRequirements(t *testing.T) {
	tests := []struct {
		name       string
		capability string
		endpoint   string
		config     string
		assert     func(*testing.T, map[string]any)
	}{
		{
			name:       "layer decomposition keeps its source image",
			capability: "image",
			endpoint:   "seedream-v5.5/layer-decomposition",
			config:     `{"version":1,"image":{"references":{"maxImages":0}}}`,
			assert: func(t *testing.T, root map[string]any) {
				image := objectValue(root["image"])
				references := objectValue(image["references"])
				if integerValue(references["maxImages"]) != 1 {
					t.Fatalf("maxImages = %v", references["maxImages"])
				}
				size := objectValue(image["size"])
				quality := objectValue(image["quality"])
				if size["parameter"] != "none" || quality["supported"] != true {
					t.Fatalf("layer size/quality = %#v / %#v", size, quality)
				}
				if got := stringValues(quality["values"]); len(got) != 4 || got[2] != "1.5k" {
					t.Fatalf("layer resolutions = %#v", got)
				}
			},
		},
		{
			name:       "nano banana 2.1 keeps provider resolution and thinking level",
			capability: "image",
			endpoint:   "rhart-image-n-nb21-official/text-to-image",
			config:     `{"version":1,"image":{"quality":{"supported":false,"values":[],"default":"auto"}}}`,
			assert: func(t *testing.T, root map[string]any) {
				image := objectValue(root["image"])
				quality := objectValue(image["quality"])
				if quality["supported"] != true || quality["default"] != "1k" {
					t.Fatalf("quality = %#v", quality)
				}
				if got := stringValues(quality["values"]); len(got) != 3 || got[2] != "4k" {
					t.Fatalf("resolutions = %#v", got)
				}
				advanced := objectValue(image["advanced"])
				options, _ := advanced["options"].([]any)
				if len(options) != 1 || objectValue(options[0])["key"] != "thinkingLevel" {
					t.Fatalf("advanced options = %#v", advanced["options"])
				}
			},
		},
		{
			name:       "gpt image 2.6 exposes documented advanced controls",
			capability: "image",
			endpoint:   "rhart-image-g-2.6-official-token/sunburst/text-to-image",
			config:     `{"version":1,"image":{"quality":{"supported":true,"values":["auto","low","medium","high"],"default":"auto"}}}`,
			assert: func(t *testing.T, root map[string]any) {
				advanced := objectValue(objectValue(root["image"])["advanced"])
				options, _ := advanced["options"].([]any)
				keys := make(map[string]bool)
				for _, option := range options {
					keys[objectValue(option)["key"].(string)] = true
				}
				for _, key := range []string{"complexity", "moderation", "svgModel", "svgReasoningEffort", "frameCount", "frameDurationMs", "outputCompression"} {
					if !keys[key] {
						t.Fatalf("missing advanced option %s in %#v", key, keys)
					}
				}
			},
		},
		{
			name:       "first last frame accepts two images",
			capability: "video",
			endpoint:   "bytedance/seedance-2.5-token/image-to-video",
			config:     `{"version":1,"video":{"references":{"minImages":1,"maxImages":1},"operations":["image_to_video","first_last_frame"],"defaultOperation":"image_to_video"}}`,
			assert: func(t *testing.T, root map[string]any) {
				references := objectValue(objectValue(root["video"])["references"])
				if integerValue(references["minImages"]) != 1 || integerValue(references["maxImages"]) != 2 {
					t.Fatalf("image range = %v-%v", references["minImages"], references["maxImages"])
				}
			},
		},
		{
			name:       "motion control accepts its source image",
			capability: "video",
			endpoint:   "kling-v3.0-pro/motion-control",
			config:     `{"version":1,"video":{"references":{"minImages":0,"maxImages":0,"maxVideos":1},"operations":["video_to_video"],"defaultOperation":"video_to_video"}}`,
			assert: func(t *testing.T, root map[string]any) {
				references := objectValue(objectValue(root["video"])["references"])
				if integerValue(references["minImages"]) != 1 || integerValue(references["maxImages"]) != 1 {
					t.Fatalf("image range = %v-%v", references["minImages"], references["maxImages"])
				}
			},
		},
		{
			name:       "avatar requires image and audio",
			capability: "video",
			endpoint:   "kling-v2-ai-avatar-standard/image-audio-to-video",
			config:     `{"version":1,"video":{"references":{"minImages":0,"maxImages":0,"maxAudios":1},"operations":["image_to_video","audio_to_video"],"defaultOperation":"image_to_video"}}`,
			assert: func(t *testing.T, root map[string]any) {
				video := objectValue(root["video"])
				references := objectValue(video["references"])
				operations := stringValues(video["operations"])
				if integerValue(references["minImages"]) != 1 || integerValue(references["maxImages"]) != 1 {
					t.Fatalf("image range = %v-%v", references["minImages"], references["maxImages"])
				}
				if len(operations) != 1 || operations[0] != "audio_to_video" || video["defaultOperation"] != "audio_to_video" {
					t.Fatalf("operations = %v default = %v", operations, video["defaultOperation"])
				}
			},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			repaired := repairKnownCapability(ModelProfile{
				Model:            "test-model",
				Capability:       test.capability,
				Protocol:         "runninghub-standard-" + test.capability,
				ProviderModelKey: test.endpoint,
				CapabilityConfig: json.RawMessage(test.config),
			})
			var root map[string]any
			if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
				t.Fatal(err)
			}
			test.assert(t, root)
		})
	}
}

func TestRepairSeedanceFlashDurationAllowsThirtySeconds(t *testing.T) {
	profiles := map[string]string{
		"rh-seedance-2.5-flash-multi": "bytedance/seedance-2.5-flash-token/multimodal-video",
		"rh-seedance-2.5-flash-t2v":   "bytedance/seedance-2.5-flash-token/text-to-video",
		"rh-seedance-2.5-flash-i2v":   "bytedance/seedance-2.5-flash-token/image-to-video",
	}
	containsInt := func(values []any, target int) bool {
		for _, value := range values {
			if integerValue(value) == target {
				return true
			}
		}
		return false
	}
	for model, endpoint := range profiles {
		var defaultProfile ModelProfile
		for _, channel := range Defaults() {
			for _, profile := range channel.ModelProfiles {
				if profile.Model == model {
					defaultProfile = profile
					break
				}
			}
			if defaultProfile.Model != "" {
				break
			}
		}
		if defaultProfile.Model == "" {
			t.Fatalf("missing default profile %s", model)
		}
		var defaultRoot map[string]any
		if err := json.Unmarshal(defaultProfile.CapabilityConfig, &defaultRoot); err != nil {
			t.Fatal(err)
		}
		defaultDuration := objectValue(objectValue(defaultRoot["video"])["duration"])
		defaultValues, _ := defaultDuration["values"].([]any)
		if defaultDuration["selection"] != "enum" || !containsInt(defaultValues, -1) || !containsInt(defaultValues, 30) {
			t.Fatalf("%s default duration = %#v", model, defaultDuration)
		}

		repaired := repairKnownProfile(ModelProfile{
			Model:            model,
			Capability:       "video",
			Protocol:         "runninghub-standard-video",
			ProviderModelKey: endpoint,
			CapabilityConfig: json.RawMessage(`{"version":1,"video":{"duration":{"selection":"enum","values":[4,5,6,7,8,9,10,11,12],"default":5}}}`),
		})
		var root map[string]any
		if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
			t.Fatal(err)
		}
		duration := objectValue(objectValue(root["video"])["duration"])
		values, _ := duration["values"].([]any)
		if duration["selection"] != "enum" || len(values) != 28 || !containsInt(values, -1) || !containsInt(values, 13) || !containsInt(values, 30) || integerValue(duration["default"]) != 5 {
			t.Fatalf("%s repaired duration = %#v", model, duration)
		}
	}

	custom := repairKnownProfile(ModelProfile{
		Model:            "rh-seedance-2.5-flash-multi",
		Capability:       "video",
		Protocol:         "runninghub-standard-video",
		ProviderModelKey: profiles["rh-seedance-2.5-flash-multi"],
		CapabilityConfig: json.RawMessage(`{"version":1,"video":{"duration":{"selection":"enum","values":[5,10],"default":5}}}`),
	})
	var customRoot map[string]any
	if err := json.Unmarshal(custom.CapabilityConfig, &customRoot); err != nil {
		t.Fatal(err)
	}
	customValues, _ := objectValue(objectValue(customRoot["video"])["duration"])["values"].([]any)
	if len(customValues) != 2 || containsInt(customValues, 30) {
		t.Fatalf("custom duration was overwritten: %#v", customValues)
	}
}

func TestRepairSeedanceFlashImageVideoOnlyAllowsAdaptiveRatio(t *testing.T) {
	repaired := repairKnownCapability(ModelProfile{
		Model:            "rh-seedance-2.5-flash-i2v",
		Capability:       "video",
		Protocol:         "runninghub-standard-video",
		ProviderModelKey: "bytedance/seedance-2.5-flash-token/image-to-video",
		CapabilityConfig: json.RawMessage(`{"version":1,"video":{"ratios":["adaptive","16:9","9:16"],"defaultRatio":"16:9"}}`),
	})
	var root map[string]any
	if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
		t.Fatal(err)
	}
	video := objectValue(root["video"])
	ratios := stringValues(video["ratios"])
	if len(ratios) != 1 || ratios[0] != "adaptive" || video["defaultRatio"] != "adaptive" {
		t.Fatalf("ratios = %v default = %v", ratios, video["defaultRatio"])
	}
}

func TestRepairHidesProviderUnavailableKlingTTS(t *testing.T) {
	repaired := repairKnownCapability(ModelProfile{
		Model:            "rh-kling-lipsync-tts",
		Capability:       "audio",
		Protocol:         "runninghub-standard-audio",
		ProviderModelKey: "kling-lip-sync/tts",
		CapabilityConfig: json.RawMessage(`{"version":1,"audio":{}}`),
	})
	if !repaired.Hidden {
		t.Fatal("Kling TTS must stay hidden while the provider returns error 1000")
	}
}

func TestRepairAdvertisesMurekaSongWithRequiredLyricsInput(t *testing.T) {
	repaired := repairKnownCapability(ModelProfile{
		Model:            "rh-mureka-v9-song",
		Capability:       "audio",
		Protocol:         "runninghub-standard-audio",
		ProviderModelKey: "mureka-ai/mureka-v9/generate-song",
		CapabilityConfig: json.RawMessage(`{"version":1,"audio":{}}`),
	})
	if repaired.Hidden {
		t.Fatal("Mureka Song must be visible after the lyrics input is available")
	}
}

func TestRepairMiniMaxImageUsesUpstreamSizeWhitelist(t *testing.T) {
	repaired := repairKnownCapability(ModelProfile{
		Model:            "rh-minimax-h3-image-edit",
		Capability:       "image",
		Protocol:         "runninghub-standard-image",
		ProviderModelKey: "minimax/h3-image/image-edit",
		CapabilityConfig: json.RawMessage(`{"version":1,"image":{"size":{"parameter":"size","values":["1024x1536","1152x2048"],"default":"1024x1536","allowCustom":true}}}`),
	})
	var root map[string]any
	if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
		t.Fatal(err)
	}
	size := objectValue(objectValue(root["image"])["size"])
	if size["allowCustom"] != false {
		t.Fatalf("MiniMax image custom size remained enabled: %#v", size)
	}
}

func TestRepairPreservesMagiReferenceMode(t *testing.T) {
	repaired := repairKnownProfile(ModelProfile{
		Model:            "rh-magi-2",
		Capability:       "video",
		Protocol:         "runninghub-standard-video",
		ProviderModelKey: "sand-ai/magi-2/text-to-video",
		Variants: []ModelVariant{
			{Selector: map[string]string{"operation": "text_to_video"}, ProviderModelKey: "sand-ai/magi-2/text-to-video"},
			{Selector: map[string]string{"operation": "reference_to_video"}, ProviderModelKey: "sand-ai/magi-2/reference-to-video"},
		},
		CapabilityConfig: json.RawMessage(`{"version":1,"video":{"operations":["text_to_video","reference_to_video"],"operationReferences":{"reference_to_video":{"maxImages":10}}}}`),
	})
	hasVariant := false
	for _, variant := range repaired.Variants {
		if variant.Selector["operation"] == "reference_to_video" {
			hasVariant = true
		}
	}
	if !hasVariant {
		t.Fatal("MAGI-2 reference variant was removed")
	}
	var root map[string]any
	if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
		t.Fatal(err)
	}
	video := objectValue(root["video"])
	hasOperation := false
	for _, operation := range stringValues(video["operations"]) {
		if operation == "reference_to_video" {
			hasOperation = true
		}
	}
	if !hasOperation {
		t.Fatal("MAGI-2 reference operation was removed")
	}
	if _, exists := objectValue(video["operationReferences"])["reference_to_video"]; !exists {
		t.Fatal("MAGI-2 reference limits were removed")
	}
}

func TestRepairWanEditRequiresTenSecondSourceAndOutput(t *testing.T) {
	repaired := repairKnownProfile(ModelProfile{
		Model:            "rh-wan-2.7-edit",
		Capability:       "video",
		Protocol:         "runninghub-standard-video",
		ProviderModelKey: "alibaba/wan-2.7/video-edit",
		CapabilityConfig: json.RawMessage(`{"version":1,"video":{"references":{"minVideoDurationSeconds":2,"maxVideoDurationSeconds":10},"duration":{"selection":"range","min":2,"max":10,"step":1,"default":5}}}`),
	})
	var root map[string]any
	if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
		t.Fatal(err)
	}
	video := objectValue(root["video"])
	references := objectValue(video["references"])
	duration := objectValue(video["duration"])
	if integerValue(references["minVideoDurationSeconds"]) != 10 || integerValue(duration["min"]) != 10 || integerValue(duration["max"]) != 10 || integerValue(duration["default"]) != 10 {
		t.Fatalf("wan edit repaired contract = %#v", video)
	}
}

func TestRepairSeedanceMultiAllowsFourSecondSourceAndImageTarget(t *testing.T) {
	repaired := repairKnownProfile(ModelProfile{
		Model:            "rh-seedance-2.5-multi",
		Capability:       "video",
		Protocol:         "runninghub-standard-video",
		ProviderModelKey: "bytedance/seedance-2.5-token/multimodal-video",
		CapabilityConfig: json.RawMessage(`{"version":1,"video":{"references":{"minVideoDurationSeconds":10},"operations":["reference_to_video"],"operationReferences":{"inpaint":{"maxImages":0,"maxVideos":1}}}}`),
	})
	var root map[string]any
	if err := json.Unmarshal(repaired.CapabilityConfig, &root); err != nil {
		t.Fatal(err)
	}
	video := objectValue(root["video"])
	references := objectValue(video["references"])
	if integerValue(references["minVideoDurationSeconds"]) != 4 {
		t.Fatalf("minimum source video duration = %v", references["minVideoDurationSeconds"])
	}
	inpaint := objectValue(objectValue(video["operationReferences"])["inpaint"])
	if integerValue(inpaint["maxImages"]) != 1 || integerValue(inpaint["maxVideos"]) != 1 {
		t.Fatalf("inpaint references = %#v", inpaint)
	}
}

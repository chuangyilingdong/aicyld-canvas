package platformchannels

import (
	"encoding/json"
	"os"
	"runtime"
	"strings"
	"testing"
)

func TestConfiguredRequiresAnOperatorWrittenDocument(t *testing.T) {
	store, err := New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if store.Configured() {
		t.Fatal("missing platform document must not be treated as configured")
	}
	if _, err := store.Save([]Channel{{
		ID: "example", Name: "Example", BaseURL: "https://example.test", APIKey: "secret",
		APIFormat: "openai", Enabled: true,
		ModelProfiles: []ModelProfile{{Model: "text-model", Capability: "text", Protocol: "chat-completion"}},
	}}); err != nil {
		t.Fatal(err)
	}
	if !store.Configured() {
		t.Fatal("saved platform document was not detected")
	}
	info, err := os.Stat(store.path)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("platform document mode = %o, want 600", info.Mode().Perm())
	}
}

func TestDefaultsIncludeRunningHubGPTImageProfile(t *testing.T) {
	var found *ModelProfile
	foundChannel := ""
	for _, channel := range Defaults() {
		for index := range channel.ModelProfiles {
			if channel.ModelProfiles[index].Model == "rh-gpt-image-2.6-sunburst-i2i" {
				found = &channel.ModelProfiles[index]
				foundChannel = channel.ID
				break
			}
		}
	}
	if found == nil || foundChannel != "aicyld-runninghub-ai-media" || found.Protocol != "runninghub-standard-image" || found.Capability != "image" {
		t.Fatalf("RunningHub GPT image profile = %#v", found)
	}
	var config struct {
		Image struct {
			Quality struct {
				Values  []string `json:"values"`
				Default string   `json:"default"`
			} `json:"quality"`
			References struct {
				MaxImages     int  `json:"maxImages"`
				MaskSupported bool `json:"maskSupported"`
			} `json:"references"`
		} `json:"image"`
	}
	if err := json.Unmarshal(found.CapabilityConfig, &config); err != nil {
		t.Fatal(err)
	}
	if config.Image.References.MaxImages != 16 || !config.Image.References.MaskSupported || config.Image.Quality.Default != "auto" {
		t.Fatalf("RunningHub GPT image capability = %#v", config.Image)
	}
}

func TestDefaultsIncludeSeedream55AndYouchuanProfiles(t *testing.T) {
	want := map[string]struct {
		family      string
		providerKey string
		maxImages   int
		baseURL     string
	}{
		"rh-seedream-v5.5-t2i":         {family: "Seedream 5.5", providerKey: "seedream-v5.5/text-to-image", maxImages: 0, baseURL: "https://www.runninghub.cn"},
		"rh-seedream-v5.5-i2i":         {family: "Seedream 5.5", providerKey: "seedream-v5.5/image-to-image", maxImages: 10, baseURL: "https://www.runninghub.cn"},
		"rh-midjourney-v8.1-t2i":       {family: "悠船 V8.1", providerKey: "youchuan/text-to-image-v81", maxImages: 2, baseURL: "https://www.runninghub.ai"},
		"rh-midjourney-v8.2-fast-t2i":  {family: "悠船 V8.2", providerKey: "youchuan/text-to-image-v8.2-fast", maxImages: 2, baseURL: "https://www.runninghub.ai"},
		"rh-midjourney-v8.2-turbo-t2i": {family: "悠船 V8.2", providerKey: "youchuan/text-to-image-v8.2-turbo", maxImages: 2, baseURL: "https://www.runninghub.ai"},
	}
	for _, channel := range Defaults() {
		for _, profile := range channel.ModelProfiles {
			expected, ok := want[profile.Model]
			if !ok {
				continue
			}
			if profile.Family != expected.family || profile.ProviderModelKey != expected.providerKey || channel.BaseURL != expected.baseURL {
				t.Fatalf("%s profile = %#v", profile.Model, profile)
			}
			var capability struct {
				Image struct {
					References struct {
						MaxImages int `json:"maxImages"`
					} `json:"references"`
				} `json:"image"`
			}
			if err := json.Unmarshal(profile.CapabilityConfig, &capability); err != nil {
				t.Fatal(err)
			}
			if capability.Image.References.MaxImages != expected.maxImages {
				t.Fatalf("%s maxImages = %d", profile.Model, capability.Image.References.MaxImages)
			}
			delete(want, profile.Model)
		}
	}
	if len(want) != 0 {
		t.Fatalf("missing default profiles: %#v", want)
	}
}

func TestDefaultsIncludeVerifiedMultimodalReviewProfile(t *testing.T) {
	for _, channel := range Defaults() {
		for _, profile := range channel.ModelProfiles {
			if profile.Model == "openai/gpt-6.2-sol-saver" {
				if profile.Capability != "text" || profile.Protocol != "chat-completion" {
					t.Fatalf("RunningHub review profile = %#v", profile)
				}
				return
			}
		}
	}
	t.Fatal("default platform profiles are missing openai/gpt-6.2-sol-saver")
}

func TestDefaultsIncludeMagi2VideoVariantsAndPromptRules(t *testing.T) {
	for _, channel := range Defaults() {
		for _, profile := range channel.ModelProfiles {
			if profile.Model != "rh-magi-2" {
				continue
			}
			if profile.Capability != "video" || profile.Protocol != "runninghub-standard-video" {
				t.Fatalf("MAGI-2 profile = %#v", profile)
			}
			want := map[string]string{
				"text_to_video":      "sand-ai/magi-2/text-to-video",
				"image_to_video":     "sand-ai/magi-2/image-to-video",
				"first_last_frame":   "sand-ai/magi-2/image-to-video",
				"reference_to_video": "sand-ai/magi-2/reference-to-video",
			}
			for _, variant := range profile.Variants {
				operation := variant.Selector["operation"]
				if want[operation] != variant.ProviderModelKey {
					t.Fatalf("MAGI-2 variant %s = %q", operation, variant.ProviderModelKey)
				}
				delete(want, operation)
			}
			if len(want) != 0 {
				t.Fatalf("missing MAGI-2 variants: %#v", want)
			}
			var config struct {
				Video struct {
					OptionalPromptOperations []string `json:"optionalPromptOperations"`
					Duration                 struct {
						Min int `json:"min"`
						Max int `json:"max"`
					} `json:"duration"`
					OperationReferences map[string]struct {
						MaxImages int `json:"maxImages"`
					} `json:"operationReferences"`
				} `json:"video"`
			}
			if err := json.Unmarshal(profile.CapabilityConfig, &config); err != nil {
				t.Fatal(err)
			}
			if !equalStrings(config.Video.OptionalPromptOperations, []string{"image_to_video", "first_last_frame"}) {
				t.Fatalf("MAGI-2 optional prompt operations = %#v", config.Video.OptionalPromptOperations)
			}
			if config.Video.Duration.Min != 4 || config.Video.Duration.Max != 30 ||
				config.Video.OperationReferences["image_to_video"].MaxImages != 2 ||
				config.Video.OperationReferences["first_last_frame"].MaxImages != 2 {
				t.Fatalf("MAGI-2 video config = %#v", config.Video)
			}
			return
		}
	}
	t.Fatal("default platform profiles are missing rh-magi-2")
}

func TestDefaultsUseMiniMaxImageSizeWhitelist(t *testing.T) {
	for _, modelName := range []string{"rh-minimax-h3-image-t2i", "rh-minimax-h3-image-edit"} {
		var found *ModelProfile
		for _, channel := range Defaults() {
			for index := range channel.ModelProfiles {
				if channel.ModelProfiles[index].Model == modelName {
					found = &channel.ModelProfiles[index]
					break
				}
			}
		}
		if found == nil {
			t.Fatalf("missing %s", modelName)
		}
		var config struct {
			Image struct {
				Size struct {
					Values      []string `json:"values"`
					AllowCustom bool     `json:"allowCustom"`
				} `json:"size"`
			} `json:"image"`
		}
		if err := json.Unmarshal(found.CapabilityConfig, &config); err != nil {
			t.Fatal(err)
		}
		if config.Image.Size.AllowCustom || !equalStrings(config.Image.Size.Values, []string{"auto", "1024x1024", "1536x1024", "1024x1536", "2048x2048", "2048x1152", "1152x2048"}) {
			t.Fatalf("%s size capability = %#v", modelName, config.Image.Size)
		}
	}
}

func TestDefaultsIncludeGPTImage26Capabilities(t *testing.T) {
	var found *ModelProfile
	for _, channel := range Defaults() {
		for index := range channel.ModelProfiles {
			if channel.ModelProfiles[index].Model == "rh-gpt-image-2.6-sunburst-i2i" {
				found = &channel.ModelProfiles[index]
				break
			}
		}
	}
	if found == nil || found.Capability != "image" || found.Protocol != "runninghub-standard-image" {
		t.Fatalf("GPT Image 2.6 profile = %#v", found)
	}
	var config struct {
		Image struct {
			References struct {
				PromptMaxChars int `json:"promptMaxChars"`
				MaxImages      int `json:"maxImages"`
			} `json:"references"`
			Quality struct {
				Values  []string `json:"values"`
				Default string   `json:"default"`
			} `json:"quality"`
			MaxOutputs int `json:"maxOutputs"`
		} `json:"image"`
	}
	if err := json.Unmarshal(found.CapabilityConfig, &config); err != nil {
		t.Fatal(err)
	}
	if config.Image.References.PromptMaxChars != 32000 || config.Image.References.MaxImages != 16 || config.Image.Quality.Default != "auto" {
		t.Fatalf("GPT Image 2.6 capability = %#v", config.Image)
	}
}

func TestPersistedRunningHubChannelReceivesNewBuiltinProfiles(t *testing.T) {
	channels := []Channel{
		{
			ID: "aicyld-runninghub", Name: "RunningHub 标准模型", BaseURL: "https://www.runninghub.cn",
			Models: []string{"rh-seedance-2.5-multi", "rh-gpt-image-2.6-sunburst-t2i", "operator-custom-image"},
			ModelProfiles: []ModelProfile{
				{
					Model: "rh-seedance-2.5-multi", Capability: "video", Protocol: "runninghub-standard-video",
					ProviderModelKey: "bytedance/seedance-2.5-token/multimodal-video",
				},
				{
					Model: "rh-gpt-image-2.6-sunburst-t2i", Capability: "image", Protocol: "runninghub-standard-image",
					ProviderModelKey: "rhart-image-g-2.6-official-token/sunburst/text-to-image",
				},
				{
					Model: "operator-custom-image", Capability: "image", Protocol: "runninghub-standard-image",
					ProviderModelKey: "operator/custom-image",
				},
			},
		},
		{
			ID: "aicyld-runninghub-ai-media", Name: "RunningHub 标准模型 · 全球站", BaseURL: "https://www.runninghub.ai",
			Models: []string{"rh-midjourney-v8.1-t2i"},
			ModelProfiles: []ModelProfile{{
				Model: "rh-midjourney-v8.1-t2i", Capability: "image", Protocol: "runninghub-standard-image",
				ProviderModelKey: "youchuan/text-to-image-v81",
			}},
		},
	}
	merged := mergeMissingBuiltinProfiles(channels)
	models := make(map[string]bool)
	for _, profile := range merged[0].ModelProfiles {
		models[profile.Model] = true
	}
	if models["rh-gpt-image-2.6-sunburst-t2i"] {
		t.Fatal("moved GPT image profile stayed on the China endpoint")
	}
	if !models["operator-custom-image"] {
		t.Fatal("operator custom profile was removed during built-in placement reconciliation")
	}
	for _, model := range []string{"rh-wan-2.7-edit", "rh-wan-2.7-extend", "rh-subtitle-erase-standard", "rh-subtitle-erase-pro"} {
		if !models[model] {
			t.Fatalf("missing upgraded builtin profile %s", model)
		}
	}
	globalModels := make(map[string]bool)
	for _, profile := range merged[1].ModelProfiles {
		globalModels[profile.Model] = true
	}
	if !globalModels["rh-gpt-image-2.6-sunburst-t2i"] {
		t.Fatal("moved GPT image profile is missing from the global endpoint")
	}
}

func TestPersistedBuiltinProfileCapabilityIsRepairedFromShippedDefaults(t *testing.T) {
	channels := []Channel{{
		ID: "aicyld-runninghub", Name: "RunningHub 标准模型", BaseURL: "https://www.runninghub.cn",
		Models: []string{"rh-doubao-seed-audio-1.5-generation", "rh-doubao-seed-audio-1.5-separation", "rh-doubao-seed-audio-1.5-voice-over", "operator-custom-audio"},
		ModelProfiles: []ModelProfile{
			{Model: "rh-doubao-seed-audio-1.5-generation", Capability: "audio", Protocol: "runninghub-standard-audio", ProviderModelKey: "bytedance/doubao-seed-audio-1.5/audio-generation"},
			{Model: "rh-doubao-seed-audio-1.5-separation", Capability: "audio", Protocol: "runninghub-standard-audio", ProviderModelKey: "bytedance/doubao-seed-audio-1.5/audio-separation"},
			{Model: "rh-doubao-seed-audio-1.5-voice-over", Capability: "video", Protocol: "runninghub-standard-video", ProviderModelKey: "bytedance/doubao-seed-audio-1.5/video-voice-over"},
			{Model: "operator-custom-audio", Capability: "audio", Protocol: "runninghub-standard-audio", ProviderModelKey: "operator/custom-audio"},
		},
	}}
	merged := mergeMissingBuiltinProfiles(channels)
	byModel := make(map[string]ModelProfile)
	for _, profile := range merged[0].ModelProfiles {
		byModel[profile.Model] = profile
	}
	for _, model := range []string{"rh-doubao-seed-audio-1.5-generation", "rh-doubao-seed-audio-1.5-separation", "rh-doubao-seed-audio-1.5-voice-over"} {
		profile := byModel[model]
		if profile.Capability != "audio" || profile.Protocol != "runninghub-standard-audio" {
			t.Fatalf("builtin %s was not repaired: %+v", model, profile)
		}
		if len(profile.CapabilityConfig) == 0 {
			t.Fatalf("builtin %s lost its capability config", model)
		}
	}
	if byModel["operator-custom-audio"].ProviderModelKey != "operator/custom-audio" {
		t.Fatal("operator profile was overwritten")
	}
}

func TestPublicChannelsExposeDedicatedRunningHubMediaTools(t *testing.T) {
	channels := PublicChannels(Defaults())
	var runningHub map[string]any
	for _, channel := range channels {
		if channel["id"] == "aicyld-runninghub" {
			runningHub = channel
			break
		}
	}
	if runningHub == nil {
		t.Fatal("RunningHub public channel is missing")
	}
	profiles, _ := runningHub["modelProfiles"].([]any)
	want := map[string]struct {
		kind      string
		operation string
	}{
		"rh-doubao-seed-audio-1.5-separation": {kind: "audio", operation: "stem_separation"},
		"rh-doubao-seed-audio-1.5-voice-over": {kind: "audio", operation: "video_dubbing"},
		"rh-doubao-seed-audio-1.5-dubbing":    {kind: "video", operation: "video_translation"},
	}
	seen := make(map[string]bool, len(want))
	for _, raw := range profiles {
		profile, _ := raw.(map[string]any)
		model, _ := profile["model"].(string)
		expected, ok := want[model]
		if !ok {
			continue
		}
		capabilities, _ := profile["mediaCapabilities"].(map[string]any)
		capability, _ := capabilities[expected.kind].(map[string]any)
		operations, _ := capability["operations"].([]any)
		if len(operations) != 1 || operations[0] != expected.operation {
			t.Fatalf("%s public media capability = %#v", model, capability)
		}
		if version, _ := profile["mediaCapabilitiesVersion"].(string); version == "" {
			t.Fatalf("%s public media capability version is missing", model)
		}
		if _, leaked := profile["providerModelKey"]; leaked {
			t.Fatalf("%s leaked the upstream provider model key", model)
		}
		seen[model] = true
	}
	if len(seen) != len(want) {
		t.Fatalf("public media tool profiles = %#v, want %d", seen, len(want))
	}
}

func TestSeedance25ProfileAllowsThirtySeconds(t *testing.T) {
	type durationConfig struct {
		Video struct {
			Duration struct {
				Min int `json:"min"`
				Max int `json:"max"`
			} `json:"duration"`
			References struct {
				MaxVideoDurationSeconds int `json:"maxVideoDurationSeconds"`
				MaxAudioDurationSeconds int `json:"maxAudioDurationSeconds"`
			} `json:"references"`
		} `json:"video"`
	}
	for _, tc := range []struct {
		model   string
		wantMin int
		wantMax int
	}{
		{model: "seedance-2.5-standard", wantMin: 4, wantMax: 30},
		{model: "seedance-2.0-standard", wantMin: 4, wantMax: 15},
	} {
		raw, ok := VideoCapabilityConfigForModel(tc.model)
		if !ok {
			t.Fatalf("missing capability for %s", tc.model)
		}
		var config durationConfig
		if err := json.Unmarshal(raw, &config); err != nil {
			t.Fatal(err)
		}
		if config.Video.Duration.Min != tc.wantMin || config.Video.Duration.Max != tc.wantMax {
			t.Fatalf("%s duration = %d-%d, want %d-%d", tc.model, config.Video.Duration.Min, config.Video.Duration.Max, tc.wantMin, tc.wantMax)
		}
		if config.Video.References.MaxVideoDurationSeconds != tc.wantMax || config.Video.References.MaxAudioDurationSeconds != tc.wantMax {
			t.Fatalf("%s reference duration caps = %#v", tc.model, config.Video.References)
		}
	}
}

func TestDefaultsIncludeLatestRunningHubVideoToolsAndReviewModel(t *testing.T) {
	channels := Defaults()
	findProfile := func(channelID, model string) ModelProfile {
		t.Helper()
		for _, channel := range channels {
			if channel.ID != channelID {
				continue
			}
			for _, profile := range channel.ModelProfiles {
				if profile.Model == model {
					return profile
				}
			}
		}
		t.Fatalf("missing %s/%s", channelID, model)
		return ModelProfile{}
	}
	type videoConfig struct {
		Video struct {
			TaskTypeConstraints bool     `json:"taskTypeConstraints"`
			Operations          []string `json:"operations"`
			References          struct {
				MinVideoDurationSeconds int `json:"minVideoDurationSeconds"`
			} `json:"references"`
			Duration struct {
				Default int `json:"default"`
			} `json:"duration"`
		} `json:"video"`
	}
	type textConfig struct {
		Text struct {
			References struct {
				MaxVideos int `json:"maxVideos"`
			} `json:"references"`
		} `json:"text"`
	}

	seedance := findProfile("aicyld-runninghub", "rh-seedance-2.5-multi")
	var seedanceConfig videoConfig
	if err := json.Unmarshal(seedance.CapabilityConfig, &seedanceConfig); err != nil {
		t.Fatal(err)
	}
	ops := strings.Join(seedanceConfig.Video.Operations, ",")
	if !seedanceConfig.Video.TaskTypeConstraints || !strings.Contains(ops, "extend") || !strings.Contains(ops, "inpaint") {
		t.Fatalf("seedance 2.5 operations = %#v", seedanceConfig.Video)
	}

	for model, endpoint := range map[string]string{
		"rh-wan-2.7-edit":            "alibaba/wan-2.7/video-edit",
		"rh-wan-2.7-extend":          "alibaba/wan-2.7/video-extend",
		"rh-subtitle-erase-standard": "volc-subtitle-erase/video",
		"rh-subtitle-erase-pro":      "volc-subtitle-erase-pro/video",
	} {
		if profile := findProfile("aicyld-runninghub", model); profile.ProviderModelKey != endpoint {
			t.Fatalf("%s endpoint = %q, want %q", model, profile.ProviderModelKey, endpoint)
		}
	}
	wanEdit := findProfile("aicyld-runninghub", "rh-wan-2.7-edit")
	var wanEditConfig videoConfig
	if err := json.Unmarshal(wanEdit.CapabilityConfig, &wanEditConfig); err != nil {
		t.Fatal(err)
	}
	if wanEditConfig.Video.References.MinVideoDurationSeconds != 10 || wanEditConfig.Video.Duration.Default != 10 {
		t.Fatalf("wan edit duration contract = %#v", wanEditConfig.Video)
	}

	qwen := findProfile("aicyld-runninghub-llm-cn", "qwen/qwen3.8-omni-flash")
	var qwenConfig textConfig
	if err := json.Unmarshal(qwen.CapabilityConfig, &qwenConfig); err != nil {
		t.Fatal(err)
	}
	if qwenConfig.Text.References.MaxVideos < 1 {
		t.Fatalf("qwen video references = %#v", qwenConfig.Text.References)
	}
}

func TestKlingV4ProfilesMatchUpstreamModes(t *testing.T) {
	for _, tc := range []struct {
		model       string
		resolutions []string
		ratios      []string
		maxDuration int
		maxImages   int
		maxVideos   int
	}{
		{model: "kling-v4-flash", resolutions: []string{"720p"}, ratios: []string{"21:9", "16:9", "1:1", "9:16"}, maxDuration: 20, maxImages: 10, maxVideos: 5},
		{model: "kling-v4-t2v", resolutions: []string{"720p", "1080p"}, ratios: []string{"21:9", "16:9", "1:1", "9:16"}, maxDuration: 30},
		{model: "kling-v4-i2v", resolutions: []string{"720p", "1080p"}, ratios: []string{"adaptive"}, maxDuration: 30, maxImages: 2},
		{model: "kling-v4-omni", resolutions: []string{"720p", "1080p"}, ratios: []string{"adaptive", "21:9", "16:9", "1:1", "9:16"}, maxDuration: 30, maxImages: 10, maxVideos: 5},
	} {
		raw, ok := CapabilityConfigFor("video", tc.model)
		if !ok {
			t.Fatalf("missing capability for %s", tc.model)
		}
		var config struct {
			Video struct {
				Duration struct {
					Max int `json:"max"`
				} `json:"duration"`
				Ratios      []string `json:"ratios"`
				Resolutions []string `json:"resolutions"`
				References  struct {
					MaxImages int `json:"maxImages"`
					MaxVideos int `json:"maxVideos"`
				} `json:"references"`
			} `json:"video"`
		}
		if err := json.Unmarshal(raw, &config); err != nil {
			t.Fatal(err)
		}
		if config.Video.Duration.Max != tc.maxDuration || config.Video.References.MaxImages != tc.maxImages ||
			config.Video.References.MaxVideos != tc.maxVideos || !equalStrings(config.Video.Ratios, tc.ratios) ||
			!equalStrings(config.Video.Resolutions, tc.resolutions) {
			t.Fatalf("%s capability = %#v", tc.model, config.Video)
		}
	}
}

func TestMiniMaxH3ImageProfileSupportsOneFourKOutput(t *testing.T) {
	raw, ok := CapabilityConfigFor("image", "minimax-h3-image")
	if !ok {
		t.Fatal("missing MiniMax H3 Image capability")
	}
	var config struct {
		Image struct {
			References struct {
				MaxImages int `json:"maxImages"`
			} `json:"references"`
			Quality struct {
				Values []string `json:"values"`
			} `json:"quality"`
			MaxOutputs int      `json:"maxOutputs"`
			Operations []string `json:"operations"`
		} `json:"image"`
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		t.Fatal(err)
	}
	if config.Image.References.MaxImages != 16 || config.Image.MaxOutputs != 1 ||
		!equalStrings(config.Image.Quality.Values, []string{"1k", "2k", "4k"}) ||
		!equalStrings(config.Image.Operations, []string{"text_to_image", "image_to_image"}) {
		t.Fatalf("MiniMax H3 Image capability = %#v", config.Image)
	}
}

func equalStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

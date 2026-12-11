package platformchannels

import (
	"encoding/json"
	"strings"
)

// repairKnownCapability keeps persisted platform profiles aligned with the
// media fields that the installed protocol actually sends. Older generated
// channel files described the first frame as a one-image operation, although
// the same upstream endpoint accepts a second image as the last frame.
func repairKnownProfile(profile ModelProfile) ModelProfile {
	family := strings.TrimSpace(profile.Family)
	if repaired := legacyModelFamily(family); repaired != "" {
		profile.Family = repaired
	} else if family == "" {
		profile.Family = knownModelFamily(profile.Model)
	}
	profile = repairPersistedRunningHubProfiles(profile)
	return repairKnownCapability(profile)
}

func legacyModelFamily(family string) string {
	switch strings.TrimSpace(family) {
	case "Lib Image 2.6 Pro · Sunburst":
		return "GPT Image 2.6 高质量"
	case "Lib Image 2.6 Pro · Flare":
		return "GPT Image 2.6 高速度"
	case "Lib Image 2.5 Pro · Sunburst":
		return "GPT Image 2.5 高质量"
	case "Lib Image 2.5 Pro · Flare":
		return "GPT Image 2.5 高速度"
	default:
		return ""
	}
}

// repairPersistedRunningHubProfiles upgrades capability fields added after a
// platform document was first written, without replacing operator settings.
func repairPersistedRunningHubProfiles(profile ModelProfile) ModelProfile {
	if len(profile.CapabilityConfig) == 0 {
		return profile
	}
	endpoint := strings.ToLower(strings.TrimSpace(profile.ProviderModelKey))
	var root map[string]any
	if json.Unmarshal(profile.CapabilityConfig, &root) != nil {
		return profile
	}
	changed := false
	// RunningHub 的 Flash 三个模式都支持 -1（智能时长）和 4-30 秒输出。
	// 旧版预置只写到了 12 秒；仅在值仍是整段旧预置时扩展，保留运营自定义的收紧范围。
	if profile.Capability == "video" && strings.Contains(endpoint, "seedance-2.5-flash-token") {
		video := objectValue(root["video"])
		duration := objectValue(video["duration"])
		selection, _ := duration["selection"].(string)
		values, _ := duration["values"].([]any)
		legacy := len(values) == 9
		for index, value := range values {
			if integerValue(value) != index+4 {
				legacy = false
				break
			}
		}
		if strings.EqualFold(selection, "enum") && legacy {
			expanded := make([]any, 0, 28)
			expanded = append(expanded, -1)
			for value := 4; value <= 30; value++ {
				expanded = append(expanded, value)
			}
			duration["values"] = expanded
			if currentDefault := integerValue(duration["default"]); currentDefault != -1 && (currentDefault < 4 || currentDefault > 30) {
				duration["default"] = 5
			}
			video["duration"] = duration
			root["video"] = video
			changed = true
		}
	}
	if profile.Capability == "video" && strings.Contains(endpoint, "seedance-2.5") && strings.Contains(endpoint, "multimodal-video") {
		video := objectValue(root["video"])
		operations := stringValues(video["operations"])
		for _, operation := range []string{"reference_to_video", "extend", "inpaint"} {
			if !containsString(operations, operation) {
				operations = append(operations, operation)
				changed = true
			}
		}
		video["operations"] = operations
		if video["taskTypeConstraints"] != true {
			video["taskTypeConstraints"] = true
			changed = true
		}
		references := objectValue(video["references"])
		if integerValue(references["minVideoDurationSeconds"]) != 4 {
			references["minVideoDurationSeconds"] = 4
			video["references"] = references
			changed = true
		}
		refs := objectValue(video["operationReferences"])
		for _, operation := range []string{"extend", "inpaint"} {
			entry := objectValue(refs[operation])
			if integerValue(entry["maxVideos"]) != 1 {
				entry["maxVideos"] = 1
				refs[operation] = entry
				changed = true
			}
			if operation == "inpaint" && integerValue(entry["maxImages"]) != 1 {
				entry["maxImages"] = 1
				refs[operation] = entry
				changed = true
			}
		}
		video["operationReferences"] = refs
		root["video"] = video
	}
	if profile.Capability == "text" && strings.EqualFold(strings.TrimSpace(profile.Model), "qwen/qwen3.8-omni-flash") {
		text := objectValue(root["text"])
		references := objectValue(text["references"])
		if integerValue(references["maxVideos"]) < 1 {
			references["maxVideos"] = 1
			changed = true
		}
		if integerValue(references["maxVideoBytes"]) < 50*1024*1024 {
			references["maxVideoBytes"] = 50 * 1024 * 1024
			changed = true
		}
		text["references"] = references
		root["text"] = text
	}
	if profile.Capability == "video" && strings.Contains(endpoint, "alibaba/wan-2.7/video-edit") {
		video := objectValue(root["video"])
		references := objectValue(video["references"])
		if integerValue(references["minVideoDurationSeconds"]) < 10 {
			references["minVideoDurationSeconds"] = 10
			changed = true
		}
		if integerValue(references["maxVideoDurationSeconds"]) < 10 {
			references["maxVideoDurationSeconds"] = 10
			changed = true
		}
		duration := objectValue(video["duration"])
		if integerValue(duration["default"]) != 10 || integerValue(duration["min"]) != 10 || integerValue(duration["max"]) != 10 {
			duration["selection"] = "range"
			duration["min"] = 10
			duration["max"] = 10
			duration["step"] = 1
			duration["default"] = 10
			changed = true
		}
		video["references"] = references
		video["duration"] = duration
		root["video"] = video
	}
	if !changed {
		return profile
	}
	encoded, err := json.Marshal(root)
	if err == nil {
		profile.CapabilityConfig = encoded
	}
	return profile
}

var gptImage26PresetSizes = []string{
	"auto",
	"1024x1024", "1536x1024", "1024x1536", "1824x1024", "1024x1824",
	"1360x1024", "1024x1360",
	"2048x2048", "2560x1440", "1440x2560", "2304x1728", "1728x2304",
	"2496x1664", "1664x2496", "1792x2240", "2240x1792", "3136x1344",
	"2880x2880", "3840x2160", "2160x3840", "3264x2448", "2448x3264",
	"3504x2336", "2336x3504", "2560x3200", "3200x2560", "3808x1632",
}

func normalizeImageSizeParameter(parameter string) string {
	switch strings.ToLower(strings.TrimSpace(parameter)) {
	case "aspectratio", "aspect_ratio", "aspect-ratio", "aspect ratio":
		return "aspect_ratio"
	case "size":
		return "size"
	case "none":
		return "none"
	default:
		return ""
	}
}

func knownModelFamily(model string) string {
	name := strings.ToLower(strings.TrimSpace(model))
	switch {
	case strings.HasPrefix(name, "rh-gpt-image-2.6-sunburst-"):
		return "GPT Image 2.6 高质量"
	case strings.HasPrefix(name, "rh-gpt-image-2.6-flare-"):
		return "GPT Image 2.6 高速度"
	case strings.HasPrefix(name, "rh-gpt-image-2.5-sunburst-"):
		return "GPT Image 2.5 高质量"
	case strings.HasPrefix(name, "rh-gpt-image-2.5-flare-"):
		return "GPT Image 2.5 高速度"
	case strings.HasPrefix(name, "rh-seedream-v5-pro-"):
		return "Seedream 5 Pro"
	case strings.HasPrefix(name, "rh-seedream-v5.5-layer"):
		return "Seedream 5.5 图层拆分"
	case strings.HasPrefix(name, "rh-seedream-v5.5-"):
		return "Seedream 5.5"
	case strings.HasPrefix(name, "rh-midjourney-v8.1-"):
		return "悠船 V8.1"
	case strings.HasPrefix(name, "rh-midjourney-v8.2-"):
		return "悠船 V8.2"
	case strings.HasPrefix(name, "rh-minimax-h3-image-"):
		return "MiniMax H3 Image"
	case strings.HasPrefix(name, "rh-nano-banana-2.1-"):
		return "Nano Banana 2.1"
	default:
		return ""
	}
}

func repairKnownCapability(profile ModelProfile) ModelProfile {
	if len(profile.CapabilityConfig) == 0 {
		return profile
	}
	var root map[string]any
	if json.Unmarshal(profile.CapabilityConfig, &root) != nil {
		return profile
	}
	endpoint := strings.ToLower(strings.TrimSpace(profile.ProviderModelKey))
	changed := false
	if strings.Contains(endpoint, "kling-lip-sync/lip-sync-video") && !profile.Hidden {
		profile.Hidden = true
		changed = true
	}
	if endpoint == "kling-lip-sync/tts" && !profile.Hidden {
		// The documented default voice and numeric speed still receive a
		// provider-side 1000 error, so do not advertise an unusable endpoint.
		profile.Hidden = true
		changed = true
	}
	switch profile.Capability {
	case "image":
		image := objectValue(root["image"])
		references := objectValue(image["references"])
		size := objectValue(image["size"])
		parameter, _ := size["parameter"].(string)
		if normalized := normalizeImageSizeParameter(parameter); normalized != "" && normalized != parameter {
			size["parameter"] = normalized
			image["size"] = size
			changed = true
		}
		if strings.HasPrefix(endpoint, "minimax/h3-image/") {
			size := objectValue(image["size"])
			if size["allowCustom"] != false {
				size["allowCustom"] = false
				image["size"] = size
				changed = true
			}
		}
		if formats, defaultFormat, ok := imageOutputFormats(endpoint); ok {
			image["outputFormat"] = map[string]any{
				"supported": true,
				"values":    formats,
				"default":   defaultFormat,
			}
			changed = true
		}
		if strings.HasPrefix(endpoint, "rhart-image-n-nb21-official/") {
			image["quality"] = map[string]any{
				"supported": true,
				"values":    []string{"1k", "2k", "4k"},
				"default":   "1k",
			}
			image["advanced"] = map[string]any{
				"options": []any{
					map[string]any{
						"key": "thinkingLevel", "label": "思考强度", "type": "select",
						"values": []string{"minimal", "medium", "high"}, "default": "medium",
					},
				},
			}
			changed = true
		}
		if strings.Contains(endpoint, "rhart-image-g-2.6-") {
			image["advanced"] = map[string]any{"options": imageAdvancedOptions(endpoint)}
			size := objectValue(image["size"])
			values := stringValues(size["values"])
			for _, candidate := range gptImage26PresetSizes {
				if !containsString(values, candidate) {
					values = append(values, candidate)
				}
			}
			size["parameter"] = "size"
			size["values"] = values
			defaultSize, _ := size["default"].(string)
			if strings.TrimSpace(defaultSize) == "" || !containsString(values, defaultSize) {
				size["default"] = "auto"
			}
			size["allowCustom"] = true
			image["size"] = size
			changed = true
		}
		if endpoint == "seedream-v5.5/layer-decomposition" {
			if integerValue(references["maxImages"]) < 1 {
				references["maxImages"] = 1
				changed = true
			}
			image["references"] = references
			image["size"] = map[string]any{
				"parameter": "none", "values": []string{}, "default": "auto", "allowCustom": false,
			}
			image["quality"] = map[string]any{
				"supported": true, "values": []string{"auto", "1k", "1.5k", "2k"}, "default": "auto",
			}
			image["advanced"] = map[string]any{
				"options": []any{
					map[string]any{
						"key": "textRecognition", "label": "文字识别", "type": "boolean", "default": "false",
					},
				},
			}
			root["image"] = image
			changed = true
		}
	case "video":
		video := objectValue(root["video"])
		references := objectValue(video["references"])
		operations := stringValues(video["operations"])

		if endpoint == "bytedance/seedance-2.5-flash-token/image-to-video" {
			ratios := stringValues(video["ratios"])
			if len(ratios) != 1 || ratios[0] != "adaptive" {
				video["ratios"] = []string{"adaptive"}
				video["defaultRatio"] = "adaptive"
				changed = true
			}
		}

		if containsString(operations, "first_last_frame") {
			if integerValue(references["minImages"]) < 1 {
				references["minImages"] = 1
				changed = true
			}
			if integerValue(references["maxImages"]) < 2 {
				references["maxImages"] = 2
				changed = true
			}
		}
		if strings.Contains(endpoint, "motion-control") {
			if integerValue(references["minImages"]) < 1 {
				references["minImages"] = 1
				changed = true
			}
			if integerValue(references["maxImages"]) < 1 {
				references["maxImages"] = 1
				changed = true
			}
		}
		if strings.Contains(endpoint, "image-audio-to-video") {
			if integerValue(references["minImages"]) < 1 {
				references["minImages"] = 1
				changed = true
			}
			if integerValue(references["maxImages"]) < 1 {
				references["maxImages"] = 1
				changed = true
			}
			if integerValue(references["maxAudios"]) < 1 {
				references["maxAudios"] = 1
				changed = true
			}
			if len(operations) != 1 || operations[0] != "audio_to_video" {
				video["operations"] = []string{"audio_to_video"}
				video["defaultOperation"] = "audio_to_video"
				changed = true
			}
		}

		if changed {
			video["references"] = references
			root["video"] = video
		}
	default:
		return profile
	}

	if !changed {
		return profile
	}
	encoded, err := json.Marshal(root)
	if err != nil {
		return profile
	}
	profile.CapabilityConfig = encoded
	return profile
}

func imageOutputFormats(endpoint string) ([]string, string, bool) {
	switch {
	case strings.Contains(endpoint, "rhart-image-g-2.6-") && strings.Contains(endpoint, "/edit"):
		return []string{"jpeg", "png", "webp", "gif"}, "png", true
	case strings.Contains(endpoint, "rhart-image-g-2.6-"):
		return []string{"jpeg", "png", "webp", "gif", "svg"}, "png", true
	case strings.Contains(endpoint, "rhart-image-g-2.5-"):
		return []string{"jpeg", "png", "webp"}, "png", true
	case strings.Contains(endpoint, "seedream-v5"):
		return []string{"jpeg", "png"}, "png", true
	case strings.Contains(endpoint, "minimax/h3-image"):
		return []string{"jpeg"}, "jpeg", true
	default:
		return nil, "", false
	}
}

func imageAdvancedOptions(endpoint string) []any {
	options := []any{
		map[string]any{
			"key": "complexity", "label": "规划强度", "type": "select",
			"values": []string{"low", "medium", "high"}, "default": "",
		},
		map[string]any{
			"key": "frameCount", "label": "GIF 帧数", "type": "number", "min": 2, "max": 16, "default": "",
		},
		map[string]any{
			"key": "frameDurationMs", "label": "GIF 帧间隔（毫秒）", "type": "number", "min": 20, "max": 2000, "step": 10, "default": "",
		},
		map[string]any{
			"key": "outputCompression", "label": "输出压缩率", "type": "number", "min": 0, "max": 100, "default": "",
		},
	}
	if strings.Contains(endpoint, "text-to-image") {
		options = append(options,
			map[string]any{
				"key": "moderation", "label": "审核强度", "type": "select",
				"values": []string{"auto", "low"}, "default": "",
			},
			map[string]any{
				"key": "svgModel", "label": "SVG 编写模型", "type": "select",
				"values": []string{"gpt-4.1-mini", "gpt-5.4-mini", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-6-astra", "gpt-6-luna"}, "default": "",
			},
			map[string]any{
				"key": "svgReasoningEffort", "label": "SVG 推理强度", "type": "select",
				"values": []string{"none", "minimal", "low", "medium", "high", "xhigh", "max"}, "default": "",
			},
		)
	}
	return options
}

func objectValue(value any) map[string]any {
	object, _ := value.(map[string]any)
	if object == nil {
		object = map[string]any{}
	}
	return object
}

func integerValue(value any) int {
	switch typed := value.(type) {
	case float64:
		return int(typed)
	case int:
		return typed
	case json.Number:
		value, err := typed.Int64()
		if err == nil {
			return int(value)
		}
	}
	return 0
}

func stringValues(value any) []string {
	items, _ := value.([]any)
	values := make([]string, 0, len(items))
	for _, item := range items {
		if text, ok := item.(string); ok {
			values = append(values, text)
		}
	}
	return values
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

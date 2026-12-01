package protocol

import (
	"fmt"
	"strings"
)

const (
	RunningHubDoubaoAudioGenerationEndpoint = "bytedance/doubao-seed-audio-1.5/audio-generation"
	RunningHubDoubaoAudioSeparationEndpoint = "bytedance/doubao-seed-audio-1.5/audio-separation"
	RunningHubDoubaoVideoVoiceOverEndpoint  = "bytedance/doubao-seed-audio-1.5/video-voice-over"
	RunningHubDoubaoVideoDubbingEndpoint    = "bytedance/doubao-seed-audio-1.5/video-dubbing"
)

var runningHubDoubaoTargetLanguages = map[string]struct{}{
	"zh": {}, "en": {}, "ja": {}, "ko": {}, "de": {}, "fr": {}, "pt-BR": {},
	"th": {}, "id": {}, "vi": {}, "ms": {}, "fil": {}, "it": {}, "ru": {},
	"nl": {}, "pl": {}, "tr": {}, "sv": {}, "es-ES": {}, "es-MX": {}, "ar": {},
	"pt-PT": {}, "fi": {}, "da": {}, "no": {}, "cs": {}, "hu": {}, "el": {},
	"ro": {}, "hi": {},
}

func normalizeRunningHubDoubaoEndpoint(endpoint string) string {
	return strings.ToLower(strings.TrimPrefix(strings.TrimSpace(endpoint), "/"))
}

func isRunningHubDoubaoAudioEndpoint(endpoint string) bool {
	switch normalizeRunningHubDoubaoEndpoint(endpoint) {
	case RunningHubDoubaoAudioGenerationEndpoint,
		RunningHubDoubaoAudioSeparationEndpoint,
		RunningHubDoubaoVideoVoiceOverEndpoint,
		RunningHubDoubaoVideoDubbingEndpoint:
		return true
	default:
		return false
	}
}

func runningHubDoubaoAudioFields(body map[string]any, endpoint string, request GenerationRequest) {
	audios := runningHubMediaValues(request.Audios)
	images, _ := runningHubImages(request.Images)
	switch normalizeRunningHubDoubaoEndpoint(endpoint) {
	case RunningHubDoubaoAudioGenerationEndpoint:
		copyIf(body, "prompt", request.Prompt)
		if len(audios) > 0 {
			body["audioUrls"] = audios
		}
		if len(images) > 0 {
			body["imageUrl"] = images[0]
		}
		runningHubDoubaoAudioOutputFields(body, request)
		body["speechRate"] = 0
		body["loudnessRate"] = 0
		body["pitchRate"] = 0
	case RunningHubDoubaoAudioSeparationEndpoint:
		copyIf(body, "prompt", request.Prompt)
		if len(audios) > 0 {
			body["audioUrls"] = audios[:1]
		}
		runningHubDoubaoAudioOutputFields(body, request)
	}
}

func runningHubDoubaoVideoFields(body map[string]any, endpoint string, request GenerationRequest) {
	videos := runningHubMediaValues(request.Videos)
	audios := runningHubMediaValues(request.Audios)
	switch normalizeRunningHubDoubaoEndpoint(endpoint) {
	case RunningHubDoubaoVideoVoiceOverEndpoint:
		copyIf(body, "prompt", request.Prompt)
		if len(videos) > 0 {
			body["videoUrl"] = videos[0]
		}
		if len(audios) > 0 {
			body["audioUrls"] = audios
		}
		runningHubDoubaoAudioOutputFields(body, request)
		body["speechRate"] = 0
		body["loudnessRate"] = 0
		body["pitchRate"] = 0
	case RunningHubDoubaoVideoDubbingEndpoint:
		if len(videos) > 0 {
			body["videoUrl"] = videos[0]
		}
		body["targetLanguage"] = "en"
		body["dialogueEnhancement"] = "off"
	}
}

func runningHubDoubaoAudioOutputFields(body map[string]any, request GenerationRequest) {
	body["outputFormat"] = defaultValue(strings.ToLower(runningHubExtraString(request.Extra, "audioFormat")), "wav")
	body["sampleRate"] = "44100"
}

func validateRunningHubDoubaoPayload(endpoint string, body map[string]any) error {
	endpoint = normalizeRunningHubDoubaoEndpoint(endpoint)
	audios := runningHubPayloadStrings(body, "audioUrls")
	videos := []string{}
	if value := strings.TrimSpace(fmt.Sprint(body["videoUrl"])); value != "" && value != "<nil>" {
		videos = append(videos, value)
	}
	switch endpoint {
	case RunningHubDoubaoAudioGenerationEndpoint:
		if !runningHubPayloadString(body, "prompt") {
			return fmt.Errorf("豆包 Seed Audio 音频生成需要非空 prompt")
		}
		if len(audios) > 6 {
			return fmt.Errorf("豆包 Seed Audio 音频生成最多支持 6 条参考音频")
		}
		if len(audios) > 0 && runningHubPayloadString(body, "imageUrl") {
			return fmt.Errorf("豆包 Seed Audio 音频生成不能同时使用参考音频和参考图")
		}
	case RunningHubDoubaoAudioSeparationEndpoint:
		if !runningHubPayloadString(body, "prompt") {
			return fmt.Errorf("豆包 Seed Audio 音频分轨需要非空 prompt")
		}
		if len(audios) != 1 {
			return fmt.Errorf("豆包 Seed Audio 音频分轨需要且仅需要 1 条源音频")
		}
		if runningHubPayloadString(body, "imageUrl") || len(videos) > 0 {
			return fmt.Errorf("豆包 Seed Audio 音频分轨不接受图片或视频")
		}
	case RunningHubDoubaoVideoVoiceOverEndpoint:
		if !runningHubPayloadString(body, "prompt") {
			return fmt.Errorf("豆包 Seed Audio 视频配音需要非空台词 prompt")
		}
		if len(videos) != 1 {
			return fmt.Errorf("豆包 Seed Audio 视频配音需要且仅需要 1 条源视频")
		}
		if len(audios) > 6 {
			return fmt.Errorf("豆包 Seed Audio 视频配音最多支持 6 条参考音频")
		}
	case RunningHubDoubaoVideoDubbingEndpoint:
		if len(videos) != 1 {
			return fmt.Errorf("豆包 Seed Audio 视频翻配需要且仅需要 1 条源视频")
		}
		if len(audios) > 0 || runningHubPayloadString(body, "imageUrl") || runningHubPayloadString(body, "prompt") {
			return fmt.Errorf("豆包 Seed Audio 视频翻配不接受提示词、参考音频或参考图")
		}
		language := strings.TrimSpace(fmt.Sprint(body["targetLanguage"]))
		if _, ok := runningHubDoubaoTargetLanguages[language]; !ok {
			return fmt.Errorf("豆包 Seed Audio 视频翻配目标语言不受支持：%s", language)
		}
	}
	return nil
}

package protocol

import (
	"fmt"
	"math"
	"strings"
	"unicode/utf8"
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
		runningHubDoubaoSpeechControlFields(body, request)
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
		runningHubDoubaoSpeechControlFields(body, request)
	case RunningHubDoubaoVideoDubbingEndpoint:
		if len(videos) > 0 {
			body["videoUrl"] = videos[0]
		}
		body["targetLanguage"] = "en"
		body["dialogueEnhancement"] = "off"
	}
}

func runningHubDoubaoAudioOutputFields(body map[string]any, request GenerationRequest) {
	format := defaultValue(strings.ToLower(runningHubExtraString(request.Extra, "audioFormat")), "wav")
	sampleRate := defaultValue(strings.TrimSpace(runningHubExtraString(request.Extra, "audioSampleRate")), "44100")
	if format == "ogg_opus" {
		sampleRate = "48000"
	}
	body["outputFormat"] = format
	body["sampleRate"] = sampleRate
}

func runningHubDoubaoSpeechControlFields(body map[string]any, request GenerationRequest) {
	speed := runningHubExtraFloat(request.Extra, "audioSpeed", 1)
	volume := runningHubExtraFloat(request.Extra, "audioVolume", 1)
	pitch := runningHubExtraFloat(request.Extra, "audioPitch", 0)
	body["speechRate"] = int(math.Round((speed - 1) * 100))
	body["loudnessRate"] = int(math.Round((volume - 1) * 100))
	body["pitchRate"] = int(math.Round(pitch))
}

func validateRunningHubDoubaoPayload(endpoint string, body map[string]any, request GenerationRequest) error {
	endpoint = normalizeRunningHubDoubaoEndpoint(endpoint)
	audios := runningHubPayloadStrings(body, "audioUrls")
	videos := []string{}
	if value := strings.TrimSpace(fmt.Sprint(body["videoUrl"])); value != "" && value != "<nil>" {
		videos = append(videos, value)
	}
	if err := validateRunningHubDoubaoPrompt(endpoint, request.Prompt); err != nil {
		return err
	}
	if err := validateRunningHubDoubaoMedia(endpoint, request); err != nil {
		return err
	}
	if err := validateRunningHubDoubaoOutputFields(endpoint, body); err != nil {
		return err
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

const (
	runningHubDoubaoMaxPromptRunes       = 5000
	runningHubDoubaoMaxReferenceAudios   = 6
	runningHubDoubaoMinReferenceAudioSec = 2
	runningHubDoubaoMaxReferenceAudioSec = 30
	runningHubDoubaoMaxReferenceAudioMB  = 15
	runningHubDoubaoMaxReferenceTotalSec = 180
	runningHubDoubaoMaxReferenceImageMB  = 10
	runningHubDoubaoMinImageEdge         = 300
	runningHubDoubaoMaxImageEdge         = 6000
	runningHubDoubaoMinSourceAudioSec    = 2
	runningHubDoubaoMaxSourceAudioSec    = 360
	runningHubDoubaoMaxSourceAudioMB     = 90
	runningHubDoubaoMinVideoSec          = 4
	runningHubDoubaoMaxVideoSec          = 360
	runningHubDoubaoMaxVideoMB           = 200
	runningHubDoubaoMinVideoPixels       = 407696
	runningHubDoubaoMaxVideoPixels       = 2086876
	runningHubDoubaoMinMediaRatio        = 0.4
	runningHubDoubaoMaxMediaRatio        = 2.5
)

func validateRunningHubDoubaoPrompt(endpoint, prompt string) error {
	if utf8.RuneCountInString(strings.TrimSpace(prompt)) > runningHubDoubaoMaxPromptRunes {
		return fmt.Errorf("豆包 Seed Audio 提示词不能超过 %d 个字符", runningHubDoubaoMaxPromptRunes)
	}
	return nil
}

func validateRunningHubDoubaoMedia(endpoint string, request GenerationRequest) error {
	switch endpoint {
	case RunningHubDoubaoAudioGenerationEndpoint:
		if len(request.Images) > 1 {
			return fmt.Errorf("豆包 Seed Audio 音频生成最多支持 1 张参考图")
		}
		if err := validateRunningHubDoubaoImages(request.Images); err != nil {
			return err
		}
		if err := validateRunningHubDoubaoReferenceAudios(request.Audios, 0, runningHubDoubaoMaxReferenceAudios, runningHubDoubaoMinReferenceAudioSec, runningHubDoubaoMaxReferenceAudioSec, runningHubDoubaoMaxReferenceAudioMB, runningHubDoubaoMaxReferenceTotalSec); err != nil {
			return err
		}
	case RunningHubDoubaoAudioSeparationEndpoint:
		if len(request.Images) > 0 || len(request.Videos) > 0 {
			return fmt.Errorf("豆包 Seed Audio 音频分轨不接受图片或视频")
		}
		if len(request.Audios) != 1 {
			return fmt.Errorf("豆包 Seed Audio 音频分轨需要且仅需要 1 条源音频")
		}
		if err := validateRunningHubDoubaoReferenceAudios(request.Audios, 1, 1, runningHubDoubaoMinSourceAudioSec, runningHubDoubaoMaxSourceAudioSec, runningHubDoubaoMaxSourceAudioMB, runningHubDoubaoMaxSourceAudioSec); err != nil {
			return err
		}
	case RunningHubDoubaoVideoVoiceOverEndpoint:
		if len(request.Images) > 0 {
			return fmt.Errorf("豆包 Seed Audio 视频配音不接受参考图")
		}
		if err := validateRunningHubDoubaoVideo(request.Videos); err != nil {
			return err
		}
		if err := validateRunningHubDoubaoReferenceAudios(request.Audios, 0, runningHubDoubaoMaxReferenceAudios, runningHubDoubaoMinReferenceAudioSec, runningHubDoubaoMaxReferenceAudioSec, runningHubDoubaoMaxReferenceAudioMB, runningHubDoubaoMaxReferenceTotalSec); err != nil {
			return err
		}
	case RunningHubDoubaoVideoDubbingEndpoint:
		if len(request.Audios) > 0 || len(request.Images) > 0 {
			return fmt.Errorf("豆包 Seed Audio 视频翻配不接受参考音频或参考图")
		}
		if err := validateRunningHubDoubaoVideo(request.Videos); err != nil {
			return err
		}
	}
	return nil
}

func validateRunningHubDoubaoReferenceAudios(audios []MediaReference, min, max int, minSeconds, maxSeconds float64, maxMB int64, totalMaxSeconds float64) error {
	if len(audios) < min || len(audios) > max {
		if min == max {
			return fmt.Errorf("豆包 Seed Audio 需要且仅需要 %d 条音频", min)
		}
		return fmt.Errorf("豆包 Seed Audio 音频数量需要在 %d～%d 条之间", min, max)
	}
	var knownTotal float64
	for index, audio := range audios {
		duration := runningHubMediaMetadataFloat(audio, "durationMs") / 1000
		if duration > 0 && (duration < minSeconds || duration > maxSeconds) {
			return fmt.Errorf("第 %d 条参考音频时长为 %.2f 秒，需要为 %.0f～%.0f 秒", index+1, duration, minSeconds, maxSeconds)
		}
		if duration > 0 {
			knownTotal += duration
		}
		if size := int64(runningHubMediaMetadataFloat(audio, "bytes")); size > maxMB*1024*1024 {
			return fmt.Errorf("第 %d 条参考音频不能超过 %dMB", index+1, maxMB)
		}
		if mime := strings.ToLower(strings.TrimSpace(audio.MIMEType)); mime != "" && !runningHubDoubaoAudioMIMEType(mime) {
			return fmt.Errorf("第 %d 条参考音频仅支持 WAV 或 MP3", index+1)
		}
	}
	if totalMaxSeconds > 0 && knownTotal > totalMaxSeconds {
		return fmt.Errorf("参考音频总时长不能超过 %.0f 秒", totalMaxSeconds)
	}
	return nil
}

func validateRunningHubDoubaoImages(images []MediaReference) error {
	for index, image := range images {
		if size := int64(runningHubMediaMetadataFloat(image, "bytes")); size > runningHubDoubaoMaxReferenceImageMB*1024*1024 {
			return fmt.Errorf("第 %d 张参考图不能超过 %dMB", index+1, runningHubDoubaoMaxReferenceImageMB)
		}
		width := runningHubMediaMetadataFloat(image, "width")
		height := runningHubMediaMetadataFloat(image, "height")
		if width > 0 && height > 0 {
			if width < runningHubDoubaoMinImageEdge || width > runningHubDoubaoMaxImageEdge || height < runningHubDoubaoMinImageEdge || height > runningHubDoubaoMaxImageEdge {
				return fmt.Errorf("第 %d 张参考图的宽和高需要在 %d～%d 像素之间", index+1, runningHubDoubaoMinImageEdge, runningHubDoubaoMaxImageEdge)
			}
			ratio := width / height
			if ratio < runningHubDoubaoMinMediaRatio || ratio > runningHubDoubaoMaxMediaRatio {
				return fmt.Errorf("第 %d 张参考图宽高比需要在 %.1f～%.1f 之间", index+1, runningHubDoubaoMinMediaRatio, runningHubDoubaoMaxMediaRatio)
			}
		}
	}
	return nil
}

func validateRunningHubDoubaoVideo(videos []MediaReference) error {
	if len(videos) != 1 {
		return fmt.Errorf("豆包 Seed Audio 视频任务需要且仅需要 1 条源视频")
	}
	video := videos[0]
	duration := runningHubMediaMetadataFloat(video, "durationMs") / 1000
	if duration > 0 && (duration < runningHubDoubaoMinVideoSec || duration > runningHubDoubaoMaxVideoSec) {
		return fmt.Errorf("源视频时长为 %.2f 秒，需要为 %d～%d 秒", duration, runningHubDoubaoMinVideoSec, runningHubDoubaoMaxVideoSec)
	}
	if size := int64(runningHubMediaMetadataFloat(video, "bytes")); size > runningHubDoubaoMaxVideoMB*1024*1024 {
		return fmt.Errorf("源视频不能超过 %dMB", runningHubDoubaoMaxVideoMB)
	}
	if mime := strings.ToLower(strings.TrimSpace(video.MIMEType)); mime != "" && mime != "video/mp4" && mime != "video/quicktime" {
		return fmt.Errorf("源视频仅支持 MP4 或 MOV")
	}
	width := runningHubMediaMetadataFloat(video, "width")
	height := runningHubMediaMetadataFloat(video, "height")
	if width > 0 && height > 0 {
		ratio := width / height
		if ratio < runningHubDoubaoMinMediaRatio || ratio > runningHubDoubaoMaxMediaRatio {
			return fmt.Errorf("源视频宽高比需要在 %.1f～%.1f 之间", runningHubDoubaoMinMediaRatio, runningHubDoubaoMaxMediaRatio)
		}
		pixels := int64(width * height)
		if pixels < runningHubDoubaoMinVideoPixels || pixels > runningHubDoubaoMaxVideoPixels {
			return fmt.Errorf("源视频分辨率不满足要求，暂不支持 4K 视频")
		}
	}
	return nil
}

func validateRunningHubDoubaoOutputFields(endpoint string, body map[string]any) error {
	allowedFormats := map[string]bool{"wav": true, "mp3": true, "pcm": true, "ogg_opus": true}
	if endpoint == RunningHubDoubaoAudioSeparationEndpoint {
		allowedFormats = map[string]bool{"wav": true, "mp3": true}
	}
	if format := strings.ToLower(strings.TrimSpace(fmt.Sprint(body["outputFormat"]))); format != "" && format != "<nil>" && !allowedFormats[format] {
		return fmt.Errorf("豆包 Seed Audio 音频格式不受支持：%s", format)
	}
	if rate := strings.TrimSpace(fmt.Sprint(body["sampleRate"])); rate != "" && rate != "<nil>" {
		switch rate {
		case "8000", "16000", "24000", "32000", "44100", "48000":
		default:
			return fmt.Errorf("豆包 Seed Audio 采样率不受支持：%s", rate)
		}
	}
	for _, field := range []string{"speechRate", "loudnessRate"} {
		if value, ok := runningHubMediaMapFloat(body[field]); ok && (value < -50 || value > 100) {
			return fmt.Errorf("豆包 Seed Audio 参数 %s 需要在 -50～100 之间", field)
		}
	}
	if value, ok := runningHubMediaMapFloat(body["pitchRate"]); ok && (value < -12 || value > 12) {
		return fmt.Errorf("豆包 Seed Audio 参数 pitchRate 需要在 -12～12 之间")
	}
	return nil
}

func runningHubMediaMetadataFloat(reference MediaReference, key string) float64 {
	if reference.Metadata == nil {
		return 0
	}
	value, _ := manifestFloatValue(reference.Metadata[key])
	return value
}

func runningHubMediaMapFloat(value any) (float64, bool) {
	return manifestFloatValue(value)
}

func runningHubDoubaoAudioMIMEType(mime string) bool {
	switch strings.ToLower(strings.TrimSpace(mime)) {
	case "audio/mpeg", "audio/mp3", "audio/wav", "audio/wave", "audio/x-wav":
		return true
	default:
		return false
	}
}

package protocol

import (
	"strings"
	"testing"
)

func runningHubDoubaoTestSpec(t *testing.T, capability Capability, request GenerationRequest) map[string]any {
	t.Helper()
	spec, err := runningHubStandardCreate("runninghub-standard-audio", capability, request)
	if err != nil {
		t.Fatal(err)
	}
	body, ok := spec.Body.(map[string]any)
	if !ok {
		t.Fatalf("body type = %T", spec.Body)
	}
	return body
}

func TestRunningHubDoubaoPayloadContracts(t *testing.T) {
	audio := MediaReference{URL: "https://media.example/source.mp3", Kind: "audio"}
	image := MediaReference{URL: "https://media.example/reference.png", Kind: "image"}
	video := MediaReference{URL: "https://media.example/source.mp4", Kind: "video"}

	t.Run("audio generation", func(t *testing.T) {
		body := runningHubDoubaoTestSpec(t, CapabilityAudio, GenerationRequest{
			Model:        RunningHubDoubaoAudioGenerationEndpoint,
			Prompt:       "生成一段旁白",
			Audios:       []MediaReference{audio},
			OutputFormat: "wav",
			Extra:        map[string]any{"audioFormat": "ogg_opus"},
		})
		if body["prompt"] != "生成一段旁白" || body["outputFormat"] != "ogg_opus" || body["sampleRate"] != "44100" {
			t.Fatalf("audio generation body = %#v", body)
		}
		if values := body["audioUrls"].([]string); len(values) != 1 || values[0] != audio.URL {
			t.Fatalf("audioUrls = %#v", body["audioUrls"])
		}
	})

	t.Run("audio generation image reference", func(t *testing.T) {
		body := runningHubDoubaoTestSpec(t, CapabilityAudio, GenerationRequest{
			Model:  RunningHubDoubaoAudioGenerationEndpoint,
			Prompt: "参考图片生成音效",
			Images: []MediaReference{image},
		})
		if body["imageUrl"] != image.URL || body["audioUrls"] != nil {
			t.Fatalf("image reference body = %#v", body)
		}
	})

	t.Run("audio separation", func(t *testing.T) {
		body := runningHubDoubaoTestSpec(t, CapabilityAudio, GenerationRequest{
			Model:  RunningHubDoubaoAudioSeparationEndpoint,
			Prompt: "分离人声和背景音乐",
			Audios: []MediaReference{audio},
		})
		if body["outputFormat"] != "wav" || len(body["audioUrls"].([]string)) != 1 {
			t.Fatalf("separation body = %#v", body)
		}
	})

	t.Run("video voice over", func(t *testing.T) {
		body := runningHubDoubaoTestSpec(t, CapabilityVideo, GenerationRequest{
			Model:  RunningHubDoubaoVideoVoiceOverEndpoint,
			Prompt: "这是完整台词",
			Videos: []MediaReference{video},
			Audios: []MediaReference{audio},
		})
		if body["videoUrl"] != video.URL || len(body["audioUrls"].([]string)) != 1 || body["prompt"] != "这是完整台词" {
			t.Fatalf("voice over body = %#v", body)
		}
	})

	t.Run("video dubbing", func(t *testing.T) {
		body := runningHubDoubaoTestSpec(t, CapabilityVideo, GenerationRequest{
			Model:  RunningHubDoubaoVideoDubbingEndpoint,
			Videos: []MediaReference{video},
			ProviderOptions: map[string]map[string]any{
				"runninghub-standard-audio": {"targetLanguage": "ja", "dialogueEnhancement": "medium"},
			},
		})
		if body["videoUrl"] != video.URL || body["targetLanguage"] != "ja" || body["dialogueEnhancement"] != "medium" {
			t.Fatalf("dubbing body = %#v", body)
		}
		if _, exists := body["prompt"]; exists {
			t.Fatalf("dubbing must not send prompt: %#v", body)
		}
	})
}

func TestRunningHubDoubaoPayloadValidation(t *testing.T) {
	_, err := runningHubStandardCreate("runninghub-standard-video", CapabilityVideo, GenerationRequest{
		Model:  RunningHubDoubaoVideoVoiceOverEndpoint,
		Prompt: "缺少源视频",
	})
	if err == nil || !strings.Contains(err.Error(), "需要且仅需要 1 条源视频") {
		t.Fatalf("missing video error = %v", err)
	}

	_, err = runningHubStandardCreate("runninghub-standard-audio", CapabilityAudio, GenerationRequest{
		Model:  RunningHubDoubaoAudioSeparationEndpoint,
		Prompt: "缺少源音频",
	})
	if err == nil || !strings.Contains(err.Error(), "需要且仅需要 1 条源音频") {
		t.Fatalf("missing audio error = %v", err)
	}
}

func TestRunningHubDoubaoPollKeepsAllAudioStems(t *testing.T) {
	result, err := parseRunningHubStandardPoll(PollContext{TaskID: "task-1"}, CapabilityAudio, map[string]any{
		"taskId": "task-1",
		"status": "SUCCEEDED",
		"results": []any{
			map[string]any{"url": "https://media.example/vocals.wav", "outputType": "audio"},
			map[string]any{"url": "https://media.example/music.wav", "outputType": "audio"},
			map[string]any{"url": "https://media.example/effects.wav", "outputType": "audio"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Result == nil || len(result.Result.Audios) != 3 {
		t.Fatalf("poll result = %#v", result.Result)
	}
}

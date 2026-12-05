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
			Extra: map[string]any{
				"audioFormat":     "wav",
				"audioSampleRate": "16000",
				"audioSpeed":      "1.1",
				"audioVolume":     "0.9",
				"audioPitch":      "3",
			},
		})
		if body["prompt"] != "生成一段旁白" || body["outputFormat"] != "wav" || body["sampleRate"] != "16000" {
			t.Fatalf("audio generation body = %#v", body)
		}
		if body["speechRate"] != 10 || body["loudnessRate"] != -10 || body["pitchRate"] != 3 {
			t.Fatalf("audio generation speech controls = %#v", body)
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
			Extra:  map[string]any{"audioSampleRate": "24000"},
		})
		if body["outputFormat"] != "wav" || body["sampleRate"] != "24000" || len(body["audioUrls"].([]string)) != 1 {
			t.Fatalf("separation body = %#v", body)
		}
	})

	t.Run("video voice over", func(t *testing.T) {
		body := runningHubDoubaoTestSpec(t, CapabilityAudio, GenerationRequest{
			Model:  RunningHubDoubaoVideoVoiceOverEndpoint,
			Prompt: "这是完整台词",
			Videos: []MediaReference{video},
			Audios: []MediaReference{audio},
			Extra: map[string]any{
				"audioFormat":     "ogg_opus",
				"audioSampleRate": "16000",
				"audioSpeed":      "0.5",
				"audioVolume":     "2",
				"audioPitch":      "-12",
			},
		})
		if body["videoUrl"] != video.URL || len(body["audioUrls"].([]string)) != 1 || body["prompt"] != "这是完整台词" || body["outputFormat"] != "ogg_opus" || body["sampleRate"] != "48000" {
			t.Fatalf("voice over body = %#v", body)
		}
		if body["speechRate"] != -50 || body["loudnessRate"] != 100 || body["pitchRate"] != -12 {
			t.Fatalf("voice over speech controls = %#v", body)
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
			map[string]any{"outputType": "text", "text": "人声", "name": "speaker"},
			map[string]any{"outputType": "text", "text": "背景音乐", "name": "bgm"},
			map[string]any{"outputType": "text", "text": "动作音效", "name": "sfx"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Result == nil || len(result.Result.Audios) != 3 {
		t.Fatalf("poll result = %#v", result.Result)
	}
	want := []struct{ label, key string }{{"人声", "speaker"}, {"背景音乐", "bgm"}, {"动作音效", "sfx"}}
	for index, audio := range result.Result.Audios {
		if audio.Name != want[index].label || audio.Metadata["label"] != want[index].label || audio.Metadata["labelKey"] != want[index].key {
			t.Fatalf("audio %d label = %#v", index, audio)
		}
	}
}

func TestRunningHubDoubaoSeparationKeepsDocumentedFormats(t *testing.T) {
	audio := MediaReference{URL: "media.wav", Kind: "audio", MIMEType: "audio/wav"}
	spec := runningHubDoubaoTestSpec(t, CapabilityAudio, GenerationRequest{
		Model: RunningHubDoubaoAudioSeparationEndpoint, Prompt: "分离人声", Audios: []MediaReference{audio},
	})
	if spec["outputFormat"] != "wav" {
		t.Fatalf("outputFormat = %#v", spec["outputFormat"])
	}
}

func TestRunningHubDoubaoSeparationRejectsPCM(t *testing.T) {
	audio := MediaReference{URL: "media.wav", Kind: "audio", MIMEType: "audio/wav"}
	_, err := runningHubStandardCreate("runninghub-standard-audio", CapabilityAudio, GenerationRequest{
		Model:           RunningHubDoubaoAudioSeparationEndpoint,
		Prompt:          "分离人声",
		Audios:          []MediaReference{audio},
		ProviderOptions: map[string]map[string]any{"runninghub-standard-audio": {"outputFormat": "pcm"}},
	})
	if err == nil || !strings.Contains(err.Error(), "音频格式不受支持") {
		t.Fatalf("error = %v", err)
	}
}

func TestRunningHubDoubaoRejectsOversizedSeparationAudio(t *testing.T) {
	audio := MediaReference{URL: "media.wav", Kind: "audio", MIMEType: "audio/wav", Metadata: map[string]any{"bytes": float64(95420416)}}
	_, err := runningHubStandardCreate("runninghub-standard-audio", CapabilityAudio, GenerationRequest{
		Model: RunningHubDoubaoAudioSeparationEndpoint, Prompt: "分离人声", Audios: []MediaReference{audio},
	})
	if err == nil || !strings.Contains(err.Error(), "不能超过 90MB") {
		t.Fatalf("error = %v", err)
	}
}

func TestRunningHubDoubaoRejectsUnsupportedVideoResolution(t *testing.T) {
	video := MediaReference{URL: "media.mp4", Kind: "video", MIMEType: "video/mp4", Metadata: map[string]any{"durationMs": float64(10000), "width": float64(3840), "height": float64(2160)}}
	_, err := runningHubStandardCreate("runninghub-standard-video", CapabilityVideo, GenerationRequest{
		Model: RunningHubDoubaoVideoDubbingEndpoint, Videos: []MediaReference{video},
	})
	if err == nil || !strings.Contains(err.Error(), "暂不支持 4K") {
		t.Fatalf("error = %v", err)
	}
}

func TestRunningHubDoubaoRejectsTooLongSourceAudio(t *testing.T) {
	audio := MediaReference{URL: "media.wav", Kind: "audio", MIMEType: "audio/wav", Metadata: map[string]any{"durationMs": float64(361000)}}
	_, err := runningHubStandardCreate("runninghub-standard-audio", CapabilityAudio, GenerationRequest{
		Model: RunningHubDoubaoAudioSeparationEndpoint, Prompt: "分离人声", Audios: []MediaReference{audio},
	})
	if err == nil || !strings.Contains(err.Error(), "需要为 2～360 秒") {
		t.Fatalf("error = %v", err)
	}
}

func TestRunningHubDoubaoPromptLengthIsBounded(t *testing.T) {
	audio := MediaReference{URL: "media.wav", Kind: "audio", MIMEType: "audio/wav"}
	_, err := runningHubStandardCreate("runninghub-standard-audio", CapabilityAudio, GenerationRequest{
		Model: RunningHubDoubaoAudioSeparationEndpoint, Prompt: strings.Repeat("测", 5001), Audios: []MediaReference{audio},
	})
	if err == nil || !strings.Contains(err.Error(), "不能超过 5000 个字符") {
		t.Fatalf("error = %v", err)
	}
}

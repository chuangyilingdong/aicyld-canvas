package protocol

import (
	"context"
	"testing"
)

func TestRunningHubHappyWanTextToVideoPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:    CapabilityVideo,
		Model:         "alibaba/happywan-standard/text-to-video",
		Prompt:        "镜头缓慢推进",
		AspectRatio:   "16:9",
		Resolution:    "720p",
		Duration:      10,
		GenerateAudio: true,
		Watermark:     false,
		Extra:         map[string]any{"return_last_frame": true},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["duration"] != "10" || body["aspectRatio"] != "16:9" || body["resolution"] != "720p" ||
		body["audio"] != true || body["returnLastFrame"] != true || body["outputFormat"] != "mp4" ||
		body["watermark"] != false {
		t.Fatalf("HappyWan t2v payload = %#v", body)
	}
}

func TestRunningHubHappyWanAutoDurationAndFirstLastFrame(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:  CapabilityVideo,
		Model:       "alibaba/happywan-prime/image-to-video",
		AspectRatio: "adaptive",
		Resolution:  "1080p",
		Images: []MediaReference{
			{URL: "https://media.example/first.png", Role: "first_frame"},
			{URL: "https://media.example/last.png", Role: "last_frame"},
		},
		Operation: "first_last_frame",
		Extra:     map[string]any{"videoSeconds": "-1"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["duration"] != "auto" || body["firstFrameUrl"] != "https://media.example/first.png" ||
		body["lastFrameUrl"] != "https://media.example/last.png" {
		t.Fatalf("HappyWan i2v payload = %#v", body)
	}
}

func TestRunningHubHappyWanReferenceEditPayload(t *testing.T) {
	adapter, _ := Builtins().Get("runninghub-standard-video")
	spec, err := adapter.BuildCreate(context.Background(), RequestContext{Request: GenerationRequest{
		Capability:    CapabilityVideo,
		Model:         "alibaba/happywan-standard/reference-to-video",
		Prompt:        "只替换风衣颜色",
		AspectRatio:   "16:9",
		Resolution:    "720p",
		Duration:      5,
		GenerateAudio: true,
		Operation:     "inpaint",
		Images:        []MediaReference{{URL: "https://media.example/character.png"}},
		Videos:        []MediaReference{{URL: "https://media.example/source.mp4"}},
		Audios:        []MediaReference{{URL: "https://media.example/voice.mp3"}},
		Extra:         map[string]any{"return_last_frame": true},
	}})
	if err != nil {
		t.Fatal(err)
	}
	body := object(spec.Body)
	if body["referenceTaskType"] != "edit" || body["duration"] != "auto" || body["aspectRatio"] != "adaptive" ||
		body["audio"] != true || body["returnLastFrame"] != true {
		t.Fatalf("HappyWan reference edit payload = %#v", body)
	}
	images, _ := body["imageUrls"].([]string)
	videos, _ := body["videoUrls"].([]string)
	audios, _ := body["audioUrls"].([]string)
	if len(images) != 1 || len(videos) != 1 || len(audios) != 1 {
		t.Fatalf("HappyWan references = %#v", body)
	}
}

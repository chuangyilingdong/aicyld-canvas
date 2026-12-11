package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/platformchannels"
)

func TestSyncPlatformChannelsAtStartupRepairsFlashDuration(t *testing.T) {
	svc, db := newChannelModelTestService(t)
	svc.dataDir = t.TempDir()
	legacy := `{"version":1,"video":{"duration":{"selection":"enum","values":[4,5,6,7,8,9,10,11,12],"default":5},"ratios":["adaptive"],"defaultRatio":"adaptive","resolutions":["720p"],"defaultResolution":"720p","operations":["reference_to_video"],"defaultOperation":"reference_to_video"}}`
	document := map[string]any{
		"version": 1,
		"channels": []any{map[string]any{
			"id": "aicyld-runninghub", "name": "RunningHub 标准模型", "baseUrl": "https://www.runninghub.cn",
			"apiFormat": "openai", "enabled": true, "models": []string{"rh-seedance-2.5-flash-multi"},
			"modelProfiles": []any{map[string]any{
				"model": "rh-seedance-2.5-flash-multi", "displayName": "seedance2.5-flash/多模态视频 Token",
				"capability": "video", "protocol": "runninghub-standard-video",
				"providerModelKey": "bytedance/seedance-2.5-flash-token/multimodal-video",
				"capabilityConfig": json.RawMessage(legacy),
			}},
		}},
	}
	body, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(svc.dataDir, platformchannels.FileName), body, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := svc.SyncPlatformChannelsAtStartup(); err != nil {
		t.Fatal(err)
	}
	var channelModel model.ChannelModel
	if err := db.First(&channelModel, "channel_id = ? AND model_key = ?", "aicyld-runninghub", "rh-seedance-2.5-flash-multi").Error; err != nil {
		t.Fatal(err)
	}
	var config map[string]any
	if err := json.Unmarshal([]byte(channelModel.CapabilityConfigJSON), &config); err != nil {
		t.Fatal(err)
	}
	video, _ := config["video"].(map[string]any)
	duration, _ := video["duration"].(map[string]any)
	values, _ := duration["values"].([]any)
	contains := func(target int) bool {
		for _, value := range values {
			if number, ok := value.(float64); ok && int(number) == target {
				return true
			}
		}
		return false
	}
	if len(values) != 28 || !contains(-1) || !contains(30) {
		t.Fatalf("startup mirror duration = %#v", duration)
	}
}
func TestSyncPlatformChannelsMirrorsSystemChannelAndModelVariant(t *testing.T) {
	svc, db := newChannelModelTestService(t)
	svc.dataDir = t.TempDir()
	warnings := svc.SyncPlatformChannels([]PlatformChannelInput{{
		ID: "aicyld-video", Name: "Platform Video", BaseURL: "https://example.com/v1",
		APIKey: "platform-secret", Enabled: true,
		Models: []PlatformChannelModel{{
			Model: "seedance-2.0", DisplayName: "Seedance", Capability: "video", Protocol: "newapi-channel-2",
			Variants: []platformchannels.ModelVariant{{
				Selector: map[string]string{"operation": "image_to_video"}, ProviderModelKey: "seedance-2.0-i2v",
			}},
		}},
	}})
	if len(warnings) != 0 {
		t.Fatalf("sync warnings = %v", warnings)
	}
	var channel model.ModelChannel
	if err := db.First(&channel, "id = ?", "aicyld-video").Error; err != nil {
		t.Fatal(err)
	}
	if channel.Scope != model.ChannelScopeSystem || !channel.Enabled || channel.Name != "Platform Video" {
		t.Fatalf("system channel = %+v", channel)
	}
	var channelModel model.ChannelModel
	if err := db.First(&channelModel, "channel_id = ? AND model_key = ?", channel.ID, "seedance-2.0").Error; err != nil {
		t.Fatal(err)
	}
	if channelModel.Protocol != model.ChannelInterfaceNewAPIChannel2 || channelModel.Capability != "video" {
		t.Fatalf("mirrored model = %+v", channelModel)
	}
}


func TestSyncPlatformChannelsAtStartupRepairsDoubaoVoiceOverCapability(t *testing.T) {
	svc, db := newChannelModelTestService(t)
	svc.dataDir = t.TempDir()
	document := map[string]any{
		"version": 1,
		"channels": []any{map[string]any{
			"id": "aicyld-runninghub", "name": "RunningHub 标准模型", "baseUrl": "https://www.runninghub.cn",
			"apiFormat": "openai", "enabled": true,
			"models": []string{"rh-doubao-seed-audio-1.5-generation", "rh-doubao-seed-audio-1.5-separation", "rh-doubao-seed-audio-1.5-voice-over"},
			"modelProfiles": []any{
				map[string]any{"model": "rh-doubao-seed-audio-1.5-generation", "capability": "audio", "protocol": "runninghub-standard-audio", "providerModelKey": "bytedance/doubao-seed-audio-1.5/audio-generation"},
				map[string]any{"model": "rh-doubao-seed-audio-1.5-separation", "capability": "audio", "protocol": "runninghub-standard-audio", "providerModelKey": "bytedance/doubao-seed-audio-1.5/audio-separation"},
				map[string]any{"model": "rh-doubao-seed-audio-1.5-voice-over", "capability": "video", "protocol": "runninghub-standard-video", "providerModelKey": "bytedance/doubao-seed-audio-1.5/video-voice-over", "capabilityConfig": map[string]any{"version": 1}},
			},
		}},
	}
	body, err := json.Marshal(document)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(svc.dataDir, platformchannels.FileName), body, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := svc.SyncPlatformChannelsAtStartup(); err != nil {
		t.Fatal(err)
	}
	for _, modelKey := range []string{"rh-doubao-seed-audio-1.5-generation", "rh-doubao-seed-audio-1.5-separation", "rh-doubao-seed-audio-1.5-voice-over"} {
		var row model.ChannelModel
		if err := db.First(&row, "channel_id = ? AND model_key = ?", "aicyld-runninghub", modelKey).Error; err != nil {
			t.Fatal(err)
		}
		if row.Capability != "audio" || row.Protocol != "runninghub-standard-audio" {
			t.Fatalf("%s capability/protocol = %s/%s", modelKey, row.Capability, row.Protocol)
		}
		if row.CapabilityConfigJSON == "" || row.CapabilityConfigJSON == "null" {
			t.Fatalf("%s lost capability config", modelKey)
		}
	}
}

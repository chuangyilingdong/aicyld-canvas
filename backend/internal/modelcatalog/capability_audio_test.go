package modelcatalog

import "testing"

func TestAudioCapabilityConfigRoundTripsReferences(t *testing.T) {
	input := &ModelCapabilityConfig{
		Version: 1,
		Audio: &AudioCapabilityConfig{
			PromptRequired: true,
			References: AudioReferenceConfig{
				PromptMaxChars:               5000,
				MinVideos:                    1,
				MaxVideos:                    1,
				MaxVideoBytes:                200 * 1024 * 1024,
				MinVideoDurationSeconds:      4,
				MaxVideoDurationSeconds:      360,
				MaxVideoTotalDurationSeconds: 360,
				MinAudios:                    1,
				MaxAudios:                    1,
				MaxAudioBytes:                90 * 1024 * 1024,
				MinAudioDurationSeconds:      2,
				MaxAudioDurationSeconds:      360,
				MaxAudioTotalDurationSeconds: 360,
			},
		},
	}
	normalized, err := NormalizeModelCapabilityConfigForModel("audio", "runninghub-standard-audio", runningHubAudioTestModel, input)
	if err != nil {
		t.Fatal(err)
	}
	if normalized == nil || normalized.Audio == nil || normalized.Audio.References.MaxAudios != 1 || normalized.Audio.References.MaxVideos != 1 || normalized.Audio.References.MaxAudioDurationSeconds != 360 {
		t.Fatalf("normalized audio config = %#v", normalized)
	}
	spec, err := CapabilitySpecFromModelCapabilityConfig(normalized, "audio")
	if err != nil {
		t.Fatal(err)
	}
	if spec.Inputs["audio"].Min != 1 || spec.Inputs["audio"].Max != 1 {
		t.Fatalf("audio input constraints = %#v", spec.Inputs)
	}
	if spec.Inputs["video"].Min != 1 || spec.Inputs["video"].Max != 1 {
		t.Fatalf("video input constraints = %#v", spec.Inputs)
	}
}

func TestLegacyAudioProfileNormalizesToEmptyReferences(t *testing.T) {
	normalized, err := NormalizeModelCapabilityConfigForModel("audio", "runninghub-standard-audio", "legacy-audio", &ModelCapabilityConfig{Version: 1})
	if err != nil {
		t.Fatal(err)
	}
	if normalized == nil || normalized.Audio == nil {
		t.Fatalf("normalized legacy audio config = %#v", normalized)
	}
	spec, err := CapabilitySpecFromModelCapabilityConfig(normalized, "audio")
	if err != nil {
		t.Fatal(err)
	}
	if len(spec.Inputs) != 0 {
		t.Fatalf("legacy audio input constraints = %#v", spec.Inputs)
	}
}

const runningHubAudioTestModel = "bytedance/doubao-seed-audio-1.5/audio-separation"

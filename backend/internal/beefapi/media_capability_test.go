package beefapi

import "testing"

func TestValidateMediaRequestCapabilityAllowsAudioToolsWithMultipleStemOutputs(t *testing.T) {
	model := MediaModelCapability{
		Version: "audio-v1",
		Capabilities: map[string]MediaCapability{
			"audio": {
				Operations:     []string{"stem_separation"},
				Options:        []string{"output_format", "sample_rate"},
				ReferenceKinds: []string{"audio"},
				MaxOutputs:     6,
			},
		},
	}
	request := MediaRequest{MediaType: "audio", Operation: "stem_separation", Options: map[string]any{"output_format": "mp3", "sample_rate": "16000"}}
	if err := validateMediaRequestCapability(request, model, []LocalMediaReference{{MediaReference: MediaReference{Kind: "audio"}}}); err != nil {
		t.Fatalf("declared multi-output audio tool rejected: %v", err)
	}
	model.Capabilities["audio"] = MediaCapability{Operations: []string{"stem_separation"}, MaxOutputs: 0}
	if err := validateMediaRequestCapability(request, model, nil); err == nil {
		t.Fatal("audio capability without output capacity accepted")
	}
}

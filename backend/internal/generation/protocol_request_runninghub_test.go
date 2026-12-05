package generation

import "testing"

func TestProtocolRequestCarriesRunningHubAudioLyrics(t *testing.T) {
	request := ProtocolRequestFromInput(Input{
		Mode:   "audio",
		Prompt: "billing audit",
		Config: Config{
			Model:       "rh-mureka-v9-song",
			AudioLyrics: "RunningHub billing audit",
			AudioSpeed:  "1",
			Count:       "1",
		},
	})
	if got := request.Extra["audioLyrics"]; got != "RunningHub billing audit" {
		t.Fatalf("audioLyrics = %#v", got)
	}
}

func TestProtocolRequestCarriesRunningHubEditableAudioControls(t *testing.T) {
	request := ProtocolRequestFromInput(Input{
		Mode:   "audio",
		Prompt: "dub this video",
		Config: Config{
			Model:           "rh-doubao-seed-audio-1.5-voice-over",
			AudioFormat:     "ogg_opus",
			AudioSampleRate: "48000",
			AudioSpeed:      "1.1",
			AudioPitch:      "3",
			AudioVolume:     "0.9",
		},
	})
	for key, want := range map[string]any{
		"audioFormat":     "ogg_opus",
		"audioSampleRate": "48000",
		"audioSpeed":      "1.1",
		"audioPitch":      "3",
		"audioVolume":     "0.9",
	} {
		if got := request.Extra[key]; got != want {
			t.Fatalf("%s = %#v, want %#v", key, got, want)
		}
	}
}

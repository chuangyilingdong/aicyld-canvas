package task

import "testing"

func TestCanonicalOutputsKeepsEveryAudioStem(t *testing.T) {
	outputs := CanonicalOutputs(`{"mode":"audio","audio":"https://media.example/vocals.wav","audios":["https://media.example/vocals.wav","https://media.example/music.wav","https://media.example/effects.wav"]}`, "canvas_audio")
	if len(outputs) != 3 {
		t.Fatalf("outputs = %#v", outputs)
	}
	for index, output := range outputs {
		if output.OutputIndex != index || output.MediaType != "audio" || output.ProviderArtifactRef == "" {
			t.Fatalf("output[%d] = %#v", index, output)
		}
	}
}

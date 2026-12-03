package generation

import (
	"context"
	"testing"

	"infinite-canvas/backend/internal/protocol"
)

func TestFinishProtocolResultPreservesAudioTrackLabels(t *testing.T) {
	result := &protocol.Result{Audios: []protocol.MediaReference{
		{DataURL: h3SyntheticAudio(), Kind: "audio", Name: "人声", Metadata: map[string]any{"label": "人声", "labelKey": "speaker"}},
		{DataURL: h3SyntheticAudio(), Kind: "audio", Name: "合轨", Metadata: map[string]any{"label": "合轨", "labelKey": "composite"}},
	}}
	output, err := FinishProtocolResult(context.Background(), Config{AudioFormat: "wav"}, "audio", "audio-label-task", result, DefaultVideoPollPolicy())
	if err != nil {
		t.Fatal(err)
	}
	audios, _ := output["audios"].([]interface{})
	if len(audios) != 2 {
		t.Fatalf("audios = %#v", output["audios"])
	}
	first, _ := audios[0].(map[string]interface{})
	second, _ := audios[1].(map[string]interface{})
	if first["label"] != "人声" || first["labelKey"] != "speaker" || second["label"] != "合轨" || second["labelKey"] != "composite" {
		t.Fatalf("audio labels = %#v", audios)
	}
}

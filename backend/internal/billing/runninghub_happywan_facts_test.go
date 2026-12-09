package billing

import (
	"encoding/json"
	"testing"
)

func TestFactsHappyWanAutoDurationAndReferenceVideoSeconds(t *testing.T) {
	raw, _ := json.Marshal(map[string]any{
		"mode": "video",
		"config": map[string]any{
			"providerModelKey": "alibaba/happywan-prime/reference-to-video",
			"videoSeconds":     "-1",
			"vquality":         "720p",
			"size":             "adaptive",
		},
		"referenceVideos": []any{
			map[string]any{"durationMs": 4000},
			map[string]any{"durationMs": 6500},
		},
	})
	facts := Facts(&TaskSnapshot{Type: "canvas_video", Operation: "reference_to_video", Provider: "managed", Model: "rh-happywan-prime-ref", InputJSON: string(raw)})
	if facts["durationSeconds"] != 45 || facts["sourceDurationSeconds"] != 10.5 {
		t.Fatalf("HappyWan facts = %#v", facts)
	}
}

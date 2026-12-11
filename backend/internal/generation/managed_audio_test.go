package generation

import (
	"context"
	"testing"

	"infinite-canvas/backend/internal/beefapi"
)

func TestManagedAudioStemSeparationBuildsDeclaredRequestAndAudioReference(t *testing.T) {
	input := Input{
		Mode:   "audio",
		Prompt: "只分离人声和伴奏",
		Config: Config{
			Model:       "seed-audio-1.5-stem-separation",
			AudioFormat: "wav",
		},
		ReferenceAudios: []Media{{
			ID:         "audio-source",
			Name:       "minimal.mp3",
			StorageKey: "resource:audio-source",
			MimeType:   "audio/mpeg",
			Bytes:      49390,
			DurationMs: 3000,
		}},
		Metadata: map[string]interface{}{"audioOperation": "stem_separation", "audioSampleRate": "16000"},
	}
	base := beefapi.MediaRequest{TaskRef: "task-ref", MediaType: "audio", Model: input.Config.Model, Operation: "stem_separation"}
	request, refs, err := managedAudioStemSeparationRequest(context.Background(), input, base)
	if err != nil {
		t.Fatal(err)
	}
	if request.TaskRef != "task-ref" || request.MediaType != "audio" || request.Model != input.Config.Model || request.Operation != "stem_separation" {
		t.Fatalf("request identity changed: %#v", request)
	}
	if request.Options["output_format"] != "wav" || request.Options["sample_rate"] != 16000 {
		t.Fatalf("options=%#v", request.Options)
	}
	if request.Input.Prompt != input.Prompt {
		t.Fatalf("prompt=%q", request.Input.Prompt)
	}
	if len(refs) != 1 || refs[0].Kind != "audio" || refs[0].Role != "source" || refs[0].StorageKey != "resource:audio-source" {
		t.Fatalf("refs=%#v", refs)
	}
}

func TestManagedAudioStemSeparationRejectsInvalidReferenceAndFormat(t *testing.T) {
	base := beefapi.MediaRequest{TaskRef: "task-ref", MediaType: "audio", Model: "seed-audio-1.5-stem-separation", Operation: "stem_separation"}
	if _, _, err := managedAudioStemSeparationRequest(context.Background(), Input{Config: Config{AudioFormat: "mp3"}}, base); err == nil {
		t.Fatal("missing source audio accepted")
	}
	input := Input{
		Config:          Config{AudioFormat: "ogg_opus"},
		ReferenceAudios: []Media{{StorageKey: "resource:audio-source"}},
	}
	if _, _, err := managedAudioStemSeparationRequest(context.Background(), input, base); err == nil {
		t.Fatal("unsupported output format accepted")
	}
	input.Config.AudioFormat = "mp3"
	input.Metadata = map[string]interface{}{"audioSampleRate": "not-a-number"}
	if _, _, err := managedAudioStemSeparationRequest(context.Background(), input, base); err == nil {
		t.Fatal("non-numeric sample rate accepted")
	}
}

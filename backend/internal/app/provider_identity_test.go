package app

import (
	"testing"

	"infinite-canvas/backend/internal/model"
)

func TestHydrateTaskProviderRequestIDUsesImageJobIdentity(t *testing.T) {
	service := &Service{}
	task := &model.Task{ImageJobID: "runninghub-job"}
	service.hydrateTaskProviderRequestID(task)
	if task.ProviderRequestID != task.ImageJobID {
		t.Fatalf("provider identity = %q, want %q", task.ProviderRequestID, task.ImageJobID)
	}
}

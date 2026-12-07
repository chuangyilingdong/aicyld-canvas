package project

import (
	"encoding/json"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
)

func TestRelabelAssetCategoryPayloadPreservesDataAndUpdatesCategory(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	raw := `{"id":"asset-1","title":"角色","category":"material","data":{"storageKey":"resource:one"},"metadata":{"favorite":true}}`
	updated := relabelAssetCategoryPayload(raw, model.AssetCategoryCharacter, now)
	var payload map[string]any
	if err := json.Unmarshal([]byte(updated), &payload); err != nil {
		t.Fatal(err)
	}
	if payload["category"] != string(model.AssetCategoryCharacter) {
		t.Fatalf("category = %#v, want character", payload["category"])
	}
	data, ok := payload["data"].(map[string]any)
	if !ok || data["storageKey"] != "resource:one" {
		t.Fatalf("media data was not preserved: %#v", payload["data"])
	}
	metadata, ok := payload["metadata"].(map[string]any)
	if !ok || metadata["favorite"] != true {
		t.Fatalf("metadata was not preserved: %#v", payload["metadata"])
	}
	if payload["updatedAt"] != now.Format(time.RFC3339Nano) {
		t.Fatalf("updatedAt = %#v", payload["updatedAt"])
	}
}

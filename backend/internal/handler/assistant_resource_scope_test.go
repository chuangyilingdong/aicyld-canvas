package handler

import (
	"testing"

	"infinite-canvas/backend/internal/app"
)

func TestAssistantTurnInputWithAttachmentsAddsOnlyVerifiedResourceIDs(t *testing.T) {
	input := assistantTurnInputWithAttachments(nil, nil, []app.AssistantAttachment{
		{ResourceID: " res-a ", AssetID: "asset-a"},
		{ResourceID: "res-a"},
		{ResourceID: "res-b", NodeID: "node-b"},
	})
	if len(input.ResourceIDs) != 2 || input.ResourceIDs[0] != "res-a" || input.ResourceIDs[1] != "res-b" {
		t.Fatalf("resource scope = %v", input.ResourceIDs)
	}
	if len(input.AssetIDs) != 0 {
		t.Fatalf("attachment assets must still pass through explicit reference validation: %v", input.AssetIDs)
	}
}

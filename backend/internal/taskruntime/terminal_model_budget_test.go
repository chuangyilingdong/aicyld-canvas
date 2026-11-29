package taskruntime

import (
	"testing"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/observability"
)

func TestTerminalModelOutcomeFeedsMagiErrorBudget(t *testing.T) {
	before := observability.Default.Snapshot().ModelBudgets["magi-2"]
	recordTerminalModelOutcome(&model.Task{Model: "rh-magi-2-reference-to-video"}, false, true, generation.CategoryProviderUnavailable)
	after := observability.Default.Snapshot().ModelBudgets["magi-2"]
	if after.Samples <= before.Samples || after.UpstreamErrors <= before.UpstreamErrors {
		t.Fatalf("MAGI budget did not advance: before=%+v after=%+v", before, after)
	}
}

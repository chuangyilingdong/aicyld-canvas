package observability

import (
	"errors"
	"testing"
	"time"
)

func TestSnapshotReportsCacheHitRatesRecoveryDurationAndMagiBudget(t *testing.T) {
	registry := New()
	for index := 0; index < 5; index++ {
		registry.Add("reference_upload.requests", 1)
	}
	registry.Add("reference_upload.cache_hits", 2)
	registry.Add("reference_upload.flight_joins", 1)
	for index := 0; index < 4; index++ {
		registry.Add("balance_cache.requests", 1)
	}
	registry.Add("balance_cache.fresh_hits", 3)
	registry.Add("balance_cache.flight_joins", 1)

	registry.ObserveScan("image", 20*time.Millisecond, nil)
	registry.ObserveScan("image", 40*time.Millisecond, errors.New("deferred"))
	for index := 0; index < 8; index++ {
		registry.RecordModelOutcome("rh-magi-2", true, false, "")
	}
	for index := 0; index < 3; index++ {
		registry.RecordModelOutcome("rh-magi-2", false, true, "provider_unavailable")
	}

	snapshot := registry.Snapshot()
	if got := snapshot.Rates["reference_upload_dedupe"].Ratio; got != 0.6 {
		t.Fatalf("upload dedupe ratio = %v, want 0.6", got)
	}
	if got := snapshot.Rates["balance_cache"].Ratio; got != 1 {
		t.Fatalf("balance cache ratio = %v, want 1", got)
	}
	image := snapshot.Scans["image"]
	if image.Count != 2 || image.Failures != 1 || image.AverageMs != 30 || image.LastMs != 40 || image.MaxMs != 40 {
		t.Fatalf("image scan stats = %+v", image)
	}
	budget := snapshot.ModelBudgets["magi-2"]
	if budget.Samples != 11 || budget.UpstreamErrors != 3 || budget.FailureRate != 0.2727 {
		t.Fatalf("magi budget = %+v", budget)
	}
	if budget.MaxFailureRate != defaultMagi2ErrorBudget || budget.State != "exhausted" || budget.Enforcement != "monitor_only" {
		t.Fatalf("magi budget policy = %+v", budget)
	}
	if budget.ErrorCategories["provider_unavailable"] != 3 {
		t.Fatalf("magi categories = %#v", budget.ErrorCategories)
	}
}

func TestModelBudgetWindowIsBoundedAndIgnoresOtherModels(t *testing.T) {
	registry := New()
	for index := 0; index < modelBudgetWindow+10; index++ {
		registry.RecordModelOutcome("rh-magi-2", true, false, "")
	}
	registry.RecordModelOutcome("seedream-v5.5/image-to-image", false, true, "provider_unavailable")
	budget := registry.Snapshot().ModelBudgets["magi-2"]
	if budget.Samples != modelBudgetWindow || budget.UpstreamErrors != 0 || budget.State != "healthy" {
		t.Fatalf("bounded budget = %+v", budget)
	}
	if _, exists := registry.Snapshot().ModelBudgets["seedream-v5.5/image-to-image"]; exists {
		t.Fatal("only models with an explicit error budget should be exposed")
	}
}

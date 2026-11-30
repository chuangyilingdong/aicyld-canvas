package database

import (
	"testing"

	"infinite-canvas/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestRecoveryScanIndexesCoverSchedulers(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:recovery-indexes-"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Task{}, &model.CanvasWorkflowRun{}, &model.SmartFilmProductionRun{}); err != nil {
		t.Fatal(err)
	}
	if err := ensureRecoveryScanIndexes(db); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"idx_tasks_recovery_type_status_id":       "tasks",
		"idx_tasks_recovery_due":                  "tasks",
		"idx_tasks_delivery_status_id":            "tasks",
		"idx_canvas_workflow_runs_status_created": "canvas_workflow_runs",
		"idx_smart_film_runs_asset_scan":          "smart_film_production_runs",
		"idx_smart_film_runs_storyboard_scan":     "smart_film_production_runs",
	}
	for name, table := range want {
		exists, err := sqliteHasNamedIndex(db, table, name)
		if err != nil {
			t.Fatal(err)
		}
		if !exists {
			t.Fatalf("missing %s on %s", name, table)
		}
	}
	if CurrentSchemaVersion != 52 {
		t.Fatalf("schema version = %d, want 52", CurrentSchemaVersion)
	}
}

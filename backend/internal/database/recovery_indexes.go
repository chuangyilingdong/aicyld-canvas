package database

import "gorm.io/gorm"

func ensureRecoveryScanIndexes(tx *gorm.DB) error {
	indexes := []struct {
		table string
		name  string
		sql   string
	}{
		{
			table: "tasks", name: "idx_tasks_recovery_type_status_id",
			sql: "CREATE INDEX idx_tasks_recovery_type_status_id ON tasks(type, status, id)",
		},
		{
			table: "tasks", name: "idx_tasks_recovery_due",
			sql: "CREATE INDEX idx_tasks_recovery_due ON tasks(status, next_poll_at, id)",
		},
		{
			table: "tasks", name: "idx_tasks_delivery_status_id",
			sql: "CREATE INDEX idx_tasks_delivery_status_id ON tasks(status, id) WHERE result_json <> ''",
		},
		{
			table: "canvas_workflow_runs", name: "idx_canvas_workflow_runs_status_created",
			sql: "CREATE INDEX idx_canvas_workflow_runs_status_created ON canvas_workflow_runs(status, created_at, id)",
		},
		{
			table: "smart_film_production_runs", name: "idx_smart_film_runs_asset_scan",
			sql: "CREATE INDEX idx_smart_film_runs_asset_scan ON smart_film_production_runs(status, asset_status, updated_at, id)",
		},
		{
			table: "smart_film_production_runs", name: "idx_smart_film_runs_storyboard_scan",
			sql: "CREATE INDEX idx_smart_film_runs_storyboard_scan ON smart_film_production_runs(status, storyboard_status, updated_at, id)",
		},
	}
	for _, index := range indexes {
		if !tx.Migrator().HasTable(index.table) {
			continue
		}
		if err := ensureSQLiteIndex(tx, index.table, index.name, index.sql); err != nil {
			return err
		}
	}
	return nil
}

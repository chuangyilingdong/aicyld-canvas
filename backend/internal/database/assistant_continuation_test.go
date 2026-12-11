package database

import (
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/testutil"
	"path/filepath"
	"testing"
)

func TestContinuationMigrationPreservesHistoryAndChecksReceiptStructure(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "v17.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	testutil.CloseDBOnCleanup(t, db)
	if err != nil {
		t.Fatal(err)
	}
	sql, _ := db.DB()
	defer sql.Close()
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err = db.Migrator().DropTable(&model.AssistantContinuation{}); err != nil {
		t.Fatal(err)
	}
	if err = db.Exec("DELETE FROM local_schema_migrations WHERE version >= 18").Error; err != nil {
		t.Fatal(err)
	}
	var before []localSchemaMigration
	db.Order("version").Find(&before)
	if err = db.Create(&model.AssistantTurn{TurnID: "aabbccdd", UserID: "local", CanvasID: "canvas", State: "settled"}).Error; err != nil {
		t.Fatal(err)
	}
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err = RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var after []localSchemaMigration
	db.Order("version").Find(&after)
	if len(after) != len(before)+40 || after[len(before)].Name != "assistant-generation-continuations" || after[len(before)+1].Name != "assistant-continuation-intent-fence" || after[len(before)+2].Name != "assistant-production-authorization" || after[len(before)+3].Name != "skill-market-release-metadata" || after[len(before)+7].Name != "reconcile-preview-assistant-schema" || after[len(before)+8].Name != "task-recovery-outcome" || after[len(before)+9].Name != "task-beefapi-settlement" || after[len(before)+10].Name != "managed-media-query-identity" || after[len(before)+11].Name != "skill-market-review-submissions" || after[len(before)+12].Name != "canvas-onboarding-events" || after[len(before)+13].Name != "agent-operation-query-index" || after[len(before)+14].Name != "agent-operation-result-compression" || after[len(before)+15].Name != "canvas-media-asset-identity" || after[len(before)+16].Name != "smart-film-batches" || after[len(before)+17].Name != "asset-candidate-previews" || after[len(before)+18].Name != "smart-film-production-runs" || after[len(before)+19].Name != "smart-film-production-stages" || after[len(before)+20].Name != "smart-film-orchestration-controls" || after[len(before)+21].Name != "smart-film-project-source" || after[len(before)+22].Name != "smart-film-batch-budget" || after[len(before)+23].Name != "asset-candidate-preview-history" || after[len(before)+24].Name != "project-unit-artifacts" || after[len(before)+25].Name != "smart-film-production-run-archive" || after[len(before)+26].Name != "shot-review" || after[len(before)+27].Name != "repair-video-only-stale-storyboards" || after[len(before)+28].Name != "repair-gpt-image-26-reference-capability" || after[len(before)+29].Name != "project-video-resolution" || after[len(before)+30].Name != "smart-film-atomic-budget-ledger" || after[len(before)+31].Name != "external-agent-daily-usage" || after[len(before)+32].Name != "unify-image-provider-request-id" || after[len(before)+34].Name != "assistant-production-mandates" || after[len(before)+35].Name != "assistant-tool-approvals" || after[len(before)+39].Name != "assistant-resource-scope" {
		t.Fatal("migration identity")
	}
	for i, row := range before {
		if row.Name != after[i].Name || !row.AppliedAt.Equal(after[i].AppliedAt) {
			t.Fatal("historical ledger changed")
		}
	}
	var turn model.AssistantTurn
	if err = db.First(&turn, "turn_id = ?", "aabbccdd").Error; err != nil || turn.State != "settled" {
		t.Fatal("history changed", err)
	}
	if err = db.Exec("ALTER TABLE assistant_continuations DROP COLUMN manifest_json").Error; err != nil {
		t.Fatal(err)
	}
	if RequireLocalSchema(db) == nil {
		t.Fatal("missing manifest accepted as ready")
	}
}

func TestContinuationIntentFenceMigrationPreservesV18History(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "v18.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	testutil.CloseDBOnCleanup(t, db)
	if err != nil {
		t.Fatal(err)
	}
	sql, _ := db.DB()
	defer sql.Close()
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err = db.Create(&model.AssistantTurn{TurnID: "old", UserID: "local", CanvasID: "canvas", State: "settled"}).Error; err != nil {
		t.Fatal(err)
	}
	if err = db.Exec("ALTER TABLE assistant_turns DROP COLUMN continuation_invalidated").Error; err != nil {
		t.Fatal(err)
	}
	if RequireLocalSchema(db) == nil {
		t.Fatal("missing fence accepted")
	}
	if err = db.Exec("DELETE FROM local_schema_migrations WHERE version >= 19").Error; err != nil {
		t.Fatal(err)
	}
	var before []localSchemaMigration
	db.Order("version").Find(&before)
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var turn model.AssistantTurn
	if err = db.First(&turn, "turn_id = ?", "old").Error; err != nil || turn.State != "settled" || turn.ContinuationInvalidated {
		t.Fatal("old history damaged", turn, err)
	}
	if err = db.Model(&turn).Update("continuation_invalidated", true).Error; err != nil {
		t.Fatal(err)
	}
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err = db.First(&turn, "turn_id = ?", "old").Error; err != nil || !turn.ContinuationInvalidated {
		t.Fatal("migration reset revocation", err)
	}
	var after []localSchemaMigration
	db.Order("version").Find(&after)
	if len(after) != len(before)+39 || after[len(before)].Name != "assistant-continuation-intent-fence" || after[len(before)+1].Name != "assistant-production-authorization" || after[len(before)+2].Name != "skill-market-release-metadata" || after[len(before)+6].Name != "reconcile-preview-assistant-schema" || after[len(before)+7].Name != "task-recovery-outcome" || after[len(before)+8].Name != "task-beefapi-settlement" || after[len(before)+9].Name != "managed-media-query-identity" || after[len(before)+10].Name != "skill-market-review-submissions" || after[len(before)+11].Name != "canvas-onboarding-events" || after[len(before)+12].Name != "agent-operation-query-index" || after[len(before)+13].Name != "agent-operation-result-compression" || after[len(before)+14].Name != "canvas-media-asset-identity" || after[len(before)+15].Name != "smart-film-batches" || after[len(before)+16].Name != "asset-candidate-previews" || after[len(before)+17].Name != "smart-film-production-runs" || after[len(before)+18].Name != "smart-film-production-stages" || after[len(before)+19].Name != "smart-film-orchestration-controls" || after[len(before)+20].Name != "smart-film-project-source" || after[len(before)+21].Name != "smart-film-batch-budget" || after[len(before)+22].Name != "asset-candidate-preview-history" || after[len(before)+23].Name != "project-unit-artifacts" || after[len(before)+24].Name != "smart-film-production-run-archive" || after[len(before)+25].Name != "shot-review" || after[len(before)+26].Name != "repair-video-only-stale-storyboards" || after[len(before)+27].Name != "repair-gpt-image-26-reference-capability" || after[len(before)+28].Name != "project-video-resolution" || after[len(before)+29].Name != "smart-film-atomic-budget-ledger" || after[len(before)+30].Name != "external-agent-daily-usage" || after[len(before)+31].Name != "unify-image-provider-request-id" || after[len(before)+33].Name != "assistant-production-mandates" || after[len(before)+34].Name != "assistant-tool-approvals" || after[len(before)+38].Name != "assistant-resource-scope" {
		t.Fatal("migration identity")
	}
	for i, row := range before {
		if row.Name != after[i].Name || !row.AppliedAt.Equal(after[i].AppliedAt) {
			t.Fatal("old ledger changed")
		}
	}
}

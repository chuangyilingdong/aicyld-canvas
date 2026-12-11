package database

import (
	"path/filepath"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/testutil"
)

func TestAssistantToolApprovalMigrationCreatesDurableTable(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "tool-approval-schema.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	testutil.CloseDBOnCleanup(t, db)
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if !db.Migrator().HasTable(&model.AssistantToolApproval{}) {
		t.Fatal("assistant tool approval table missing")
	}
	for _, column := range []string{"proposal_id", "user_id", "canvas_id", "turn_id", "op_name", "call_id", "target_digest", "status"} {
		if !db.Migrator().HasColumn(&model.AssistantToolApproval{}, column) {
			t.Fatalf("assistant tool approval column missing: %s", column)
		}
	}
	version, err := currentSchemaVersion(db)
	if err != nil || version != CurrentSchemaVersion || CurrentSchemaVersion != 57 {
		t.Fatalf("schema version = %d err=%v want=57", version, err)
	}
	if err := db.Migrator().DropTable(&model.AssistantToolApproval{}); err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err == nil {
		t.Fatal("missing assistant tool approval table accepted as ready")
	}
}

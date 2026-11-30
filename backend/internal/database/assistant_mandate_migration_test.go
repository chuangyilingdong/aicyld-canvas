package database

import (
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/testutil"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestAssistantMandateMigrationCreatesPointsLedger(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "mandate-schema.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	testutil.CloseDBOnCleanup(t, db)
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if !db.Migrator().HasTable("assistant_production_mandates") || !db.Migrator().HasTable("assistant_mandate_reservations") {
		t.Fatal("mandate ledger tables missing")
	}
	version, err := currentSchemaVersion(db)
	if err != nil || version != CurrentSchemaVersion {
		t.Fatalf("schema version = %d err=%v want=%d", version, err, CurrentSchemaVersion)
	}
}

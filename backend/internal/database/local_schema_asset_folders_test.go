package database

import (
	"path/filepath"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestV55AssetFolderHierarchyMigrationUpgradesIndexAndPreservesRows(t *testing.T) {
	file := filepath.Join(t.TempDir(), "v55-copy.sqlite")
	db, err := gorm.Open(sqlite.Open(file), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("DELETE FROM local_schema_migrations WHERE version >= 56").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("DROP TABLE asset_folders").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE asset_folders (
		id TEXT PRIMARY KEY,
		user_id TEXT,
		name TEXT,
		name_key TEXT,
		position INTEGER,
		created_at DATETIME,
		updated_at DATETIME
	)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE UNIQUE INDEX idx_asset_folders_user_name ON asset_folders (user_id, name_key)`).Error; err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	if err := db.Exec(`INSERT INTO asset_folders (id, user_id, name, name_key, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		"root-1", "user-1", "角色", "角色", 0, now, now).Error; err != nil {
		t.Fatal(err)
	}

	var before []localSchemaMigration
	if err := db.Order("version").Find(&before).Error; err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	_ = sqlDB.Close()

	db, err = gorm.Open(sqlite.Open(file), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ = db.DB()
	defer sqlDB.Close()
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}

	var existing model.AssetFolder
	if err := db.First(&existing, "id = ?", "root-1").Error; err != nil || existing.Name != "角色" || existing.ParentID != "" {
		t.Fatalf("existing folder after v56 = %+v err=%v", existing, err)
	}
	if err := db.Create(&model.AssetFolder{
		ID: "child-1", UserID: "user-1", ParentID: "root-1", Name: "角色", NameKey: "角色",
		Position: 1, CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("child folder reusing root name should succeed: %v", err)
	}
	if err := db.Create(&model.AssetFolder{
		ID: "child-dup", UserID: "user-1", ParentID: "root-1", Name: "角色", NameKey: "角色",
		Position: 2, CreatedAt: now, UpdatedAt: now,
	}).Error; err == nil {
		t.Fatal("duplicate sibling (user_id, parent_id, name_key) should fail")
	}

	var after []localSchemaMigration
	if err := db.Order("version").Find(&after).Error; err != nil {
		t.Fatal(err)
	}
	if len(after) != len(canonicalLocalMigrations()) {
		t.Fatalf("ledger=%+v", after)
	}
	for i, row := range before {
		if row.Name != after[i].Name || !row.AppliedAt.Equal(after[i].AppliedAt) {
			t.Fatal("historical ledger changed")
		}
	}

	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("DROP INDEX idx_asset_folders_user_parent_name").Error; err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err == nil {
		t.Fatal("v56 missing idx_asset_folders_user_parent_name accepted")
	}
}

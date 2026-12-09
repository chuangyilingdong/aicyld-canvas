package database

import (
	"path/filepath"
	"reflect"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/testutil"
)

func TestV20MarketReleaseMigrationPreservesVersionsAndLedger(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "v20.sqlite")), &gorm.Config{})
	testutil.CloseDBOnCleanup(t, db)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := db.DB()
	defer raw.Close()
	if err := ConfigurePool(db); err != nil {
		t.Fatal(err)
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		"DELETE FROM local_schema_migrations WHERE version >= 21",
		"ALTER TABLE skill_versions DROP COLUMN market_release_json",
		"ALTER TABLE skill_versions ADD COLUMN private_preview_note TEXT",
		"INSERT INTO skill_versions(id,skill_id,version_label,content_hash,entry_path,package_key,file_count,total_bytes,source_commit,private_preview_note) VALUES('version','skill','1','hash','SKILL.md','skill/version.zip',1,42,'commit','keep')",
	} {
		if err := db.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	var before []localSchemaMigration
	if err := db.Order("version").Find(&before).Error; err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err == nil {
		t.Fatal("v20 accepted before migration")
	}
	for i := 0; i < 2; i++ {
		if err := MigrateLocalSchema(db); err != nil {
			t.Fatal(err)
		}
	}
	if err := RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var version model.SkillVersion
	if err := db.First(&version, "id = ?", "version").Error; err != nil {
		t.Fatal(err)
	}
	if version.ContentHash != "hash" || version.PackageKey != "skill/version.zip" || version.SourceCommit != "commit" || version.MarketReleaseJSON != "" {
		t.Fatalf("historical version changed: %+v", version)
	}
	var note string
	if err := db.Raw("SELECT private_preview_note FROM skill_versions WHERE id = 'version'").Scan(&note).Error; err != nil || note != "keep" {
		t.Fatal("unknown column lost", err)
	}
	var after []localSchemaMigration
	if err := db.Order("version").Find(&after).Error; err != nil {
		t.Fatal(err)
	}
	if len(after) != len(before)+37 || !reflect.DeepEqual(before, after[:len(before)]) {
		t.Fatalf("migration ledger changed: %+v", after)
	}
	for version, name := range map[int64]string{
		21: "skill-market-release-metadata", 25: "reconcile-preview-assistant-schema", 26: "task-recovery-outcome",
		27: "task-beefapi-settlement", 28: "managed-media-query-identity", 29: "skill-market-review-submissions",
		30: "canvas-onboarding-events", 31: "agent-operation-query-index", 32: "agent-operation-result-compression",
		33: "canvas-media-asset-identity", 34: "smart-film-batches", 35: "asset-candidate-previews",
		36: "smart-film-production-runs", 37: "smart-film-production-stages", 38: "smart-film-orchestration-controls",
		39: "smart-film-project-source", 40: "smart-film-batch-budget", 41: "asset-candidate-preview-history",
		42: "project-unit-artifacts", 43: "smart-film-production-run-archive", 44: "shot-review",
		45: "repair-video-only-stale-storyboards", 46: "repair-gpt-image-26-reference-capability", 47: "project-video-resolution",
		48: "smart-film-atomic-budget-ledger", 49: "external-agent-daily-usage", 50: "unify-image-provider-request-id",
		51: "recovery-scan-indexes", 52: "assistant-production-mandates", 53: "assistant-tool-approvals",
		54: "assistant-model-routes", 55: "project-production-policy", 56: "asset-folder-hierarchy",
		57: "assistant-resource-scope",
	} {
		matched := false
		for _, row := range after {
			if row.Version == version && row.Name == name {
				matched = true
				break
			}
		}
		if !matched {
			t.Fatalf("migration v%d %s missing: %+v", version, name, after)
		}
	}
	if err := db.Exec("ALTER TABLE skill_versions DROP COLUMN market_release_json").Error; err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err == nil {
		t.Fatal("v21 accepted with missing market metadata column")
	}
}

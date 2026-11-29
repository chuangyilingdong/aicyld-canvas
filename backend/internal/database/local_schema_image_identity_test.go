package database

import (
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestMigrateUnifyImageProviderRequestIDBackfillsTaskAndCurrentAttempt(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:image-provider-identity-"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Task{}, &model.RouteAttempt{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	task := model.Task{ID: "image-task", UserID: "user", Status: model.TaskStatusSucceeded, ImageJobID: "runninghub-job-1", RouteRun: 2, CreatedAt: now, UpdatedAt: now}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	attempts := []model.RouteAttempt{
		{ID: "old-attempt", TaskID: task.ID, RouteRun: 1, AttemptNumber: 1, StartedAt: now},
		{ID: "current-attempt", TaskID: task.ID, RouteRun: 2, AttemptNumber: 1, StartedAt: now},
	}
	if err := db.Create(&attempts).Error; err != nil {
		t.Fatal(err)
	}

	if err := migrateUnifyImageProviderRequestID(db); err != nil {
		t.Fatal(err)
	}

	var stored model.Task
	if err := db.First(&stored, "id = ?", task.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.ProviderRequestID != task.ImageJobID || stored.ImageJobID != task.ImageJobID {
		t.Fatalf("task identities = provider %q image %q", stored.ProviderRequestID, stored.ImageJobID)
	}
	var current, old model.RouteAttempt
	if err := db.First(&current, "id = ?", "current-attempt").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.First(&old, "id = ?", "old-attempt").Error; err != nil {
		t.Fatal(err)
	}
	if current.ProviderRequestID != task.ImageJobID {
		t.Fatalf("current attempt provider identity = %q", current.ProviderRequestID)
	}
	if old.ProviderRequestID != "" {
		t.Fatalf("historical route run was rewritten: %q", old.ProviderRequestID)
	}
}

package repository

import (
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestUpdateTaskImageJobIDUnifiesProviderIdentityAndCurrentAttempt(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:image-job-identity-"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Task{}, &model.RouteAttempt{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if err := db.Create(&model.Task{ID: "task", UserID: "user", Status: model.TaskStatusRunning, RouteRun: 2, CreatedAt: now, UpdatedAt: now}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&[]model.RouteAttempt{
		{ID: "old", TaskID: "task", RouteRun: 1, AttemptNumber: 1, StartedAt: now},
		{ID: "current", TaskID: "task", RouteRun: 2, AttemptNumber: 1, StartedAt: now},
	}).Error; err != nil {
		t.Fatal(err)
	}
	repo := New(db)
	if err := repo.UpdateTaskImageJobID("task", "runninghub-job"); err != nil {
		t.Fatal(err)
	}
	var task model.Task
	if err := db.First(&task, "id = ?", "task").Error; err != nil {
		t.Fatal(err)
	}
	if task.ImageJobID != "runninghub-job" || task.ProviderRequestID != "runninghub-job" {
		t.Fatalf("task identities = %#v", task)
	}
	var current, old model.RouteAttempt
	if err := db.First(&current, "id = ?", "current").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.First(&old, "id = ?", "old").Error; err != nil {
		t.Fatal(err)
	}
	if current.ProviderRequestID != "runninghub-job" || old.ProviderRequestID != "" {
		t.Fatalf("attempt identities = current %q old %q", current.ProviderRequestID, old.ProviderRequestID)
	}
}

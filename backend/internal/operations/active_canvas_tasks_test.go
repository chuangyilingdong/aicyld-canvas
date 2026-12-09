package operations

import (
	"path/filepath"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/testutil"
)

func activeCanvasTaskTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "active-canvas-tasks.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	testutil.CloseDBOnCleanup(t, db)
	if err := db.AutoMigrate(&model.Task{}); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestListActiveCanvasTaskCountsGroupsQueuedAndRunningByOwnedCanvas(t *testing.T) {
	db := activeCanvasTaskTestDB(t)
	tasks := []model.Task{
		{ID: "a-running-1", UserID: "user-a", ProjectID: "canvas-b", Type: "canvas_video", Status: model.TaskStatusRunning},
		{ID: "a-running-2", UserID: "user-a", ProjectID: "canvas-b", Type: "canvas_image", Status: model.TaskStatusRunning},
		{ID: "a-queued-1", UserID: "user-a", ProjectID: "canvas-b", Type: "canvas_video", Status: model.TaskStatusQueued},
		{ID: "a-queued-2", UserID: "user-a", ProjectID: "canvas-a", Type: "canvas_video", Status: model.TaskStatusQueued},
		{ID: "a-succeeded", UserID: "user-a", ProjectID: "canvas-a", Type: "canvas_image", Status: model.TaskStatusSucceeded},
		{ID: "a-empty-project", UserID: "user-a", ProjectID: "", Type: "canvas_image", Status: model.TaskStatusRunning},
		{ID: "b-running", UserID: "user-b", ProjectID: "canvas-b", Type: "canvas_video", Status: model.TaskStatusRunning},
	}
	if err := db.Create(&tasks).Error; err != nil {
		t.Fatal(err)
	}

	counts, err := ListActiveCanvasTaskCountsInTx(db, "user-a")
	if err != nil {
		t.Fatal(err)
	}
	if len(counts) != 2 {
		t.Fatalf("expected two owned canvases, got %+v", counts)
	}
	if counts[0] != (ActiveCanvasTaskCount{CanvasID: "canvas-a", QueuedCount: 1, TotalCount: 1}) {
		t.Fatalf("canvas-a mismatch: %+v", counts[0])
	}
	if counts[1] != (ActiveCanvasTaskCount{CanvasID: "canvas-b", RunningCount: 2, QueuedCount: 1, TotalCount: 3}) {
		t.Fatalf("canvas-b mismatch: %+v", counts[1])
	}
}

func TestListActiveCanvasTaskCountsReturnsEmptyForMissingScope(t *testing.T) {
	db := activeCanvasTaskTestDB(t)
	counts, err := ListActiveCanvasTaskCountsInTx(db, "  ")
	if err != nil || len(counts) != 0 {
		t.Fatalf("blank user should return empty: counts=%+v err=%v", counts, err)
	}
	counts, err = ListActiveCanvasTaskCountsInTx(nil, "user-a")
	if err != nil || len(counts) != 0 {
		t.Fatalf("nil db should return empty: counts=%+v err=%v", counts, err)
	}
}

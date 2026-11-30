package repository

import (
	"errors"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/testutil"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestCanvasChangeNotifierFlushesOnlyAfterCommit(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "canvas-notifier.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	testutil.CloseDBOnCleanup(t, db)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	if err := db.AutoMigrate(&model.CanvasProject{}); err != nil {
		t.Fatal(err)
	}

	repo := New(db)
	var events []canvasChangeEvent
	repo.SetOnCanvasChanged(func(userID, canvasID string, revision int64) {
		events = append(events, canvasChangeEvent{userID: userID, canvasID: canvasID, revision: revision})
	})
	project := model.CanvasProject{ID: "canvas", UserID: "owner", Title: "initial", PayloadJSON: `{"nodes":[]}`}
	if err := repo.UpsertCanvasProject(&project); err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].revision != 1 {
		t.Fatalf("initial event = %#v", events)
	}

	events = nil
	expectedRevision := project.Revision
	if err := repo.Transaction(func(tx *Repository) error {
		project.Revision = expectedRevision
		project.Title = "committed"
		if err := tx.UpsertCanvasProject(&project); err != nil {
			return err
		}
		if len(events) != 0 {
			t.Fatalf("event dispatched before commit: %#v", events)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].revision != 2 {
		t.Fatalf("committed event = %#v", events)
	}

	events = nil
	rollbackErr := errors.New("rollback")
	if err := repo.Transaction(func(tx *Repository) error {
		project.Revision = 2
		project.Title = "rolled back"
		if err := tx.UpsertCanvasProject(&project); err != nil {
			return err
		}
		return rollbackErr
	}); !errors.Is(err, rollbackErr) {
		t.Fatalf("transaction error = %v", err)
	}
	if len(events) != 0 {
		t.Fatalf("rollback emitted events: %#v", events)
	}
}

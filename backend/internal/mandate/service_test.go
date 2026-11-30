package mandate

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/testutil"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestMandateReserveSettleAndRevoke(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "mandate.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	testutil.CloseDBOnCleanup(t, db)
	if err := db.AutoMigrate(&model.AssistantProductionMandate{}, &model.AssistantMandateReservation{}); err != nil {
		t.Fatal(err)
	}
	service := New(db)
	view, err := service.Create(context.Background(), "owner", CreateInput{
		CanvasID: "canvas-1", SessionID: "session-1", BudgetPoints: 100,
		AllowedKinds: []string{model.MandateKindVideo, model.MandateKindMediaUpscale},
	})
	if err != nil {
		t.Fatal(err)
	}
	reservation, err := service.Reserve(context.Background(), "owner", "canvas-1", "session-1", model.MandateKindVideo, 30, "call-1")
	if err != nil {
		t.Fatal(err)
	}
	active, err := service.Active(context.Background(), "owner", "canvas-1", "session-1")
	if err != nil {
		t.Fatal(err)
	}
	if active.RemainingPoints != 70 || active.ReservedPoints != 30 {
		t.Fatalf("active mandate = %#v", active)
	}
	if err := service.Settle(context.Background(), reservation.ID, "task-1"); err != nil {
		t.Fatal(err)
	}
	active, err = service.Active(context.Background(), "owner", "canvas-1", "session-1")
	if err != nil {
		t.Fatal(err)
	}
	if active.SpentPoints != 30 || active.ReservedPoints != 0 || active.RemainingPoints != 70 {
		t.Fatalf("settled mandate = %#v", active)
	}
	if _, err := service.Reserve(context.Background(), "owner", "canvas-1", "session-1", model.MandateKindAudio, 1, "call-2"); !errors.Is(err, ErrKindDenied) {
		t.Fatalf("audio reservation error = %v", err)
	}
	if _, err := service.Revoke(context.Background(), "owner", view.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Active(context.Background(), "owner", "canvas-1", "session-1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("revoked mandate active error = %v", err)
	}
}

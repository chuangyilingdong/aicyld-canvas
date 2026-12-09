package operations

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/testutil"
)

func approvalTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "approval.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	testutil.CloseDBOnCleanup(t, db)
	if err := db.AutoMigrate(&model.AssistantToolApproval{}, &model.AssistantTurn{}); err != nil {
		t.Fatal(err)
	}
	return db
}

func pendingApproval(turnID, proposalID, callID string) ToolApprovalRecord {
	return ToolApprovalRecord{
		ProposalID: proposalID, CanvasID: "canvas-1", SessionID: "durable:one", TurnID: turnID,
		ToolName: "canvas_media_upscale", OpName: "canvas.media.upscale", CallID: callID,
		NodeIDs: []string{"node-b", "node-a"}, Kinds: []string{"media_upscale"},
		TargetDigest: "digest", Summary: "高清放大 1 个素材", EstimatedPoints: 12,
		Details: map[string]any{"modelSummary": "Topaz Precision", "models": []string{"Topaz Precision"}},
		Status:  model.ToolApprovalStatusPending, CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
}

func TestToolApprovalBatchApproveRequiresCompleteQuoteAndModel(t *testing.T) {
	db := approvalTestDB(t)
	turnID := "turn-approval-batch"
	if err := db.Create(&model.AssistantTurn{TurnID: turnID, UserID: "user-1", CanvasID: "canvas-1", State: "open"}).Error; err != nil {
		t.Fatal(err)
	}
	first := pendingApproval(turnID, "ap-batch-one", "call-one")
	second := pendingApproval(turnID, "ap-batch-two", "call-two")
	second.Details = nil
	firstEligible, _ := ToolApprovalBatchApproveEligibility(first)
	secondEligible, blocker := ToolApprovalBatchApproveEligibility(second)
	if !firstEligible || secondEligible || blocker != "缺少模型信息" {
		t.Fatalf("eligibility first=%v second=%v blocker=%q", firstEligible, secondEligible, blocker)
	}
	for _, rec := range []ToolApprovalRecord{first, second} {
		if err := UpsertToolApprovalInTx(db, "user-1", rec); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := DecideToolApprovalsBatchInTx(db, "user-1", []string{first.ProposalID, second.ProposalID}, "approve", "ui", ""); err == nil {
		t.Fatal("incomplete batch must be rejected")
	}
	for _, id := range []string{first.ProposalID, second.ProposalID} {
		stored, err := LookupToolApprovalInTx(db, "user-1", id)
		if err != nil || stored == nil || stored.Status != model.ToolApprovalStatusPending {
			t.Fatalf("partial batch decision for %s: %+v err=%v", id, stored, err)
		}
	}
	second.Details = map[string]any{"modelSummary": "RunningHub Smart Erase", "models": []string{"RunningHub Smart Erase"}}
	second.Status = model.ToolApprovalStatusPending
	if err := UpsertToolApprovalInTx(db, "user-1", second); err != nil {
		t.Fatal(err)
	}
	decided, err := DecideToolApprovalsBatchInTx(db, "user-1", []string{first.ProposalID, second.ProposalID}, "approve", "ui", "")
	if err != nil || len(decided) != 2 {
		t.Fatalf("batch approve decided=%+v err=%v", decided, err)
	}
	for _, rec := range decided {
		if rec.Status != model.ToolApprovalStatusApproved {
			t.Fatalf("batch status = %+v", rec)
		}
	}
	reject := pendingApproval(turnID, "ap-batch-reject", "call-reject")
	reject.Details = nil
	reject.UnquotedCount = 2
	if err := UpsertToolApprovalInTx(db, "user-1", reject); err != nil {
		t.Fatal(err)
	}
	rejected, err := DecideToolApprovalsBatchInTx(db, "user-1", []string{reject.ProposalID}, "reject", "ui", "暂不处理")
	if err != nil || len(rejected) != 1 || rejected[0].Status != model.ToolApprovalStatusRejected {
		t.Fatalf("incomplete batch reject rejected=%+v err=%v", rejected, err)
	}
}

func TestToolApprovalRoundTripForeignScopeAndSingleUse(t *testing.T) {
	db := approvalTestDB(t)
	turnID := "turn-approval-1"
	if err := db.Create(&model.AssistantTurn{TurnID: turnID, UserID: "user-1", CanvasID: "canvas-1", State: "open"}).Error; err != nil {
		t.Fatal(err)
	}
	rec := pendingApproval(turnID, "ap-one", "call-one")
	if err := UpsertToolApprovalInTx(db, "user-1", rec); err != nil {
		t.Fatal(err)
	}
	if err := UpsertToolApprovalInTx(db, "user-1", rec); err != nil {
		t.Fatal(err)
	}

	var count int64
	if err := db.Model(&model.AssistantToolApproval{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("idempotent upsert count=%d err=%v", count, err)
	}
	foreign, err := LookupToolApprovalInTx(db, "user-2", "ap-one")
	if err != nil || foreign != nil {
		t.Fatalf("foreign lookup leaked: rec=%+v err=%v", foreign, err)
	}
	own, err := LookupToolApprovalInTx(db, "user-1", "ap-one")
	if err != nil || own == nil || own.NodeIDs[0] != "node-a" || own.NodeIDs[1] != "node-b" {
		t.Fatalf("roundtrip mismatch: %+v err=%v", own, err)
	}

	decided, err := DecideToolApprovalInTx(db, "user-1", "ap-one", "approve", "ui", "")
	if err != nil || decided.Status != model.ToolApprovalStatusApproved {
		t.Fatalf("approve: %+v err=%v", decided, err)
	}
	if err := ConsumeToolApprovalAtomicInTx(db, "user-1", decided); err != nil {
		t.Fatal(err)
	}
	if err := ConsumeToolApprovalAtomicInTx(db, "user-1", decided); err == nil {
		t.Fatal("second consume must fail")
	}
}

func TestToolApprovalInvalidatesClosedTurnAndRejectsDoubleDecision(t *testing.T) {
	db := approvalTestDB(t)
	turnID := "turn-approval-2"
	if err := db.Create(&model.AssistantTurn{TurnID: turnID, UserID: "user-1", CanvasID: "canvas-1", State: "open"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := UpsertToolApprovalInTx(db, "user-1", pendingApproval(turnID, "ap-two", "call-two")); err != nil {
		t.Fatal(err)
	}
	if _, err := DecideToolApprovalInTx(db, "user-1", "ap-two", "reject", "ui", "不需要"); err != nil {
		t.Fatal(err)
	}
	if _, err := DecideToolApprovalInTx(db, "user-1", "ap-two", "approve", "ui", ""); err == nil {
		t.Fatal("decided approval must not be changed")
	}

	turnID = "turn-approval-3"
	if err := db.Create(&model.AssistantTurn{TurnID: turnID, UserID: "user-1", CanvasID: "canvas-1", State: "closed"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := UpsertToolApprovalInTx(db, "user-1", pendingApproval(turnID, "ap-three", "call-three")); err != nil {
		t.Fatal(err)
	}
	_, err := DecideToolApprovalInTx(db, "user-1", "ap-three", "approve", "ui", "")
	var opErr *Error
	if !errors.As(err, &opErr) || opErr.Reason != "approval_stale" {
		t.Fatalf("closed turn err=%v", err)
	}
}

func TestApprovedToolCallConsumedOnlyForExactTarget(t *testing.T) {
	db := approvalTestDB(t)
	if err := db.AutoMigrate(&model.AssistantProductionMandate{}, &model.AssistantMandateReservation{}); err != nil {
		t.Fatal(err)
	}
	turnID, callID, canvasID := "turn-approval-exact", "durable:one:41", "canvas-1"
	if err := db.Create(&model.AssistantTurn{TurnID: turnID, UserID: "user-1", CanvasID: canvasID, State: "open"}).Error; err != nil {
		t.Fatal(err)
	}
	digest := ComputeApprovalTargetDigest("canvas.media.upscale", canvasID, []string{"node-a"}, map[string]any{"scale": 2})
	rec := pendingApproval(turnID, DeterministicApprovalProposalID(turnID, callID), callID)
	rec.NodeIDs = []string{"node-a"}
	rec.TargetDigest = digest
	rec.Status = model.ToolApprovalStatusApproved
	if err := UpsertToolApprovalInTx(db, "user-1", rec); err != nil {
		t.Fatal(err)
	}
	ctx := &Context{Context: context.Background(), UserID: "user-1", OperationID: callID, TurnID: turnID, Store: NewStore(db), Caller: AssistantCaller(nil, false)}
	if _, _, err := authorizePaidMediaProcess(ctx, canvasID, "node-a", "canvas.media.upscale", model.MandateKindMediaUpscale, 12, 0, "different-target"); err == nil || AsError(err).Reason != "approval_required" {
		t.Fatalf("mismatched approval must fall back to approval_required: %v", err)
	}
	stored, err := LookupToolApprovalInTx(db, "user-1", rec.ProposalID)
	if err != nil || stored == nil || stored.Status != model.ToolApprovalStatusApproved {
		t.Fatalf("mismatched target consumed approval: %+v err=%v", stored, err)
	}
	release, settle, err := authorizePaidMediaProcess(ctx, canvasID, "node-a", "canvas.media.upscale", model.MandateKindMediaUpscale, 12, 0, digest)
	if err != nil || release != nil || settle != nil {
		t.Fatalf("approved media call failed: release=%v settle=%v err=%v", release != nil, settle != nil, err)
	}
	stored, err = LookupToolApprovalInTx(db, "user-1", rec.ProposalID)
	if err != nil || stored == nil || stored.Status != model.ToolApprovalStatusConsumed {
		t.Fatalf("approval not consumed: %+v err=%v", stored, err)
	}
}

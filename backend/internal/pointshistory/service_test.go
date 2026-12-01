package pointshistory

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
)

type ledgerStub struct {
	raw json.RawMessage
	err error
}

func (s ledgerStub) PointsLedger(context.Context, string, string) (json.RawMessage, error) {
	return s.raw, s.err
}

type storeStub struct {
	tasks          []model.Task
	canvasProjects []model.CanvasProject
	projects       []model.Project
	holdIDs        []string
}

func (s *storeStub) TasksByBillingHoldIDs(_ string, holdIDs []string) ([]model.Task, error) {
	s.holdIDs = append([]string(nil), holdIDs...)
	return s.tasks, nil
}

func (s *storeStub) CanvasProjectTitlesByIDs(string, []string) ([]model.CanvasProject, error) {
	return s.canvasProjects, nil
}

func (s *storeStub) ProjectNamesByIDs(string, []string) ([]model.Project, error) {
	return s.projects, nil
}

func TestLedgerEnrichesCanvasTaskAndProjectContext(t *testing.T) {
	store := &storeStub{
		tasks: []model.Task{{
			ID: "task-1", UserID: "user-1", ProjectID: "canvas-1", Type: "canvas_image",
			Status: model.TaskStatusSucceeded, Operation: "generate.image", Model: "seedream-5",
			Prompt: "雨夜街道上的电影感人物特写", BillingHoldID: "hold-1", CreatedAt: time.Now(),
		}},
		canvasProjects: []model.CanvasProject{{ID: "canvas-1", UserID: "user-1", Title: "雨夜短片"}},
	}
	ledger := ledgerStub{raw: json.RawMessage(`{"items":[{"id":"ledger-1","refId":"hold-1","projectId":"canvas-1","amount":-12,"modelDisplayName":"Seedream 5"}],"total":1}`)}
	raw, err := New(ledger, store).Ledger(context.Background(), "user-1", "filter=spend&from=2026-01-01&to=2026-12-01")
	if err != nil {
		t.Fatal(err)
	}
	var result page
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	item := result.Items[0]
	if item["taskId"] != "task-1" || item["taskType"] != "canvas_image" || item["taskModel"] != "seedream-5" {
		t.Fatalf("task context = %#v", item)
	}
	if item["taskDetail"] != "雨夜街道上的电影感人物特写" || item["projectName"] != "雨夜短片" {
		t.Fatalf("display context = %#v", item)
	}
	if len(store.holdIDs) != 1 || store.holdIDs[0] != "hold-1" {
		t.Fatalf("hold ids = %#v", store.holdIDs)
	}
}

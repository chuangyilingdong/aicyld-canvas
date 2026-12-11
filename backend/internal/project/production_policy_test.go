package project

import (
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
)

func TestProjectProductionPolicyPersistsAndResolvesFromCanvas(t *testing.T) {
	svc, db := newTestService(t, nil)
	created, err := svc.CreateProject("user-1", CreateProjectRequest{
		Name: "雨夜拍卖行",
		ProductionPolicy: &model.ProjectProductionPolicy{
			PrimaryVideoModel:    "  primary::seedance-2.0-fast  ",
			DraftVideoModel:      " draft::seedance-2.0-mini ",
			ImageModel:           " image::seedream-5.0 ",
			AudioModel:           " audio::seed-audio-1.5 ",
			FirstHandAnchorsOnly: true,
			AuxiliaryNotes:       " 高光特写单独确认 ",
			StagingRules:         " 双角色固定左右屏 ",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if created.ProductionPolicy == nil || created.ProductionPolicy.PrimaryVideoModel != "primary::seedance-2.0-fast" || !created.ProductionPolicy.FirstHandAnchorsOnly {
		t.Fatalf("created production policy = %+v", created.ProductionPolicy)
	}
	now := time.Now()
	canvas := model.CanvasProject{ID: "canvas-policy", UserID: "user-1", ProjectID: created.ID, Title: "第一集", PayloadJSON: `{"nodes":[]}`, Revision: 1, CreatedAt: now, UpdatedAt: now}
	if err := db.Create(&canvas).Error; err != nil {
		t.Fatal(err)
	}
	policy, err := svc.ProductionPolicyForCanvas("user-1", canvas.ID)
	if err != nil || policy == nil || policy.DraftVideoModel != "draft::seedance-2.0-mini" {
		t.Fatalf("resolved policy = %+v err=%v", policy, err)
	}
	if foreign, err := svc.ProductionPolicyForCanvas("user-2", canvas.ID); err != nil || foreign != nil {
		t.Fatalf("foreign canvas policy = %+v err=%v", foreign, err)
	}

	updated, err := svc.UpdateProject("user-1", created.ID, UpdateProjectRequest{
		ProductionPolicy: &model.ProjectProductionPolicy{},
	})
	if err != nil || updated.ProductionPolicy != nil {
		t.Fatalf("clear policy = %+v err=%v", updated.ProductionPolicy, err)
	}
}

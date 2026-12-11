package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantruntime"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func TestAssistantActiveSummaryFiltersOwnershipAndMergesApprovals(t *testing.T) {
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/active-summary" || r.Method != http.MethodGet {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"sessions": []map[string]any{
				{"canvasId": env.canvasID, "sessionId": "durable:11111111-2222-3333-4444-555555555555", "turnId": "aaaa1111aaaa1111", "busy": true, "phase": "running"},
				{"canvasId": "canvas-stranger", "sessionId": "durable:aaaa1111-2222-3333-4444-555555555555", "busy": true, "phase": "running"},
				{"canvasId": env.canvasID, "busy": false, "phase": "approval"},
			}})
		})
	})
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	if _, turnErr := env.service.BeginAssistantTurn(owner.ID, env.canvasID, "aaaa1111aaaa1111", app.AssistantTurnInput{PermissionMode: assistantturns.PermissionCanvas}); turnErr != nil {
		t.Fatal(turnErr)
	}
	if bindErr := env.service.AssistantTurns().BindDurableSession(owner.ID, "aaaa1111aaaa1111", "durable:11111111-2222-3333-4444-555555555555", false); bindErr != nil {
		t.Fatal(bindErr)
	}
	if err := operations.UpsertToolApprovalInTx(env.service.Database(), owner.ID, operations.ToolApprovalRecord{ProposalID: "ap-owned", CanvasID: env.canvasID, SessionID: "durable:11111111-2222-3333-4444-555555555555", TurnID: "aaaa1111aaaa1111", Status: model.ToolApprovalStatusPending}); err != nil {
		t.Fatal(err)
	}
	if err := operations.UpsertToolApprovalInTx(env.service.Database(), owner.ID, operations.ToolApprovalRecord{ProposalID: "ap-stranger", CanvasID: "canvas-stranger", TurnID: "turn-stranger", Status: model.ToolApprovalStatusPending}); err != nil {
		t.Fatal(err)
	}
	response := env.call(t, http.MethodGet, "/assistant/active-summary", "")
	if response.Code != http.StatusOK {
		t.Fatalf("summary %d %s", response.Code, response.Body.String())
	}
	data := decodeEnvelope(t, response)
	if data["hostReachable"] != true {
		t.Fatalf("hostReachable=%v", data["hostReachable"])
	}
	sessions, ok := data["sessions"].([]any)
	if !ok || len(sessions) != 1 {
		t.Fatalf("sessions=%v", data["sessions"])
	}
	session := sessions[0].(map[string]any)
	if session["canvasId"] != env.canvasID || session["phase"] != "approval" || session["busy"] != true || session["pendingApprovalCount"] != float64(1) {
		t.Fatalf("session=%+v", session)
	}
	approvals, ok := data["pendingApprovals"].([]any)
	if !ok || len(approvals) != 1 {
		t.Fatalf("approvals=%v", data["pendingApprovals"])
	}
	if approvals[0].(map[string]any)["proposalId"] != "ap-owned" {
		t.Fatalf("approval=%+v", approvals[0])
	}
}

func TestAssistantActiveSummaryHostUnreachableStillReturnsPendingApprovals(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	env.assistantHost.TestingUseOwnedEndpoint("http://127.0.0.1:1", assistantTestNonce, "")
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	if err := operations.UpsertToolApprovalInTx(env.service.Database(), owner.ID, operations.ToolApprovalRecord{ProposalID: "ap-degraded", CanvasID: env.canvasID, Status: model.ToolApprovalStatusPending}); err != nil {
		t.Fatal(err)
	}
	response := env.call(t, http.MethodGet, "/assistant/active-summary", "")
	if response.Code != http.StatusOK {
		t.Fatalf("summary %d %s", response.Code, response.Body.String())
	}
	data := decodeEnvelope(t, response)
	if data["hostReachable"] != false {
		t.Fatalf("hostReachable=%v", data["hostReachable"])
	}
	if approvals, ok := data["pendingApprovals"].([]any); !ok || len(approvals) != 1 {
		t.Fatalf("approvals=%v", data["pendingApprovals"])
	}
}

var _ = assistantruntime.InstanceProof

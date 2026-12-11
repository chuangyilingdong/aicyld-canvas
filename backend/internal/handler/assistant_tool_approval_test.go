package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func beginApprovalTestTurn(t *testing.T, env *assistantTestEnv, turnID string) (string, string) {
	t.Helper()
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	sessionID := "durable:11111111-2222-3333-4444-555555555555"
	if _, err := env.service.BeginAssistantTurn(owner.ID, env.canvasID, turnID, app.AssistantTurnInput{PermissionMode: assistantturns.PermissionCanvas}); err != nil {
		t.Fatal(err)
	}
	if err := env.service.AssistantTurns().BindDurableSession(owner.ID, turnID, sessionID, false); err != nil {
		t.Fatal(err)
	}
	return owner.ID, sessionID
}

func TestAssistantToolApprovalPrecheckDecisionAndSignal(t *testing.T) {
	var signals []map[string]any
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/signals" && r.Method == http.MethodPost {
				var payload map[string]any
				_ = json.NewDecoder(r.Body).Decode(&payload)
				signals = append(signals, payload)
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"ok":true}`))
				return
			}
			w.WriteHeader(http.StatusNotFound)
		})
	})
	const turnID = "aabbccddeeff0011"
	ownerID, sessionID := beginApprovalTestTurn(t, env, turnID)
	body := `{"canvasId":"` + env.canvasID + `","sessionId":"` + sessionID + `","turnId":"` + turnID + `","durableTaskId":41,"toolName":"canvas_media_upscale","opName":"canvas.media.upscale","callId":"` + sessionID + `:41","params":{"canvasId":"` + env.canvasID + `","nodeId":"missing-node","estimateOnly":false}}`
	precheck := env.callWithHeaders(t, http.MethodPost, "/assistant/runtime/tool-precheck", body, map[string]string{"X-Beeftv-Agent-Token": assistantTestHostToken, "X-Beeftv-Agent-Turn": turnID})
	if precheck.Code != http.StatusOK {
		t.Fatalf("precheck %d %s", precheck.Code, precheck.Body.String())
	}
	data := decodeEnvelope(t, precheck)
	if data["decision"] != "deny" {
		t.Fatalf("missing node should deny quote: %s", precheck.Body.String())
	}

	rec := operations.ToolApprovalRecord{ProposalID: "ap-aabbccddeeff0011", CanvasID: env.canvasID, SessionID: sessionID, TurnID: turnID, DurableTaskID: 41, ToolName: "canvas_media_upscale", OpName: "canvas.media.upscale", CallID: sessionID + ":41", EstimatedPoints: 12, Status: model.ToolApprovalStatusPending}
	if err := operations.UpsertToolApprovalInTx(env.service.Database(), ownerID, rec); err != nil {
		t.Fatal(err)
	}
	listed := env.call(t, http.MethodGet, "/assistant/approvals?canvasId="+env.canvasID, "")
	if listed.Code != http.StatusOK {
		t.Fatalf("list %d %s", listed.Code, listed.Body.String())
	}
	listedData := decodeEnvelope(t, listed)
	if approvals, ok := listedData["approvals"].([]any); !ok || len(approvals) != 1 {
		t.Fatalf("approvals=%v", listedData["approvals"])
	}

	denied := env.callWithHeaders(t, http.MethodPost, "/assistant/approvals/ap-aabbccddeeff0011/decide", `{"decision":"approve"}`, map[string]string{"X-Beeftv-Agent-Token": assistantTestHostToken})
	if denied.Code != http.StatusForbidden || !strings.Contains(denied.Body.String(), "agent_token_cannot_approve") {
		t.Fatalf("host self-approval %d %s", denied.Code, denied.Body.String())
	}

	approved := env.call(t, http.MethodPost, "/assistant/approvals/ap-aabbccddeeff0011/decide", `{"decision":"approve"}`)
	if approved.Code != http.StatusOK {
		t.Fatalf("approve %d %s", approved.Code, approved.Body.String())
	}
	approvedData := decodeEnvelope(t, approved)
	if approvedData["signaled"] != true {
		t.Fatalf("signal failed: %s", approved.Body.String())
	}
	if len(signals) != 1 || signals[0]["key"] != "ap-aabbccddeeff0011" {
		t.Fatalf("signals=%+v", signals)
	}
	value, _ := signals[0]["value"].(map[string]any)
	if value["decision"] != "approve" {
		t.Fatalf("signal value=%+v", value)
	}
}

func TestAssistantToolApprovalListRequiresUISession(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	response := env.callWithHeaders(t, http.MethodGet, "/assistant/approvals", "", map[string]string{})
	if response.Code != http.StatusForbidden {
		t.Fatalf("unauthenticated list %d %s", response.Code, response.Body.String())
	}
}

func TestAssistantGenerationSubmitDoesNotCreateGenericApproval(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	const turnID = "aabbccddeeff0013"
	ownerID, sessionID := beginApprovalTestTurn(t, env, turnID)
	body := `{"canvasId":"` + env.canvasID + `","sessionId":"` + sessionID + `","turnId":"` + turnID + `","durableTaskId":43,"toolName":"canvas_generation_submit","opName":"canvas.generation.submit","callId":"` + sessionID + `:43","params":{"canvasId":"` + env.canvasID + `","nodeIds":["n1"]}}`
	precheck := env.callWithHeaders(t, http.MethodPost, "/assistant/runtime/tool-precheck", body, map[string]string{"X-Beeftv-Agent-Token": assistantTestHostToken, "X-Beeftv-Agent-Turn": turnID})
	if precheck.Code != http.StatusOK {
		t.Fatalf("precheck %d %s", precheck.Code, precheck.Body.String())
	}
	data := decodeEnvelope(t, precheck)
	if data["decision"] != "allow" || data["reason"] != "not_paid_tool" {
		t.Fatalf("generation precheck should defer to generation authorization: %s", precheck.Body.String())
	}
	var count int64
	if err := env.service.Database().Model(&model.AssistantToolApproval{}).Where("user_id = ?", ownerID).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("generation submit created generic approval rows: %d", count)
	}
}

func TestAssistantToolApprovalRejectSignalsHost(t *testing.T) {
	var signals []map[string]any
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/signals" && r.Method == http.MethodPost {
				var payload map[string]any
				_ = json.NewDecoder(r.Body).Decode(&payload)
				signals = append(signals, payload)
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"ok":true}`))
				return
			}
			w.WriteHeader(http.StatusNotFound)
		})
	})
	const turnID = "aabbccddeeff0012"
	ownerID, sessionID := beginApprovalTestTurn(t, env, turnID)
	rec := operations.ToolApprovalRecord{ProposalID: "ap-aabbccddeeff0012", CanvasID: env.canvasID, SessionID: sessionID, TurnID: turnID, DurableTaskID: 42, ToolName: "canvas_media_upscale", OpName: "canvas.media.upscale", CallID: sessionID + ":42", EstimatedPoints: 12, Status: model.ToolApprovalStatusPending}
	if err := operations.UpsertToolApprovalInTx(env.service.Database(), ownerID, rec); err != nil {
		t.Fatal(err)
	}
	rejected := env.call(t, http.MethodPost, "/assistant/approvals/ap-aabbccddeeff0012/decide", `{"decision":"reject","reason":"暂不处理"}`)
	if rejected.Code != http.StatusOK {
		t.Fatalf("reject %d %s", rejected.Code, rejected.Body.String())
	}
	if len(signals) != 1 {
		t.Fatalf("signals=%+v", signals)
	}
	value, _ := signals[0]["value"].(map[string]any)
	if value["decision"] != "reject" || value["reason"] != "暂不处理" {
		t.Fatalf("signal value=%+v", value)
	}
	stored, err := operations.LookupToolApprovalInTx(env.service.Database(), ownerID, "ap-aabbccddeeff0012")
	if err != nil || stored == nil || stored.Status != model.ToolApprovalStatusRejected || stored.RejectReason != "暂不处理" {
		t.Fatalf("stored=%+v err=%v", stored, err)
	}
}

func TestAssistantToolApprovalBatchApproveSignalsEveryDecision(t *testing.T) {
	var signals []map[string]any
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/signals" && r.Method == http.MethodPost {
				var payload map[string]any
				_ = json.NewDecoder(r.Body).Decode(&payload)
				signals = append(signals, payload)
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"ok":true}`))
				return
			}
			w.WriteHeader(http.StatusNotFound)
		})
	})
	const turnID = "aabbccddeeff0014"
	ownerID, sessionID := beginApprovalTestTurn(t, env, turnID)
	for index, proposalID := range []string{"ap-1111111111111111", "ap-2222222222222222"} {
		rec := operations.ToolApprovalRecord{
			ProposalID: proposalID, CanvasID: env.canvasID, SessionID: sessionID, TurnID: turnID,
			DurableTaskID: int64(51 + index), ToolName: "canvas_media_upscale", OpName: "canvas.media.upscale",
			CallID: sessionID + ":batch:" + proposalID, NodeIDs: []string{"node-" + proposalID}, TargetDigest: "digest-" + proposalID,
			Summary: "批量超分", EstimatedPoints: 12, UnquotedCount: 0, Status: model.ToolApprovalStatusPending,
			Details: map[string]any{"modelSummary": "Topaz Precision", "models": []string{"Topaz Precision"}},
		}
		if err := operations.UpsertToolApprovalInTx(env.service.Database(), ownerID, rec); err != nil {
			t.Fatal(err)
		}
	}
	denied := env.callWithHeaders(t, http.MethodPost, "/assistant/approvals/batch-decide", `{"proposalIds":["ap-1111111111111111","ap-2222222222222222"],"decision":"approve"}`, map[string]string{"X-Beeftv-Agent-Token": assistantTestHostToken})
	if denied.Code != http.StatusForbidden || !strings.Contains(denied.Body.String(), "agent_token_cannot_approve") {
		t.Fatalf("host batch self-approval %d %s", denied.Code, denied.Body.String())
	}
	approved := env.call(t, http.MethodPost, "/assistant/approvals/batch-decide", `{"proposalIds":["ap-1111111111111111","ap-2222222222222222"],"decision":"approve"}`)
	if approved.Code != http.StatusOK {
		t.Fatalf("batch approve %d %s", approved.Code, approved.Body.String())
	}
	data := decodeEnvelope(t, approved)
	if data["signaledCount"] != float64(2) || data["unsignaledCount"] != float64(0) {
		t.Fatalf("batch signal result = %s", approved.Body.String())
	}
	if len(signals) != 2 {
		t.Fatalf("signals=%+v", signals)
	}
	for _, proposalID := range []string{"ap-1111111111111111", "ap-2222222222222222"} {
		stored, err := operations.LookupToolApprovalInTx(env.service.Database(), ownerID, proposalID)
		if err != nil || stored == nil || stored.Status != model.ToolApprovalStatusApproved {
			t.Fatalf("stored %s = %+v err=%v", proposalID, stored, err)
		}
	}
}

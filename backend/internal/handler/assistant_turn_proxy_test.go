package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestAssistantTurnSubmitAndObserveAreSeparated(t *testing.T) {
	const sessionID = "durable:11111111-2222-3333-4444-555555555555"
	var submittedTurnID string
	var observed url.Values
	env := newAssistantTestEnv(t, func(env *assistantTestEnv) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			env.hostHits[r.URL.Path]++
			switch r.URL.Path {
			case "/turns":
				var body struct {
					TurnID         string `json:"turnId"`
					Message        string `json:"message"`
					PermissionMode string `json:"permissionMode"`
				}
				if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&body) != nil || body.TurnID == "" || body.Message != "拆开提交和观测" {
					http.Error(w, `{"reason":"invalid_request"}`, http.StatusBadRequest)
					return
				}
				if body.PermissionMode != "canvas" {
					http.Error(w, `{"reason":"permission_not_forwarded"}`, http.StatusBadRequest)
					return
				}
				submittedTurnID = body.TurnID
				owner, err := env.service.LocalWorkspaceOwner()
				if err != nil || env.service.AssistantTurns().BindDurableSession(owner.ID, body.TurnID, sessionID, false) != nil {
					http.Error(w, `{"reason":"bind_failed"}`, http.StatusInternalServerError)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]any{
					"admitted": true, "turnId": body.TurnID, "sessionId": sessionID,
					"requestId": "request-1", "status": "running",
				})
			case "/turns/stream":
				observed = r.URL.Query()
				w.Header().Set("Content-Type", "application/x-ndjson")
				_, _ = fmt.Fprintf(w, "{\"type\":\"session\",\"sessionId\":%q,\"turnId\":%q}\n", sessionID, submittedTurnID)
				_, _ = fmt.Fprintf(w, "{\"type\":\"turn_end\",\"turnId\":%q,\"reply\":\"完成\",\"toolCalls\":[],\"error\":null,\"cancelled\":false}\n", submittedTurnID)
			default:
				http.Error(w, `{"reason":"unexpected_host_path"}`, http.StatusNotFound)
			}
		})
	})

	submitted := env.call(t, http.MethodPost, "/assistant/turns", `{"canvasId":"`+env.canvasID+`","message":"拆开提交和观测"}`)
	if submitted.Code != http.StatusOK || submitted.Header().Get("X-Beeftv-Turn-Admission") != "admitted" {
		t.Fatalf("submit failed: %d %s headers=%v", submitted.Code, submitted.Body.String(), submitted.Header())
	}
	data := decodeEnvelope(t, submitted)
	if data["admitted"] != true || data["turnId"] != submittedTurnID || data["sessionId"] != sessionID || data["status"] != "running" {
		t.Fatalf("unexpected submit receipt: %#v", data)
	}
	if env.hostHits["/chat"] != 0 || env.hostHits["/turns"] != 1 {
		t.Fatalf("submit must call /turns only: %#v", env.hostHits)
	}

	observedResponse := env.call(t, http.MethodGet,
		"/assistant/turns/"+url.PathEscape(submittedTurnID)+"/stream?canvasId="+url.QueryEscape(env.canvasID), "")
	if observedResponse.Code != http.StatusOK || !strings.Contains(observedResponse.Body.String(), `"type":"turn_end"`) {
		t.Fatalf("observe failed: %d %s", observedResponse.Code, observedResponse.Body.String())
	}
	if observed.Get("turnId") != submittedTurnID || observed.Get("sessionId") != sessionID || observed.Get("canvasId") != env.canvasID {
		t.Fatalf("unexpected observation query: %v", observed)
	}
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	state, err := env.service.AssistantTurns().RuntimeState(owner.ID, submittedTurnID)
	if err != nil || state.Open {
		t.Fatalf("terminal observation must settle the business turn: state=%#v err=%v", state, err)
	}
}

package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/agentops"
)

func readWorkspaceVideoDefaultAudio(t *testing.T, env *assistantTestEnv) string {
	t.Helper()
	response := env.call(t, http.MethodGet, "/assistant/workspace-preferences", "")
	if response.Code != http.StatusOK {
		t.Fatalf("GET workspace preferences returned %d: %s", response.Code, response.Body.String())
	}
	var envelope struct {
		Code int `json:"code"`
		Data struct {
			Preferences struct {
				VideoDefaultAudio string `json:"videoDefaultAudio"`
				CanvasAgentFollow bool   `json:"canvasAgentFollow"`
			} `json:"preferences"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil || envelope.Code != 0 {
		t.Fatalf("invalid workspace preference response: %s err=%v", response.Body.String(), err)
	}
	return envelope.Data.Preferences.VideoDefaultAudio
}

func TestAssistantWorkspaceVideoDefaultAudioRoundTrip(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	if value := readWorkspaceVideoDefaultAudio(t, env); value != "model" {
		t.Fatalf("expected model default, got %q", value)
	}

	followUpdate := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"canvasAgentFollow":false}`)
	if followUpdate.Code != http.StatusOK || !strings.Contains(followUpdate.Body.String(), `"canvasAgentFollow":false`) {
		t.Fatalf("PATCH canvas follow returned %d: %s", followUpdate.Code, followUpdate.Body.String())
	}

	update := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"videoDefaultAudio":"off"}`)
	if update.Code != http.StatusOK {
		t.Fatalf("PATCH workspace preferences returned %d: %s", update.Code, update.Body.String())
	}
	if value := readWorkspaceVideoDefaultAudio(t, env); value != "off" {
		t.Fatalf("expected persisted off, got %q", value)
	}

	assistantUpdate := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"assistantModel":"aicyld-test::deepseek-v4.1-flash"}`)
	if assistantUpdate.Code != http.StatusOK {
		t.Fatalf("PATCH assistant model returned %d: %s", assistantUpdate.Code, assistantUpdate.Body.String())
	}
	var assistantEnvelope struct {
		Code int `json:"code"`
		Data struct {
			Preferences struct {
				AssistantModel string `json:"assistantModel"`
			} `json:"preferences"`
		} `json:"data"`
	}
	if err := json.Unmarshal(assistantUpdate.Body.Bytes(), &assistantEnvelope); err != nil || assistantEnvelope.Data.Preferences.AssistantModel != "aicyld-test::deepseek-v4.1-flash" {
		t.Fatalf("assistant model did not round-trip: %s err=%v", assistantUpdate.Body.String(), err)
	}

	invalid := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"videoDefaultAudio":"always"}`)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("expected invalid enum rejection, got %d: %s", invalid.Code, invalid.Body.String())
	}
	unknown := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"unexpected":true}`)
	if unknown.Code != http.StatusBadRequest {
		t.Fatalf("expected unknown field rejection, got %d: %s", unknown.Code, unknown.Body.String())
	}
	invalidModel := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"assistantModel":"channel::"}`)
	if invalidModel.Code != http.StatusBadRequest {
		t.Fatalf("expected invalid assistant model rejection, got %d: %s", invalidModel.Code, invalidModel.Body.String())
	}
}

func TestAssistantWorkspacePreferencesWriteRejectsUntrustedCallers(t *testing.T) {
	env := newAssistantTestEnv(t, nil)

	unauthenticated := env.callWithHeaders(t, http.MethodPatch, "/assistant/workspace-preferences", `{"videoDefaultAudio":"on"}`, map[string]string{})
	if unauthenticated.Code != http.StatusForbidden || !strings.Contains(unauthenticated.Body.String(), "unauthenticated") {
		t.Fatalf("unauthenticated write should be rejected, got %d: %s", unauthenticated.Code, unauthenticated.Body.String())
	}

	registration, token, err := env.clients.Register("只读视频偏好", agentops.ClientReadOnly)
	if err != nil {
		t.Fatal(err)
	}
	readOnly := env.callWithHeaders(t, http.MethodPatch, "/assistant/workspace-preferences", `{"videoDefaultAudio":"on"}`, map[string]string{
		"X-Beeftv-Client": registration.ID,
		"Authorization":   "Bearer " + token,
	})
	if readOnly.Code != http.StatusForbidden || !strings.Contains(readOnly.Body.String(), "read_only_client") {
		t.Fatalf("read-only write should be rejected, got %d: %s", readOnly.Code, readOnly.Body.String())
	}
}

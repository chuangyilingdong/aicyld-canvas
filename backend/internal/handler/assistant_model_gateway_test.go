package handler

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/platformchannels"
)

type capturedAssistantModelRequest struct {
	Path          string
	Authorization string
	Model         string
}

func TestAssistantModelGatewayRoutesPerUserTurnAndPinsModel(t *testing.T) {
	var mu sync.Mutex
	var captured []capturedAssistantModelRequest
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var payload struct {
			Model string `json:"model"`
		}
		_ = json.Unmarshal(body, &payload)
		mu.Lock()
		captured = append(captured, capturedAssistantModelRequest{Path: r.URL.Path, Authorization: r.Header.Get("Authorization"), Model: payload.Model})
		mu.Unlock()
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprint(w, "data: {\"id\":\"chatcmpl-test\",\"choices\":[]}\n\n")
		if flusher, ok := w.(http.Flusher); ok {
			flusher.Flush()
		}
	}))
	defer upstream.Close()

	env := newAssistantTestEnv(t, nil)
	store, err := platformchannels.New(env.service.DataDir())
	if err != nil {
		t.Fatal(err)
	}
	defaultModel := "aicyld-test::deepseek"
	if _, err := store.SaveAll([]platformchannels.Channel{{
		ID: "aicyld-test", Name: "Test LLM", BaseURL: upstream.URL + "/v1", APIKey: "upstream-secret", APIFormat: "openai", Enabled: true,
		Models: []string{"deepseek", "gpt"},
		ModelProfiles: []platformchannels.ModelProfile{
			{Model: "deepseek", Capability: "text", Protocol: "chat-completion"},
			{Model: "gpt", Capability: "text", Protocol: "chat-completion"},
		},
	}}, &defaultModel, nil); err != nil {
		t.Fatal(err)
	}
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	if update := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"assistantModel":"aicyld-test::gpt"}`); update.Code != http.StatusOK {
		t.Fatalf("save assistant model: %d %s", update.Code, update.Body.String())
	}

	sessionID := "durable:11111111-2222-3333-4444-555555555555"
	firstTurn := "aaaa1111aaaa2222"
	beginAssistantGatewayTurn(t, env, owner.ID, firstTurn, sessionID)
	first := callAssistantModelGateway(t, env, firstTurn, sessionID)
	if first.Code != http.StatusOK {
		t.Fatalf("first model request: %d %s", first.Code, first.Body.String())
	}

	if update := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"assistantModel":"aicyld-test::deepseek"}`); update.Code != http.StatusOK {
		t.Fatalf("switch assistant model: %d %s", update.Code, update.Body.String())
	}
	second := callAssistantModelGateway(t, env, firstTurn, sessionID)
	if second.Code != http.StatusOK {
		t.Fatalf("second model request in running turn: %d %s", second.Code, second.Body.String())
	}

	secondTurn := "bbbb1111bbbb2222"
	beginAssistantGatewayTurn(t, env, owner.ID, secondTurn, sessionID)
	third := callAssistantModelGateway(t, env, secondTurn, sessionID)
	if third.Code != http.StatusOK {
		t.Fatalf("new turn model request: %d %s", third.Code, third.Body.String())
	}

	mu.Lock()
	defer mu.Unlock()
	if len(captured) != 3 {
		t.Fatalf("upstream requests = %d, want 3", len(captured))
	}
	wantModels := []string{"gpt", "gpt", "deepseek"}
	for index, want := range wantModels {
		if captured[index].Path != "/v1/chat/completions" {
			t.Fatalf("request %d path = %q", index, captured[index].Path)
		}
		if captured[index].Authorization != "Bearer upstream-secret" {
			t.Fatalf("request %d authorization = %q", index, captured[index].Authorization)
		}
		if captured[index].Model != want {
			t.Fatalf("request %d model = %q, want %q", index, captured[index].Model, want)
		}
	}
}

func TestAssistantModelGatewayRejectsForgedIdentityAndSessionMismatch(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	sessionID := "durable:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	turnID := "cccc1111cccc2222"
	beginAssistantGatewayTurn(t, env, owner.ID, turnID, sessionID)

	forged := callAssistantModelGatewayWithHeaders(t, env, turnID, sessionID, map[string]string{assistantHostTokenHeader: "forged"})
	if forged.Code != http.StatusForbidden {
		t.Fatalf("forged host token = %d %s", forged.Code, forged.Body.String())
	}
	mismatch := callAssistantModelGatewayWithHeaders(t, env, turnID, "durable:99999999-8888-7777-6666-555555555555", map[string]string{assistantHostTokenHeader: assistantTestHostToken})
	if mismatch.Code != http.StatusForbidden || !containsJSONReason(mismatch.Body.Bytes(), "assistant_session_mismatch") {
		t.Fatalf("session mismatch = %d %s", mismatch.Code, mismatch.Body.String())
	}
}

func beginAssistantGatewayTurn(t *testing.T, env *assistantTestEnv, userID, turnID, sessionID string) {
	t.Helper()
	if _, err := env.service.BeginAssistantTurn(userID, env.canvasID, turnID, app.AssistantTurnInput{PermissionMode: assistantturns.PermissionCanvas}); err != nil {
		t.Fatal(err)
	}
	if err := env.service.AssistantTurns().BindDurableSession(userID, turnID, sessionID, false); err != nil {
		t.Fatal(err)
	}
}

func callAssistantModelGateway(t *testing.T, env *assistantTestEnv, turnID, sessionID string) *httptest.ResponseRecorder {
	t.Helper()
	return callAssistantModelGatewayWithHeaders(t, env, turnID, sessionID, map[string]string{assistantHostTokenHeader: assistantTestHostToken})
}

func callAssistantModelGatewayWithHeaders(t *testing.T, env *assistantTestEnv, turnID, sessionID string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	body := `{"model":"placeholder","messages":[{"role":"user","content":"hello"}],"stream":true}`
	requestHeaders := map[string]string{
		assistantTurnHeader:    turnID,
		assistantSessionHeader: sessionID,
		"Accept":               "text/event-stream",
	}
	for key, value := range headers {
		requestHeaders[key] = value
	}
	return env.callWithHeaders(t, http.MethodPost, "/assistant/model-gateway/v1/chat/completions", body, requestHeaders)
}

func containsJSONReason(body []byte, reason string) bool {
	var payload struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	return json.Unmarshal(body, &payload) == nil && payload.Error.Code == reason
}

func TestAssistantModelGatewayPreservesRateLimitErrors(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "12")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"error":{"message":"rate limited","type":"rate_limit_error","code":"rate_limited"}}`))
	}))
	defer upstream.Close()

	env := newAssistantTestEnv(t, nil)
	store, err := platformchannels.New(env.service.DataDir())
	if err != nil {
		t.Fatal(err)
	}
	model := "aicyld-test::gpt"
	if _, err := store.SaveAll([]platformchannels.Channel{{
		ID: "aicyld-test", Name: "Test LLM", BaseURL: upstream.URL + "/v1", APIKey: "secret", APIFormat: "openai", Enabled: true,
		Models: []string{"gpt"}, ModelProfiles: []platformchannels.ModelProfile{{Model: "gpt", Capability: "text", Protocol: "chat-completion"}},
	}}, &model, nil); err != nil {
		t.Fatal(err)
	}
	owner, _ := env.service.LocalWorkspaceOwner()
	if update := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"assistantModel":"aicyld-test::gpt"}`); update.Code != http.StatusOK {
		t.Fatalf("save assistant model: %d %s", update.Code, update.Body.String())
	}
	sessionID := "durable:12121212-3434-5656-7878-909090909090"
	turnID := "dddd1111dddd2222"
	beginAssistantGatewayTurn(t, env, owner.ID, turnID, sessionID)
	response := callAssistantModelGateway(t, env, turnID, sessionID)
	if response.Code != http.StatusTooManyRequests || !strings.Contains(response.Body.String(), "rate_limited") {
		t.Fatalf("rate limit passthrough = %d %s", response.Code, response.Body.String())
	}
	if response.Header().Get("Retry-After") != "12" {
		t.Fatalf("Retry-After header = %q", response.Header().Get("Retry-After"))
	}
}

func TestAssistantModelGatewayRejectsRemovedModelWithoutFallback(t *testing.T) {
	hits := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	env := newAssistantTestEnv(t, nil)
	store, err := platformchannels.New(env.service.DataDir())
	if err != nil {
		t.Fatal(err)
	}
	model := "aicyld-test::gpt"
	if _, err := store.SaveAll([]platformchannels.Channel{{
		ID: "aicyld-test", Name: "Test LLM", BaseURL: upstream.URL + "/v1", APIKey: "secret", APIFormat: "openai", Enabled: true,
		Models: []string{"gpt"}, ModelProfiles: []platformchannels.ModelProfile{{Model: "gpt", Capability: "text", Protocol: "chat-completion"}},
	}}, &model, nil); err != nil {
		t.Fatal(err)
	}
	owner, _ := env.service.LocalWorkspaceOwner()
	if update := env.call(t, http.MethodPatch, "/assistant/workspace-preferences", `{"assistantModel":"aicyld-test::removed"}`); update.Code != http.StatusOK {
		t.Fatalf("save removed assistant model: %d %s", update.Code, update.Body.String())
	}
	sessionID := "durable:abababab-cdcd-efef-1212-343434343434"
	turnID := "eeee1111eeee2222"
	beginAssistantGatewayTurn(t, env, owner.ID, turnID, sessionID)
	response := callAssistantModelGateway(t, env, turnID, sessionID)
	if response.Code != http.StatusConflict || !containsJSONReason(response.Body.Bytes(), "model_not_configured") {
		t.Fatalf("removed model = %d %s", response.Code, response.Body.String())
	}
	if hits != 0 {
		t.Fatalf("removed model must not fall back to an upstream request, hits=%d", hits)
	}
}

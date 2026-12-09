package handler

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/operations"
)

func readCanvasSSEFrame(t *testing.T, reader *bufio.Reader) (string, string, error) {
	t.Helper()
	var eventName, dataLine string
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			return eventName, dataLine, err
		}
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			return eventName, dataLine, nil
		}
		if strings.HasPrefix(trimmed, "event:") {
			eventName = strings.TrimSpace(strings.TrimPrefix(trimmed, "event:"))
		} else if strings.HasPrefix(trimmed, "data:") {
			dataLine = strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
		}
	}
}

func TestCanvasEventsSSEStreamsUICommandAndRevision(t *testing.T) {
	env := newAssistantTestEnv(t, nil)
	owner, err := env.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatalf("resolve owner: %v", err)
	}
	bridge := operations.NewCanvasUIBridge()
	env.service.SetOnCanvasChanged(func(userID, canvasID string, revision int64) {
		bridge.PublishRevision(userID, canvasID, revision)
	})
	api := env.router.Group("/api")
	RegisterDesktopUserDataRoutes(
		api,
		env.service,
		env.service.CanvasService(),
		env.service.PromptService(),
		env.service.AssetLibraryService(),
		env.service.ResourceService(),
		env.service.PlaybackService(),
		env.service,
		env.service,
		env.service,
		bridge,
	)

	server := httptest.NewServer(env.router)
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/api/canvas-projects/"+env.canvasID+"/events?streamClient=win-1", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("connect SSE: %v", err)
	}
	defer resp.Body.Close()
	reader := bufio.NewReader(resp.Body)
	if event, _, frameErr := readCanvasSSEFrame(t, reader); frameErr != nil || event != "ready" {
		t.Fatalf("expected ready event, got %q err=%v", event, frameErr)
	}

	timeMs := int64(5200)
	if got := bridge.Publish(owner.ID, env.canvasID, operations.CanvasUICommand{
		ID: "ui-test-1", CanvasID: env.canvasID, Action: "seek_timeline", TimeMs: &timeMs,
	}); got != 1 {
		t.Fatalf("expected one active subscriber, got %d", got)
	}
	event, data, err := readCanvasSSEFrame(t, reader)
	if err != nil {
		t.Fatalf("read UI command: %v", err)
	}
	if event != "canvas.ui_command" {
		t.Fatalf("event=%q data=%s", event, data)
	}
	var command operations.CanvasUICommand
	if err := json.Unmarshal([]byte(data), &command); err != nil {
		t.Fatalf("decode command: %v", err)
	}
	if command.ID != "ui-test-1" || command.TimeMs == nil || *command.TimeMs != timeMs {
		t.Fatalf("unexpected command: %#v", command)
	}

	before, err := env.service.CanvasService().UserCanvasProjectRevision(owner.ID, env.canvasID)
	if err != nil {
		t.Fatalf("read revision: %v", err)
	}
	started := time.Now()
	summary, _, err := env.service.CanvasService().CommitUserCanvasDocument(owner.ID, env.canvasID, before, json.RawMessage(`{"title":"即时推送测试"}`))
	if err != nil {
		t.Fatalf("commit canvas: %v", err)
	}
	event, data, err = readCanvasSSEFrame(t, reader)
	if err != nil {
		t.Fatalf("read canvas.updated: %v", err)
	}
	if event != "canvas.updated" {
		t.Fatalf("event=%q data=%s", event, data)
	}
	if elapsed := time.Since(started); elapsed > 1500*time.Millisecond {
		t.Fatalf("canvas.updated push took %v", elapsed)
	}
	var revisionPayload struct {
		Revision int64 `json:"revision"`
	}
	if err := json.Unmarshal([]byte(data), &revisionPayload); err != nil || revisionPayload.Revision != summary.Revision {
		t.Fatalf("revision payload=%s err=%v want=%d", data, err, summary.Revision)
	}

	if got := bridge.PublishActivity(owner.ID, env.canvasID, operations.CanvasAgentActivity{
		CanvasID: env.canvasID, Op: "canvas.node.update", Phase: "write", CallerKind: string(operations.CallerAssistant),
		ClientLabel: "创作助手", Revision: summary.Revision, Summary: "修改 镜1首帧", FocusNodeIDs: []string{"node-1"},
	}); got != 1 {
		t.Fatalf("expected one activity subscriber, got %d", got)
	}
	event, data, err = readCanvasSSEFrame(t, reader)
	if err != nil || event != "canvas.agent_activity" {
		t.Fatalf("expected activity event, got %q err=%v data=%s", event, err, data)
	}
	var activity operations.CanvasAgentActivity
	if err := json.Unmarshal([]byte(data), &activity); err != nil || activity.Summary != "修改 镜1首帧" || len(activity.FocusNodeIDs) != 1 {
		t.Fatalf("unexpected activity: %s err=%v", data, err)
	}

	reconnectContext, reconnectCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer reconnectCancel()
	reconnectReq, err := http.NewRequestWithContext(reconnectContext, http.MethodGet, server.URL+"/api/canvas-projects/"+env.canvasID+"/events?streamClient=win-1", nil)
	if err != nil {
		t.Fatal(err)
	}
	reconnectResp, err := http.DefaultClient.Do(reconnectReq)
	if err != nil {
		t.Fatalf("reconnect SSE: %v", err)
	}
	defer reconnectResp.Body.Close()
	reconnectReader := bufio.NewReader(reconnectResp.Body)
	if event, _, frameErr := readCanvasSSEFrame(t, reconnectReader); frameErr != nil || event != "ready" {
		t.Fatalf("expected replacement ready event, got %q err=%v", event, frameErr)
	}
	closed := make(chan error, 1)
	go func() {
		_, _, readErr := readCanvasSSEFrame(t, reader)
		closed <- readErr
	}()
	select {
	case readErr := <-closed:
		if readErr == nil {
			t.Fatal("superseded stream should close with EOF")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("superseded stream did not close promptly")
	}
	if got := bridge.PublishRevision(owner.ID, env.canvasID, summary.Revision); got != 1 {
		t.Fatalf("expected one replacement subscriber, got %d", got)
	}
}

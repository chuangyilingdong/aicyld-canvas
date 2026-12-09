package operations

import (
	"encoding/json"
	"testing"
	"time"
)

type canvasUIControlDomain struct {
	Domain
	raw json.RawMessage
}

func (d *canvasUIControlDomain) UserCanvasProject(string, string) (json.RawMessage, error) {
	return d.raw, nil
}

func TestCanvasUIBridgeSupersedesSameClientAndPublishesRevision(t *testing.T) {
	bridge := NewCanvasUIBridge()
	first := bridge.SubscribeStream("user", "canvas", "tab-1")
	defer first.Cancel()

	command := CanvasUICommand{ID: "ui-1", CanvasID: "canvas", Action: "fit_view"}
	if got := bridge.Publish("user", "canvas", command); got != 1 {
		t.Fatalf("Publish delivered=%d want 1", got)
	}
	select {
	case received := <-first.Commands:
		if received.ID != command.ID || received.Action != command.Action {
			t.Fatalf("received command=%#v", received)
		}
	case <-time.After(time.Second):
		t.Fatal("command was not delivered")
	}

	activity := CanvasAgentActivity{CanvasID: "canvas", Op: "canvas.node.update", Phase: "write", CallerKind: string(CallerAssistant), ClientLabel: "创作助手", Summary: "修改节点内容", FocusNodeIDs: []string{"node-1"}}
	if got := bridge.PublishActivity("user", "canvas", activity); got != 1 {
		t.Fatalf("PublishActivity delivered=%d want 1", got)
	}
	select {
	case received := <-first.Activities:
		if received.Summary != activity.Summary || len(received.FocusNodeIDs) != 1 || received.FocusNodeIDs[0] != "node-1" {
			t.Fatalf("received activity=%#v", received)
		}
	case <-time.After(time.Second):
		t.Fatal("activity was not delivered")
	}

	if got := bridge.PublishRevision("user", "canvas", 7); got != 1 {
		t.Fatalf("PublishRevision delivered=%d want 1", got)
	}
	select {
	case <-first.Revisions:
		if got := first.LatestRev(); got != 7 {
			t.Fatalf("latest revision=%d want 7", got)
		}
	case <-time.After(time.Second):
		t.Fatal("revision was not delivered")
	}

	replacement := bridge.SubscribeStream("user", "canvas", "tab-1")
	defer replacement.Cancel()
	select {
	case <-first.Superseded:
	case <-time.After(time.Second):
		t.Fatal("old stream was not superseded")
	}
	if got := bridge.PublishRevision("user", "canvas", 8); got != 1 {
		t.Fatalf("replacement should be the only active stream, delivered=%d", got)
	}
}

func TestCanvasUIControlValidatesCanvasAndPublishesCommand(t *testing.T) {
	bridge := NewCanvasUIBridge()
	subscription := bridge.SubscribeStream("user", "canvas-1", "tab-1")
	defer subscription.Cancel()
	domain := &canvasUIControlDomain{raw: json.RawMessage(`{"id":"canvas-1","revision":2,"nodes":[{"id":"video-1","type":"video"},{"id":"image-1","type":"image"}],"connections":[]}`)}
	ctx := &Context{UserID: "user", Domain: domain, CanvasUIBridge: bridge}

	params := json.RawMessage(`{"canvasId":"canvas-1","action":"seek_timeline","timeMs":5200,"play":true}`)
	value, err := opCanvasUIControl(ctx, params)
	if err != nil {
		t.Fatalf("opCanvasUIControl: %v", err)
	}
	result, ok := value.(map[string]any)
	if !ok || result["published"] != true || result["activeClients"] != 1 {
		t.Fatalf("unexpected result: %#v", value)
	}
	select {
	case command := <-subscription.Commands:
		if command.Action != "seek_timeline" || command.TimeMs == nil || *command.TimeMs != 5200 || command.Play == nil || !*command.Play {
			t.Fatalf("unexpected command: %#v", command)
		}
	case <-time.After(time.Second):
		t.Fatal("UI command was not published")
	}

	if _, err := opCanvasUIControl(ctx, json.RawMessage(`{"canvasId":"canvas-1","action":"open_panel","panel":"subtitle","nodeId":"missing"}`)); err == nil {
		t.Fatal("missing node should be rejected")
	}
	if _, err := opCanvasUIControl(ctx, json.RawMessage(`{"canvasId":"canvas-1","action":"set_zoom","scale":4}`)); err == nil {
		t.Fatal("out-of-range zoom should be rejected")
	}

	for _, panel := range []string{"mask_edit", "crop", "annotation", "angle", "lighting", "emotion", "image_resize"} {
		params := json.RawMessage(`{"canvasId":"canvas-1","action":"open_panel","panel":"` + panel + `","nodeId":"image-1"}`)
		if _, err := opCanvasUIControl(ctx, params); err != nil {
			t.Fatalf("open_panel %s on image failed: %v", panel, err)
		}
		select {
		case command := <-subscription.Commands:
			if command.Action != "open_panel" || command.Panel != panel || command.NodeID != "image-1" {
				t.Fatalf("unexpected %s command: %#v", panel, command)
			}
		case <-time.After(time.Second):
			t.Fatalf("timed out waiting for %s command", panel)
		}
	}

	if _, err := opCanvasUIControl(ctx, json.RawMessage(`{"canvasId":"canvas-1","action":"open_panel","panel":"angle","nodeId":"video-1"}`)); err == nil || AsError(err).Reason != "invalid_node_type" {
		t.Fatalf("expected invalid_node_type for angle on video node, got %v", err)
	}
}

func TestCanvasAgentActivityBuildersUseWriteDeltasAndReadTargets(t *testing.T) {
	caller := Caller{Kind: CallerAssistant, ClientID: "host-1", ClientLabel: "assistant-host"}
	write := &ExternalCanvasWrite{
		CanvasID:       "canvas-1",
		RevisionAfter:  9,
		Summary:        "新增 镜1首帧",
		CreatedNodeIDs: []string{"node-1"},
		UpdatedNodeIDs: []string{"node-2"},
		CreatedEdgeIDs: []string{"edge-1"},
	}
	activity, ok := buildWriteAgentActivity("canvas.nodes.create", "canvas-1", "turn-1", caller, write, nil, 9)
	if !ok || activity.Phase != "write" || activity.ClientLabel != "创作助手" || activity.Revision != 9 {
		t.Fatalf("unexpected write activity: %#v ok=%v", activity, ok)
	}
	if len(activity.FocusNodeIDs) != 2 || len(activity.CreatedEdgeIDs) != 1 {
		t.Fatalf("write deltas missing: %#v", activity)
	}

	read, ok := buildReadAgentActivity("canvas.nodes.get", "turn-2", Caller{Kind: CallerExternal, ClientLabel: "Codex"}, json.RawMessage(`{"canvasId":"canvas-1","nodeIds":["node-3","node-4"]}`))
	if !ok || read.Phase != "inspect" || read.ClientLabel != "Codex" || len(read.FocusNodeIDs) != 2 {
		t.Fatalf("unexpected read activity: %#v ok=%v", read, ok)
	}
	if _, ok := buildWriteAgentActivity("canvas.node.update", "canvas-1", "", Caller{Kind: CallerManual}, write, nil, 9); ok {
		t.Fatal("manual callers must not emit assistant activity")
	}
}

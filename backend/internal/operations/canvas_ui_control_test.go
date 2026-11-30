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
	domain := &canvasUIControlDomain{raw: json.RawMessage(`{"id":"canvas-1","revision":2,"nodes":[{"id":"video-1","type":"video"}],"connections":[]}`)}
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
}

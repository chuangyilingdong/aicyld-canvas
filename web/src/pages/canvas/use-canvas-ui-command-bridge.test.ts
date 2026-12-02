import assert from "node:assert/strict";
import test from "node:test";

import {
    notifyCanvasUiCommand,
    subscribeCanvasEventsStream,
    subscribeCanvasUiCommand,
    type CanvasUiCommand,
} from "@/services/canvas-external-writes";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { executeCanvasUiCommand, type CanvasUiCommandBridgeTarget } from "./use-canvas-ui-command-bridge";

function createTarget() {
    const calls: Array<[string, unknown[]]> = [];
    const record = (name: string) => (...args: unknown[]) => {
        calls.push([name, args]);
    };
    const nodes: CanvasNodeData[] = [
        { id: "video-1", type: CanvasNodeType.Video, title: "镜头", position: { x: 0, y: 0 }, width: 640, height: 360, metadata: {} },
        { id: "text-1", type: CanvasNodeType.Text, title: "脚本", position: { x: 40, y: 40 }, width: 320, height: 180, metadata: {} },
        { id: "image-1", type: CanvasNodeType.Image, title: "画面", position: { x: 80, y: 80 }, width: 320, height: 180, metadata: {} },
    ];
    const target = {
        readOnly: false,
        nodesRef: { current: nodes },
        selectedNodeIdsRef: { current: new Set<string>() },
        pageUi: {
            getState: () => ({
                setSelectedNodeIds: record("setSelectedNodeIds"),
                setSelectedConnectionId: record("setSelectedConnectionId"),
                setContextMenu: record("setContextMenu"),
                setDialogNodeId: record("setDialogNodeId"),
            }),
        },
        viewportController: {
            focusCanvasNode: record("focusCanvasNode"),
            fitCanvasContent: () => (calls.push(["fitCanvasContent", []]), true),
            fitCanvasSelection: () => (calls.push(["fitCanvasSelection", []]), true),
            setZoomScale: record("setZoomScale"),
        },
        dialogs: {
            timelineNodeId: null,
            setTimelineNodeId: record("setTimelineNodeId"),
            setPreviewNodeId: record("setPreviewNodeId"),
            setInfoNodeId: record("setInfoNodeId"),
            setSubtitleNodeId: record("setSubtitleNodeId"),
            setTextEditorNodeId: record("setTextEditorNodeId"),
            setCharacterReferenceNodeId: record("setCharacterReferenceNodeId"),
            setScriptEditorNodeId: record("setScriptEditorNodeId"),
            setDirectorNodeId: record("setDirectorNodeId"),
            setDrawingNodeId: record("setDrawingNodeId"),
            setGenerationHistoryOpen: record("setGenerationHistoryOpen"),
            setStylePickerOpen: record("setStylePickerOpen"),
            setNodeSearchOpen: record("setNodeSearchOpen"),
            openTextNodeEditor: record("openTextNodeEditor"),
            openDrawingNode: record("openDrawingNode"),
        },
        mediaTools: {
            setSubtitleEraseNodeId: record("setSubtitleEraseNodeId"),
            setFrameDialogNodeId: record("setFrameDialogNodeId"),
            closeFrameDialog: record("closeFrameDialog"),
            setMaskEditNodeId: record("setMaskEditNodeId"),
            setCropNodeId: record("setCropNodeId"),
            setAnnotationNodeId: record("setAnnotationNodeId"),
            setAngleNodeId: record("setAngleNodeId"),
            setLightingNodeId: record("setLightingNodeId"),
            setEmotionNodeId: record("setEmotionNodeId"),
            setUpscaleNodeId: record("setUpscaleNodeId"),
        },
        openAssistant: record("openAssistant"),
        closeAssistant: record("closeAssistant"),
        requestTimelineSeek: record("requestTimelineSeek"),
        clearTimelineSeek: record("clearTimelineSeek"),
    } as unknown as CanvasUiCommandBridgeTarget;

    return { target, calls, nodes };
}

test("executes view, panel, and timeline UI commands against the current document", () => {
    const { target, calls, nodes } = createTarget();

    assert.equal(executeCanvasUiCommand({ id: "1", canvasId: "c1", action: "focus_node", nodeId: "video-1" }, target), true);
    assert.deepEqual(calls.at(-1), ["focusCanvasNode", ["video-1"]]);

    assert.equal(executeCanvasUiCommand({ id: "2", canvasId: "c1", action: "select_nodes", nodeIds: ["text-1", "missing"] }, target), true);
    assert.deepEqual([...target.selectedNodeIdsRef.current], ["text-1"]);

    assert.equal(executeCanvasUiCommand({ id: "3", canvasId: "c1", action: "open_panel", panel: "text_editor", nodeId: "text-1" }, target), true);
    assert.equal(calls.at(-1)?.[0], "openTextNodeEditor");
    assert.equal(calls.at(-1)?.[1][0], nodes[1]);

    assert.equal(executeCanvasUiCommand({ id: "4", canvasId: "c1", action: "open_timeline", nodeId: "video-1", timeMs: 5200, play: true }, target), true);
    assert.deepEqual(calls.slice(-2), [["setTimelineNodeId", ["video-1"]], ["requestTimelineSeek", [5200, true]]]);

    assert.equal(executeCanvasUiCommand({ id: "5", canvasId: "c1", action: "close_panel", panel: "all" }, target), true);
    assert.equal(calls.at(-1)?.[0], "setContextMenu");

    assert.equal(executeCanvasUiCommand({ id: "6", canvasId: "c1", action: "open_panel", panel: "subtitle", nodeId: "text-1" }, target), false);

    for (const [panel, call] of [
        ["mask_edit", "setMaskEditNodeId"],
        ["crop", "setCropNodeId"],
        ["annotation", "setAnnotationNodeId"],
        ["angle", "setAngleNodeId"],
        ["lighting", "setLightingNodeId"],
        ["emotion", "setEmotionNodeId"],
        ["image_resize", "setUpscaleNodeId"],
    ] as const) {
        assert.equal(executeCanvasUiCommand({ id: `image-${panel}`, canvasId: "c1", action: "open_panel", panel, nodeId: "image-1" }, target), true);
        assert.deepEqual(calls.at(-1), [call, ["image-1"]]);
    }
    assert.equal(executeCanvasUiCommand({ id: "image-wrong-type", canvasId: "c1", action: "open_panel", panel: "crop", nodeId: "video-1" }, target), false);
});

test("routes UI commands only to the matching canvas", () => {
    const receivedA: CanvasUiCommand[] = [];
    const receivedB: CanvasUiCommand[] = [];
    const unsubscribeA = subscribeCanvasUiCommand("canvas-a", (command) => receivedA.push(command));
    const unsubscribeB = subscribeCanvasUiCommand("canvas-b", (command) => receivedB.push(command));

    notifyCanvasUiCommand("canvas-a", { id: "a1", canvasId: "canvas-a", action: "fit_view" });
    assert.equal(receivedA.length, 1);
    assert.equal(receivedB.length, 0);

    unsubscribeA();
    unsubscribeB();
});

test("multiplexes canvas updates and UI commands over one browser EventSource", () => {
    class FakeEventSource {
        static instances: FakeEventSource[] = [];
        readonly url: string;
        closed = false;
        private readonly listeners = new Map<string, Set<(event: Event) => void>>();

        constructor(url: string) {
            this.url = url;
            FakeEventSource.instances.push(this);
        }

        addEventListener(name: string, listener: EventListener) {
            const set = this.listeners.get(name) || new Set();
            set.add(listener as (event: Event) => void);
            this.listeners.set(name, set);
        }

        removeEventListener(name: string, listener: EventListener) {
            this.listeners.get(name)?.delete(listener as (event: Event) => void);
        }

        emit(name: string, data = "") {
            const event = { data } as MessageEvent<string>;
            for (const listener of this.listeners.get(name) || []) listener(event as unknown as Event);
        }

        close() {
            this.closed = true;
        }
    }

    const previousWindow = (globalThis as { window?: unknown }).window;
    const previousEventSource = (globalThis as { EventSource?: unknown }).EventSource;
    (globalThis as { window?: unknown }).window = { location: { protocol: "http:" } };
    (globalThis as { EventSource?: unknown }).EventSource = FakeEventSource;
    try {
        let updates = 0;
        const commands: CanvasUiCommand[] = [];
        const unsubscribeUpdates = subscribeCanvasEventsStream("canvas-stream-test", () => { updates += 1; });
        const unsubscribeCommands = subscribeCanvasUiCommand("canvas-stream-test", (command) => commands.push(command));
        assert.equal(FakeEventSource.instances.length, 1);
        const source = FakeEventSource.instances[0];
        assert.match(source.url, /streamClient=/);

        source.emit("canvas.updated", "{\"revision\":8}");
        source.emit("canvas.ui_command", JSON.stringify({ id: "ui-1", canvasId: "canvas-stream-test", action: "focus_node", nodeId: "node-1" }));
        assert.equal(updates, 1);
        assert.deepEqual(commands, [{ id: "ui-1", canvasId: "canvas-stream-test", action: "focus_node", nodeId: "node-1" }]);

        unsubscribeUpdates();
        assert.equal(source.closed, false);
        unsubscribeCommands();
        assert.equal(source.closed, true);
    } finally {
        (globalThis as { window?: unknown }).window = previousWindow;
        (globalThis as { EventSource?: unknown }).EventSource = previousEventSource;
    }
});

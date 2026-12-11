import { describe, expect, test } from "bun:test";

import { resolveRenderedCanvasConnections } from "@/lib/canvas/canvas-connection-policy";
import { interpolateViewportFlyTo } from "@/lib/canvas/canvas-viewport";
import { notifyCanvasAgentActivity, subscribeCanvasAgentActivity, type CanvasAgentActivity } from "@/services/canvas-external-writes";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import {
    activityBadgeLabel,
    buildAgentCameraBeats,
    createAgentBeatSpotlight,
    extractAgentPromptPreview,
    formatAgentActivityText,
    resolveAgentSpotlightRenderState,
} from "../src/pages/canvas/canvas-agent-choreography";
import { applyAgentSpotlightDimming, highlightAssistantNodes } from "../src/pages/canvas/canvas-assistant-highlight";

function makeNode(id: string, type: CanvasNodeData["type"], title: string, x: number, y: number): CanvasNodeData {
    return {
        id,
        type,
        title,
        position: { x, y },
        width: type === CanvasNodeType.Audio ? 340 : 720,
        height: type === CanvasNodeType.Audio ? 120 : 405,
        metadata: {},
    };
}

function createFakeElement() {
    const classes = new Set<string>();
    return {
        dataset: {} as Record<string, string | undefined>,
        classList: {
            add: (...names: string[]) => names.forEach((name) => classes.add(name)),
            remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
            contains: (name: string) => classes.has(name),
        },
    };
}

describe("canvas agent follow", () => {
    test("routes live agent activity strictly by canvas", () => {
        const receivedA: CanvasAgentActivity[] = [];
        const receivedB: CanvasAgentActivity[] = [];
        const unsubA = subscribeCanvasAgentActivity("c-a", (activity) => receivedA.push(activity));
        const unsubB = subscribeCanvasAgentActivity("c-b", (activity) => receivedB.push(activity));
        notifyCanvasAgentActivity("c-a", {
            id: "act-1", canvasId: "c-a", op: "canvas.node.update", phase: "write", callerKind: "assistant",
            clientLabel: "创作助手", revision: 4, summary: "修改 镜1首帧", focusNodeIds: ["n1"], updatedNodeIds: ["n1"],
        });
        expect(receivedA).toHaveLength(1);
        expect(receivedB).toHaveLength(0);
        unsubA();
        unsubB();
    });

    test("derives readable badges and HUD copy", () => {
        expect(activityBadgeLabel({ phase: "inspect" })).toBe("助手查看中");
        expect(activityBadgeLabel({ phase: "propose" })).toBe("准备生成");
        expect(activityBadgeLabel({ phase: "write", createdNodeIds: ["n1"] })).toBe("助手新建");
        const nodes = [{ id: "n1", title: "镜1首帧" }, { id: "n2", title: "镜2视频" }];
        expect(formatAgentActivityText({ clientLabel: "创作助手", summary: "查看节点详情", phase: "inspect", focusNodeIds: ["n1"] }, nodes)).toBe("创作助手 · 查看「镜1首帧」");
        expect(formatAgentActivityText({ clientLabel: "创作助手", summary: "查看节点详情", phase: "inspect", focusNodeIds: ["n1", "n2"] }, nodes)).toBe("创作助手 · 查看 镜1首帧 等 2 个节点");
        expect(formatAgentActivityText({ clientLabel: "Codex", summary: "新增 镜3首帧", phase: "write", focusNodeIds: ["n3"] }, nodes)).toBe("Codex · 新增 镜3首帧");
    });

    test("choreographs script, anchors, shot pairs and overview beats", () => {
        const nodes = [
            makeNode("script-1", CanvasNodeType.Script, "热点脚本", 0, 100),
            makeNode("anchor-char", CanvasNodeType.Image, "角色三视图", 1000, 100),
            makeNode("img-1", CanvasNodeType.Image, "镜 1 首帧", 1900, 100),
            makeNode("vid-1", CanvasNodeType.Video, "镜 1 视频", 2800, 100),
            makeNode("img-2", CanvasNodeType.Image, "镜 2 首帧", 1900, 620),
            makeNode("vid-2", CanvasNodeType.Video, "镜 2 视频", 2800, 620),
        ];
        const connections: CanvasConnection[] = [
            { id: "e-a1", fromNodeId: "anchor-char", toNodeId: "img-1" },
            { id: "e-1", fromNodeId: "img-1", toNodeId: "vid-1" },
            { id: "e-2", fromNodeId: "img-2", toNodeId: "vid-2" },
        ];
        const allIds = nodes.map((node) => node.id);
        const beats = buildAgentCameraBeats({
            id: "act-create", canvasId: "c1", op: "canvas.script.prepare", phase: "write", callerKind: "assistant",
            clientLabel: "创作助手", summary: "新增分镜与首帧节点", createdNodeIds: allIds, focusNodeIds: allIds,
        }, nodes, connections);
        expect(beats.length).toBe(5);
        expect(beats[0]?.nodeIds).toEqual(["script-1"]);
        expect(beats[1]?.nodeIds).toEqual(["anchor-char"]);
        expect(beats[2]?.nodeIds).toEqual(["img-1", "vid-1"]);
        expect(beats[2]?.edgeIds).toContain("e-1");
        expect(beats[4]?.overview).toBe(true);

        const propose = buildAgentCameraBeats({
            id: "act-propose", canvasId: "c1", op: "canvas.generation.propose", phase: "propose", callerKind: "assistant",
            clientLabel: "创作助手", summary: "准备生成方案与报价", focusNodeIds: ["img-1", "vid-1"],
        }, nodes, connections);
        expect(propose).toHaveLength(1);
        expect(propose[0]?.overview).toBe(true);
        expect(propose[0]?.edgeIds).toContain("e-1");
    });

    test("fly-to hits exact endpoints and gently arcs long flights", () => {
        const size = { width: 1200, height: 800 };
        const from = { x: 400, y: 300, k: 0.9 };
        const farTo = { x: -2600, y: 300, k: 0.9 };
        expect(interpolateViewportFlyTo(from, farTo, 0, size, { arc: true })).toEqual(from);
        expect(interpolateViewportFlyTo(from, farTo, 1, size, { arc: true })).toEqual(farTo);
        expect(interpolateViewportFlyTo(from, farTo, 0.5, size, { arc: true }).k).toBeLessThan(0.88);
        const nearTo = { x: 320, y: 280, k: 0.9 };
        expect(Math.abs(interpolateViewportFlyTo(from, nearTo, 0.5, size, { arc: true }).k - 0.9)).toBeLessThan(0.001);
    });

    test("keeps spotlight edges visible when connections are hidden", () => {
        const n1 = makeNode("n1", CanvasNodeType.Image, "角色三视图", 0, 100);
        const n2 = makeNode("n2", CanvasNodeType.Image, "镜 1 首帧", 900, 100);
        const display = [{ connection: { id: "edge-new-1", fromNodeId: "n1", toNodeId: "n2" }, from: n1, to: n2 }];
        expect(resolveRenderedCanvasConnections(display, false, new Set(), null)).toHaveLength(0);
        const withSpotlight = resolveRenderedCanvasConnections(display, false, new Set(), null, new Set(["edge-new-1"]));
        expect(withSpotlight).toHaveLength(1);
        const beats = buildAgentCameraBeats({
            id: "act-edge", canvasId: "c1", op: "canvas.edge.create", phase: "write", callerKind: "assistant",
            clientLabel: "创作助手", summary: "连接画布节点", focusNodeIds: ["n1", "n2"], createdEdgeIds: ["edge-new-1"],
        }, [n1, n2], []);
        expect(beats[0]?.edgeIds).toContain("edge-new-1");
    });

    test("updates prompt preview and spotlight after the canvas refresh hydrates metadata", () => {
        const anchor = makeNode("a1", CanvasNodeType.Image, "角色三视图", 0, 100);
        const blank = makeNode("s1", CanvasNodeType.Image, "镜 1 首帧", 900, 100);
        const connections: CanvasConnection[] = [{ id: "e1", fromNodeId: "a1", toNodeId: "s1" }];
        const beats = buildAgentCameraBeats({
            id: "act-1", canvasId: "c1", op: "canvas.nodes.create", phase: "write", callerKind: "assistant",
            clientLabel: "创作助手", summary: "新增分镜", createdNodeIds: ["s1"], focusNodeIds: ["s1"],
        }, [anchor, blank], connections);
        const spotlight = createAgentBeatSpotlight(beats[0]!, "beat-1");
        expect(resolveAgentSpotlightRenderState(spotlight, new Map([[anchor.id, anchor], [blank.id, blank]]), connections).promptPreview).toBeNull();
        const hydrated = { ...blank, metadata: { prompt: "冷蓝实验室远景", model: "beeftv::seedream-5.5" } };
        const state = resolveAgentSpotlightRenderState(spotlight, new Map([[anchor.id, anchor], [hydrated.id, hydrated]]), connections);
        expect(state.promptNode?.id).toBe("s1");
        expect(state.promptPreview?.promptText).toBe("冷蓝实验室远景");
        expect(extractAgentPromptPreview(blank, new Map([[blank.id, blank]]), connections, "inspect")).toBeNull();
    });

    test("dims unfocused cards while preserving focused nodes and parent frames", () => {
        const previousWindow = (globalThis as Record<string, unknown>).window;
        const previousCss = (globalThis as Record<string, unknown>).CSS;
        (globalThis as Record<string, unknown>).window = {};
        (globalThis as Record<string, unknown>).CSS = { escape: (value: string) => value };
        try {
            const frame = createFakeElement();
            frame.dataset.nodeId = "frame-1";
            const child = createFakeElement();
            child.dataset.nodeId = "child-1";
            child.dataset.canvasParentId = "frame-1";
            const other = createFakeElement();
            other.dataset.nodeId = "other-1";
            const all = new Map([["frame-1", frame], ["child-1", child], ["other-1", other]]);
            const container = {
                dataset: {} as Record<string, string | undefined>,
                querySelector: (selector: string) => {
                    const match = /data-node-id="([^"]+)"/.exec(selector);
                    return match ? all.get(match[1]) ?? null : null;
                },
                querySelectorAll: () => [...all.values()].filter((element) => element.dataset.agentSpotlightFocus !== undefined),
            } as unknown as HTMLElement;
            applyAgentSpotlightDimming(container, ["child-1"], true, ["frame-1"]);
            expect(container.dataset.agentSpotlight).toBe("active");
            expect(child.dataset.agentSpotlightFocus).toBe("true");
            expect(frame.dataset.agentSpotlightFocus).toBe("true");
            expect(other.dataset.agentSpotlightFocus).toBeUndefined();
            applyAgentSpotlightDimming(container, ["   "], true);
            expect(container.dataset.agentSpotlight).toBeUndefined();
            expect(child.dataset.agentSpotlightFocus).toBeUndefined();
            expect(frame.dataset.agentSpotlightFocus).toBeUndefined();
        } finally {
            if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
            else (globalThis as Record<string, unknown>).window = previousWindow;
            if (previousCss === undefined) delete (globalThis as Record<string, unknown>).CSS;
            else (globalThis as Record<string, unknown>).CSS = previousCss;
        }
    });

    test("keeps live node highlights when fallback refresh arrives", () => {
        const previousWindow = (globalThis as Record<string, unknown>).window;
        const previousCss = (globalThis as Record<string, unknown>).CSS;
        let nextTimer = 1;
        const timers = new Map<number, { fn: () => void; delay: number }>();
        (globalThis as Record<string, unknown>).CSS = { escape: (value: string) => value };
        (globalThis as Record<string, unknown>).window = {
            setTimeout: (fn: () => void, delay = 0) => {
                const id = nextTimer++;
                timers.set(id, { fn, delay });
                return id;
            },
            clearTimeout: (id: number) => timers.delete(id),
        };
        try {
            const nodes = new Map<string, ReturnType<typeof createFakeElement>>();
            const container = {
                querySelector: (selector: string) => {
                    const match = /data-node-id="([^"]+)"/.exec(selector);
                    return match ? nodes.get(match[1]) ?? null : null;
                },
            } as unknown as HTMLElement;
            const runDelays = (maxDelay: number) => {
                for (const [id, timer] of [...timers.entries()]) {
                    if (timer.delay <= maxDelay) {
                        timers.delete(id);
                        timer.fn();
                    }
                }
            };
            const element = createFakeElement();
            nodes.set("n-live", element);
            highlightAssistantNodes(container, ["n-live"], { label: "助手新建", live: true, durationMs: 3800 });
            runDelays(0);
            expect(element.dataset.assistantBadge).toBe("助手新建");
            expect(element.classList.contains("canvas-assistant-live")).toBe(true);
            highlightAssistantNodes(container, ["n-live"], { preserveLive: true });
            runDelays(0);
            expect(element.dataset.assistantBadge).toBe("助手新建");
            expect(element.classList.contains("canvas-assistant-live")).toBe(true);
        } finally {
            if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
            else (globalThis as Record<string, unknown>).window = previousWindow;
            if (previousCss === undefined) delete (globalThis as Record<string, unknown>).CSS;
            else (globalThis as Record<string, unknown>).CSS = previousCss;
        }
    });
});

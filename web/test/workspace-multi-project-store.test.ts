import { beforeEach, describe, expect, test } from "bun:test";

import { configureApiRuntime } from "../src/services/api/request";
import { useWorkspaceMultiProjectStore, resolveActiveCanvasId, projectPhaseRank, sessionPhaseLabel } from "../src/stores/use-workspace-multi-project-store";

describe("workspace multi-project store", () => {
    beforeEach(() => {
        useWorkspaceMultiProjectStore.setState({ sessionsByCanvas: {}, pendingApprovals: [], unreadCompletedIds: [], decidingProposalIds: {}, hostDegraded: false, lastSignature: "" });
    });

    test("derives active canvas and phase priority", () => {
        expect(resolveActiveCanvasId("/canvas/canvas%201/edit", "")).toBe("canvas 1");
        expect(resolveActiveCanvasId("/", "?canvasId=home-canvas")).toBe("home-canvas");
        expect(resolveActiveCanvasId("/projects", "")).toBe("");
        expect(projectPhaseRank("approval", false)).toBe(0);
        expect(projectPhaseRank("running", false)).toBe(1);
        expect(projectPhaseRank("idle", true)).toBe(2);
        expect(projectPhaseRank("idle", false)).toBe(3);
    });

    test("labels queued, retry and approval phases exactly as BeefTV", () => {
        expect(sessionPhaseLabel({ canvasId: "c1", busy: true, phase: "approval", pendingApprovalCount: 2 })).toBe("2 项待确认");
        expect(sessionPhaseLabel({ canvasId: "c1", busy: true, phase: "gpu_parked", parkedCount: 3 })).toBe("等待生成 · 3 个任务");
        expect(sessionPhaseLabel({ canvasId: "c1", busy: true, phase: "retrying", lifecycle: { type: "lifecycle", phase: "retry", attempt: 1, reason: "429" } })).toBe("限流重试 #1");
        expect(sessionPhaseLabel(undefined)).toBe("");
    });

    test("host degradation preserves sessions and marks background completion unread", async () => {
        let mode: "busy" | "degraded" | "idle" = "busy";
        let signaled = true;
        const server = Bun.serve({
            port: 0,
            async fetch(request) {
                const path = new URL(request.url).pathname;
                if (path === "/api/assistant/ui-session") return Response.json({ code: 0, data: { token: "ui-token", expiresAt: new Date(Date.now() + 600000).toISOString() } });
                if (path === "/api/assistant/active-summary") {
                    if (mode === "busy") return Response.json({ code: 0, data: { hostReachable: true, sessions: [{ canvasId: "c-bg", busy: true, phase: "running" }, { canvasId: "c-active", busy: true, phase: "running" }], pendingApprovals: [{ proposalId: "ap-1", canvasId: "c-bg", toolName: "canvas_media_upscale", estimatedPoints: 12 }] } });
                    if (mode === "degraded") return Response.json({ code: 0, data: { hostReachable: false, sessions: [], pendingApprovals: [{ proposalId: "ap-1", canvasId: "c-bg", toolName: "canvas_media_upscale", estimatedPoints: 12 }] } });
                    return Response.json({ code: 0, data: { hostReachable: true, sessions: [], pendingApprovals: [] } });
                }
                if (path === "/api/assistant/approvals/ap-1/decide") return Response.json({ code: 0, data: { approval: { proposalId: "ap-1" }, signaled } });
                return Response.json({ code: 0, data: {} });
            },
        });
        try {
            configureApiRuntime(`${server.url}api`, "owner-token");
            await useWorkspaceMultiProjectStore.getState().refreshSummary({ activeCanvasId: "c-active" });
            expect(Object.keys(useWorkspaceMultiProjectStore.getState().sessionsByCanvas).sort()).toEqual(["c-active", "c-bg"]);
            mode = "degraded";
            await useWorkspaceMultiProjectStore.getState().refreshSummary({ activeCanvasId: "c-active" });
            expect(useWorkspaceMultiProjectStore.getState().hostDegraded).toBe(true);
            expect(Object.keys(useWorkspaceMultiProjectStore.getState().sessionsByCanvas).sort()).toEqual(["c-active", "c-bg"]);
            signaled = false;
            mode = "idle";
            expect(await useWorkspaceMultiProjectStore.getState().decideApprovalInPlace("ap-1", "approve")).toEqual({ ok: true, signaled: false });
            useWorkspaceMultiProjectStore.setState({ sessionsByCanvas: { "c-bg": { canvasId: "c-bg", busy: true, phase: "running" }, "c-active": { canvasId: "c-active", busy: true, phase: "running" } }, unreadCompletedIds: [], lastSignature: "reset" });
            await useWorkspaceMultiProjectStore.getState().refreshSummary({ activeCanvasId: "c-active" });
            expect(useWorkspaceMultiProjectStore.getState().unreadCompletedIds).toEqual(["c-bg"]);
        } finally {
            server.stop(true);
        }
    });
});

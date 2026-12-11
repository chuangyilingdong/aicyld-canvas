import { beforeEach, describe, expect, test } from "bun:test";

import { configureApiRuntime } from "../src/services/api/request";
import { buildProjectMemberCanvasMap, countWorkspaceLiveProjects, projectPhaseRank, resolveActiveCanvasId, sessionPhaseLabel, summarizeWorkspaceProjectActivity, useWorkspaceMultiProjectStore } from "../src/stores/use-workspace-multi-project-store";

describe("workspace multi-project store", () => {
    beforeEach(() => {
        useWorkspaceMultiProjectStore.setState({
            sessionsByCanvas: {},
            activeTasksByCanvas: {},
            pendingApprovals: [],
            unreadCompletedIds: [],
            decidingProposalIds: {},
            hostDegraded: false,
            lastSignature: "",
        });
    });

    test("derives active canvas and phase priority", () => {
        expect(resolveActiveCanvasId("/canvas/canvas%201/edit", "")).toBe("canvas 1");
        expect(resolveActiveCanvasId("/", "?canvasId=home-canvas")).toBe("home-canvas");
        expect(resolveActiveCanvasId("/projects", "")).toBe("");
        expect(projectPhaseRank("approval", false)).toBe(0);
        expect(projectPhaseRank("running", false)).toBe(1);
        expect(projectPhaseRank("generating", false)).toBe(1);
        expect(projectPhaseRank("idle", true)).toBe(2);
        expect(projectPhaseRank("idle", false)).toBe(3);
    });

    test("labels queued, retry and approval phases exactly as BeefTV", () => {
        expect(sessionPhaseLabel({ canvasId: "c1", busy: true, phase: "approval", pendingApprovalCount: 2 })).toBe("2 项待确认");
        expect(sessionPhaseLabel({ canvasId: "c1", busy: true, phase: "gpu_parked", parkedCount: 3 })).toBe("等待生成 · 3 个任务");
        expect(sessionPhaseLabel({ canvasId: "c1", busy: true, phase: "retrying", lifecycle: { type: "lifecycle", phase: "retry", attempt: 1, reason: "429" } })).toBe("限流重试 #1");
        expect(sessionPhaseLabel(undefined)).toBe("");
    });

    test("aggregates assistant sessions and GPU tasks at workspace-project level", () => {
        const canvases = [
            { id: "project-a", workspaceProjectId: "project-a" },
            { id: "project-a-child", workspaceProjectId: "project-a" },
            { id: "project-b", workspaceProjectId: "project-b" },
        ];
        const memberMap = buildProjectMemberCanvasMap(canvases);
        const sessionsByCanvas = {
            "project-a": { canvasId: "project-a", busy: true, phase: "running" as const },
        };
        const activeTasksByCanvas = {
            "project-a-child": { canvasId: "project-a-child", runningCount: 2, queuedCount: 1, totalCount: 3 },
            "project-b": { canvasId: "project-b", runningCount: 0, queuedCount: 2, totalCount: 2 },
        };
        const activityA = summarizeWorkspaceProjectActivity({
            projectId: "project-a",
            memberCanvasIds: memberMap.get("project-a"),
            sessionsByCanvas,
            activeTasksByCanvas,
            unreadSet: new Set(),
        });
        const activityB = summarizeWorkspaceProjectActivity({
            projectId: "project-b",
            memberCanvasIds: memberMap.get("project-b"),
            sessionsByCanvas,
            activeTasksByCanvas,
            unreadSet: new Set(),
        });
        expect(activityA.phase).toBe("running");
        expect(activityA.subtitle).toBe("思考中 · 3 个生成中");
        expect(activityA.activeTaskCount).toBe(3);
        expect(activityB.phase).toBe("generating");
        expect(activityB.subtitle).toBe("排队生成 · 2 个任务");
        expect(countWorkspaceLiveProjects({ canvases, sessionsByCanvas, activeTasksByCanvas })).toBe(2);
    });

    test("host degradation preserves sessions while active GPU tasks refresh from SQLite", async () => {
        let mode: "busy" | "degraded" | "idle" = "busy";
        let signaled = true;
        const server = Bun.serve({
            port: 0,
            async fetch(request) {
                const path = new URL(request.url).pathname;
                if (path === "/api/assistant/ui-session") return Response.json({ code: 0, data: { token: "ui-token", expiresAt: new Date(Date.now() + 600000).toISOString() } });
                if (path === "/api/assistant/active-summary") {
                    if (mode === "busy") {
                        return Response.json({
                            code: 0,
                            data: {
                                hostReachable: true,
                                sessions: [
                                    { canvasId: "c-bg", busy: true, phase: "running" },
                                    { canvasId: "c-active", busy: true, phase: "running" },
                                ],
                                pendingApprovals: [{ proposalId: "ap-1", canvasId: "c-bg", toolName: "canvas_media_upscale", estimatedPoints: 12 }],
                                activeTasks: [{ canvasId: "c-task", runningCount: 1, queuedCount: 1, totalCount: 2 }],
                            },
                        });
                    }
                    if (mode === "degraded") {
                        return Response.json({
                            code: 0,
                            data: {
                                hostReachable: false,
                                sessions: [],
                                pendingApprovals: [{ proposalId: "ap-1", canvasId: "c-bg", toolName: "canvas_media_upscale", estimatedPoints: 12 }],
                                activeTasks: [{ canvasId: "c-task", runningCount: 1, queuedCount: 0, totalCount: 1 }],
                            },
                        });
                    }
                    return Response.json({ code: 0, data: { hostReachable: true, sessions: [], pendingApprovals: [], activeTasks: [] } });
                }
                if (path === "/api/assistant/approvals/ap-1/decide") return Response.json({ code: 0, data: { approval: { proposalId: "ap-1" }, signaled } });
                return Response.json({ code: 0, data: {} });
            },
        });
        try {
            configureApiRuntime(`${server.url}api`, "owner-token");
            await useWorkspaceMultiProjectStore.getState().refreshSummary({ activeCanvasId: "c-active" });
            expect(Object.keys(useWorkspaceMultiProjectStore.getState().sessionsByCanvas).sort()).toEqual(["c-active", "c-bg"]);
            expect(useWorkspaceMultiProjectStore.getState().activeTasksByCanvas["c-task"]).toMatchObject({ runningCount: 1, queuedCount: 1, totalCount: 2 });

            mode = "degraded";
            await useWorkspaceMultiProjectStore.getState().refreshSummary({ activeCanvasId: "c-active" });
            expect(useWorkspaceMultiProjectStore.getState().hostDegraded).toBe(true);
            expect(Object.keys(useWorkspaceMultiProjectStore.getState().sessionsByCanvas).sort()).toEqual(["c-active", "c-bg"]);
            expect(useWorkspaceMultiProjectStore.getState().activeTasksByCanvas["c-task"]).toMatchObject({ runningCount: 1, totalCount: 1 });

            signaled = false;
            mode = "idle";
            expect(await useWorkspaceMultiProjectStore.getState().decideApprovalInPlace("ap-1", "approve")).toEqual({ ok: true, signaled: false });
            useWorkspaceMultiProjectStore.setState({
                sessionsByCanvas: {
                    "c-bg": { canvasId: "c-bg", busy: true, phase: "running" },
                    "c-active": { canvasId: "c-active", busy: true, phase: "running" },
                },
                activeTasksByCanvas: { "c-task": { canvasId: "c-task", runningCount: 1, queuedCount: 0, totalCount: 1 } },
                unreadCompletedIds: [],
                lastSignature: "reset",
            });
            await useWorkspaceMultiProjectStore.getState().refreshSummary({ activeCanvasId: "c-active" });
            expect(useWorkspaceMultiProjectStore.getState().unreadCompletedIds.sort()).toEqual(["c-bg", "c-task"]);
        } finally {
            server.stop(true);
        }
    });

    test("batch approval removes every decided item and reports partial host wakeups", async () => {
        let decided = false;
        const server = Bun.serve({
            port: 0,
            async fetch(request) {
                const path = new URL(request.url).pathname;
                if (path === "/api/assistant/ui-session") return Response.json({ code: 0, data: { token: "ui-token", expiresAt: new Date(Date.now() + 600000).toISOString() } });
                if (path === "/api/assistant/active-summary") {
                    return Response.json({ code: 0, data: {
                        hostReachable: true,
                        sessions: [],
                        pendingApprovals: decided ? [] : [
                            { proposalId: "ap-batch-1", canvasId: "c1", toolName: "canvas.media.upscale", estimatedPoints: 10 },
                            { proposalId: "ap-batch-2", canvasId: "c2", toolName: "canvas.video.smart_erase", estimatedPoints: 20 },
                        ],
                    } });
                }
                if (path === "/api/assistant/approvals/batch-decide") {
                    decided = true;
                    return Response.json({ code: 0, data: { approvals: [{ proposalId: "ap-batch-1" }, { proposalId: "ap-batch-2" }], signaledCount: 1, unsignaledCount: 1 } });
                }
                return Response.json({ code: 0, data: {} });
            },
        });
        try {
            configureApiRuntime(`${server.url}api`, "owner-token");
            await useWorkspaceMultiProjectStore.getState().refreshSummary();
            expect(useWorkspaceMultiProjectStore.getState().pendingApprovals).toHaveLength(2);
            const result = await useWorkspaceMultiProjectStore.getState().decideApprovalsBatchInPlace(["ap-batch-1", "ap-batch-2"], "approve");
            expect(result).toEqual({ ok: true, signaledCount: 1, unsignaledCount: 1, decidedProposalIds: ["ap-batch-1", "ap-batch-2"] });
            expect(useWorkspaceMultiProjectStore.getState().pendingApprovals).toEqual([]);
            expect(useWorkspaceMultiProjectStore.getState().decidingProposalIds).toEqual({});
        } finally {
            server.stop(true);
        }
    });
});

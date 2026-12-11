import { describe, expect, test } from "bun:test";

import { approvalBatchApproveBlocker, approvalModelSummary, approvalQuoteComplete, filterApprovals, summarizeApprovalSelection } from "@/lib/approval-inbox";
import { approvalKeyboardCommand, isEditableKeyboardTarget } from "@/lib/approval-keyboard";
import type { AssistantPendingApproval } from "@/services/api/agent-assistant";

const complete: AssistantPendingApproval = {
    proposalId: "ap-complete",
    canvasId: "canvas-a",
    toolName: "canvas_media_upscale",
    opName: "canvas.media.upscale",
    kinds: ["media_upscale"],
    nodeIds: ["node-a"],
    targetDigest: "digest-a",
    summary: "主角定妆 · AI 超分",
    estimatedPoints: 18,
    estimatedCny: 1.2,
    unquotedCount: 0,
    batchApproveEligible: true,
    details: { modelSummary: "Topaz Precision", models: ["Topaz Precision"] },
};

const incomplete: AssistantPendingApproval = {
    proposalId: "ap-incomplete",
    canvasId: "canvas-b",
    toolName: "canvas_video_smart_erase",
    opName: "canvas.video.smart_erase",
    kinds: ["media_erase"],
    nodeIds: ["node-b"],
    summary: "视频去字幕",
    estimatedPoints: 0,
    unquotedCount: 2,
    batchApproveEligible: false,
    batchApproveBlocker: "仍有未报价任务",
    details: {},
};

describe("approval inbox", () => {
    test("batch approval requires a complete model, target and quote", () => {
        expect(approvalQuoteComplete(complete)).toBe(true);
        expect(approvalBatchApproveBlocker(complete)).toBe("");
        expect(approvalModelSummary(complete)).toBe("Topaz Precision");
        expect(approvalQuoteComplete(incomplete)).toBe(false);
        expect(approvalBatchApproveBlocker(incomplete)).toBe("仍有未报价任务");
        expect(approvalModelSummary(incomplete)).toBe("未记录模型");
    });

    test("filters by project, operation, quote state and search text", () => {
        const project = (approval: AssistantPendingApproval) => approval.canvasId?.startsWith("canvas-a") ? "project-a" : "project-b";
        expect(filterApprovals([complete, incomplete], { projectId: "project-a", operation: "all", quote: "all" }, project)).toEqual([complete]);
        expect(filterApprovals([complete, incomplete], { projectId: "all", operation: "canvas.video.smart_erase", quote: "all" }, project)).toEqual([incomplete]);
        expect(filterApprovals([complete, incomplete], { projectId: "all", operation: "all", quote: "unquoted" }, project)).toEqual([incomplete]);
        expect(filterApprovals([complete, incomplete], { projectId: "all", operation: "all", quote: "all", query: "topaz" }, project)).toEqual([complete]);
    });

    test("maps approval shortcuts while text entry keeps normal typing", () => {
        const event = (key: string, overrides: Partial<KeyboardEvent> = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, defaultPrevented: false, target: null, ...overrides }) as KeyboardEvent;
        expect(approvalKeyboardCommand(event("j"))).toBe("next");
        expect(approvalKeyboardCommand(event("ArrowUp"))).toBe("previous");
        expect(approvalKeyboardCommand(event("Enter"))).toBe("detail");
        expect(approvalKeyboardCommand(event("a"))).toBe("approve");
        expect(approvalKeyboardCommand(event("A", { shiftKey: true }))).toBe("batch");
        expect(approvalKeyboardCommand(event("r"))).toBe("reject");
        expect(approvalKeyboardCommand(event("j", { ctrlKey: true }))).toBeNull();
        const input = { tagName: "INPUT", isContentEditable: false, closest: () => null } as unknown as HTMLElement;
        expect(isEditableKeyboardTarget(input)).toBe(true);
        expect(approvalKeyboardCommand(event("a", { target: input }))).toBeNull();
        const button = { tagName: "BUTTON", isContentEditable: false, closest: (selector: string) => selector.includes("button") ? button : null } as unknown as HTMLElement;
        expect(approvalKeyboardCommand(event("Enter", { target: button }))).toBeNull();
        expect(approvalKeyboardCommand(event("a", { target: button }))).toBeNull();
        expect(approvalKeyboardCommand(event("A", { shiftKey: true, target: button }))).toBe("batch");
    });

    test("selection summary totals cost and blocks partial batch approval", () => {
        const approved = summarizeApprovalSelection([complete], new Set([complete.proposalId]));
        expect(approved).toMatchObject({ count: 1, points: 18, cny: 1.2, approvable: true });
        const blocked = summarizeApprovalSelection([complete, incomplete], new Set([complete.proposalId, incomplete.proposalId]));
        expect(blocked.count).toBe(2);
        expect(blocked.points).toBe(18);
        expect(blocked.approvable).toBe(false);
        expect(blocked.blockers[0]?.blocker).toBe("仍有未报价任务");
    });
});

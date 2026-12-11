import { describe, expect, test } from "bun:test";

import { buildCandidatePickPrompt, resolveTurnComparisonGroup } from "@/pages/canvas/canvas-assistant-version-compare";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import type { AssistantTurn } from "@/services/api/agent-assistant";

function makeNode(overrides: Partial<CanvasNodeData> & { id: string; type: CanvasNodeType }): CanvasNodeData {
    return {
        title: overrides.id,
        position: { x: 0, y: 0 },
        width: 320,
        height: 180,
        metadata: {},
        ...overrides,
    };
}

function makeTurn(overrides: Partial<AssistantTurn> = {}): AssistantTurn {
    return {
        turnId: "turn-1",
        userText: "生成对比",
        selectedNodeIds: [],
        reply: "已生成两版方案",
        toolCalls: [],
        reasoning: [],
        change: null,
        proposals: [],
        scriptProposals: [],
        outputs: [],
        plan: null,
        error: null,
        cancelled: false,
        supplements: [],
        attachments: [],
        skills: [],
        createdAt: "2026-12-03T00:00:00Z",
        ...overrides,
    };
}

describe("assistant version comparison group", () => {
    test("surfaces single 480p video sample with upscale prompt", () => {
        const sampleNode = makeNode({
            id: "vid-480",
            type: CanvasNodeType.Video,
            title: "镜头1试样",
            metadata: { status: "success", content: "/api/resources/r1", vquality: "480p", durationMs: 5000 },
        });
        const turn = makeTurn({
            change: { createdNodeIds: ["vid-480"], updatedNodeIds: [], deletedNodeIds: [], connectionDelta: 0 },
        });
        const group = resolveTurnComparisonGroup(turn, [sampleNode]);
        expect(group?.mode).toBe("sample");
        expect(group?.candidates).toHaveLength(1);
        expect(group?.candidates[0]!.isLowResSample).toBe(true);
        expect(buildCandidatePickPrompt(group!.candidates[0]!, "upscale")).toContain("@[node:vid-480]");
        expect(buildCandidatePickPrompt(group!.candidates[0]!, "upscale")).toContain("高清正式版");
    });

    test("surfaces multi-version side-by-side comparison including sibling versions", () => {
        const v1 = makeNode({
            id: "img-a",
            type: CanvasNodeType.Image,
            title: "主角定妆 A",
            metadata: { status: "success", content: "/api/resources/a", versionLabel: "A", versionPrimary: true },
        });
        const v2 = makeNode({
            id: "img-b",
            type: CanvasNodeType.Image,
            title: "主角定妆 B",
            metadata: { status: "success", content: "/api/resources/b", versionOfNodeId: "img-a", versionLabel: "B" },
        });
        const turn = makeTurn({
            change: { createdNodeIds: ["img-b"], updatedNodeIds: [], deletedNodeIds: [], connectionDelta: 0 },
        });
        const group = resolveTurnComparisonGroup(turn, [v1, v2]);
        expect(group?.mode).toBe("multi-version");
        expect(group?.candidates.map((c) => c.node.id)).toEqual(["img-b", "img-a"]);
        expect(buildCandidatePickPrompt(group!.candidates[0]!, "proceed")).toContain("@[node:img-b]");
    });

    test("does not show compare card for a single non-sample HD output or unrelated multi-shot nodes", () => {
        const hd1 = makeNode({
            id: "vid-hd-1",
            type: CanvasNodeType.Video,
            title: "镜头1成片",
            metadata: { status: "success", content: "/api/resources/hd1", vquality: "1080p" },
        });
        const hd2 = makeNode({
            id: "vid-hd-2",
            type: CanvasNodeType.Video,
            title: "镜头2成片",
            metadata: { status: "success", content: "/api/resources/hd2", vquality: "1080p" },
        });
        const singleTurn = makeTurn({
            change: { createdNodeIds: ["vid-hd-1"], updatedNodeIds: [], deletedNodeIds: [], connectionDelta: 0 },
        });
        expect(resolveTurnComparisonGroup(singleTurn, [hd1])).toBeNull();
        const multiShotTurn = makeTurn({
            change: { createdNodeIds: ["vid-hd-1", "vid-hd-2"], updatedNodeIds: [], deletedNodeIds: [], connectionDelta: 0 },
        });
        expect(resolveTurnComparisonGroup(multiShotTurn, [hd1, hd2])).toBeNull();
    });

    test("pulls in sibling variants and excludes proxy batch root", () => {
        const root = makeNode({
            id: "img-root",
            type: CanvasNodeType.Image,
            title: "定妆主版",
            metadata: { status: "success", content: "/api/resources/r", versionPrimary: true, versionLabel: "A" },
        });
        const child = makeNode({
            id: "img-v2",
            type: CanvasNodeType.Image,
            title: "定妆备选",
            metadata: { status: "success", content: "/api/resources/v2", versionOfNodeId: "img-root", versionLabel: "B" },
        });
        const rootTurn = makeTurn({
            change: { createdNodeIds: [], updatedNodeIds: ["img-root"], deletedNodeIds: [], connectionDelta: 0 },
        });
        const rootGroup = resolveTurnComparisonGroup(rootTurn, [root, child]);
        expect(rootGroup?.mode).toBe("multi-version");
        expect(rootGroup?.candidates.map((c) => c.node.id)).toEqual(["img-root", "img-v2"]);

        const batchProxy = makeNode({
            id: "batch-root",
            type: CanvasNodeType.Image,
            title: "批图容器",
            metadata: { status: "success", content: "/api/resources/b1", isBatchRoot: true, primaryImageId: "batch-1" },
        });
        const batch1 = makeNode({
            id: "batch-1",
            type: CanvasNodeType.Image,
            title: "方案1",
            metadata: { status: "success", content: "/api/resources/b1", batchRootId: "batch-root" },
        });
        const batch2 = makeNode({
            id: "batch-2",
            type: CanvasNodeType.Image,
            title: "方案2",
            metadata: { status: "success", content: "/api/resources/b2", batchRootId: "batch-root" },
        });
        const regenerating = makeNode({
            id: "batch-3",
            type: CanvasNodeType.Image,
            title: "重绘中",
            metadata: { status: "success", content: "/api/resources/old", batchRootId: "batch-root", taskOutcome: { phase: "running", regenerate: "blocked" } },
        });
        const batchTurn = makeTurn({
            change: { createdNodeIds: ["batch-root", "batch-1", "batch-2", "batch-3"], updatedNodeIds: [], deletedNodeIds: [], connectionDelta: 0 },
        });
        const batchGroup = resolveTurnComparisonGroup(batchTurn, [batchProxy, batch1, batch2, regenerating]);
        expect(batchGroup?.mode).toBe("multi-version");
        expect(batchGroup?.candidates.map((c) => c.node.id)).toEqual(["batch-1", "batch-2"]);
        expect(batchGroup?.candidates[0]!.isPrimary).toBe(true);
    });
});

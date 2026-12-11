import { afterEach, describe, expect, test } from "bun:test";

import {
    clearCanvasLodThumbnails,
    getCanvasLodThumbnail,
    getCanvasLodThumbnailMemoryStats,
    isEntityCardLodThumbnailNode,
} from "@/lib/canvas/canvas-lod-thumbnails";
import {
    applySessionCanvasMemoryMode,
    isVideoHoverPreviewAllowed,
    normalizeCanvasPreviewTier,
} from "@/lib/canvas/canvas-memory-policy";
import { canvasImagePreviewSize } from "@/lib/canvas/canvas-image-preview-blob";
import { matchFailureReferenceTargets } from "@/lib/canvas/canvas-generation-failure-ux";
import { resolveFailureBillingBadge, resolveModerationStageHint } from "@/lib/generation-failure-ux";
import type { GenerationFailureExplanation } from "@/lib/generation-error";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function makeImageNode(id: string, overrides: Partial<CanvasNodeData["metadata"]> = {}): CanvasNodeData {
    return {
        id,
        type: CanvasNodeType.Image,
        title: `图片-${id}`,
        position: { x: 0, y: 0 },
        width: 240,
        height: 240,
        metadata: {
            content: `https://example.com/${id}.png`,
            ...overrides,
        },
    };
}

afterEach(() => {
    clearCanvasLodThumbnails();
    applySessionCanvasMemoryMode("normal");
});

describe("canvas memory policy and LOD LRU", () => {
    test("normalizes preview tiers and video hover policy by memory mode", () => {
        expect(normalizeCanvasPreviewTier(2048, "normal")).toBe(2048);
        expect(normalizeCanvasPreviewTier(2048, "low-memory")).toBe(512);
        expect(normalizeCanvasPreviewTier(2048, "thumbnail-only")).toBe(256);

        expect(isVideoHoverPreviewAllowed("normal")).toBe(true);
        expect(isVideoHoverPreviewAllowed("low-memory")).toBe(false);
        expect(isVideoHoverPreviewAllowed("thumbnail-only")).toBe(false);

        expect(canvasImagePreviewSize(400, 400, 2, 2, 2048, 2048, "image/png", "low-memory")).toBe(512);
        expect(canvasImagePreviewSize(400, 400, 2, 2, 2048, 2048, "image/png", "thumbnail-only")).toBe(256);
    });

    test("recognizes entity cards with cover urls for LOD thumbnails", () => {
        const withCover: CanvasNodeData = {
            id: "char-1",
            type: CanvasNodeType.Text,
            title: "角色卡",
            position: { x: 0, y: 0 },
            width: 200,
            height: 260,
            metadata: {
                workflowKind: "character",
                characterAssetId: "asset-1",
                characterCoverUrl: "https://example.com/char.png",
            },
        };
        const withoutCover: CanvasNodeData = {
            ...withCover,
            id: "char-2",
            metadata: { workflowKind: "character", characterAssetId: "asset-2" },
        };
        expect(isEntityCardLodThumbnailNode(withCover)).toBe(true);
        expect(isEntityCardLodThumbnailNode(withoutCover)).toBe(false);
    });

    test("clearCanvasLodThumbnails resets tracked entries and memory bytes", () => {
        getCanvasLodThumbnail(makeImageNode("n1"), () => undefined, true);
        clearCanvasLodThumbnails();
        expect(getCanvasLodThumbnailMemoryStats()).toMatchObject({
            entries: 0,
            totalMemoryBytes: 0,
            maxEntries: 256,
            maxMemoryBytes: 32 * 1024 * 1024,
        });
    });
});

describe("generation failure UX helpers", () => {
    test("matches exact and fallback reference targets from upstream nodes and mentions", () => {
        const explanation: GenerationFailureExplanation = {
            category: "moderation_reference",
            reason: "第 2 张参考图触发内容安全拦截",
            action: "请更换 @图片2 后重试",
            message: "第 2 张参考图触发内容安全拦截",
            errorCode: "sensitive_words_detected",
            retryable: false,
            uncertain: false,
            blockAutomaticRetry: true,
            blockManualRetry: false,
            moderation: true,
        };
        const targets = matchFailureReferenceTargets({
            explanation,
            upstreamNodes: [makeImageNode("img-1"), makeImageNode("img-2")],
        });
        expect(targets).toHaveLength(1);
        expect(targets[0]).toMatchObject({
            nodeId: "img-2",
            kind: "image",
            badgeLabel: "图片2",
            exact: true,
        });
    });

    test("computes safe billing badge and output moderation stage hint", () => {
        const outputExplanation: GenerationFailureExplanation = {
            category: "moderation_output",
            reason: "生成结果触发内容安全拦截",
            action: "请微调提示词后重试",
            message: "生成结果触发内容安全拦截",
            errorCode: "sensitive_words_detected",
            retryable: true,
            uncertain: false,
            blockAutomaticRetry: true,
            blockManualRetry: false,
            moderation: true,
        };
        expect(resolveModerationStageHint(outputExplanation)).toContain("仅成片画面触发审核");
        expect(
            resolveFailureBillingBadge({
                explanation: outputExplanation,
                outcome: { phase: "failed", regenerate: "allowed", reason: "provider_failed" },
                taskId: "task-1",
            }),
        ).toEqual({ label: "未扣费 · 已自动退回", tone: "safe" });
        expect(
            resolveFailureBillingBadge({
                explanation: { ...outputExplanation, category: "request_not_sent" },
                outcome: { phase: "failed", regenerate: "allowed", reason: "request_not_sent" },
            }),
        ).toEqual({ label: "本次未扣费", tone: "safe" });
    });
});

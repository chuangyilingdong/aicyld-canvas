import { expect, test } from "bun:test";

import { buildDraftToFinalQuoteInput, canConvertCanvasVideoDraft, describeDraftToFinalQuote, resolveCanvasVideoDraftSeconds } from "@/lib/canvas/canvas-video-draft";
import { defaultModelCapabilityConfig } from "@/lib/model-capabilities";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function draftNode(): CanvasNodeData {
    return {
        id: "draft-1",
        type: CanvasNodeType.Video,
        title: "样片",
        position: { x: 0, y: 0 },
        width: 640,
        height: 360,
        metadata: {
            content: "https://example.test/draft.mp4",
            draft: "true",
            status: "idle",
            model: "channel::draft-video",
            seconds: "5",
            taskProviderRequestId: "provider-draft-1",
            prompt: "保持人物与镜头运动一致",
        },
    };
}

function videoConfig(): AiConfig {
    const capabilityConfig = defaultModelCapabilityConfig("openai-videos");
    capabilityConfig.video!.operations = ["draft_to_final"];
    const profile = {
        model: "draft-video",
        displayName: "Draft Video",
        capability: "video" as const,
        protocol: "openai-videos" as const,
        capabilityConfig,
        capabilitySource: "user" as const,
    };
    return {
        ...defaultConfig,
        videoModel: "channel::draft-video",
        channels: [{
            id: "channel",
            name: "Fixture",
            baseUrl: "https://example.test",
            apiKey: "fixture",
            apiFormat: "openai",
            models: [profile.model],
            modelProfiles: [profile],
        }],
    };
}

test("draft conversion requires a completed draft and resolves duration for quoting", () => {
    const node = draftNode();
    expect(canConvertCanvasVideoDraft(node)).toBe(true);
    expect(resolveCanvasVideoDraftSeconds(node)).toBe("5");
    expect(resolveCanvasVideoDraftSeconds({ ...node, metadata: { ...node.metadata, seconds: "", durationMs: 6_400 } })).toBe("6");
    expect(canConvertCanvasVideoDraft({ ...node, metadata: { ...node.metadata, taskProviderRequestId: "" } })).toBe(false);
});

test("draft-to-final quote uses the paid 1080P conversion task shape", () => {
    const input = buildDraftToFinalQuoteInput(draftNode(), videoConfig());
    expect(input).not.toBeNull();
    expect(input?.type).toBe("canvas_video");
    expect(input?.operation).toBe("draft_to_final");
    expect(input?.prompt).toBe("保持人物与镜头运动一致");
    expect(JSON.stringify(input)).toContain('"vquality":"1080p"');
    expect(input?.input?.metadata).toMatchObject({
        nodeId: "draft-1",
        videoEditOperation: "draft_to_final",
        videoDraftTaskId: "provider-draft-1",
    });
});

test("draft-to-final toolbar badge shows only a valid enabled quote", () => {
    expect(describeDraftToFinalQuote({ enabled: true, points: 128 })).toEqual({
        label: "128积分",
        description: "预计 128 积分；点击后再次确认费用",
    });
    expect(describeDraftToFinalQuote({ enabled: false, points: 128 })).toBeNull();
    expect(describeDraftToFinalQuote(undefined)).toBeNull();
    expect(describeDraftToFinalQuote({ enabled: true, points: Number.NaN })).toBeNull();
});

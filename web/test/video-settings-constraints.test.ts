import { expect, test } from "bun:test";
import { resolveConnectedExplicitVideoFrames } from "../src/lib/canvas/video-reference-mode";
import { resolveCanvasVideoSettingsConstraints, videoSettingsConstraints } from "../src/lib/video-settings-constraints";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot } from "../src/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";
import { h3AspectConfig, h3Models, h3StyleModels } from "./fixtures/h3-aspect-config";

// Canvas settings must use the same effective operation as the mode switcher.

for (const model of h3Models) {
}

test("H3 base ordinary references retain an independent ratio", () => {
    const config = h3AspectConfig("minimax-h3");
    expect(videoSettingsConstraints(config, { imageCount: 1 }, { videoEditOperation: "reference_to_video" })).toEqual({});
    expect(videoSettingsConstraints(config, { imageCount: 1, videoCount: 1 })).toEqual({});
    expect(videoSettingsConstraints(config, { imageCount: 1, audioCount: 2 })).toEqual({});
});

test("Max and Turbo treat ordinary image inputs as keyframes", () => {
    for (const model of h3Models.slice(1)) expect(videoSettingsConstraints(h3AspectConfig(model), { imageCount: 1 }).ratioLabel).toBe("随首帧图片");
});

test("same-name models on custom endpoints keep their own protocol controls", () => {
    for (const model of h3Models) expect(videoSettingsConstraints(h3AspectConfig(model, "https://custom.example.com"), { imageCount: 1 })).toEqual({});
});

test("switching to Seedance preserves its existing settings constraints", () => {
    const base = h3AspectConfig();
    const h3Video = base.channels[0]!.modelProfiles![0]!.capabilityConfig!.video!;
    const channel = {
        ...base.channels[0]!,
        models: [...base.channels[0]!.models, "seedance-2.5"],
        modelProfiles: [
            ...(base.channels[0]!.modelProfiles || []),
            {
                model: "seedance-2.5",
                capability: "video" as const,
                protocol: "newapi" as const,
                capabilityConfig: { version: 1, video: { ...h3Video, taskTypeConstraints: true } },
                videoCapabilitiesVersion: "fixture-v1",
            },
        ],
    };
    const config = { ...base, channels: [channel], model: "beefapi::seedance-2.5" };
    expect(videoSettingsConstraints(config, { imageCount: 1 }).ratioLabel).toBe("随首帧");
    expect(videoSettingsConstraints(config, { videoCount: 1 }, { videoEditOperation: "inpaint" })).toEqual({ ratioLabel: "随原视频", durationLocked: true });
    expect(videoSettingsConstraints(config, { characterCount: 1 }).ratioLabel).toBeUndefined();
});

test("a character card cover alone does not determine keyframe mode", () => {
    for (const model of h3Models) {
        const config = h3AspectConfig(model);
        expect(videoSettingsConstraints(config, { characterCount: 1 }).ratioLabel).toBeUndefined();
        expect(videoSettingsConstraints(config, { imageCount: 1, characterCount: 1 }, { videoStartFrameNodeId: "frame" }).ratioLabel).toBeUndefined();
        expect(videoSettingsConstraints(config, { imageCount: 1, characterCount: 1 }, { videoEndFrameNodeId: "frame" }).ratioLabel).toBeUndefined();
    }
    expect(videoSettingsConstraints(h3AspectConfig(), { characterCount: 1 }).ratioHelp).toContain("多素材参考生成使用所选比例");
});

test("connected explicit frame ids ignore stale and blank bindings", () => {
    const metadata = {
        videoStartFrameNodeId: " connected-frame ",
        videoEndFrameNodeId: "disconnected-frame",
        videoMiddleFrameNodeId: "   ",
    };
    expect(resolveConnectedExplicitVideoFrames(metadata, ["connected-frame"])).toEqual({
        videoStartFrameNodeId: "connected-frame",
        videoEndFrameNodeId: undefined,
        videoMiddleFrameNodeId: undefined,
    });
    expect(resolveConnectedExplicitVideoFrames(metadata)).toEqual({
        videoStartFrameNodeId: "connected-frame",
        videoEndFrameNodeId: "disconnected-frame",
        videoMiddleFrameNodeId: undefined,
    });
});

test("canvas settings constraints use visible mode and connected frames", () => {
    const config = h3AspectConfig("minimax-h3-max", "https://custom.example.com");
    config.channels[0]!.modelProfiles!.find((profile) => profile.model === "minimax-h3-max")!.capabilityConfig!.video!.taskTypeConstraints = true;
    const node: CanvasNodeData = {
        id: "video-1",
        type: CanvasNodeType.Video,
        position: { x: 0, y: 0 },
        width: 320,
        height: 180,
        metadata: { generationMode: "video", videoEditOperation: "image_to_video", videoStartFrameNodeId: "frame" },
    };
    expect(resolveCanvasVideoSettingsConstraints({
        config,
        node,
        input: { imageCount: 1 },
        preferredOperation: "reference_to_video",
        connectedImageNodeIds: [],
    }).ratioLabel).toBeUndefined();
    expect(resolveCanvasVideoSettingsConstraints({
        config,
        node,
        input: { imageCount: 1 },
        preferredOperation: "image_to_video",
        connectedImageNodeIds: ["frame"],
    }).ratioLabel).toBe("随首帧");
});

test("settings constraints upgrade an overfull first-frame operation to reference", () => {
    const config = h3AspectConfig("minimax-h3-max", "https://custom.example.com");
    config.channels[0]!.modelProfiles!.find((profile) => profile.model === "minimax-h3-max")!.capabilityConfig!.video!.taskTypeConstraints = true;
    expect(videoSettingsConstraints(config, { imageCount: 3 }, { videoEditOperation: "image_to_video" }).ratioLabel).toBeUndefined();
});

for (const model of h3Models) {
}

for (const model of h3StyleModels) {
}

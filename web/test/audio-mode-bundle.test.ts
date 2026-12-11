import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { audioModeOption, buildCanvasAudioModeBundle, resolveVoiceoverModelOption } from "@/lib/audio-mode-bundle";
import { createModelChannel, defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function profile(model: string, displayName: string, capability: "audio" | "video", providerModelKey: string) {
    return {
        model,
        displayName,
        capability,
        protocol: capability === "video" ? "runninghub-standard-video" as const : "runninghub-standard-audio" as const,
        providerModelKey,
    };
}

const profiles = [
    profile("speech", "全能配音", "audio", "minimax-speech"),
    profile("generation", "音频生成", "audio", "bytedance/doubao-seed-audio-1.5/audio-generation"),
    profile("separation", "音频分轨", "audio", "bytedance/doubao-seed-audio-1.5/audio-separation"),
    profile("voice-over", "视频配音", "audio", "bytedance/doubao-seed-audio-1.5/video-voice-over"),
    profile("dubbing", "视频翻译", "video", "bytedance/doubao-seed-audio-1.5/video-dubbing"),
];

const config: AiConfig = {
    ...defaultConfig,
    audioModel: "rh::separation",
    channels: [createModelChannel({
        id: "rh",
        name: "RunningHub",
        baseUrl: "https://www.runninghub.cn",
        apiFormat: "openai",
        models: profiles.map((item) => item.model),
        modelProfiles: profiles,
    })],
};

function node(type: CanvasNodeType.Audio | CanvasNodeType.Video, metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    return {
        id: type === CanvasNodeType.Audio ? "audio-1" : "video-1",
        type,
        title: "素材",
        position: { x: 0, y: 0 },
        width: 320,
        height: 180,
        metadata: { content: "resource:source", storageKey: "resource:source", ...metadata },
    };
}

describe("audio mode bundle", () => {
    test("video nodes expose dubbing and translation while audio-only modes stay disabled", () => {
        const bundle = buildCanvasAudioModeBundle(config, node(CanvasNodeType.Video));
        expect(bundle.defaultMode).toBe("video_dubbing");
        expect(audioModeOption(bundle, "video_dubbing")).toMatchObject({ available: true, operation: "video_dubbing" });
        expect(audioModeOption(bundle, "video_translation")).toMatchObject({ available: true, operation: "video_translation" });
        expect(audioModeOption(bundle, "voiceover")).toMatchObject({ available: false, disabledReason: "仅音频节点可用" });
        expect(audioModeOption(bundle, "stem_separation")).toMatchObject({ available: false, disabledReason: "仅音频节点可用" });
    });

    test("audio nodes expose voiceover and separation without treating a dedicated separation model as voiceover", () => {
        const bundle = buildCanvasAudioModeBundle(config, node(CanvasNodeType.Audio));
        expect(bundle.defaultMode).toBe("voiceover");
        expect(audioModeOption(bundle, "voiceover")).toMatchObject({ available: true });
        expect(audioModeOption(bundle, "voiceover")?.modelOption).not.toContain("separation");
        expect(audioModeOption(bundle, "stem_separation")).toMatchObject({ available: true, operation: "stem_separation" });
        expect(resolveVoiceoverModelOption(config)).not.toContain("separation");
    });

    test("missing media disables only the media-processing modes", () => {
        const video = buildCanvasAudioModeBundle(config, node(CanvasNodeType.Video, { content: undefined, storageKey: undefined, assetId: undefined }));
        expect(audioModeOption(video, "video_dubbing")?.disabledReason).toContain("视频素材");
        expect(audioModeOption(video, "video_translation")?.disabledReason).toContain("视频素材");
        const audio = buildCanvasAudioModeBundle(config, node(CanvasNodeType.Audio, { content: undefined, storageKey: undefined, assetId: undefined }));
        expect(audioModeOption(audio, "voiceover")?.available).toBe(true);
        expect(audioModeOption(audio, "stem_separation")?.disabledReason).toContain("音频素材");
    });

    test("missing account capability returns a user-facing reason", () => {
        const empty: AiConfig = { ...defaultConfig, channels: [] };
        const bundle = buildCanvasAudioModeBundle(empty, node(CanvasNodeType.Video));
        expect(audioModeOption(bundle, "video_dubbing")?.disabledReason).toContain("尚未开通");
        expect(audioModeOption(bundle, "video_translation")?.disabledReason).toContain("尚未开通");
    });

    test("one toolbar entry routes through the unified mode dialog and existing executors", () => {
        const root = new URL("../src/", import.meta.url);
        const registry = readFileSync(new URL("lib/canvas/tool-registry/definitions/node-hover-tools.tsx", root), "utf8");
        expect(registry).toContain('id: "audioProcessing"');
        expect(registry).toContain('displayLabel: "音频处理"');
        expect(registry).toContain("onNodeAudioProcessing(ctx.node!)");
        expect(registry.match(/defaultVisible: false/g)?.length).toBeGreaterThanOrEqual(3);
        const dialogs = readFileSync(new URL("pages/canvas/canvas-project-editor-dialogs.tsx", root), "utf8");
        expect(dialogs).toContain("<CanvasAudioModeDialog");
        expect(dialogs).toContain('mode === "voiceover"');
        expect(dialogs).toContain("mediaTools.openAudioStemSeparation(node)");
        expect(dialogs).toContain("mediaTools.openVideoDubbing(node)");
        expect(dialogs).toContain("mediaTools.openVideoTranslation(node)");
        const dialog = readFileSync(new URL("components/canvas/canvas-audio-mode-dialog.tsx", root), "utf8");
        expect(dialog).toContain("data-audio-mode-id");
        expect(dialog).toContain("disabled={unavailable}");
    });
});

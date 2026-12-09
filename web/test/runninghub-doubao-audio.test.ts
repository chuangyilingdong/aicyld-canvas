import { expect, test } from "bun:test";

import { audioGeneratedNodeTitle, audioSpeechKind, audioSpeechProfile, doubaoAudioDurationOptions, doubaoAudioModelHint, doubaoAudioOutputNodeTitle, doubaoAudioTrackLabel, isDoubaoAudioGeneration, normalizeAudioDurationValue } from "@/lib/audio-generation";
import { allowedFormatsFromCapability, findDeclaredMediaTool, resolveStemSeparationPrompt } from "@/lib/seed-audio-tools";
import { resolveToolbarTools } from "@/lib/canvas/tool-registry";
import { canvasConnectionError } from "@/lib/canvas/canvas-connection-policy";
import { modelCapabilityConfigFor, videoPromptRequired } from "@/lib/model-capabilities";
import { runningHubDoubaoProviderOptions } from "@/lib/runninghub-doubao-audio";
import { backendProviderConfig } from "@/services/api/generation-task";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const dubbingProfile = {
    model: "rh-doubao-seed-audio-1.5-dubbing",
    displayName: "豆包 Seed Audio 1.5 · 视频翻配",
    capability: "video" as const,
    protocol: "runninghub-standard-video" as const,
    providerModelKey: "bytedance/doubao-seed-audio-1.5/video-dubbing",
    capabilityConfig: {
        version: 1,
        video: {
            references: {
                promptMaxChars: 0,
                minImages: 0,
                maxImages: 0,
                maxImageBytes: 0,
                maxVideos: 1,
                maxVideoBytes: 209715200,
                minVideoDurationSeconds: 4,
                maxVideoDurationSeconds: 360,
                maxVideoTotalDurationSeconds: 360,
                maxAudios: 0,
                maxAudioBytes: 0,
                minAudioDurationSeconds: 0,
                maxAudioDurationSeconds: 0,
                maxAudioTotalDurationSeconds: 0,
            },
            duration: { selection: "range" as const, min: 4, max: 360, step: 1, default: 4 },
            durationSupported: false,
            ratios: [],
            defaultRatio: "",
            resolutions: [],
            defaultResolution: "",
            generateAudio: { supported: false, default: false },
            watermark: { supported: false, default: false },
            operations: ["reference_to_video"],
            defaultOperation: "reference_to_video",
            optionalPromptOperations: ["reference_to_video"],
        },
    },
};

const config: AiConfig = {
    ...defaultConfig,
    model: "rh::rh-doubao-seed-audio-1.5-dubbing",
    videoModel: "rh::rh-doubao-seed-audio-1.5-dubbing",
    channels: [{
        id: "rh",
        name: "RunningHub",
        baseUrl: "https://www.runninghub.cn",
        apiKey: "",
        apiFormat: "openai",
        models: [dubbingProfile.model],
        modelProfiles: [dubbingProfile],
    }],
};

test("Doubao dubbing sends target language through the RunningHub video provider options", () => {
    const dubbingConfig = { ...config, runningHubDubbingTargetLanguage: "ja", runningHubDialogueEnhancement: "medium" };
    expect(runningHubDoubaoProviderOptions(dubbingConfig)).toEqual({
        "runninghub-standard-video": {
            targetLanguage: "ja",
            dialogueEnhancement: "medium",
        },
    });
    expect(runningHubDoubaoProviderOptions(dubbingConfig, { targetLanguage: "ko", dialogueEnhancement: "high" })).toEqual({
        "runninghub-standard-video": {
            targetLanguage: "ko",
            dialogueEnhancement: "high",
        },
    });
    const promptRequired = videoPromptRequired(modelCapabilityConfigFor(dubbingConfig, dubbingConfig.model).video!, "reference_to_video");
    expect(promptRequired).toBe(false);
});

test("RunningHub capability config exposes the BeefTV media tools", () => {
    const makeProfile = (model: string, capability: "audio" | "video", providerModelKey: string) => ({
        model,
        capability,
        protocol: capability === "audio" ? "runninghub-standard-audio" as const : "runninghub-standard-video" as const,
        providerModelKey,
        capabilityConfig: capability === "audio"
            ? { version: 1, audio: { promptRequired: true, references: { promptMaxChars: 5000, minImages: 0, maxImages: 0, maxImageBytes: 0, minVideos: model.includes("voice-over") ? 1 : 0, maxVideos: model.includes("voice-over") ? 1 : 0, maxVideoBytes: 209715200, minVideoDurationSeconds: 0, maxVideoDurationSeconds: 360, maxVideoTotalDurationSeconds: 360, minAudios: 1, maxAudios: 1, maxAudioBytes: 94371840, minAudioDurationSeconds: 2, maxAudioDurationSeconds: 360, maxAudioTotalDurationSeconds: 360 } } }
            : { version: 1, video: { references: { promptMaxChars: 0, minImages: 0, maxImages: 0, maxImageBytes: 0, maxVideos: 1, maxVideoBytes: 209715200, minVideoDurationSeconds: 4, maxVideoDurationSeconds: 360, maxVideoTotalDurationSeconds: 360, minAudios: 0, maxAudios: 0, maxAudioBytes: 0, minAudioDurationSeconds: 0, maxAudioDurationSeconds: 0, maxAudioTotalDurationSeconds: 0 }, durationSupported: false, ratios: [], defaultRatio: "", resolutions: [], defaultResolution: "", generateAudio: { supported: false, default: false }, watermark: { supported: false, default: false }, operations: ["reference_to_video"], defaultOperation: "reference_to_video", optionalPromptOperations: ["reference_to_video"] } },
    });
    const profiles = [
        makeProfile("rh-doubao-seed-audio-1.5-separation", "audio", "bytedance/doubao-seed-audio-1.5/audio-separation"),
        makeProfile("rh-doubao-seed-audio-1.5-voice-over", "audio", "bytedance/doubao-seed-audio-1.5/video-voice-over"),
        makeProfile("rh-doubao-seed-audio-1.5-dubbing", "video", "bytedance/doubao-seed-audio-1.5/video-dubbing"),
    ];
    const mediaConfig: AiConfig = { ...defaultConfig, channels: [{ id: "rh", name: "RunningHub", baseUrl: "fixture", apiKey: "", apiFormat: "openai", models: profiles.map((item) => item.model), modelProfiles: profiles }] };
    expect(findDeclaredMediaTool(mediaConfig, "audio", "stem_separation")?.modelId).toBe("rh-doubao-seed-audio-1.5-separation");
    expect(findDeclaredMediaTool(mediaConfig, "audio", "video_dubbing")?.modelId).toBe("rh-doubao-seed-audio-1.5-voice-over");
    const separation = findDeclaredMediaTool(mediaConfig, "audio", "stem_separation")!.capability;
    expect(separation.maxOutputs).toBe(6);
    expect(allowedFormatsFromCapability(separation).map((item) => item.value)).toEqual(["wav", "mp3"]);
    const translation = findDeclaredMediaTool(mediaConfig, "video", "video_translation")!.capability;
    expect(translation.controls?.translation_glossaries?.default).toBe(false);
    expect(translation.controls?.custom_target_subtitle?.default).toBe(false);
    expect(translation.controls?.companion_audio_format?.default).toBe(false);
});

test("empty stem separation instructions use the advertised default prompt", () => {
    expect(resolveStemSeparationPrompt("")).toBe("请拆分人声、背景音乐和音效");
    expect(resolveStemSeparationPrompt("   ")).toBe("请拆分人声、背景音乐和音效");
    expect(resolveStemSeparationPrompt("只拆人声")).toBe("只拆人声");
});

test("public platform profiles discover media tools without exposing provider endpoints", () => {
    const profile = {
        model: "rh-doubao-seed-audio-1.5-separation",
        displayName: "豆包 Seed Audio 1.5 · 音频分轨",
        capability: "audio" as const,
        protocol: "runninghub-standard-audio" as const,
        mediaCapabilitiesVersion: "aicyld-runninghub-v1",
        mediaCapabilities: {
            audio: {
                operations: ["stem_separation"],
                options: ["output_format", "sample_rate"],
                referenceKinds: ["audio"],
                maxOutputs: 6,
                promptMaxChars: 5000,
                controls: {
                    output_format: { type: "string", enum: ["wav", "mp3"], default: "wav" },
                    sample_rate: { type: "number", enum: [8000, 16000, 24000, 32000, 44100, 48000], default: 44100 },
                },
            },
        },
    };
    const publicConfig: AiConfig = {
        ...defaultConfig,
        channels: [{ id: "aicyld-runninghub", name: "RunningHub", baseUrl: "fixture", apiKey: "system", apiFormat: "openai", models: [profile.model], modelProfiles: [profile] }],
    };
    const tool = findDeclaredMediaTool(publicConfig, "audio", "stem_separation");
    expect(tool?.modelId).toBe(profile.model);
    expect(tool?.capability.operations).toEqual(["stem_separation"]);
    expect(tool?.capability.maxOutputs).toBe(6);
});
test("audio and video toolbars expose the BeefTV media tool entries", () => {
    const makeCtx = (node: CanvasNodeData, handlers: Record<string, unknown> = {}) => ({
        selectedCount: 1,
        selectedNodeTypes: new Set([node.type]),
        selectedVideoCount: node.type === CanvasNodeType.Video ? 1 : 0,
        canvasTool: "move" as const,
        workspaceMode: "professional" as const,
        isProjectLinked: false,
        canUndo: false,
        canRedo: false,
        node,
        nodeMetadata: node.metadata,
        extractingVideoFrames: false,
        extractingAudio: false,
        trimmingVideo: false,
        mergingVideos: false,
        addPanelOpen: false,
        appearancePanelOpen: false,
        settingsPanelOpen: false,
        handlers: handlers as never,
    });
    const video = { id: "video", type: CanvasNodeType.Video, title: "video", position: { x: 0, y: 0 }, width: 100, height: 100, metadata: { content: "video.mp4" } } as CanvasNodeData;
    const audio = { id: "audio", type: CanvasNodeType.Audio, title: "audio", position: { x: 0, y: 0 }, width: 100, height: 100, metadata: { content: "audio.mp3" } } as CanvasNodeData;
    const videoIds = resolveToolbarTools("node-hover", makeCtx(video), null).map((tool) => tool.id);
    const audioIds = resolveToolbarTools("node-hover", makeCtx(audio), null).map((tool) => tool.id);
    expect(videoIds).toContain("audioProcessing");
    expect(audioIds).toContain("audioProcessing");
    expect(videoIds).not.toContain("videoDubbing");
    expect(videoIds).not.toContain("videoTranslation");
    expect(audioIds).not.toContain("stemSeparation");
});
test("Doubao provider endpoint key survives backend task config projection", () => {
    const projected = backendProviderConfig(config, "video");
    expect(projected.providerModelKey).toBe("bytedance/doubao-seed-audio-1.5/video-dubbing");
    expect(projected.model).toBe("bytedance/doubao-seed-audio-1.5/video-dubbing");
});

test("Doubao audio generation uses its own documented output formats without speech voice controls", () => {
    const model = "rh::rh-doubao-seed-audio-1.5-generation";
    expect(audioSpeechKind(model)).toBe("doubao-audio");
    const profile = audioSpeechProfile(model);
    expect(profile.showVoice).toBe(false);
    expect(profile.showSpeed).toBe(false);
    expect(profile.formats.map((item) => item.value)).toEqual(["wav", "mp3", "pcm", "ogg_opus"]);
    expect(profile.defaultFormat).toBe("wav");
});

test("Doubao audio track labels and product copy match upstream outputs", () => {
    expect(doubaoAudioTrackLabel({ label: "环境噪声", labelKey: "sfx" })).toBe("环境噪声");
    expect(doubaoAudioTrackLabel({ labelKey: "bgm" })).toBe("背景音乐");
    expect(doubaoAudioTrackLabel({ labelKey: "composite" })).toBe("合轨");
    expect(doubaoAudioOutputNodeTitle("音频分轨", { label: "人声", labelKey: "speaker" }, 0, 4)).toBe("人声");
    expect(doubaoAudioOutputNodeTitle("音频分轨", undefined, 2, 4)).toBe("音频分轨 · 3");
    expect(audioGeneratedNodeTitle({ model: "rh::rh-doubao-seed-audio-1.5-voice-over", prompt: "完整台词：这是一段很长的视频配音提示词", sourceTitle: "视频配音" })).toBe("视频配音");
    expect(audioGeneratedNodeTitle({ model: "rh::rh-doubao-seed-audio-1.5-voice-over", prompt: "完整台词：这是一段很长的视频配音提示词" })).toBe("视频配音");
    expect(doubaoAudioModelHint("rh::rh-doubao-seed-audio-1.5-separation")).toContain("最多返回 6 个音频输出");
    expect(doubaoAudioModelHint("rh::rh-doubao-seed-audio-1.5-separation")).not.toContain("1 条合轨 + 最多 6 条分轨");
    expect(doubaoAudioModelHint("rh::rh-doubao-seed-audio-1.5-voice-over")).toContain("不返回视频");
    expect(doubaoAudioModelHint("rh::rh-doubao-seed-audio-1.5-voice-over")).toContain("完整朗读台词");
});

test("Doubao audio separation only exposes WAV and MP3 output formats", () => {
    const model = "rh::rh-doubao-seed-audio-1.5-separation";
    const profile = audioSpeechProfile(model);
    expect(profile.formats.map((item) => item.value)).toEqual(["wav", "mp3"]);
    expect(profile.defaultFormat).toBe("wav");
});

test("Doubao audio generation has a bounded quote duration without becoming an upstream parameter", () => {
    expect(isDoubaoAudioGeneration("rh::rh-doubao-seed-audio-1.5-generation")).toBe(true);
    expect(isDoubaoAudioGeneration("rh::rh-doubao-seed-audio-1.5-separation")).toBe(false);
    expect(doubaoAudioDurationOptions).toEqual(["15", "30", "60", "120", "180", "360"]);
    expect(normalizeAudioDurationValue("30")).toBe("30");
    expect(normalizeAudioDurationValue("9999")).toBe("360");
    expect(normalizeAudioDurationValue("bad")).toBe("60");
});

test("Doubao video voice-over accepts one video as an audio input and rejects a second video", () => {
    const model = "rh::rh-doubao-seed-audio-1.5-voice-over";
    const profile = {
        model: "rh-doubao-seed-audio-1.5-voice-over",
        displayName: "豆包 Seed Audio 1.5 · 视频配音",
        capability: "audio" as const,
        protocol: "runninghub-standard-audio" as const,
        providerModelKey: "bytedance/doubao-seed-audio-1.5/video-voice-over",
        capabilityConfig: {
            version: 1,
            audio: {
                promptRequired: true,
                references: {
                    promptMaxChars: 5000,
                    minImages: 0, maxImages: 0, maxImageBytes: 0,
                    minVideos: 1, maxVideos: 1, maxVideoBytes: 209715200,
                    minVideoDurationSeconds: 4, maxVideoDurationSeconds: 360, maxVideoTotalDurationSeconds: 360,
                    minAudios: 0, maxAudios: 6, maxAudioBytes: 15728640,
                    minAudioDurationSeconds: 2, maxAudioDurationSeconds: 30, maxAudioTotalDurationSeconds: 180,
                },
            },
        },
    };
    const config: AiConfig = {
        ...defaultConfig,
        audioModel: model,
        channels: [{ id: "rh", name: "RunningHub", baseUrl: "fixture", apiKey: "", apiFormat: "openai", models: [profile.model], modelProfiles: [profile] }],
    };
    const video = { id: "video", type: CanvasNodeType.Video, title: "video", position: { x: 0, y: 0 }, width: 100, height: 100, metadata: { content: "video.mp4" } } as CanvasNodeData;
    const secondVideo = { ...video, id: "video-2" };
    const target = { id: "target", type: CanvasNodeType.Audio, title: "audio", position: { x: 300, y: 0 }, width: 100, height: 100, metadata: { model } } as CanvasNodeData;
    expect(canvasConnectionError(config, [video, target], [], { fromNodeId: "video", toNodeId: "target" })).toBe("");
    expect(canvasConnectionError(config, [video, secondVideo, target], [{ id: "existing", fromNodeId: "video", toNodeId: "target" }], { fromNodeId: "video-2", toNodeId: "target" })).toContain("最多支持 1 条参考视频");
});

import { expect, test } from "bun:test";

import { audioSpeechKind, audioSpeechProfile } from "@/lib/audio-generation";
import { modelCapabilityConfigFor, videoPromptRequired } from "@/lib/model-capabilities";
import { runningHubDoubaoProviderOptions } from "@/lib/runninghub-doubao-audio";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";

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
    const promptRequired = videoPromptRequired(modelCapabilityConfigFor(dubbingConfig, dubbingConfig.model).video!, "reference_to_video");
    expect(promptRequired).toBe(false);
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

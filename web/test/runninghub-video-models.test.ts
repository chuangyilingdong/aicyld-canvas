import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const channels = JSON.parse(readFileSync(new URL("../../backend/internal/platformchannels/runninghub-default-channels.json", import.meta.url), "utf8")) as Array<{
    id: string;
    models: string[];
    modelProfiles: Array<{
        model: string;
        displayName?: string;
        capability: string;
        protocol: string;
        providerModelKey?: string;
        capabilityConfig?: {
            video?: { operations?: string[]; taskTypeConstraints?: boolean };
            text?: { references?: { maxVideos?: number; maxVideoBytes?: number } };
        };
    }>;
}>;
const cn = channels.find((channel) => channel.id === "aicyld-runninghub");
const llmCn = channels.find((channel) => channel.id === "aicyld-runninghub-llm-cn");

function profile(channelId: string, model: string) {
    return channels.find((channel) => channel.id === channelId)?.modelProfiles.find((item) => item.model === model);
}

test("latest RunningHub video operations are exposed without desktop-only actions", () => {
    const seedance = profile("aicyld-runninghub", "rh-seedance-2.5-multi");
    expect(seedance?.providerModelKey).toBe("bytedance/seedance-2.5-token/multimodal-video");
    expect(seedance?.capabilityConfig?.video?.operations).toEqual(expect.arrayContaining(["extend", "inpaint"]));
    expect(seedance?.capabilityConfig?.video?.taskTypeConstraints).toBe(true);

    expect(profile("aicyld-runninghub", "rh-wan-2.7-edit")?.providerModelKey).toBe("alibaba/wan-2.7/video-edit");
    expect(profile("aicyld-runninghub", "rh-wan-2.7-extend")?.providerModelKey).toBe("alibaba/wan-2.7/video-extend");
    expect(profile("aicyld-runninghub", "rh-seedance-2.5-multi")?.capabilityConfig?.video?.operations).not.toContain("depth_capture");

    expect(cn?.models).toEqual(expect.arrayContaining(["rh-wan-2.7-edit", "rh-wan-2.7-extend", "rh-subtitle-erase-standard", "rh-subtitle-erase-pro"]));
});

test("RunningHub subtitle erase and multimodal reverse-prompt models are executable", () => {
    expect(profile("aicyld-runninghub", "rh-subtitle-erase-standard")?.providerModelKey).toBe("volc-subtitle-erase/video");
    expect(profile("aicyld-runninghub", "rh-subtitle-erase-pro")?.providerModelKey).toBe("volc-subtitle-erase-pro/video");
    expect(profile("aicyld-runninghub", "rh-subtitle-erase-standard")?.capabilityConfig?.video?.operations).toEqual(["subtitle_erase"]);

    const qwen = profile("aicyld-runninghub-llm-cn", "qwen/qwen3.8-omni-flash");
    expect(qwen?.capabilityConfig?.text?.references?.maxVideos).toBeGreaterThanOrEqual(1);
    expect(qwen?.capabilityConfig?.text?.references?.maxVideoBytes).toBeGreaterThan(0);
});

test("RunningHub AI exposes the Topaz image upscaler without leaking it into normal generation", () => {
    const profile = channels
        .find((channel) => channel.id === "aicyld-runninghub-ai-media")
        ?.modelProfiles.find((item) => item.model === "topaz/upscale/image/precision");
    expect(profile?.providerModelKey).toBe("topazlabs/image-upscale-standard-v2");
    expect(profile?.capability).toBe("image");
    expect(profile?.protocol).toBe("runninghub-standard-image");
});

test("web removes desktop-only depth capture and local whisper entry points", () => {
    const here = new URL("../", import.meta.url);
    const toolbar = readFileSync(new URL("src/lib/canvas/tool-registry/definitions/node-hover-tools.tsx", here), "utf8");
    const settings = readFileSync(new URL("src/pages/settings/index.tsx", here), "utf8");
    const transcription = readFileSync(new URL("src/components/canvas/canvas-transcription-controls.tsx", here), "utf8");
    const editorShell = readFileSync(new URL("src/lib/plugins/builtin/editor/editor-shell.tsx", here), "utf8");
    const editorView = readFileSync(new URL("src/pages/projects/detail/editor.tsx", here), "utf8");

    expect(toolbar).not.toContain('id: "depthCapture"');
    expect(settings).not.toContain("DepthComponentsPanel");
    expect(transcription).not.toContain("本地 whisper.cpp");
    expect(transcription).toContain("云端转写模型");
    expect(editorShell).not.toContain("transcription-provider");
    expect(editorView).not.toContain('label: "转写"');
});

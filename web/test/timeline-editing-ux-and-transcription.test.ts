import { describe, expect, test } from "bun:test";

import { resolveTranscribableClips } from "../src/lib/timeline/timeline-auto-subtitle";
import { generationErrorMessage } from "../src/lib/generation-error";
import { MANUAL_SUBTITLE_NODE_ID, insertManualSubtitleClip, subtitleClipTitleFromText } from "../src/lib/timeline/timeline-ripple";
import { createDefaultTracks } from "../src/lib/timeline/timeline-tracks";
import { ensureBackendMediaResourceId, hasTranscribableMediaSource, isNoAudioStreamError } from "../src/services/ensure-media-resource";
import type { CanvasNodeData } from "../src/types/canvas";
import type { TimelineProject } from "../src/types/timeline";

function node(id: string, type: "video" | "audio", metadata: Record<string, unknown>): CanvasNodeData {
    return { id, type, title: id, position: { x: 0, y: 0 }, metadata } as CanvasNodeData;
}

describe("本地媒体转写", () => {
    test("IndexedDB 中已保存的本地音视频可参与转写，上传中的素材仍被排除", () => {
        expect(hasTranscribableMediaSource({ storageKey: "video:local:abc123", content: "blob:http://127.0.0.1/1" })).toBe(true);
        expect(hasTranscribableMediaSource({ storageKey: "audio:local:xyz789" })).toBe(true);
        expect(hasTranscribableMediaSource({ storageKey: "video:local:abc123", uploading: true })).toBe(false);
        expect(hasTranscribableMediaSource({})).toBe(false);

        const project: TimelineProject = {
            version: 2,
            tracks: createDefaultTracks(),
            durationMs: 8_000,
            clips: [
                { id: "local-video", kind: "video", nodeId: "local-video", trackId: "video-1", startMs: 0, durationMs: 4_000 },
                { id: "local-audio", kind: "audio", nodeId: "local-audio", trackId: "audio-1", startMs: 0, durationMs: 4_000 },
                { id: "silent-video", kind: "video", nodeId: "silent-video", trackId: "video-1", startMs: 4_000, durationMs: 4_000 },
            ],
        };
        const nodes = [
            node("local-video", "video", { storageKey: "video:local:abc123", content: "blob:http://127.0.0.1/1" }),
            node("local-audio", "audio", { storageKey: "audio:local:xyz789" }),
            node("silent-video", "video", { storageKey: "resource:res-silent", hasAudio: false }),
        ];
        const targets = resolveTranscribableClips(project, nodes, []).targets;
        expect(targets.map((item) => item.clip.id)).toEqual(["local-video", "local-audio", "silent-video"]);
        expect(targets[0].resourceId).toBeNull();
        expect(targets[1].resourceId).toBeNull();
        expect(targets[2].resourceId).toBe("res-silent");
        expect(targets[2].knownSilent).toBe(true);
    });

    test("已有后端资源 ID 时不重复上传", async () => {
        await expect(ensureBackendMediaResourceId({ storageKey: "resource:res-ready", kind: "video" })).resolves.toEqual({
            resourceId: "res-ready",
            storageKey: "resource:res-ready",
            uploaded: false,
        });
    });

    test("无音轨 ffmpeg 错误不会被映射为模型参数错误", () => {
        const raw = "音频预处理失败（ffmpeg）: [out#0/wav] Output file does not contain any stream. Error opening output file: Invalid argument";
        expect(isNoAudioStreamError(new Error(raw))).toBe(true);
        expect(isNoAudioStreamError({ code: "no_audio_stream", message: "failed" })).toBe(true);
        expect(generationErrorMessage(raw)).not.toContain("模型不接受当前参数");
        expect(generationErrorMessage("该视频不含音轨，无法识别语音字幕")).not.toContain("模型不接受当前参数");
    });
});

describe("手动字幕", () => {
    test("字幕正文变化时轨道标题同步更新", () => {
        expect(subtitleClipTitleFromText("P0 第一条手动字幕")).toBe("P0 第一条手动字幕");
        expect(subtitleClipTitleFromText("   ")).toBe("新字幕");
    });

    test("在播放头插入手动字幕，并在目标重叠时自动落到最近可用位置", () => {
        const project: TimelineProject = {
            version: 2,
            tracks: createDefaultTracks(),
            durationMs: 12_000,
            clips: [],
        };
        const first = insertManualSubtitleClip(project, 1_000, "sub-1");
        expect(first.project.clips.find((clip) => clip.id === "sub-1")).toMatchObject({
            kind: "subtitle",
            nodeId: MANUAL_SUBTITLE_NODE_ID,
            startMs: 1_000,
            durationMs: 3_000,
        });

        const second = insertManualSubtitleClip(first.project, 2_000, "sub-2");
        expect(second.project.clips.find((clip) => clip.id === "sub-2")?.startMs).toBe(4_000);
    });
});

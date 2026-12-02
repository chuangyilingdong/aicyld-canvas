import { expect, test } from "bun:test";

import { buildTimelineFcpxml, buildTimelineSrtContent, toFcpxmlTime } from "@/lib/timeline/timeline-fcpxml";
import {
    closeTrackGaps,
    deleteClipsFromProject,
    findActiveClipAtPlayhead,
    rippleTrimClipEnd,
    rippleTrimClipStart,
} from "@/lib/timeline/timeline-ripple";
import { resolveTimelineSubtitleStyle, TIMELINE_SUBTITLE_PRESETS } from "@/lib/timeline/timeline-subtitle-presets";
import type { TimelineProject } from "@/types/timeline";

function sampleProject(): TimelineProject {
    return {
        version: 2,
        durationMs: 12_000,
        tracks: [
            { id: "v1", kind: "video", label: "主视频轨", order: 0 },
            { id: "a1", kind: "audio", label: "音频轨", order: 1 },
            { id: "s1", kind: "subtitle", label: "字幕轨", order: 2, locked: true },
        ],
        clips: [
            { id: "c1", kind: "video", nodeId: "n1", trackId: "v1", startMs: 0, durationMs: 4_000, sourceStartMs: 0, sourceDurationMs: 6_000, title: "镜头1", volume: 1 },
            { id: "c2", kind: "video", nodeId: "n2", trackId: "v1", startMs: 4_000, durationMs: 4_000, sourceStartMs: 0, sourceDurationMs: 6_000, title: "镜头2", volume: 1 },
            { id: "c3", kind: "video", nodeId: "n3", trackId: "v1", startMs: 8_000, durationMs: 4_000, sourceStartMs: 0, sourceDurationMs: 6_000, title: "镜头3", volume: 1 },
            { id: "a1c1", kind: "audio", nodeId: "na1", trackId: "a1", startMs: 1_000, durationMs: 5_000, sourceStartMs: 0, sourceDurationMs: 8_000, title: "配乐", volume: 0.5 },
            { id: "sub1", kind: "subtitle", nodeId: "n1", trackId: "s1", startMs: 500, durationMs: 2_000, text: "第一句台词" },
            { id: "sub2", kind: "subtitle", nodeId: "n2", trackId: "s1", startMs: 4_500, durationMs: 2_000, text: "第二句台词" },
        ],
    };
}

test("ripple delete closes the video gap while preserving subtitle timing", () => {
    const next = deleteClipsFromProject(sampleProject(), ["c2"], { ripple: true });
    expect(next.clips.find((clip) => clip.id === "c3")?.startMs).toBe(4_000);
    expect(deleteClipsFromProject(sampleProject(), ["sub1"], { ripple: true }).clips.find((clip) => clip.id === "sub2")?.startMs).toBe(4_500);
    expect(deleteClipsFromProject(sampleProject(), ["c2"], { ripple: false }).clips.find((clip) => clip.id === "c3")?.startMs).toBe(8_000);
});

test("Q and W trims pull downstream clips forward", () => {
    const start = rippleTrimClipStart(sampleProject(), "c2", 5_500, { ripple: true });
    expect(start.ok).toBe(true);
    if (start.ok) {
        expect(start.project.clips.find((clip) => clip.id === "c2")?.sourceStartMs).toBe(1_500);
        expect(start.project.clips.find((clip) => clip.id === "c3")?.startMs).toBe(6_500);
    }

    const end = rippleTrimClipEnd(sampleProject(), "c1", 2_500, { ripple: true });
    expect(end.ok).toBe(true);
    if (end.ok) {
        expect(end.project.clips.find((clip) => clip.id === "c2")?.startMs).toBe(2_500);
        expect(end.project.clips.find((clip) => clip.id === "c3")?.startMs).toBe(6_500);
    }
});

test("close gaps and active clip lookup only target ripple-eligible media tracks", () => {
    const gapped = deleteClipsFromProject(sampleProject(), ["c1"], { ripple: false });
    const closed = closeTrackGaps(gapped);
    expect(closed.clips.find((clip) => clip.id === "c2")?.startMs).toBe(0);
    expect(findActiveClipAtPlayhead(sampleProject().clips, 5_000, ["sub2"])?.id).toBe("c2");
});

test("FCPXML and SRT exports keep snapshots, gaps, audio lanes, and subtitle style defaults", () => {
    const project = deleteClipsFromProject(sampleProject(), ["c2"], { ripple: false });
    const xml = buildTimelineFcpxml({
        draft: project,
        assets: [
            { assetId: "r1", sourceKey: "n1", fileName: "01_shot1.mp4", relPath: "media/01_shot1.mp4", title: "镜头1 & 开场", kind: "video", durationMs: 6_000, hasVideo: true, hasAudio: true },
            { assetId: "r3", sourceKey: "n3", fileName: "02_shot3.mp4", relPath: "media/02_shot3.mp4", title: "镜头3", kind: "video", durationMs: 6_000, hasVideo: true, hasAudio: true },
            { assetId: "ra", sourceKey: "na1", fileName: "03_bgm.mp3", relPath: "media/03_bgm.mp3", title: "配乐", kind: "audio", durationMs: 8_000, hasVideo: false, hasAudio: true },
        ],
        title: "测试短剧 <第一集>",
        width: 1920,
        height: 1080,
        fps: 30,
    });
    expect(xml).toContain('<fcpxml version="1.10">');
    expect(xml).toContain('name="测试短剧 &lt;第一集&gt;"');
    expect(xml).toContain('name="镜头1 &amp; 开场"');
    expect(xml).toContain(`<gap name="空隙" offset="${toFcpxmlTime(4_000, 30)}"`);
    expect(xml).toContain('lane="-1"');
    expect(xml).toContain('<adjust-volume amount="-6.0dB"/>');

    const srt = buildTimelineSrtContent(project);
    expect(srt).toContain("00:00:00,500 --> 00:00:02,500\n第一句台词");
    expect(srt).toContain("00:00:04,500 --> 00:00:06,500\n第二句台词");

    expect(TIMELINE_SUBTITLE_PRESETS.map((preset) => preset.id)).toContain("cinema-yellow");
    expect(resolveTimelineSubtitleStyle({ preset: "cinema-yellow", position: "top", scale: "lg" })).toMatchObject({
        preset: "cinema-yellow",
        position: "top",
        scale: "lg",
        fillColor: "#ffd84d",
    });
});

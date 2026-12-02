import assert from "node:assert/strict";
import test from "node:test";

import {
    projectEntriesToTimelineClip,
    resolveClipResourceId,
    resolveTranscribableClips,
} from "@/lib/timeline/timeline-auto-subtitle";
import { resolveTranscriptionModelSelection } from "@/lib/timeline/transcription-model-selection";
import type { CanvasNodeData } from "@/types/canvas";
import type { SrtEntry, TimelineClip, TimelineProject } from "@/types/timeline";

const node = {
    id: "video-node",
    title: "镜头",
    type: "video",
    position: { x: 0, y: 0 },
    width: 320,
    height: 180,
    metadata: { storageKey: "resource:resource-a", content: "https://example.com/a.mp4" },
} as CanvasNodeData;

function clip(patch: Partial<TimelineClip> = {}): TimelineClip {
    return {
        id: "clip-a",
        kind: "video",
        nodeId: node.id,
        trackId: "video",
        startMs: 0,
        durationMs: 5000,
        sourceStartMs: 0,
        ...patch,
    };
}

test("resolves owned resource ids from nodes and direct timeline media", () => {
    assert.equal(resolveClipResourceId(clip(), [node]), "resource-a");
    assert.equal(resolveClipResourceId(clip({ directMedia: { id: "media", kind: "video", title: "素材", storageKey: "resource:resource-b" } }), []), "resource-b");
});

test("projects source subtitle entries onto timeline absolute time after trimming", () => {
    const entries: SrtEntry[] = [
        { index: 1, startMs: 1000, endMs: 3000, text: "被裁掉的开头" },
        { index: 2, startMs: 3000, endMs: 5500, text: "保留的台词" },
        { index: 3, startMs: 6000, endMs: 7000, text: "超出片段" },
    ];
    const projected = projectEntriesToTimelineClip(entries, clip({ startMs: 10_000, sourceStartMs: 2000, durationMs: 4000 }), "subtitle", "auto");
    assert.equal(projected.length, 2);
    assert.equal(projected[0]?.startMs, 10_000);
    assert.equal(projected[0]?.durationMs, 1000);
    assert.equal(projected[1]?.startMs, 11_000);
    assert.equal(projected[1]?.durationMs, 2500);
});

test("maps repeated uses of one resource to each independent timeline position", () => {
    const entries: SrtEntry[] = [
        { index: 1, startMs: 0, endMs: 2000, text: "第一次使用" },
        { index: 2, startMs: 3000, endMs: 5000, text: "第二次使用" },
    ];
    const first = projectEntriesToTimelineClip(entries, clip({ id: "first", startMs: 1000, sourceStartMs: 0, durationMs: 3000 }), "subtitle", "first");
    const second = projectEntriesToTimelineClip(entries, clip({ id: "second", startMs: 9000, sourceStartMs: 3000, durationMs: 3000 }), "subtitle", "second");
    assert.deepEqual(first.map((item) => [item.startMs, item.text]), [[1000, "第一次使用"]]);
    assert.deepEqual(second.map((item) => [item.startMs, item.text]), [[9000, "第二次使用"]]);
});

test("prefers selected transcribable clips and falls back to all visible media", () => {
    const draft: TimelineProject = {
        version: 2,
        durationMs: 5000,
        tracks: [
            { id: "video", kind: "video", label: "视频", order: 1 },
            { id: "audio", kind: "audio", label: "音频", order: 2, visible: false },
        ],
        clips: [clip(), clip({ id: "clip-b", kind: "audio", trackId: "audio" })],
    };
    const selected = resolveTranscribableClips(draft, [node], ["clip-a"]);
    assert.equal(selected.fromSelection, true);
    assert.deepEqual(selected.targets.map((item) => item.clip.id), ["clip-a"]);
    const all = resolveTranscribableClips(draft, [node], []);
    assert.equal(all.fromSelection, false);
    assert.deepEqual(all.targets.map((item) => item.clip.id), ["clip-a"]);
});

test("handles empty transcription catalogs and preserves a valid user selection", () => {
    assert.deepEqual(
        resolveTranscriptionModelSelection({ currentModel: "", userSelected: false, models: [], explicitRefresh: true }),
        { model: "", status: "当前连接没有可用的云端转写模型" },
    );
    assert.deepEqual(
        resolveTranscriptionModelSelection({ currentModel: "stt-b", userSelected: true, models: [{ value: "stt-a", label: "A" }, { value: "stt-b", label: "B" }] }),
        { model: "stt-b", status: "" },
    );
});

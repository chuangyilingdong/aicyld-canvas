import { ownedResourceIdFromMediaRef, resourceIdFromStorageKey } from "@/services/api/resources";
import type { CanvasNodeData } from "@/types/canvas";
import type { SrtEntry, TimelineClip, TimelineProject } from "@/types/timeline";

export type TranscribableTimelineClip = {
    clip: TimelineClip;
    resourceId: string;
};

export function resolveClipResourceId(clip: TimelineClip, nodes: CanvasNodeData[]): string | null {
    if (clip.kind !== "video" && clip.kind !== "audio") return null;
    if (clip.directMedia) return resourceIdFromStorageKey(clip.directMedia.storageKey) || null;
    const node = nodes.find((item) => item.id === clip.nodeId);
    if (!node) return null;
    return resourceIdFromStorageKey(node.metadata?.storageKey)
        || ownedResourceIdFromMediaRef(node.metadata?.storageKey, node.metadata?.content)
        || null;
}

/** 将源素材字幕条目裁到片段裁剪范围，并映射到时间线绝对时间。 */
export function projectEntriesToTimelineClip(
    entries: ReadonlyArray<SrtEntry>,
    clip: TimelineClip,
    subtitleTrackId: string,
    idPrefix: string,
): TimelineClip[] {
    const sourceStart = Math.max(0, clip.sourceStartMs || 0);
    const sourceEnd = sourceStart + Math.max(0, clip.durationMs);
    const output: TimelineClip[] = [];
    entries.forEach((entry, index) => {
        const text = entry.text.trim();
        if (!text) return;
        const clippedStart = Math.max(sourceStart, entry.startMs);
        const clippedEnd = Math.min(sourceEnd, entry.endMs);
        if (clippedEnd - clippedStart < 100) return;
        const startMs = Math.max(0, Math.round(clip.startMs + (clippedStart - sourceStart)));
        const durationMs = Math.max(100, Math.round(clippedEnd - clippedStart));
        output.push({
            id: `${idPrefix}-${index}-${startMs}`,
            kind: "subtitle",
            nodeId: clip.nodeId,
            trackId: subtitleTrackId,
            startMs,
            durationMs,
            title: text.slice(0, 24),
            text,
            subtitleEntryIndex: index,
        });
    });
    return output;
}

export function resolveTranscribableClips(
    draft: TimelineProject,
    nodes: CanvasNodeData[],
    selectedClipIds: ReadonlyArray<string>,
): { targets: TranscribableTimelineClip[]; fromSelection: boolean } {
    const visibleTracks = new Map(draft.tracks.map((track) => [track.id, track.visible !== false]));
    const selectedSet = new Set(selectedClipIds);
    const allMedia = draft.clips
        .filter((clip) => (clip.kind === "video" || clip.kind === "audio") && visibleTracks.get(clip.trackId) !== false)
        .sort((left, right) => left.startMs - right.startMs);
    const resolveList = (clips: TimelineClip[]) => clips
        .map((clip) => {
            const resourceId = resolveClipResourceId(clip, nodes);
            return resourceId ? { clip, resourceId } : null;
        })
        .filter((item): item is TranscribableTimelineClip => Boolean(item));

    const selectedTargets = selectedSet.size ? resolveList(allMedia.filter((clip) => selectedSet.has(clip.id))) : [];
    return selectedTargets.length
        ? { targets: selectedTargets, fromSelection: true }
        : { targets: resolveList(allMedia), fromSelection: false };
}

export function clipsOverlapRange(clip: TimelineClip, startMs: number, endMs: number): boolean {
    return clip.startMs < endMs && startMs < clip.startMs + clip.durationMs;
}

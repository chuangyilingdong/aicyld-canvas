import type { PointerEvent as ReactPointerEvent } from "react";

import type { CanvasTheme } from "@/lib/canvas-theme";
import { formatTimelineTime } from "@/lib/timeline/timeline-view";
import type { TimelineClip } from "@/types/timeline";

import type { CanvasTimelineClipDragMode } from "./use-canvas-timeline-clip-drag";

type Props = {
    trackId: string;
    label: string;
    height: number;
    clips: TimelineClip[];
    pxPerMs: number;
    playheadMs: number;
    selectedClipId: string | null;
    selectedClipIds: string[];
    theme: CanvasTheme;
    onClipPointerDown: (event: ReactPointerEvent<HTMLDivElement>, clipId: string, mode: CanvasTimelineClipDragMode) => void;
    onClipPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
    onClipPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
    onClipPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void;
};

export function CanvasTimelineTrackRow({
    trackId,
    label,
    height,
    clips,
    pxPerMs,
    playheadMs,
    selectedClipId,
    selectedClipIds,
    theme,
    onClipPointerDown,
    onClipPointerMove,
    onClipPointerUp,
    onClipPointerCancel,
}: Props) {
    return (
        <div className="relative border-b" style={{ height, borderColor: theme.timeline.trackBorder, background: theme.timeline.trackFill }}>
            {clips.map((clip) => {
                const isSelected = clip.id === selectedClipId || selectedClipIds.includes(clip.id);
                const left = Math.round(clip.startMs * pxPerMs);
                const width = Math.max(8, Math.round(clip.durationMs * pxPerMs));
                const isSubtitle = clip.kind === "subtitle";
                const clipFill = isSubtitle ? theme.timeline.clipSubtitle : clip.kind === "audio" ? theme.timeline.clipAudio : theme.timeline.clipVideo;
                return (
                    <div
                        key={clip.id}
                        data-timeline-clip-id={clip.id}
                        data-timeline-clip-kind={clip.kind}
                        data-selected={isSelected}
                        data-timeline-clip-node-id={clip.nodeId}
                        className="absolute top-1 flex h-[calc(100%-8px)] cursor-grab touch-none select-none items-center overflow-hidden rounded-md border text-xs leading-none active:cursor-grabbing"
                        style={{
                            left,
                            width,
                            background: isSelected ? theme.accent.primary : clipFill,
                            borderColor: isSelected ? theme.timeline.clipSelectedBorder : theme.timeline.trackBorder,
                            color: isSelected ? theme.accent.onPrimary : theme.node.text,
                        }}
                        onPointerDown={(event) => onClipPointerDown(event, clip.id, "move")}
                        onPointerMove={onClipPointerMove}
                        onPointerUp={onClipPointerUp}
                        onPointerCancel={onClipPointerCancel}
                        onClick={(event) => event.stopPropagation()}
                        title={`${clip.title || label} · ${formatTimelineTime(clip.startMs)}~${formatTimelineTime(clip.startMs + clip.durationMs)}`}
                    >
                        {!isSubtitle ? (
                            <div
                                className="absolute bottom-0 left-0 top-0 w-2 cursor-ew-resize opacity-0 hover:opacity-100"
                                style={{ background: theme.timeline.handle }}
                                onPointerDown={(event) => onClipPointerDown(event, clip.id, "trim-start")}
                            />
                        ) : null}
                        <span className="pointer-events-none min-w-0 flex-1 truncate px-2">{clip.title || label}</span>
                        {!isSubtitle ? (
                            <div
                                className="absolute bottom-0 right-0 top-0 w-2 cursor-ew-resize opacity-0 hover:opacity-100"
                                style={{ background: theme.timeline.handle }}
                                onPointerDown={(event) => onClipPointerDown(event, clip.id, "trim-end")}
                            />
                        ) : null}
                    </div>
                );
            })}
            <div className="pointer-events-none absolute inset-y-0" style={{ left: Math.round(playheadMs * pxPerMs), width: 2, background: theme.timeline.playhead }} />
        </div>
    );
}

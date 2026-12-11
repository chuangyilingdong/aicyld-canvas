import { useEffect, useRef, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction } from "react";

import type { TimelineClip } from "@/types/timeline";

export type CanvasTimelineClipDragMode = "move" | "trim-start" | "trim-end";

type DragState =
    | { mode: "move"; clipId: string; startClientX: number; originalStartMs: number; clips: TimelineClip[] }
    | { mode: "trim-start"; clipId: string; startClientX: number; originalStartMs: number; originalDurationMs: number; originalSourceStartMs: number }
    | { mode: "trim-end"; clipId: string; startClientX: number; originalStartMs: number; originalDurationMs: number }
    | null;

type Options = {
    clips: TimelineClip[];
    pxPerMs: number;
    moveClip: (clipId: string, candidateStartMs: number, snapshot: TimelineClip[]) => void;
    trimClipStart: (clipId: string, deltaMs: number, original: { startMs: number; durationMs: number; sourceStartMs: number }) => void;
    trimClipEnd: (clipId: string, deltaMs: number, original: { startMs: number; durationMs: number }) => void;
    setSelectedClipIds: Dispatch<SetStateAction<string[]>>;
    setSelectedClipId: Dispatch<SetStateAction<string | null>>;
};

export function useCanvasTimelineClipDrag(options: Options) {
    const optionsRef = useRef(options);
    optionsRef.current = options;
    const dragRef = useRef<DragState>(null);
    const frameRef = useRef<number | null>(null);
    const pendingPointerRef = useRef<{ clientX: number } | null>(null);

    useEffect(() => () => {
        if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
        pendingPointerRef.current = null;
        dragRef.current = null;
    }, []);

    const applyPointerMove = (clientX: number) => {
        const drag = dragRef.current;
        if (!drag) return;
        const { pxPerMs, moveClip, trimClipStart, trimClipEnd } = optionsRef.current;
        const deltaMs = Math.round((clientX - drag.startClientX) / Math.max(pxPerMs, 1e-6));
        if (drag.mode === "move") {
            moveClip(drag.clipId, drag.originalStartMs + deltaMs, drag.clips);
        } else if (drag.mode === "trim-start") {
            trimClipStart(drag.clipId, deltaMs, {
                startMs: drag.originalStartMs,
                durationMs: drag.originalDurationMs,
                sourceStartMs: drag.originalSourceStartMs,
            });
        } else {
            trimClipEnd(drag.clipId, deltaMs, {
                startMs: drag.originalStartMs,
                durationMs: drag.originalDurationMs,
            });
        }
    };

    const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>, clipId: string, mode: CanvasTimelineClipDragMode) => {
        const clip = optionsRef.current.clips.find((item) => item.id === clipId);
        if (!clip) return;
        event.preventDefault();
        event.stopPropagation();
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            optionsRef.current.setSelectedClipIds((current) => current.includes(clipId) ? current : [...current, clipId]);
        } else {
            optionsRef.current.setSelectedClipIds([clipId]);
        }
        optionsRef.current.setSelectedClipId(clipId);
        if (mode === "move") {
            dragRef.current = { mode, clipId, startClientX: event.clientX, originalStartMs: clip.startMs, clips: optionsRef.current.clips };
        } else if (mode === "trim-start") {
            dragRef.current = {
                mode,
                clipId,
                startClientX: event.clientX,
                originalStartMs: clip.startMs,
                originalDurationMs: clip.durationMs,
                originalSourceStartMs: clip.sourceStartMs || 0,
            };
        } else {
            dragRef.current = { mode, clipId, startClientX: event.clientX, originalStartMs: clip.startMs, originalDurationMs: clip.durationMs };
        }
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!dragRef.current || !event.isPrimary) return;
        pendingPointerRef.current = { clientX: event.clientX };
        if (frameRef.current !== null) return;
        frameRef.current = window.requestAnimationFrame(() => {
            frameRef.current = null;
            const pending = pendingPointerRef.current;
            pendingPointerRef.current = null;
            if (pending) applyPointerMove(pending.clientX);
        });
    };

    const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (frameRef.current !== null) {
            window.cancelAnimationFrame(frameRef.current);
            frameRef.current = null;
        }
        const pending = pendingPointerRef.current;
        pendingPointerRef.current = null;
        if (pending) applyPointerMove(pending.clientX);
        dragRef.current = null;
        try {
            (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
        } catch {
            // Pointer capture may already have been released by the browser.
        }
    };

    const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (frameRef.current !== null) {
            window.cancelAnimationFrame(frameRef.current);
            frameRef.current = null;
        }
        pendingPointerRef.current = null;
        dragRef.current = null;
        try {
            (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
        } catch {
            // Pointer capture may already have been released by the browser.
        }
    };

    return { handlePointerDown, handlePointerMove, handlePointerUp, handlePointerCancel };
}

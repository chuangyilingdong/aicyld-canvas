import { useEffect, useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CanvasNodeToolbar } from "@/components/canvas/canvas-node-toolbar";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const node: CanvasNodeData = {
    id: "creative-video-fixture",
    type: CanvasNodeType.Video,
    title: "成片",
    position: { x: 100, y: 180 },
    width: 320,
    height: 180,
    metadata: { storageKey: "resource:creative-video", content: "https://example.com/fixture.mp4", vquality: "720p", seconds: "5" },
};

function Fixture() {
    const [selected, setSelected] = useState<string | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [ready, setReady] = useState(false);
    useEffect(() => setReady(true), []);
    const noop = () => {};
    const handlers = Object.fromEntries(
        [
            "onKeep",
            "onLeave",
            "onInfo",
            "onEditText",
            "onDecreaseFont",
            "onIncreaseFont",
            "onToggleDialog",
            "onAnnotate",
            "onGenerateImage",
            "onUpload",
            "onDownload",
            "onSaveAsset",
            "onMaskEdit",
            "onEmotion",
            "onPortraitTexture",
            "onCrop",
            "onSplit",
            "onUpscale",
            "onSuperResolve",
            "onAngle",
            "onLighting",
            "onPanorama",
            "onViewImage",
            "onExtractVideoFrames",
            "onExtractAudioFromVideo",
            "onTrimVideoSegments",
            "onSubtitleErase",
            "onSubtitles",
            "onTimeline",
            "onReversePrompt",
            "onRetry",
            "onToggleFreeResize",
            "onToggleLocked",
            "onDelete",
        ].map((name) => [name, noop]),
    );
    const props = {
        ...handlers,
        node,
        viewport: { x: 0, y: 0, k: 1 },
        containerRef,
        extractingVideoFrames: false,
        extractingAudio: false,
        trimmingVideo: false,
        onVideoEditOperation: (_target: CanvasNodeData, operation: string) => setSelected(operation),
    } as ComponentProps<typeof CanvasNodeToolbar>;
    return (
        <div ref={containerRef} style={{ position: "relative", width: 1100, height: 420, background: "#0f1115" }}>
            <div data-node-id={node.id} style={{ position: "absolute", left: 100, top: 260, width: 320, height: 120, background: "#222" }}>
                视频成片
            </div>
            {ready ? <CanvasNodeToolbar {...props} /> : null}
            <output data-testid="selected-operation">{selected || ""}</output>
        </div>
    );
}

createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Fixture />
    </QueryClientProvider>,
);

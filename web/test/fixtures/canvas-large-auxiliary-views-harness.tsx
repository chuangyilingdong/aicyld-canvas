import { createRoot } from "react-dom/client";

import { CanvasAssetTray } from "@/components/canvas/canvas-asset-tray";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import { CanvasNodeOutlinePanel } from "@/components/canvas/canvas-node-outline-panel";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import type { ImageAsset } from "@/stores/use-asset-store";

function imageNode(index: number): CanvasNodeData {
    return {
        id: `image-${index}`,
        type: CanvasNodeType.Image,
        title: `图片 ${index}`,
        position: { x: (index % 40) * 320, y: Math.floor(index / 40) * 220 },
        width: 300,
        height: 180,
        metadata: { status: "success", prompt: `镜头 ${index}` },
    };
}

function imageAsset(index: number): ImageAsset {
    return {
        id: `asset-${index}`,
        kind: "image",
        title: `素材 ${index}`,
        coverUrl: "",
        tags: [],
        data: { dataUrl: "", width: 300, height: 180, bytes: 0, mimeType: "image/png" },
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
    };
}

const minimapNodes = Array.from({ length: 5_000 }, (_, index) => imageNode(index));
const outlineNodes = Array.from({ length: 2_000 }, (_, index) => imageNode(index));
const canvasImages = Array.from({ length: 2_000 }, (_, index) => imageNode(index));
const libraryAssets = Array.from({ length: 2_000 }, (_, index) => imageAsset(index));

function Fixture() {
    return (
        <main style={{ display: "grid", gridTemplateColumns: "340px 360px 360px", gap: 24, padding: 24, minHeight: 900 }}>
            <section style={{ position: "relative", width: 320, height: 260 }}>
                <Minimap nodes={minimapNodes} viewport={{ x: 0, y: 0, k: 1 }} viewportSize={{ width: 1200, height: 800 }} onViewportChange={() => {}} />
            </section>
            <section style={{ position: "relative", width: 320, height: 760 }}>
                <CanvasNodeOutlinePanel nodes={outlineNodes} selectedNodeIds={new Set()} open onOpenChange={() => {}} onLocateNode={() => {}} canReference />
            </section>
            <section style={{ position: "relative", width: 340, height: 760 }}>
                <CanvasAssetTray libraryAssets={libraryAssets} canvasImages={canvasImages} onInsertAsset={() => {}} onFocusCanvasImage={() => {}} />
            </section>
        </main>
    );
}

createRoot(document.getElementById("root")!).render(<Fixture />);

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { canvasThemes } from "@/lib/canvas-theme";
import { isFrameNode, isNodeHiddenByCollapsedFrame } from "@/lib/canvas/canvas-frame";
import { buildLibTVImagePreviewUrl } from "@/lib/canvas/libtv-import";
import { getNodeLabel } from "@/lib/canvas/node-registry/node-registry";
import { subscribeCanvasViewportPreview } from "@/lib/canvas/canvas-live-viewport";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { CanvasNodeType, type CanvasNodeData, type ViewportTransform } from "@/types/canvas";

const MINIMAP_WIDTH = 240;
const MINIMAP_HEIGHT = 160;
const MINIMAP_LABEL_LIMIT = 80;
const MINIMAP_IMAGE_PREVIEW_LIMIT = 24;
const MINIMAP_RENDER_LIMIT = 20_000;

export function Minimap({ nodes, viewport, viewportSize, canvasContainerRef, onViewportPreviewChange, onViewportChange }: { nodes: CanvasNodeData[]; viewport: ViewportTransform; viewportSize: { width: number; height: number }; canvasContainerRef?: RefObject<HTMLDivElement | null>; onViewportPreviewChange?: (viewport: ViewportTransform) => void; onViewportChange: (viewport: ViewportTransform) => void }) {
    const theme = canvasThemes[useActiveTheme()];
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const viewportRectRef = useRef<HTMLDivElement>(null);
    const liveViewportRef = useRef(viewport);
    const [isDragging, setIsDragging] = useState(false);
    const width = MINIMAP_WIDTH;
    const height = MINIMAP_HEIGHT;
    const displayNodes = useMemo(() => nodes.filter((node) => !isNodeHiddenByCollapsedFrame(node, nodes)), [nodes]);

    const { worldBounds, scale, offset } = useMemo(() => {
        if (!displayNodes.length) {
            return { worldBounds: { x: -500, y: -500, w: 1000, h: 1000 }, scale: 0.16, offset: { x: 40, y: 0 } };
        }

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        displayNodes.forEach((node) => {
            minX = Math.min(minX, node.position.x);
            minY = Math.min(minY, node.position.y);
            maxX = Math.max(maxX, node.position.x + node.width);
            maxY = Math.max(maxY, node.position.y + node.height);
        });

        minX -= 500;
        minY -= 500;
        maxX += 500;
        maxY += 500;

        const boundsWidth = maxX - minX;
        const boundsHeight = maxY - minY;
        const nextScale = Math.min(width / boundsWidth, height / boundsHeight);
        const mapContentW = boundsWidth * nextScale;
        const mapContentH = boundsHeight * nextScale;

        return {
            worldBounds: { x: minX, y: minY, w: boundsWidth, h: boundsHeight },
            scale: nextScale,
            offset: { x: (width - mapContentW) / 2, y: (height - mapContentH) / 2 },
        };
    }, [displayNodes]);

    const toMinimap = useCallback(
        (worldX: number, worldY: number) => {
            return {
                x: (worldX - worldBounds.x) * scale + offset.x,
                y: (worldY - worldBounds.y) * scale + offset.y,
            };
        },
        [offset.x, offset.y, scale, worldBounds.x, worldBounds.y],
    );

    const toWorld = useCallback(
        (minimapX: number, minimapY: number) => {
            return {
                x: (minimapX - offset.x) / scale + worldBounds.x,
                y: (minimapY - offset.y) / scale + worldBounds.y,
            };
        },
        [offset.x, offset.y, scale, worldBounds.x, worldBounds.y],
    );

    const viewportRect = useMemo(() => {
        const vx = -viewport.x / viewport.k;
        const vy = -viewport.y / viewport.k;
        const vw = viewportSize.width / viewport.k;
        const vh = viewportSize.height / viewport.k;
        const p1 = toMinimap(vx, vy);
        const p2 = toMinimap(vx + vw, vy + vh);

        return {
            x: p1.x,
            y: p1.y,
            w: Math.max(p2.x - p1.x, 4),
            h: Math.max(p2.y - p1.y, 4),
        };
    }, [toMinimap, viewport.k, viewport.x, viewport.y, viewportSize.height, viewportSize.width]);

    const updateViewportRect = useCallback((nextViewport: ViewportTransform) => {
        liveViewportRef.current = nextViewport;
        const element = viewportRectRef.current;
        if (!element) return;
        const vx = -nextViewport.x / nextViewport.k;
        const vy = -nextViewport.y / nextViewport.k;
        const p1 = toMinimap(vx, vy);
        const p2 = toMinimap(vx + viewportSize.width / nextViewport.k, vy + viewportSize.height / nextViewport.k);
        element.style.left = `${p1.x}px`;
        element.style.top = `${p1.y}px`;
        element.style.width = `${Math.max(p2.x - p1.x, 4)}px`;
        element.style.height = `${Math.max(p2.y - p1.y, 4)}px`;
    }, [toMinimap, viewportSize.height, viewportSize.width]);

    useEffect(() => updateViewportRect(viewport), [updateViewportRect, viewport]);

    useEffect(() => {
        const canvasContainer = canvasContainerRef?.current;
        if (!canvasContainer) return;
        return subscribeCanvasViewportPreview(canvasContainer, updateViewportRect);
    }, [canvasContainerRef, updateViewportRect]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context) return;
        const pixelRatio = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * pixelRatio);
        canvas.height = Math.round(height * pixelRatio);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.clearRect(0, 0, width, height);

        const renderStride = Math.max(1, Math.ceil(displayNodes.length / MINIMAP_RENDER_LIMIT));
        for (let index = 0; index < displayNodes.length; index += renderStride) {
            const node = displayNodes[index];
            const pos = toMinimap(node.position.x, node.position.y);
            const frame = isFrameNode(node);
            const color = node.type === CanvasNodeType.Image ? "#10b981" : node.type === CanvasNodeType.Video ? "#f97316" : node.type === CanvasNodeType.Audio ? "#a855f7" : node.type === CanvasNodeType.Config ? "#60a5fa" : node.type === CanvasNodeType.Skill ? "#818cf8" : frame ? theme.frame.stroke : theme.node.muted;
            const nodeWidth = Math.max(node.width * scale, 2);
            const nodeHeight = Math.max(node.height * scale, 2);
            if (frame) {
                if (node.metadata?.frame?.collapsed) {
                    context.fillStyle = theme.frame.preview;
                    context.globalAlpha = 0.95;
                    context.fillRect(pos.x, pos.y, nodeWidth, nodeHeight);
                    context.globalAlpha = 1;
                }
                context.strokeStyle = color;
                context.lineWidth = 1;
                context.strokeRect(pos.x + 0.5, pos.y + 0.5, Math.max(1, nodeWidth - 1), Math.max(1, nodeHeight - 1));
                continue;
            }
            context.fillStyle = color;
            context.globalAlpha = 0.8;
            context.fillRect(pos.x, pos.y, nodeWidth, nodeHeight);
            context.globalAlpha = 1;
        }

        context.font = "500 9px Inter, system-ui, sans-serif";
        context.textBaseline = "middle";
        const drawNodeLabel = (node: CanvasNodeData) => {
            const pos = toMinimap(node.position.x, node.position.y);
            const label = node.title?.trim() || getNodeLabel(node.type);
            const labelWidth = Math.min(120, Math.ceil(context.measureText(label).width) + 8);
            const labelHeight = 14;
            const labelX = Math.max(0, Math.min(width - labelWidth, pos.x));
            const labelY = Math.max(0, Math.min(height - labelHeight, pos.y - labelHeight));
            context.fillStyle = theme.toolbar.panel;
            context.fillRect(labelX, labelY, labelWidth, labelHeight);
            context.strokeStyle = theme.toolbar.border;
            context.lineWidth = 1;
            context.strokeRect(labelX + 0.5, labelY + 0.5, Math.max(0, labelWidth - 1), Math.max(0, labelHeight - 1));
            context.fillStyle = theme.node.text;
            context.save();
            context.beginPath();
            context.rect(labelX + 3, labelY, Math.max(0, labelWidth - 6), labelHeight);
            context.clip();
            context.fillText(label, labelX + 4, labelY + labelHeight / 2 + 0.5);
            context.restore();
        };
        const previewNodes = displayNodes.filter((node) => node.type === CanvasNodeType.Image && getImagePreviewSource(node));
        const previewImages = previewNodes.length <= MINIMAP_IMAGE_PREVIEW_LIMIT
            ? previewNodes.map((node) => {
                const image = new Image();
                image.decoding = "async";
                image.onload = () => {
                    const pos = toMinimap(node.position.x, node.position.y);
                    context.save();
                    context.beginPath();
                    context.rect(pos.x, pos.y, Math.max(node.width * scale, 2), Math.max(node.height * scale, 2));
                    context.clip();
                    context.drawImage(image, pos.x, pos.y, Math.max(node.width * scale, 2), Math.max(node.height * scale, 2));
                    context.restore();
                    if (displayNodes.length <= MINIMAP_LABEL_LIMIT) drawNodeLabel(node);
                };
                image.src = getImagePreviewSource(node);
                return image;
            })
            : [];
        const cancelPreviews = () => {
            for (const image of previewImages) image.onload = null;
        };
        if (displayNodes.length > MINIMAP_LABEL_LIMIT) return cancelPreviews;
        for (const node of displayNodes) drawNodeLabel(node);
        return cancelPreviews;
    }, [displayNodes, height, offset.x, offset.y, scale, theme, toMinimap, width]);

    const updateViewportFromEvent = (event: React.PointerEvent) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;

        const world = toWorld(event.clientX - rect.left, event.clientY - rect.top);
        const scale = liveViewportRef.current.k;
        const next = {
            x: viewportSize.width / 2 - world.x * scale,
            y: viewportSize.height / 2 - world.y * scale,
            k: scale,
        };
        liveViewportRef.current = next;
        onViewportPreviewChange?.(next);
    };

    return (
        <div
            data-canvas-minimap
            role="dialog"
            aria-label="画布小地图"
            className="absolute bottom-[calc(var(--canvas-inset-y)+var(--space-16)+var(--space-10))] left-6 z-[var(--z-panel)] overflow-hidden rounded-[var(--panel-radius)] border shadow-2xl backdrop-blur-sm lg:bottom-[calc(var(--canvas-inset-y)+var(--space-12))]"
            style={{ width, height, background: theme.toolbar.panel, borderColor: theme.toolbar.border }}
        >
            <div
                ref={containerRef}
                className="relative h-full w-full cursor-crosshair"
                onPointerDown={(event) => {
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setIsDragging(true);
                    updateViewportFromEvent(event);
                }}
                onPointerMove={(event) => {
                    if (isDragging) updateViewportFromEvent(event);
                }}
                onPointerUp={() => {
                    setIsDragging(false);
                    onViewportChange(liveViewportRef.current);
                }}
                onPointerCancel={() => {
                    setIsDragging(false);
                    onViewportChange(liveViewportRef.current);
                }}
            >
                <canvas
                    ref={canvasRef}
                    role="img"
                    aria-label={`画布小地图，共 ${displayNodes.length} 个节点`}
                    className="pointer-events-none absolute inset-0 size-full"
                    style={{ width, height }}
                />
                <div ref={viewportRectRef} className="pointer-events-none absolute rounded-[var(--r-xs)]" style={{ left: viewportRect.x, top: viewportRect.y, width: viewportRect.w, height: viewportRect.h, background: `${theme.node.activeStroke}12`, boxShadow: `inset 0 0 0 1px ${theme.node.activeStroke}66` }} />
            </div>
        </div>
    );
}

function getImagePreviewSource(node: CanvasNodeData) {
    if (node.type !== CanvasNodeType.Image) return "";
    const content = node.metadata?.content || "";
    return node.metadata?.previewContent || (node.metadata?.importSource?.provider === "libtv" ? buildLibTVImagePreviewUrl(content) : content);
}

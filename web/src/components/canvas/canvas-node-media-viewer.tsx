import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { App } from "antd";
import { Columns2, Copy, Download, GripVertical, History, Info, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { createPortal } from "react-dom";

import { VideoPlayer } from "@/components/video-player";
import { useCopyText } from "@/hooks/use-copy-text";
import { buildCanvasMediaDownloadFileName, mediaFileExtension } from "@/lib/canvas/canvas-media-download";
import { isActiveImageHistoryItem, resolveCanvasNodeImageHistory, sameHistoryIdentity } from "@/lib/canvas/canvas-image-history";
import { canBackfillNodeHistoryFromTasks, discoverNodeImageHistoryFromTasks, filterPersistableDiscoveredHistoryItems } from "@/lib/canvas/canvas-image-history-tasks";
import { extractOwnedResourceId } from "@/lib/canvas/canvas-resource-id";
import { canvasThemes } from "@/lib/canvas-theme";
import { formatBytes, formatDuration } from "@/lib/image-utils";
import { getResource } from "@/services/api/resources";
import { listGenerationTasks } from "@/services/api/task-center";
import { downloadOwnedOrBrowserMedia } from "@/services/desktop-media-save";
import { resolveImageUrl } from "@/services/image-storage";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { modelDisplayName, useEffectiveConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasImageHistoryItem, type CanvasNodeData } from "@/types/canvas";

export type CanvasMediaViewerFact = { label: string; value: string };
export type CanvasMediaSupplementedMetrics = {
    width?: number;
    height?: number;
    bytes?: number;
    mimeType?: string;
    authoritative?: boolean;
};
type CanvasMediaVersion = {
    id: string;
    label: string;
    source: string;
    prompt?: string;
    model?: string;
    size?: string;
    quality?: string;
    naturalWidth?: number;
    naturalHeight?: number;
    bytes?: number;
    mimeType?: string;
    createdAt?: string;
};

export function canvasNodeMediaHistoryEntries(node: CanvasNodeData) {
    const seen = new Set<string>();
    const content = node.metadata?.content || "";
    const storageKey = node.metadata?.storageKey || "";
    return (node.metadata?.imageHistory || []).filter((entry) => {
        const identity = entry.storageKey || entry.content || entry.id;
        if (!identity || (entry.storageKey && entry.storageKey === storageKey) || (!entry.storageKey && entry.content === content) || seen.has(identity)) return false;
        seen.add(identity);
        return true;
    });
}

export function canvasNodeMediaViewerFacts(node: CanvasNodeData, supplemented?: CanvasMediaSupplementedMetrics): CanvasMediaViewerFact[] {
    const metadata = node.metadata;
    if (!metadata) return [];
    const facts: CanvasMediaViewerFact[] = [];
    const add = (label: string, value: string | number | undefined) => {
        if (value === undefined || value === "") return;
        facts.push({ label, value: String(value) });
    };
    if (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video) add("类型", node.type === CanvasNodeType.Image ? "图片" : "视频");
    const width = supplemented?.width || metadata.naturalWidth;
    const height = supplemented?.height || metadata.naturalHeight;
    if (width && height) add("像素尺寸", `${width} × ${height} px`);
    add("比例", metadata.size);
    add("质量 / 分辨率", metadata.vquality || metadata.quality);
    if (metadata.durationMs) add("视频时长", formatDuration(metadata.durationMs));
    if (supplemented?.bytes || metadata.bytes) add("文件大小", formatBytes(supplemented?.bytes || metadata.bytes || 0));
    add("格式", supplemented?.mimeType || metadata.mimeType);
    return facts;
}

export function CanvasNodeMediaViewer({
    node,
    source,
    projectId = "",
    onClose,
    onOpenNodeInfo,
    onCompareVersions,
}: {
    node: CanvasNodeData;
    source: string;
    projectId?: string;
    onClose: () => void;
    onOpenNodeInfo?: (nodeId: string) => void;
    onCompareVersions?: () => void;
}) {
    const { message } = App.useApp();
    const theme = canvasThemes[useActiveTheme()];
    const config = useEffectiveConfig();
    const copyText = useCopyText();
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [downloading, setDownloading] = useState(false);
    const [activeVersionId, setActiveVersionId] = useState("current");
    const [compareVersions, setCompareVersions] = useState(false);
    const [comparePosition, setComparePosition] = useState(50);
    const [historySources, setHistorySources] = useState<Record<string, string>>({});
    const [readyResourceIds, setReadyResourceIds] = useState<Set<string>>(() => new Set());
    const [missingResourceIds, setMissingResourceIds] = useState<Set<string>>(() => new Set());
    const [metricsById, setMetricsById] = useState<Record<string, CanvasMediaSupplementedMetrics>>({});
    const probedDiscoveredResourceIdsRef = useRef<Set<string>>(new Set());
    const probedMetricEntryIdsRef = useRef<Set<string>>(new Set());
    const dialogRef = useRef<HTMLDivElement>(null);
    const compareStageRef = useRef<HTMLDivElement>(null);
    const isVideo = node.type === CanvasNodeType.Video;
    const canDiscoverHistory = !isVideo && canBackfillNodeHistoryFromTasks(node);
    const tasksQuery = useQuery({
        queryKey: ["canvas-generation-history", projectId],
        queryFn: ({ signal }) => listGenerationTasks(100, { projectId, activeOnly: false }, undefined, signal),
        enabled: Boolean(projectId.trim()) && canDiscoverHistory,
        staleTime: 20_000,
    });
    const rawDiscoveredItems = useMemo<CanvasImageHistoryItem[]>(
        () => (canDiscoverHistory ? discoverNodeImageHistoryFromTasks(node, tasksQuery.data) : []),
        [canDiscoverHistory, node, tasksQuery.data],
    );
    const discoveredItems = useMemo(
        () => filterPersistableDiscoveredHistoryItems(rawDiscoveredItems, readyResourceIds).filter((entry) => {
            const resourceId = extractOwnedResourceId(entry.storageKey, entry.content);
            return !resourceId || !missingResourceIds.has(resourceId);
        }),
        [missingResourceIds, rawDiscoveredItems, readyResourceIds],
    );
    const historyEntries = useMemo(() => {
        if (!canDiscoverHistory) return canvasNodeMediaHistoryEntries(node);
        const resolved = resolveCanvasNodeImageHistory(node, discoveredItems).filter((entry) => !isActiveImageHistoryItem(node, entry));
        const merged = [...resolved];
        for (const legacy of canvasNodeMediaHistoryEntries(node)) {
            if (!merged.some((entry) => sameHistoryIdentity(entry, legacy))) merged.push(legacy);
        }
        if (merged.length <= 1) return merged;
        return merged.sort((left, right) => {
            const leftTime = left.createdAt ? Date.parse(left.createdAt) : Number.NaN;
            const rightTime = right.createdAt ? Date.parse(right.createdAt) : Number.NaN;
            return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime ? leftTime - rightTime : 0;
        });
    }, [canDiscoverHistory, discoveredItems, node]);
    const currentHistoryItem = useMemo(
        () => (canDiscoverHistory ? resolveCanvasNodeImageHistory(node, discoveredItems).find((entry) => isActiveImageHistoryItem(node, entry)) : undefined),
        [canDiscoverHistory, discoveredItems, node],
    );
    const currentMetrics = currentHistoryItem ? metricsById[currentHistoryItem.id] : undefined;
    const versions = useMemo<CanvasMediaVersion[]>(() => [
        {
            id: "current",
            label: "当前",
            source,
            prompt: node.metadata?.prompt,
            model: node.metadata?.model,
            size: node.metadata?.size,
            quality: node.metadata?.vquality || node.metadata?.quality,
            naturalWidth: currentMetrics?.width || node.metadata?.naturalWidth,
            naturalHeight: currentMetrics?.height || node.metadata?.naturalHeight,
            bytes: currentMetrics?.bytes || node.metadata?.bytes,
            mimeType: currentMetrics?.mimeType || node.metadata?.mimeType,
            createdAt: node.metadata?.taskCompletedAt || node.metadata?.taskCreatedAt,
        },
        ...historyEntries.map((entry, index) => {
            const metrics = metricsById[entry.id];
            return {
                id: entry.id,
                label: `版本 ${historyEntries.length - index}`,
                source: historySources[entry.id] || "",
                prompt: entry.prompt,
                model: entry.model,
                size: entry.size,
                quality: entry.quality,
                naturalWidth: metrics?.width || entry.naturalWidth,
                naturalHeight: metrics?.height || entry.naturalHeight,
                bytes: metrics?.bytes || entry.bytes,
                mimeType: metrics?.mimeType || entry.mimeType || node.metadata?.mimeType,
                createdAt: entry.createdAt,
            };
        }),
    ], [currentMetrics, historyEntries, historySources, metricsById, node.metadata, source]);
    const activeVersion = versions.find((item) => item.id === activeVersionId) || versions[0];
    const compareVersion = versions.find((item) => item.id !== activeVersion.id && item.source);
    const prompt = activeVersion.prompt?.trim() || "";
    const facts = activeVersion.id === "current"
        ? canvasNodeMediaViewerFacts(node, currentMetrics)
        : [
              { label: "类型", value: "图片" },
              ...(activeVersion.naturalWidth && activeVersion.naturalHeight ? [{ label: "像素尺寸", value: `${activeVersion.naturalWidth} × ${activeVersion.naturalHeight} px` }] : []),
              ...(activeVersion.size ? [{ label: "比例", value: activeVersion.size }] : []),
              ...(activeVersion.quality ? [{ label: "质量 / 分辨率", value: activeVersion.quality }] : []),
              ...(activeVersion.bytes ? [{ label: "文件大小", value: formatBytes(activeVersion.bytes) }] : []),
              ...(activeVersion.mimeType ? [{ label: "格式", value: activeVersion.mimeType }] : []),
          ];
    const model = activeVersion.model ? modelDisplayName(config, activeVersion.model) : "";

    useEffect(() => {
        const previous = document.activeElement;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            onClose();
        };
        dialogRef.current?.focus({ preventScroll: true });
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
        };
    }, [onClose]);

    useEffect(() => {
        setActiveVersionId("current");
        setCompareVersions(false);
        setReadyResourceIds(new Set());
        setMissingResourceIds(new Set());
        setMetricsById({});
        probedDiscoveredResourceIdsRef.current.clear();
        probedMetricEntryIdsRef.current.clear();
    }, [node.id, projectId]);

    useEffect(() => {
        if (!canDiscoverHistory || !rawDiscoveredItems.length) return;
        const controller = new AbortController();
        let cancelled = false;
        const inFlightIds = new Set<string>();
        for (const entry of rawDiscoveredItems) {
            const resourceId = extractOwnedResourceId(entry.storageKey, entry.content);
            if (!resourceId || probedDiscoveredResourceIdsRef.current.has(resourceId)) continue;
            probedDiscoveredResourceIdsRef.current.add(resourceId);
            inFlightIds.add(resourceId);
            void getResource(resourceId, { signal: controller.signal })
                .then((resource) => {
                    inFlightIds.delete(resourceId);
                    if (cancelled) return;
                    if (resource && (!resource.status || resource.status === "ready")) {
                        setReadyResourceIds((previous) => (previous.has(resourceId) ? previous : new Set(previous).add(resourceId)));
                        setMetricsById((previous) => ({
                            ...previous,
                            [entry.id]: {
                                width: resource.width || previous[entry.id]?.width,
                                height: resource.height || previous[entry.id]?.height,
                                bytes: resource.size || previous[entry.id]?.bytes,
                                mimeType: resource.mimeType || previous[entry.id]?.mimeType,
                                authoritative: Boolean((resource.width && resource.height) || previous[entry.id]?.authoritative),
                            },
                        }));
                    } else {
                        setMissingResourceIds((previous) => (previous.has(resourceId) ? previous : new Set(previous).add(resourceId)));
                    }
                })
                .catch((error) => {
                    inFlightIds.delete(resourceId);
                    if (cancelled || (error instanceof DOMException && error.name === "AbortError")) return;
                    setMissingResourceIds((previous) => (previous.has(resourceId) ? previous : new Set(previous).add(resourceId)));
                });
        }
        return () => {
            cancelled = true;
            controller.abort();
            for (const resourceId of inFlightIds) probedDiscoveredResourceIdsRef.current.delete(resourceId);
        };
    }, [canDiscoverHistory, rawDiscoveredItems]);

    useEffect(() => {
        const metricEntries = [currentHistoryItem, ...historyEntries].filter((entry): entry is CanvasImageHistoryItem => Boolean(entry));
        if (!metricEntries.length) return;
        const controller = new AbortController();
        for (const entry of metricEntries) {
            const resourceId = extractOwnedResourceId(entry.storageKey, entry.content);
            if (!resourceId || probedMetricEntryIdsRef.current.has(entry.id)) continue;
            const mayBeStalePreviewDimension = !entry.naturalWidth
                || !entry.naturalHeight
                || Math.max(entry.naturalWidth, entry.naturalHeight) === 2048;
            if (entry.bytes && !mayBeStalePreviewDimension) continue;
            probedMetricEntryIdsRef.current.add(entry.id);
            void getResource(resourceId, { signal: controller.signal })
                .then((resource) => {
                    if (!resource) return;
                    setMetricsById((previous) => {
                        const current = previous[entry.id];
                        const next: CanvasMediaSupplementedMetrics = {
                            width: resource.width || current?.width,
                            height: resource.height || current?.height,
                            bytes: resource.size || current?.bytes,
                            mimeType: resource.mimeType || current?.mimeType,
                            authoritative: Boolean((resource.width && resource.height) || current?.authoritative),
                        };
                        if (
                            current
                            && current.width === next.width
                            && current.height === next.height
                            && current.bytes === next.bytes
                            && current.mimeType === next.mimeType
                            && Boolean(current.authoritative) === Boolean(next.authoritative)
                        ) {
                            return previous;
                        }
                        return { ...previous, [entry.id]: next };
                    });
                })
                .catch((error) => {
                    if (error instanceof DOMException && error.name === "AbortError") return;
                    probedMetricEntryIdsRef.current.delete(entry.id);
                });
        }
        return () => controller.abort();
    }, [currentHistoryItem, historyEntries]);

    useEffect(() => {
        let cancelled = false;
        void Promise.all(historyEntries.map(async (entry) => {
            if (!entry.storageKey) return [entry.id, entry.content || ""] as const;
            try {
                const resolved = await resolveImageUrl(entry.storageKey, entry.content || "", { cacheMiss: true });
                return [entry.id, resolved || entry.content || ""] as const;
            } catch {
                return [entry.id, entry.content || ""] as const;
            }
        })).then((entries) => {
            if (!cancelled) setHistorySources(Object.fromEntries(entries));
        });
        return () => {
            cancelled = true;
        };
    }, [historyEntries]);

    const recordImageDimensions = (id: string, image: HTMLImageElement) => {
        if (!image.naturalWidth || !image.naturalHeight) return;
        setMetricsById((previous) => {
            const current = previous[id];
            if (current?.authoritative || (current?.width === image.naturalWidth && current?.height === image.naturalHeight)) return previous;
            return {
                ...previous,
                [id]: {
                    ...current,
                    width: image.naturalWidth,
                    height: image.naturalHeight,
                },
            };
        });
    };

    const download = async () => {
        setDownloading(true);
        try {
            const storageKey = node.metadata?.storageKey || "";
            const resourceId = storageKey.startsWith("resource:") ? storageKey.slice("resource:".length) : "";
            const extension = mediaFileExtension(node.metadata?.mimeType, source) || (isVideo ? "mp4" : "png");
            const fileName = buildCanvasMediaDownloadFileName(node.title || "画布", {
                ...node,
                metadata: { ...node.metadata, mimeType: node.metadata?.mimeType || (isVideo ? "video/mp4" : "image/png") },
            }).replace(/\.[^.]+$/, `.${extension}`);
            const result = await downloadOwnedOrBrowserMedia({ fileName, resourceId: resourceId || undefined, browserUrl: source });
            if (result === "saved") message.success("已开始下载");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "下载失败，请重试");
        } finally {
            setDownloading(false);
        }
    };

    const overlayRoot = typeof document !== "undefined" ? document.body : null;
    if (!overlayRoot || !source) return null;

    return createPortal(
        <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={`${isVideo ? "视频" : "图片"}预览：${node.title || "未命名节点"}`}
            data-testid="canvas-node-media-viewer"
            className="fixed inset-0 z-[var(--z-toast)] flex flex-col outline-none"
            style={{ background: theme.canvas.background, color: theme.node.text }}
        >
            <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4" style={{ background: theme.node.panel, borderColor: theme.toolbar.border }}>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{node.title || (isVideo ? "视频" : "图片")}</div>
                    <div className="mt-0.5 truncate text-xs" style={{ color: theme.node.muted }}>
                        {[isVideo ? "视频" : "图片", model].filter(Boolean).join(" · ")}
                    </div>
                </div>
                <button
                    type="button"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs"
                    style={{ background: theme.toolbar.itemHover }}
                    disabled={downloading}
                    onClick={() => void download()}
                >
                    <Download className="size-3.5" />
                    下载
                </button>
                {!isVideo && versions.length > 1 ? (
                    <button
                        type="button"
                        className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs"
                        style={{ background: compareVersions ? theme.toolbar.activeBg : theme.toolbar.itemHover }}
                        aria-pressed={compareVersions}
                        onClick={() => setCompareVersions((value) => !value)}
                    >
                        <Columns2 className="size-3.5" />
                        对比
                    </button>
                ) : null}
                {!isVideo && onCompareVersions && (node.metadata?.versionLabel || node.metadata?.versionOfNodeId) ? (
                    <button
                        type="button"
                        className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs"
                        style={{ background: theme.toolbar.itemHover }}
                        onClick={onCompareVersions}
                    >
                        <History className="size-3.5" />
                        版本记录
                    </button>
                ) : null}
                <button
                    type="button"
                    className="grid size-8 place-items-center rounded-md border"
                    style={{ borderColor: theme.toolbar.border, background: sidebarOpen ? theme.toolbar.activeBg : theme.toolbar.itemHover }}
                    aria-label={sidebarOpen ? "收起生成信息栏" : "展开生成信息栏"}
                    aria-pressed={sidebarOpen}
                    onClick={() => setSidebarOpen((value) => !value)}
                >
                    {sidebarOpen ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
                </button>
                <button
                    type="button"
                    className="grid size-8 place-items-center rounded-md"
                    style={{ background: theme.toolbar.itemHover }}
                    aria-label={`关闭${isVideo ? "视频" : "图片"}预览`}
                    onClick={onClose}
                >
                    <X className="size-4" />
                </button>
            </header>
            <div className="flex min-h-0 flex-1">
                <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    <div data-testid="canvas-media-stage" className={`grid min-h-0 flex-1 gap-3 overflow-hidden ${compareVersions && compareVersion ? "grid-cols-2 p-4" : "place-items-center p-4"}`}>
                        {isVideo ? (
                            <div className="grid h-full w-full min-h-0 min-w-0 place-items-center overflow-hidden">
                                <VideoPlayer
                                    src={source}
                                    mimeType={node.metadata?.mimeType}
                                    title={node.title || "视频预览"}
                                    hasAudio={typeof node.metadata?.hasAudio === "boolean" ? node.metadata.hasAudio : undefined}
                                    className="max-h-full max-w-full bg-black"
                                />
                            </div>
                        ) : compareVersions && compareVersion ? (
                            <ComparisonSlider
                                ref={compareStageRef}
                                activeVersion={activeVersion}
                                compareVersion={compareVersion}
                                position={comparePosition}
                                alt={node.title || "图片预览"}
                                theme={theme}
                                onPositionChange={setComparePosition}
                            />
                        ) : activeVersion.source ? (
                            <div className="relative h-full w-full min-h-0 min-w-0 overflow-hidden">
                                <img src={activeVersion.source} alt={node.title || "图片预览"} className="absolute inset-0 block h-full w-full object-contain" draggable={false} onLoad={(event) => recordImageDimensions(activeVersion.id, event.currentTarget)} />
                            </div>
                        ) : (
                            <span role="status" className="text-xs" style={{ color: theme.node.muted }}>正在读取历史版本…</span>
                        )}
                    </div>
                    {!isVideo && versions.length > 1 ? (
                        <div className="flex shrink-0 gap-2 overflow-x-auto border-t p-3" style={{ borderColor: theme.toolbar.border, background: theme.node.panel }}>
                            {versions.map((version) => (
                                <button
                                    key={version.id}
                                    type="button"
                                    data-version-id={version.id}
                                    className="w-28 shrink-0 overflow-hidden rounded-md border text-left"
                                    aria-pressed={activeVersion.id === version.id}
                                    style={{ borderColor: activeVersion.id === version.id ? theme.node.activeStroke : theme.toolbar.border, background: theme.toolbar.itemHover }}
                                    onClick={() => setActiveVersionId(version.id)}
                                >
                                    <span className="block h-16 overflow-hidden" style={{ background: theme.node.fill }}>
                                        {version.source ? <img src={version.source} alt="" className="size-full object-cover" draggable={false} /> : null}
                                    </span>
                                    <span className="block truncate px-2 py-1.5 text-[11px]">{version.label}</span>
                                </button>
                            ))}
                        </div>
                    ) : null}
                </main>
                {sidebarOpen ? (
                    <aside
                        aria-label="生成信息面板"
                        className="flex w-[328px] shrink-0 flex-col border-l"
                        style={{ background: theme.node.panel, borderColor: theme.toolbar.border }}
                    >
                        <div className="flex h-12 shrink-0 items-center border-b px-4 text-sm font-medium" style={{ borderColor: theme.toolbar.border }}>
                            生成信息
                        </div>
                        <div className="thin-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto p-4" data-canvas-wheel-scroll>
                            <section className="space-y-2">
                                <div className="flex items-center justify-between gap-2 text-xs" style={{ color: theme.node.muted }}>
                                    <span>完整提示词</span>
                                    {prompt ? (
                                        <button type="button" className="inline-flex items-center gap-1 rounded px-1.5 py-1" onClick={() => copyText(prompt, "提示词已复制")}>
                                            <Copy className="size-3.5" />
                                            复制
                                        </button>
                                    ) : null}
                                </div>
                                <div className="max-h-56 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-md border p-3 text-xs leading-5" style={{ borderColor: theme.toolbar.border, background: theme.timeline.trackFill, color: prompt ? theme.node.text : theme.node.muted }}>
                                    {prompt || "该媒体暂无提示词记录"}
                                </div>
                            </section>
                            <section className="space-y-2">
                                <div className="text-xs" style={{ color: theme.node.muted }}>
                                    规格明细
                                </div>
                                <dl className="divide-y" style={{ borderColor: theme.toolbar.border }}>
                                    {facts.map((fact) => (
                                        <div key={fact.label} className="flex items-start justify-between gap-3 py-2 text-xs" style={{ borderColor: theme.toolbar.border }}>
                                            <dt style={{ color: theme.node.muted }}>{fact.label}</dt>
                                            <dd className="min-w-0 break-words text-right">{fact.value}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </section>
                            {onOpenNodeInfo ? (
                                <button
                                    type="button"
                                    className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border text-xs"
                                    style={{ borderColor: theme.toolbar.border, background: theme.timeline.trackFill }}
                                    onClick={() => {
                                        onClose();
                                        onOpenNodeInfo(node.id);
                                    }}
                                >
                                    <Info className="size-3.5" />
                                    节点信息
                                </button>
                            ) : null}
                        </div>
                    </aside>
                ) : null}
            </div>
        </div>,
        overlayRoot,
    );
}

function ComparisonSlider({
    ref,
    activeVersion,
    compareVersion,
    position,
    alt,
    theme,
    onPositionChange,
}: {
    ref: RefObject<HTMLDivElement | null>;
    activeVersion: CanvasMediaVersion;
    compareVersion: CanvasMediaVersion;
    position: number;
    alt: string;
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
    onPositionChange: (position: number) => void;
}) {
    const positionFromPointer = (clientX: number) => {
        const rect = ref.current?.getBoundingClientRect();
        if (!rect?.width) return;
        onPositionChange(Math.round(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100))));
    };
    const step = (offset: number) => onPositionChange(Math.min(100, Math.max(0, position + offset)));
    return (
        <div
            ref={ref}
            data-testid="canvas-media-compare-slider"
            data-compare-position={position}
            className="relative h-full w-full min-h-0 min-w-0 touch-none select-none overflow-hidden rounded-md bg-black/20"
            onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                positionFromPointer(event.clientX);
            }}
            onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) positionFromPointer(event.clientX);
            }}
            onPointerUp={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            }}
        >
            {compareVersion.source ? <img src={compareVersion.source} alt={alt} className="absolute inset-0 block h-full w-full object-contain" draggable={false} /> : <span role="status" className="absolute inset-0 grid place-items-center text-xs">正在读取版本…</span>}
            <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}>
                {activeVersion.source ? <img src={activeVersion.source} alt={alt} className="absolute inset-0 block h-full w-full object-contain" draggable={false} /> : null}
            </div>
            <span className="pointer-events-none absolute left-3 top-3 rounded bg-black/70 px-2 py-1 text-xs text-white">A · {activeVersion.label}</span>
            <span className="pointer-events-none absolute right-3 top-3 rounded bg-black/70 px-2 py-1 text-xs text-white">B · {compareVersion.label}</span>
            <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" style={{ left: `calc(${position}% - 0.5px)` }} />
            <button
                type="button"
                role="slider"
                aria-label="版本对比滑杆"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={position}
                aria-valuetext={`${activeVersion.label} ${position}% / ${compareVersion.label}`}
                className="absolute top-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/70 bg-black/70 text-white shadow-lg outline-none backdrop-blur-md focus-visible:ring-2 focus-visible:ring-white"
                style={{ left: `${position}%`, outlineColor: theme.accent.primary }}
                onKeyDown={(event) => {
                    if (event.key === "ArrowLeft" || event.key === "ArrowDown") { event.preventDefault(); step(-2); }
                    else if (event.key === "ArrowRight" || event.key === "ArrowUp") { event.preventDefault(); step(2); }
                    else if (event.key === "Home") { event.preventDefault(); onPositionChange(0); }
                    else if (event.key === "End") { event.preventDefault(); onPositionChange(100); }
                }}
            >
                <GripVertical className="size-4" />
            </button>
        </div>
    );
}

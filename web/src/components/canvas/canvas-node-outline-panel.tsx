import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react";
import {
    ArrowLeft,
    AtSign,
    AudioLines,
    ChevronDown,
    ChevronRight,
    FileText,
    Folder,
    Image as ImageIcon,
    Layers,
    Pencil,
    Search,
    Video,
    X,
} from "lucide-react";

import { CachedResourceImage } from "@/components/cached-resource-image";
import { canvasNodeVideoPreviewUrl } from "@/lib/canvas/canvas-media-preview";
import { CANVAS_OUTLINE_NODE_DND_TYPE, encodeCanvasNodeDragPayload } from "@/lib/canvas/canvas-node-dnd";
import { buildCanvasNodeOutlineGroups, type CanvasOutlineGroup, type CanvasOutlineGroupMode, type CanvasOutlineItem } from "@/lib/canvas/canvas-node-outline";
import { ownedResourceStorageKey } from "@/services/api/resources";

import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import "./canvas-node-outline-panel.css";

type Props = {
    nodes: CanvasNodeData[];
    selectedNodeIds: Set<string>;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onLocateNode: (nodeId: string, options?: { multi?: boolean }) => void;
    onReferenceNode?: (nodeIds: string[]) => void;
    canReference?: boolean;
};

type OutlineVirtualRow =
    | { kind: "group"; group: CanvasOutlineGroup }
    | { kind: "item"; item: CanvasOutlineItem };

function OutlineThumb({ node }: { node: CanvasNodeData }) {
    const isVideo = node.type === CanvasNodeType.Video;
    const isDirectImage = node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama || node.type === CanvasNodeType.ColorGrade || node.type === CanvasNodeType.Upscale;
    const mediaSource = isVideo
        ? canvasNodeVideoPreviewUrl(node)
        : node.metadata?.drawingPreviewUrl
            || node.metadata?.characterCoverUrl
            || node.metadata?.folder?.themeCover
            || (isDirectImage ? node.metadata?.content : undefined);
    const storageKey = isVideo
        ? node.metadata?.videoPreview?.storageKey || ""
        : isDirectImage && mediaSource === node.metadata?.content
            ? ownedResourceStorageKey(node.metadata?.storageKey, mediaSource)
            : ownedResourceStorageKey(undefined, mediaSource);

    const Icon = isVideo ? Video
        : isDirectImage ? ImageIcon
            : node.type === CanvasNodeType.Audio ? AudioLines
                : node.type === CanvasNodeType.Frame || node.type === CanvasNodeType.Workflow ? Folder
                    : node.type === CanvasNodeType.Drawing ? Pencil
                        : FileText;
    const fallback = <Icon size={13} />;
    const preview = mediaSource || storageKey ? (
        <CachedResourceImage
            storageKey={storageKey || undefined}
            src={mediaSource}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            fallback={fallback}
        />
    ) : fallback;
    return (
        <span className="canvas-outline-thumb" aria-hidden="true">
            {preview}
        </span>
    );
}

export function CanvasNodeOutlinePanel({
    nodes,
    selectedNodeIds,
    open,
    onOpenChange,
    onLocateNode,
    onReferenceNode,
    canReference = false,
}: Props) {
    const [mode, setMode] = useState<CanvasOutlineGroupMode>("group");
    const [query, setQuery] = useState("");
    const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
    const listRef = useRef<HTMLDivElement>(null);

    const groups = useMemo(
        () => buildCanvasNodeOutlineGroups(nodes, { mode, query }),
        [mode, nodes, query],
    );
    const rows = useMemo<OutlineVirtualRow[]>(() => groups.flatMap((group) => {
        const collapsed = Boolean(collapsedGroups[group.id]) && !query.trim();
        return collapsed
            ? [{ kind: "group", group }]
            : [{ kind: "group", group }, ...group.items.map((item) => ({ kind: "item" as const, item }))];
    }), [collapsedGroups, groups, query]);
    const virtualizer = useVirtualizer({
        count: rows.length,
        getScrollElement: () => listRef.current,
        estimateSize: (index) => rows[index]?.kind === "group" ? 32 : 52,
        overscan: 8,
    });

    useEffect(() => {
        if (listRef.current) listRef.current.scrollTop = 0;
    }, [mode, query]);

    const toggleGroup = (groupId: string) => {
        setCollapsedGroups((current) => ({ ...current, [groupId]: !current[groupId] }));
    };

    const startNodeDrag = (event: DragEvent, nodeIds: string[]) => {
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData(CANVAS_OUTLINE_NODE_DND_TYPE, encodeCanvasNodeDragPayload(nodeIds));
    };

    const handleItemClick = (event: MouseEvent, item: CanvasOutlineItem) => {
        const multi = event.metaKey || event.ctrlKey;
        onLocateNode(item.node.id, { multi });
    };

    if (!open) {
        return (
            <button
                type="button"
                className="canvas-outline-trigger"
                data-canvas-no-zoom="true"
                aria-label="展开节点大纲"
                aria-expanded={false}
                onClick={() => onOpenChange(true)}
            >
                <Layers size={15} aria-hidden="true" />
                <span>大纲</span>
                {nodes.length > 0 ? <span className="canvas-outline-trigger-count">{nodes.length}</span> : null}
            </button>
        );
    }

    return (
        <aside
            className="canvas-outline-panel"
            aria-label="画布节点大纲"
            data-canvas-no-zoom="true"
            data-canvas-wheel-scroll="true"
            onWheel={(event) => event.stopPropagation()}
        >
            <div className="canvas-outline-head">
                <span className="canvas-outline-title">
                    <Layers size={14} aria-hidden="true" />
                    <span>节点大纲</span>
                    <span className="canvas-outline-trigger-count">{nodes.length}</span>
                </span>
                <div className="canvas-outline-head-actions">
                    <button
                        type="button"
                        className="canvas-outline-mode-btn"
                        aria-pressed={mode === "group"}
                        onClick={() => setMode("group")}
                    >
                        分组
                    </button>
                    <button
                        type="button"
                        className="canvas-outline-mode-btn"
                        aria-pressed={mode === "type"}
                        onClick={() => setMode("type")}
                    >
                        类型
                    </button>
                    <button
                        type="button"
                        className="canvas-outline-close-btn"
                        aria-label="收起节点大纲"
                        onClick={() => onOpenChange(false)}
                    >
                        <ArrowLeft size={14} aria-hidden="true" />
                    </button>
                </div>
            </div>

            <div className="canvas-outline-search">
                <label className="canvas-outline-search-field">
                    <Search size={13} aria-hidden="true" />
                    <input
                        type="text"
                        className="canvas-outline-search-input"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="筛选节点名称或分镜…"
                        aria-label="筛选节点"
                    />
                    {query ? (
                        <button
                            type="button"
                            className="canvas-outline-close-btn"
                            aria-label="清空筛选"
                            onClick={() => setQuery("")}
                        >
                            <X size={12} aria-hidden="true" />
                        </button>
                    ) : null}
                </label>
            </div>

            <div ref={listRef} className="canvas-outline-list thin-scrollbar">
                {!groups.length ? (
                    <div className="canvas-outline-empty">
                        {query.trim() ? "没有匹配的画布节点" : "画布还没有节点"}
                    </div>
                ) : (
                    <div style={{ flexShrink: 0, height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
                        {virtualizer.getVirtualItems().map((virtualRow) => {
                            const row = rows[virtualRow.index];
                            if (!row) return null;
                            if (row.kind === "group") {
                                const group = row.group;
                                const collapsed = Boolean(collapsedGroups[group.id]) && !query.trim();
                                return (
                                    <section
                                        key={`group:${group.id}`}
                                        aria-label={group.label}
                                        style={{ position: "absolute", left: 0, top: 0, width: "100%", transform: `translateY(${virtualRow.start}px)` }}
                                    >
                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                className="canvas-outline-group-head"
                                                aria-expanded={!collapsed}
                                                onClick={() => toggleGroup(group.id)}
                                            >
                                                {collapsed ? <ChevronRight size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                                                <span className="canvas-outline-group-label" title={group.label}>{group.label}</span>
                                                <span className="canvas-outline-group-count">{group.totalCount}</span>
                                            </button>
                                            {group.frameNode ? (
                                                <button
                                                    type="button"
                                                    className="canvas-outline-close-btn"
                                                    aria-label={`定位分组 ${group.label}`}
                                                    title="定位到画框"
                                                    onClick={() => onLocateNode(group.frameNode!.id)}
                                                >
                                                    <Folder size={12} aria-hidden="true" />
                                                </button>
                                            ) : null}
                                        </div>
                                    </section>
                                );
                            }
                            const item = row.item;
                            const selected = selectedNodeIds.has(item.node.id);
                            const batchLabel = item.batchChildren.length ? `${item.batchChildren.length + 1} 版` : "";
                            const subLabel = item.subtitle && batchLabel ? `${item.subtitle} · ${batchLabel}` : item.subtitle || batchLabel;
                            return (
                                <div
                                    key={`node:${item.node.id}`}
                                    className="canvas-outline-row"
                                    data-depth={item.depth}
                                    data-selected={selected ? "true" : undefined}
                                    data-outline-node-id={item.node.id}
                                    draggable={canReference}
                                    onDragStart={(event) => startNodeDrag(event, [item.node.id])}
                                    style={{ position: "absolute", left: 0, top: 0, width: "100%", transform: `translateY(${virtualRow.start}px)` }}
                                >
                                    <button
                                        type="button"
                                        className="canvas-outline-row-main"
                                        onClick={(event) => handleItemClick(event, item)}
                                        title={canReference ? `${item.title}（可拖拽到助手对话）` : item.title}
                                    >
                                        <OutlineThumb node={item.node} />
                                        <span className="canvas-outline-row-copy">
                                            <span className="canvas-outline-row-title">{item.title}</span>
                                            {subLabel ? <span className="canvas-outline-row-sub">{subLabel}</span> : null}
                                        </span>
                                    </button>
                                    {canReference && onReferenceNode ? (
                                        <button
                                            type="button"
                                            className="canvas-outline-row-ref"
                                            aria-label={`引用 ${item.title} 到助手`}
                                            title="引用到助手对话"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                onReferenceNode([item.node.id]);
                                            }}
                                        >
                                            <AtSign size={13} aria-hidden="true" />
                                        </button>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </aside>
    );
}

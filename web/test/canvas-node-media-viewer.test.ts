import { expect, test } from "bun:test";

import { canvasNodeMediaHistoryEntries, canvasNodeMediaViewerFacts } from "@/components/canvas/canvas-node-media-viewer";
import { discoverNodeImageHistoryFromTasks, filterPersistableDiscoveredHistoryItems } from "@/lib/canvas/canvas-image-history-tasks";
import type { GenerationTask } from "@/services/api/task-center";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function mediaNode(overrides: Partial<CanvasNodeData["metadata"]> = {}): CanvasNodeData {
    return {
        id: "media",
        type: CanvasNodeType.Video,
        title: "验收视频",
        width: 320,
        height: 180,
        position: { x: 0, y: 0 },
        metadata: {
            prompt: "雨夜街头",
            model: "video-a",
            naturalWidth: 1280,
            naturalHeight: 720,
            size: "16:9",
            vquality: "1080p",
            durationMs: 12_000,
            bytes: 2048,
            mimeType: "video/mp4",
            ...overrides,
        },
    };
}

test("unified media facts describe image and video nodes consistently", () => {
    expect(canvasNodeMediaViewerFacts(mediaNode())).toEqual([
        { label: "类型", value: "视频" },
        { label: "像素尺寸", value: "1280 × 720 px" },
        { label: "比例", value: "16:9" },
        { label: "质量 / 分辨率", value: "1080p" },
        { label: "视频时长", value: "12秒" },
        { label: "文件大小", value: "2.0 KB" },
        { label: "格式", value: "video/mp4" },
    ]);
});

test("unified media facts omit unknown values instead of inventing metadata", () => {
    const node = mediaNode();
    node.type = CanvasNodeType.Image;
    node.metadata = { prompt: "图片", mimeType: "image/png" };
    expect(canvasNodeMediaViewerFacts(node)).toEqual([
        { label: "类型", value: "图片" },
        { label: "格式", value: "image/png" },
    ]);
});

test("image history removes the live version and duplicate entries from the filmstrip", () => {
    const node = mediaNode({
        content: "data:image/png;base64,current",
        storageKey: "resource:current",
        imageHistory: [
            { id: "current-copy", content: "data:image/png;base64,current" },
            { id: "old", content: "data:image/png;base64,old" },
            { id: "old-copy", content: "data:image/png;base64,old" },
            { id: "old-storage", storageKey: "resource:old" },
        ],
    });
    node.type = CanvasNodeType.Image;
    expect(canvasNodeMediaHistoryEntries(node).map((entry) => entry.id)).toEqual(["old", "old-storage"]);
});

test("task history discovery uses resource-backed task outputs without resultJson", () => {
    const node: CanvasNodeData = {
        id: "viewer-node",
        type: CanvasNodeType.Image,
        title: "生成图片",
        width: 320,
        height: 180,
        position: { x: 0, y: 0 },
        metadata: {
            taskId: "current-task",
            prompt: "当前图片",
            resultOrigin: "generated",
        },
    };
    const task: GenerationTask = {
        id: "discovered-task",
        projectId: "viewer-project",
        type: "canvas_image",
        status: "succeeded",
        prompt: "任务历史提示词",
        model: "image-model",
        attempts: 1,
        clientContext: { nodeId: "viewer-node" },
        inputJson: JSON.stringify({ mode: "image", config: { size: "9:16", quality: "2K" } }),
        outputs: [{ outputIndex: 0, mediaType: "image", resourceId: "viewer-resource" }],
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:01.000Z",
        completedAt: "2026-12-10T00:00:01.000Z",
    };

    const items = discoverNodeImageHistoryFromTasks(node, [task]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
        id: "discovered-task:0",
        taskId: "discovered-task",
        storageKey: "resource:viewer-resource",
        model: "image-model",
        size: "9:16",
        quality: "2K",
        prompt: "任务历史提示词",
    });
    expect(filterPersistableDiscoveredHistoryItems(items, new Set())).toEqual([]);
    expect(filterPersistableDiscoveredHistoryItems(items, new Set(["viewer-resource"]))).toHaveLength(1);
});

test("task history discovery only includes matching node images after the reset point", () => {
    const node: CanvasNodeData = {
        id: "viewer-node",
        type: CanvasNodeType.Image,
        title: "生成图片",
        width: 320,
        height: 180,
        position: { x: 0, y: 0 },
        metadata: {
            taskId: "current-task",
            resultOrigin: "generated",
            imageHistoryResetAt: "2026-12-10T12:00:00.000Z",
        },
    };
    const base = {
        projectId: "viewer-project",
        type: "canvas_image",
        status: "succeeded" as const,
        prompt: "历史",
        attempts: 1,
        outputs: [{ outputIndex: 0, mediaType: "image" as const, resourceId: "viewer-resource" }],
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:01.000Z",
    };
    const tasks: GenerationTask[] = [
        { ...base, id: "old-task", clientContext: { nodeId: "viewer-node" }, completedAt: "2026-12-10T11:59:59.000Z" },
        { ...base, id: "other-node-task", clientContext: { nodeId: "other-node" }, completedAt: "2026-12-10T12:30:00.000Z" },
        { ...base, id: "valid-task", clientContext: { nodeId: "viewer-node" }, completedAt: "2026-12-10T12:30:00.000Z" },
    ];

    expect(discoverNodeImageHistoryFromTasks(node, tasks).map((item) => item.id)).toEqual(["valid-task:0"]);
});

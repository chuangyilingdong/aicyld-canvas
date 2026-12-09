import { describe, expect, test } from "bun:test";

import { buildImageToolbarTools } from "@/components/canvas/canvas-image-toolbar-tools";
import { resolveVideoToolbarSections } from "@/components/canvas/canvas-video-toolbar-tools";
import { resolveNodeToolbarPlacement, resolveToolbarTools, type ToolContext, type ToolbarHandlers } from "@/lib/canvas/tool-registry";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function createNodeContext(node: CanvasNodeData): ToolContext {
    return {
        selectedCount: 0,
        selectedNodeTypes: new Set(),
        selectedVideoCount: 0,
        canvasTool: "move",
        workspaceMode: "professional",
        isProjectLinked: false,
        canUndo: false,
        canRedo: false,
        node,
        nodeMetadata: node.metadata,
        extractingVideoFrames: false,
        extractingAudio: false,
        trimmingVideo: false,
        mergingVideos: false,
        addPanelOpen: false,
        appearancePanelOpen: false,
        settingsPanelOpen: false,
        handlers: {} as ToolbarHandlers,
    };
}

describe("canvas node toolbar model", () => {
    test("hover history action depends on the displayed failure category", () => {
        const node: CanvasNodeData = { id: "history", type: CanvasNodeType.Image, title: "图片", position: { x: 0, y: 0 }, metadata: {
            status: "error", errorDetails: "opaque", taskOutcome: { phase: "failed", regenerate: "allowed", reason: "result_target_unavailable" },
        } };
        const ctx = createNodeContext(node);
        const retry = resolveToolbarTools("node-hover", ctx, null).find((tool) => tool.id === "retry");
        const label = retry?.label;
        expect(typeof label === "function" ? label(ctx) : label).toBe("重新生成");
        node.metadata = { ...node.metadata, generationErrorCode: "result_target_unavailable" };
        ctx.nodeMetadata = node.metadata;
        const saved = resolveToolbarTools("node-hover", ctx, null).find((tool) => tool.id === "retry");
        const savedLabel = saved?.label;
        expect(typeof savedLabel === "function" ? savedLabel(ctx) : savedLabel).toBe("从生成历史取回原结果");
    });

    test("opens the same subtitles action for uploaded audio and video", () => {
        for (const type of [CanvasNodeType.Audio, CanvasNodeType.Video]) {
            const node: CanvasNodeData = { id: "media", type, title: "素材", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { storageKey: "resource:media-fixture" } };
            const ctx = createNodeContext(node);
            const received: CanvasNodeData[] = [];
            ctx.handlers = { onNodeSubtitles: target => received.push(target) } as ToolbarHandlers;
            const action = resolveToolbarTools("node-hover", ctx, null).find(tool => tool.id === "subtitles");
            expect(action).toBeDefined();
            action?.run(ctx);
            expect(received).toEqual([node]);
        }
    });
    test("preserves empty, simple and busy video states", () => {
        const ctx = createNodeContext({ id: "video", type: CanvasNodeType.Video, title: "视频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: {} });
        const emptyTools = resolveToolbarTools("node-hover", ctx, null);
        expect(emptyTools.some((tool) => tool.id === "extractAudio")).toBe(false);
        expect(emptyTools.some((tool) => tool.id === "uploadVideo")).toBe(false);
        ctx.nodeMetadata = { content: "video.mp4" };
        const uploadedTools = resolveToolbarTools("node-hover", ctx, null);
        expect(resolveNodeToolbarPlacement(uploadedTools.find((tool) => tool.id === "uploadVideo")!, ctx).group).toBe("more");
        ctx.extractingAudio = true;
        const audio = resolveToolbarTools("node-hover", ctx, null).find((tool) => tool.id === "extractAudio")!;
        expect(audio.disabled?.(ctx)).toBe(true);
        ctx.workspaceMode = "simple";
        expect(resolveToolbarTools("node-hover", ctx, null).some((tool) => tool.id === "extractAudio")).toBe(false);
    });

    test("image menu actions remain lazy and keep the original node", () => {
        const node: CanvasNodeData = { id: "image", type: CanvasNodeType.Image, title: "图片", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "image.png", freeResize: true } };
        const received: CanvasNodeData[] = [];
        const tools = buildImageToolbarTools(node, { onCrop: (target: CanvasNodeData) => received.push(target) } as never);
        expect(received).toEqual([]);
        tools.find((tool) => tool.id === "crop")!.onClick();
        expect(received).toEqual([node]);
        expect(tools.find((tool) => tool.id === "resize")?.active).toBe(false);
    });

    test("keeps video primary actions compact and moves secondary processing into a menu", () => {
        const ctx = createNodeContext({ id: "video", type: CanvasNodeType.Video, title: "视频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "video.mp4" } });
        const tools = resolveToolbarTools("node-hover", ctx, null);
        const groups = new Map(tools.map((tool) => [tool.id, resolveNodeToolbarPlacement(tool, ctx).group]));

        expect([...groups].filter(([, group]) => group === "primary").map(([id]) => id)).toEqual(["trimRegenerate", "subtitles"]);
        expect([...groups].filter(([, group]) => group === "process").map(([id]) => id)).toEqual(["extractFrames", "extractAudio"]);
        expect(groups.get("download")).toBe("utility");
        expect(groups.get("timeline")).toBe("workspace");
        expect(groups.get("uploadVideo")).toBe("more");
        expect(groups.get("delete")).toBe("more");
        expect(groups.get("node-lock")).toBe("more");
    });

    test("mirrors BeefTV's wide and compact video toolbar sections", () => {
        const presets: string[] = [];
        const calls: string[] = [];
        const ids = ["trimRegenerate", "cropVideo", "extractAudio", "subtitleErase", "subtitles", "timeline", "extractFrames", "uploadVideo", "video-aspect-ratio", "node-lock", "info"];
        const registryToolbarTools = ids.map((id, index) => ({
            id,
            label: id,
            icon: null,
            group: "process" as const,
            order: index,
            onClick: () => calls.push(id),
        }));
        const wide = resolveVideoToolbarSections({ containerWidth: 1080, registryToolbarTools, onExtractVideoFrames: (preset) => presets.push(preset) });
        expect(wide.videoCompact).toBe(false);
        expect(wide.inlineKeyframeTools.map((tool) => tool.id)).toEqual(["keyframe-current", "keyframe-first", "keyframe-last"]);
        expect(wide.videoProcessingTools.map((tool) => tool.id)).toEqual(["trimRegenerate", "cropVideo", "extractAudio", "subtitleErase"]);
        expect(wide.videoPostProductionTools.map((tool) => tool.id)).toEqual(["subtitles", "timeline"]);
        expect(wide.videoSettingsTools.map((tool) => tool.id)).toEqual(["uploadVideo", "video-aspect-ratio", "node-lock", "info"]);

        const compact = resolveVideoToolbarSections({ containerWidth: 580, registryToolbarTools, onExtractVideoFrames: (preset) => presets.push(preset) });
        expect(compact.videoCompact).toBe(true);
        expect(compact.inlineKeyframeTools).toEqual([]);
        expect(compact.videoProcessingTools.slice(0, 3).map((tool) => tool.id)).toEqual(["keyframe-current", "keyframe-first", "keyframe-last"]);
        expect(compact.videoProcessingTools.some((tool) => tool.id === "subtitles" || tool.id === "timeline")).toBe(false);
        compact.videoProcessingTools.find((tool) => tool.id === "keyframe-last")?.onClick();
        expect(presets).toEqual(["last"]);
        expect(calls).toEqual([]);
    });

    test("does not expose the desktop-only depth capture action on web", () => {
        const node: CanvasNodeData = { id: "video", type: CanvasNodeType.Video, title: "视频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "video.mp4" } };
        const ctx = createNodeContext(node);

        expect(resolveToolbarTools("node-hover", ctx, null).some((item) => item.id === "depthCapture")).toBe(false);
    });

    test("offers subtitle erase inside video processing menu and dispatches the source video node", () => {
        const node: CanvasNodeData = { id: "video", type: CanvasNodeType.Video, title: "原片", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "video.mp4" } };
        const received: CanvasNodeData[] = [];
        const ctx = createNodeContext(node);
        ctx.handlers = { onNodeSubtitleErase: (target) => received.push(target) } as ToolbarHandlers;

        const tool = resolveToolbarTools("node-hover", ctx, null).find((item) => item.id === "subtitleErase");

        expect(tool).toBeDefined();
        expect(tool?.displayLabel).toBe("视频去字幕");
        expect(resolveNodeToolbarPlacement(tool!, ctx).group).toBe("more");
        expect(tool?.nodeToolbar?.section).toBe("视频处理");
        tool?.run(ctx);
        expect(received).toEqual([node]);
    });

    test("offers automatic shot splitting and blocks concurrent video processing", () => {
        const node: CanvasNodeData = { id: "video", type: CanvasNodeType.Video, title: "原片", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "video.mp4" } };
        const received: CanvasNodeData[] = [];
        const ctx = createNodeContext(node);
        ctx.handlers = { onNodeSplitVideoShots: (target) => received.push(target) } as ToolbarHandlers;

        const tool = resolveToolbarTools("node-hover", ctx, null).find((item) => item.id === "splitVideoShots");
        expect(tool).toBeDefined();
        expect(resolveNodeToolbarPlacement(tool!, ctx)).toMatchObject({ group: "more", order: 25 });
        expect(tool?.nodeToolbar?.section).toBe("提取素材");
        tool?.run(ctx);
        expect(received).toEqual([node]);

        ctx.splittingVideoShots = true;
        expect(tool?.disabled?.(ctx)).toBe(true);
        ctx.workspaceMode = "simple";
        expect(resolveToolbarTools("node-hover", ctx, null).some((item) => item.id === "splitVideoShots")).toBe(false);
    });

    test("subtitle erase task predicate and unknown-submission recovery stay operation-scoped and query-only", async () => {
        const {
            canRecoverManagedToolNode,
            isVideoSubtitleEraseNode,
            isVideoSubtitleEraseTask,
            unknownSubmissionMetadata,
        } = await import("../src/lib/canvas/canvas-ai-upscale-task");
        expect(isVideoSubtitleEraseTask({ operation: "media.video.subtitle_erase" })).toBe(true);
        expect(isVideoSubtitleEraseTask({ operation: "media.upscale.video" })).toBe(false);
        expect(isVideoSubtitleEraseTask({ operation: undefined })).toBe(false);

        const unknownMeta = unknownSubmissionMetadata("Network Error");
        expect(unknownMeta.taskOutcome).toBeUndefined();
        const unknownNode: CanvasNodeData = {
            id: "erase-out",
            type: CanvasNodeType.Video,
            title: "原片 · 去字幕",
            position: { x: 0, y: 0 },
            width: 320,
            height: 180,
            metadata: {
                ...unknownMeta,
                taskClientOperationId: "op-erase-1",
                videoSubtitleEraseSourceNodeId: "source-video-1",
            },
        };
        expect(isVideoSubtitleEraseNode(unknownNode)).toBe(true);
        expect(canRecoverManagedToolNode(unknownNode)).toBe(true);
        const ctx = createNodeContext(unknownNode);
        const retry = resolveToolbarTools("node-hover", ctx, null).find((item) => item.id === "retry");
        expect(retry).toBeDefined();
        const displayLabel = retry?.displayLabel;
        expect(typeof displayLabel === "function" ? displayLabel(ctx) : displayLabel).toBe("取回原结果");

        const terminalFailedNode: CanvasNodeData = {
            ...unknownNode,
            metadata: {
                status: "error",
                taskId: "task-failed-1",
                taskStatus: "failed",
                taskOutcome: { phase: "failed", regenerate: "allowed", reason: "task_failed" },
                videoSubtitleEraseSourceNodeId: "source-video-1",
            },
        };
        expect(canRecoverManagedToolNode(terminalFailedNode)).toBe(false);
        const failedCtx = createNodeContext(terminalFailedNode);
        const failedRetry = resolveToolbarTools("node-hover", failedCtx, null).find((item) => item.id === "retry");
        expect(failedRetry).toBeDefined();
        const failedDisplayLabel = failedRetry?.displayLabel;
        expect(typeof failedDisplayLabel === "function" ? failedDisplayLabel(failedCtx) : failedDisplayLabel).toBe("重试");
    });

    test("uses the redesigned video terminology from the registry", () => {
        const ctx = createNodeContext({ id: "video", type: CanvasNodeType.Video, title: "视频", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "video.mp4" } });
        const tools = new Map(resolveToolbarTools("node-hover", ctx, null).map((tool) => [tool.id, tool]));
        const displayLabel = (id: string) => {
            const value = tools.get(id)?.displayLabel;
            return typeof value === "function" ? value(ctx) : value;
        };

        expect(displayLabel("subtitles")).toBe("字幕");
        expect(displayLabel("timeline")).toBe("剪辑");
        expect(displayLabel("extractFrames")).toBe("关键帧截取");
        expect(displayLabel("extractAudio")).toBe("音视频分离");
    });

    test.each([CanvasNodeType.Audio, CanvasNodeType.Video])("opens the project timeline from a %s node", (type) => {
        const node: CanvasNodeData = { id: "media", type, title: "素材", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { storageKey: "resource:media-fixture" } };
        const ctx = createNodeContext(node);
        const received: CanvasNodeData[] = [];
        ctx.handlers = { onNodeTimeline: (target) => received.push(target) } as ToolbarHandlers;
        const timeline = resolveToolbarTools("node-hover", ctx, null).find((tool) => tool.id === "timeline");
        expect(timeline?.displayLabel).toBe("剪辑");
        expect(resolveNodeToolbarPlacement(timeline!, ctx).group).toBe("workspace");
        timeline?.run(ctx);
        expect(received).toEqual([node]);
    });

    test("image-only tools carry presentation metadata instead of relying on component ID lists", () => {
        const node: CanvasNodeData = { id: "image", type: CanvasNodeType.Image, title: "图片", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "image.png" } };
        const tools = buildImageToolbarTools(node, {} as never);

        expect(tools.find((tool) => tool.id === "angle")?.group).toBe("viewpoint");
        expect(tools.find((tool) => tool.id === "maskEdit")?.group).toBe("primary");
        expect(tools.some((tool) => tool.id === "superResolve")).toBe(false);
        expect(tools.find((tool) => tool.id === "emotion")?.group).toBe("portrait");
        expect(tools.find((tool) => tool.id === "upscale")?.description).toContain("不是 AI 超分");
        expect(tools.find((tool) => tool.id === "crop")?.section).toBe("构图与尺寸");
        expect(tools.find((tool) => tool.id === "resize")?.active).toBe(true);
        expect(tools.find((tool) => tool.id === "copyPrompt")?.group).toBe("more");
    });
});

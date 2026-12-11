import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { useAppProps } from "antd/es/app/context";
import { nanoid } from "nanoid";

import type { CanvasVideoCropRect } from "@/components/canvas/canvas-video-crop-dialog";
import type { CanvasVideoFrameParams } from "@/components/canvas/canvas-video-frame-dialog";
import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { normalizeVideoCropForEncoding } from "@/lib/canvas/video-crop-geometry";
import { audioMetadata, videoMetadata } from "@/lib/canvas/canvas-generation-task-sync";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { fitNodeSize, VIDEO_NODE_MAX_SIZE } from "@/lib/canvas/canvas-node-size";
import { mediaResultMetadata } from "@/lib/canvas/canvas-node-semantics";
import { extractVideoAudioToCanvasNode } from "@/lib/canvas/extract-video-audio";
import { captureVideoFrames, resolveVideoFramePresetTimeMs } from "@/lib/canvas/canvas-video-frame";
import { resolveCanvasVideoDurationMs } from "@/lib/canvas/canvas-video-duration";
import { buildVideoFrameNodes } from "@/lib/canvas/canvas-video-frame-nodes";
import { warmFFmpeg } from "@/lib/canvas/canvas-video-merge";
import { applyInlineVideoTrimMetadata, buildInlineVideoSegmentPlacement, normalizeInlineVideoTrimRange, type InlineVideoTrimRange } from "@/lib/canvas/canvas-video-inline-trim";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile } from "@/services/file-storage";
import { resolveImageUrl, uploadImage } from "@/services/image-storage";
import { getResourcePlaybackBlob, ownedResourceIdFromMediaRef, resourceStorageKey } from "@/services/api/resources";
import {
    canUseNativeVideoEditTools,
    deriveMergedVideosViaBackend,
    deriveNodeCroppedVideoViaBackend,
    deriveNodeSeparatedAudioViaBackend,
    deriveNodeTrimmedVideosViaBackend,
    NATIVE_FFMPEG_REQUIRED_MESSAGE,
    type MergeVideoProgress,
} from "@/services/video-resource-derive";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { StartCanvasUploadStatus } from "./use-canvas-upload";
import type { CanvasPageUiStoreHook } from "@/stores/canvas/use-canvas-page-ui-store";
import type { createCanvasMediaOperation } from "./canvas-media-operation";
import { runCanvasVideoSplitShots } from "./canvas-video-split-shots";

const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;

export type UseCanvasVideoToolsOptions = {
    pageUi: CanvasPageUiStoreHook;
    projectId: string;
    projectIdRef: { current: string };
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    selectedNodeIdsRef: { current: Set<string> };
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    startUploadStatus: StartCanvasUploadStatus;
    beginMediaOperation: () => ReturnType<typeof createCanvasMediaOperation>;
    persistMediaNodes: (mediaNodes: CanvasNodeData[], mediaConnections?: CanvasConnection[], options?: { signal?: AbortSignal }) => Promise<Map<string, string>>;
    message: useAppProps["message"];
    modal: useAppProps["modal"];
};

export function useCanvasVideoTools({
    pageUi, projectId, projectIdRef, nodesRef, connectionsRef, selectedNodeIdsRef,
    setNodes, setConnections, startUploadStatus, beginMediaOperation, persistMediaNodes, message, modal,
}: UseCanvasVideoToolsOptions) {
    const extractingVideoFramesNodeIdRef = useRef<string | null>(null);
    const mergeVideoRunningRef = useRef(false);
    const [videoCropNodeId, setVideoCropNodeId] = useState<string | null>(null);
    const [frameDialogNodeId, setFrameDialogNodeId] = useState<string | null>(null);
    const [extractingVideoFramesNodeId, setExtractingVideoFramesNodeId] = useState<string | null>(null);
    const [mergeVideoProgress, setMergeVideoProgress] = useState<MergeVideoProgress | null>(null);
    const [segmentRunningMode, setSegmentRunningMode] = useState<"audio" | "split_shots" | null>(null);
    const [extractingAudioNodeId, setExtractingAudioNodeId] = useState<string | null>(null);
    const segmentRunningRef = useRef(false);
    const [inlineTrimNodeId, setInlineTrimNodeId] = useState<string | null>(null);
    const [inlineTrimRunning, setInlineTrimRunning] = useState(false);
    const inlineTrimRunningRef = useRef(false);

    const clearDeletedVideoNodes = useCallback((removedIds: Set<string>) => {
        const clear = (current: string | null) => (current && removedIds.has(current) ? null : current);
        setVideoCropNodeId(clear);
        setFrameDialogNodeId(clear);
        setInlineTrimNodeId(clear);
    }, []);

    useEffect(() => {
        extractingVideoFramesNodeIdRef.current = null;
        mergeVideoRunningRef.current = false;
        segmentRunningRef.current = false;
        inlineTrimRunningRef.current = false;
        setExtractingVideoFramesNodeId(null);
        setMergeVideoProgress(null);
        setSegmentRunningMode(null);
        setExtractingAudioNodeId(null);
        setInlineTrimRunning(false);
        setVideoCropNodeId(null);
        setFrameDialogNodeId(null);
        setInlineTrimNodeId(null);
    }, [projectId]);

    const cropVideoNode = useCallback(async (node: CanvasNodeData, crop: CanvasVideoCropRect, sourceDimensions: { width: number; height: number }) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent()) return;
        const source = { url: node.metadata?.content, storageKey: node.metadata?.storageKey };
        if (!source.url && !source.storageKey) return;
        const normalizedCrop = normalizeVideoCropForEncoding(crop, sourceDimensions);
        const childId = nanoid();
        const connection = { id: nanoid(), fromNodeId: node.id, toNodeId: childId };
        const size = fitNodeSize(normalizedCrop.width, normalizedCrop.height, VIDEO_NODE_MAX_SIZE.width, VIDEO_NODE_MAX_SIZE.height);
        const pendingChild: CanvasNodeData = {
            id: childId, type: CanvasNodeType.Video, title: `${node.title || "视频"} · 裁切`,
            position: { x: node.position.x + node.width + 96, y: node.position.y }, width: size.width, height: size.height,
            metadata: mediaResultMetadata("derived", {
                status: NODE_STATUS_LOADING, processingLabel: "正在裁切视频", prompt: `从「${node.title || "视频"}」裁切画面`,
                videoCrop: normalizedCrop, videoCropSourceNodeId: node.id,
                workflowOperation: { id: "video.crop", version: 1, config: { x: normalizedCrop.x / sourceDimensions.width, y: normalizedCrop.y / sourceDimensions.height, width: normalizedCrop.width / sourceDimensions.width, height: normalizedCrop.height / sourceDimensions.height }, inputs: [{ nodeId: node.id, port: "video" }] },
            }),
        };
        // The source remains available as soon as the crop is confirmed. The
        // downstream node owns the asynchronous FFmpeg work and its outcome.
        setNodes((current) => [...current, pendingChild]);
        setConnections((current) => [...current, connection]);
        pageUi.getState().setSelectedNodeIds(new Set([childId]));
        pageUi.getState().setSelectedConnectionId(null);
        setVideoCropNodeId(null);
        if (!canUseNativeVideoEditTools()) {
            message.warning(NATIVE_FFMPEG_REQUIRED_MESSAGE);
            return;
        }
        try {
            const uploaded = await operation.wait(deriveNodeCroppedVideoViaBackend(node, normalizedCrop, {
                idempotencyKey: `video-crop:${projectId}:${node.id}:${childId}`,
                signal: operation.signal,
                canvasId: projectId,
            }));
            const fitted = fitNodeSize(uploaded.width || normalizedCrop.width, uploaded.height || normalizedCrop.height, VIDEO_NODE_MAX_SIZE.width, VIDEO_NODE_MAX_SIZE.height);
            const completedChild: CanvasNodeData = {
                ...pendingChild, width: fitted.width, height: fitted.height,
                metadata: mediaResultMetadata("derived", {
                    ...videoMetadata(uploaded), prompt: pendingChild.metadata?.prompt, status: NODE_STATUS_SUCCESS,
                    videoCrop: normalizedCrop, videoCropSourceNodeId: node.id, workflowOperation: pendingChild.metadata?.workflowOperation,
                }),
            };
            setNodes((current) => current.map((item) => item.id === childId ? completedChild : item));
            await operation.wait(persistMediaNodes([completedChild], [connection], {}));
        } catch (error) {
            if (!operation.isCurrent()) return;
            const details = error instanceof Error ? error.message : "视频画面裁切失败";
            setNodes((current) => current.map((item) => item.id === childId ? {
                ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: details },
            } : item));
        }
    }, [beginMediaOperation, pageUi, projectId, persistMediaNodes, setConnections, setNodes]);

    const closeFrameDialog = useCallback(() => {
        if (extractingVideoFramesNodeIdRef.current) return;
        setFrameDialogNodeId(null);
    }, []);

    const extractVideoFrames = useCallback(async (node: CanvasNodeData, params: CanvasVideoFrameParams) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent()) return;
        const content = node.metadata?.content;
        const resourceId = ownedResourceIdFromMediaRef(node.metadata?.storageKey, content);
        const effectiveStorageKey = node.metadata?.storageKey || (resourceId ? resourceStorageKey(resourceId) : "");
        if ((!content && !effectiveStorageKey) || extractingVideoFramesNodeIdRef.current || !params.timesMs.length) return;
        const progress = startUploadStatus("关键帧截取", "读取视频资源", params.timesMs.length + 2);
        extractingVideoFramesNodeIdRef.current = node.id;
        setExtractingVideoFramesNodeId(node.id);
        setFrameDialogNodeId(null);
        try {
            const storedBlob = effectiveStorageKey ? await operation.wait(getMediaBlob(effectiveStorageKey).catch(() => null)) : null;
            const resolvedUrl = storedBlob ? "" : await operation.wait(resolveMediaUrl(effectiveStorageKey, content || "").catch(() => content || ""));
            operation.run(() => progress.update("定位并绘制所选画面", 2));
            let captured: Awaited<ReturnType<typeof captureVideoFrames>>;
            try {
                captured = await operation.wait(captureVideoFrames(storedBlob || resolvedUrl, params.timesMs));
            } catch (captureError) {
                if (!operation.isCurrent()) return;
                const playbackBlob = resourceId ? await operation.wait(getResourcePlaybackBlob(resourceStorageKey(resourceId)).catch(() => null)) : null;
                if (!playbackBlob) throw captureError;
                captured = await operation.wait(captureVideoFrames(playbackBlob, params.timesMs));
            }
            const uploadedFrames = [];
            const uploadFailures: string[] = [];
            for (let index = 0; index < captured.frames.length; index += 1) {
                const frame = captured.frames[index];
                try {
                    operation.run(() => progress.update(`保存画面（${index + 1}/${captured.frames.length}）`, index + 3));
                    uploadedFrames.push({ timeMs: frame.timeMs, image: await operation.wait(uploadImage(frame.blob)) });
                } catch (error) {
                    if (!operation.isCurrent()) return;
                    uploadFailures.push(error instanceof Error ? error.message : "画面图片上传失败");
                }
            }
            const frameNodes = buildVideoFrameNodes(node, uploadedFrames, nodesRef.current);
            if (!frameNodes.length) throw new Error(uploadFailures[0] || "画面图片保存失败");
            const links = frameNodes.map((frameNode) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: frameNode.id }));
            const nextNodes = [...nodesRef.current, ...frameNodes];
            const nextConnections = [...connectionsRef.current, ...links];
            const selection = new Set(frameNodes.map((frameNode) => frameNode.id));
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            selectedNodeIdsRef.current = selection;
            setNodes(nextNodes);
            setConnections(nextConnections);
            pageUi.getState().setSelectedNodeIds(selection);
            pageUi.getState().setSelectedConnectionId(null);
            await operation.wait(persistMediaNodes(frameNodes, links, {}));
            const failedCount = captured.failures.length + uploadFailures.length;
            operation.run(() => progress.done(failedCount ? `已截取 ${frameNodes.length} 个关键帧，${failedCount} 个失败` : `已截取 ${frameNodes.length} 个关键帧并创建独立图片节点`));
            if (failedCount) message.warning(`${failedCount} 个时间点提取失败，其余画面已创建`);
            else message.success(`已截取 ${frameNodes.length} 个关键帧，新图片节点已生成在视频右侧`);
        } catch (error) {
            if (!operation.isCurrent()) return;
            const details = error instanceof Error ? error.message : "视频画面提取失败";
            operation.run(() => progress.fail(details));
            message.error(details);
        } finally {
            if (operation.isCurrent()) {
                extractingVideoFramesNodeIdRef.current = null;
                setExtractingVideoFramesNodeId(null);
            }
        }
    }, [beginMediaOperation, pageUi, projectId, connectionsRef, message, nodesRef, persistMediaNodes, selectedNodeIdsRef, setConnections, setNodes, startUploadStatus]);

    // 视频节点工具栏的三个快捷取帧动作直接执行，不再打开批量选帧弹窗。
    const extractVideoFrameAt = useCallback((node: CanvasNodeData, preset: "current" | "first" | "last" = "current") => {
        if (!node.metadata?.content && !node.metadata?.storageKey) {
            message.warning("视频节点为空，无法进行关键帧截取");
            return;
        }
        const video = document.querySelector<HTMLVideoElement>(`[data-node-id="${CSS.escape(node.id)}"] video`);
        const durationMs = resolveCanvasVideoDurationMs(node.metadata?.durationMs, video?.duration);
        const currentMs = video && Number.isFinite(video.currentTime) ? Math.round(video.currentTime * 1000) : 0;
        const timeMs = resolveVideoFramePresetTimeMs(preset, durationMs, currentMs);
        pageUi.getState().setHoveredNodeId(null);
        pageUi.getState().setToolbarNodeId(null);
        if (preset === "last" && (node.metadata?.lastFrameStorageKey || node.metadata?.lastFrameUrl)) {
            void (async () => {
                const operation = beginMediaOperation();
                if (!operation.isCurrent() || extractingVideoFramesNodeIdRef.current) return;
                const progress = startUploadStatus("截取无损尾帧", "读取上游尾帧", 3);
                extractingVideoFramesNodeIdRef.current = node.id;
                setExtractingVideoFramesNodeId(node.id);
                try {
                    let uploaded: Awaited<ReturnType<typeof uploadImage>>;
                    try {
                        const resolved = await operation.wait(resolveImageUrl(node.metadata?.lastFrameStorageKey, node.metadata?.lastFrameUrl || ""));
                        if (!resolved) throw new Error("上游尾帧读取失败");
                        operation.run(() => progress.update("保存无损尾帧画面", 2));
                        uploaded = await operation.wait(uploadImage(resolved));
                    } catch {
                        if (!operation.isCurrent()) return;
                        operation.run(() => progress.done("改用视频画面解码提取尾帧"));
                        extractingVideoFramesNodeIdRef.current = null;
                        setExtractingVideoFramesNodeId(null);
                        await extractVideoFrames(node, { timesMs: [timeMs] });
                        return;
                    }
                    const fallbackDurationMs = Number(node.metadata?.seconds) > 0 ? Math.round(Number(node.metadata?.seconds) * 1000) : 0;
                    const displayTimeMs = durationMs > 0 ? timeMs : fallbackDurationMs > 0 ? Math.max(0, fallbackDurationMs - 1) : 0;
                    const frameNodes = buildVideoFrameNodes(node, [{ timeMs: displayTimeMs, image: uploaded }], nodesRef.current);
                    if (!frameNodes.length) throw new Error("无损尾帧节点创建失败");
                    const links = frameNodes.map((frameNode) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: frameNode.id }));
                    const nextNodes = [...nodesRef.current, ...frameNodes];
                    const nextConnections = [...connectionsRef.current, ...links];
                    const selection = new Set(frameNodes.map((frameNode) => frameNode.id));
                    nodesRef.current = nextNodes;
                    connectionsRef.current = nextConnections;
                    selectedNodeIdsRef.current = selection;
                    setNodes(nextNodes);
                    setConnections(nextConnections);
                    pageUi.getState().setSelectedNodeIds(selection);
                    pageUi.getState().setSelectedConnectionId(null);
                    await operation.wait(persistMediaNodes(frameNodes, links, {}));
                    operation.run(() => progress.done("已提取上游无损尾帧并创建独立图片节点"));
                    message.success("已提取上游无损尾帧，新图片节点已生成在视频右侧");
                } catch (error) {
                    if (!operation.isCurrent()) return;
                    const details = error instanceof Error ? error.message : "无损尾帧提取失败";
                    operation.run(() => progress.fail(details));
                    message.error(details);
                } finally {
                    if (operation.isCurrent()) {
                        extractingVideoFramesNodeIdRef.current = null;
                        setExtractingVideoFramesNodeId(null);
                    }
                }
            })();
            return;
        }
        void extractVideoFrames(node, { timesMs: [timeMs] });
    }, [beginMediaOperation, connectionsRef, extractVideoFrames, message, nodesRef, pageUi, persistMediaNodes, selectedNodeIdsRef, setConnections, setNodes, startUploadStatus]);

    const openInlineVideoTrim = useCallback((node: CanvasNodeData) => {
        if (!node.metadata?.content) {
            message.warning("视频节点为空，无法剪辑");
            return;
        }
        if (inlineTrimRunningRef.current) return;
        pageUi.getState().setHoveredNodeId(null);
        pageUi.getState().setToolbarNodeId(null);
        pageUi.getState().setDialogNodeId(null);
        // Preload the same shared worker while the user sets the trim range.
        // A failure remains non-blocking here and is reported by submission.
        void warmFFmpeg().catch(() => undefined);
        setInlineTrimNodeId(node.id);
    }, [pageUi, projectId, message]);

    const openVideoCrop = useCallback((node: CanvasNodeData) => {
        if (!node.metadata?.content) {
            message.warning("视频节点为空，无法裁切");
            return;
        }
        pageUi.getState().setHoveredNodeId(null);
        pageUi.getState().setToolbarNodeId(null);
        // The editor remains responsive while FFmpeg initializes in the
        // background; confirmation then reuses this exact worker instance.
        void warmFFmpeg().catch(() => undefined);
        setVideoCropNodeId(node.id);
    }, [pageUi, projectId, message]);

    const closeInlineVideoTrim = useCallback(() => {
        if (!inlineTrimRunningRef.current) setInlineTrimNodeId(null);
    }, []);

    const runInlineVideoRanges = useCallback(async (
        node: CanvasNodeData,
        requestedRanges: readonly InlineVideoTrimRange[],
        mode: "trim" | "split",
        probedDurationMs?: number,
    ) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent()) return;
        if (inlineTrimRunningRef.current || !node.metadata?.content || !requestedRanges.length) return;
        const maxRequestedEnd = Math.max(...requestedRanges.map((item) => item.endMs));
        const sourceDurationMs = Math.max(100, probedDurationMs || node.metadata.durationMs || maxRequestedEnd);
        const ranges = requestedRanges.map((item) => normalizeInlineVideoTrimRange(item, sourceDurationMs));
        const isSplit = mode === "split" && ranges.length > 1;
        if (!canUseNativeVideoEditTools()) {
            message.warning(NATIVE_FFMPEG_REQUIRED_MESSAGE);
            return;
        }
        inlineTrimRunningRef.current = true;
        setInlineTrimRunning(true);
        const progress = startUploadStatus(isSplit ? "手动分段视频" : "剪辑视频", "正在使用本地 FFmpeg 切分片段", 3);
        try {
            const existingTrimCount = nodesRef.current.filter((item) => item.metadata?.videoTrimSourceNodeId === node.id).length;
            const rangeKey = ranges.map((range) => `${range.startMs}-${range.endMs}`).join(",");
            operation.run(() => progress.update(isSplit ? `正在切分 ${ranges.length} 个视频片段` : "正在裁剪视频片段", 2));
            const trimmed = await operation.wait(deriveNodeTrimmedVideosViaBackend(node, ranges, {
                idempotencyKey: `video-trim:${projectId}:${node.id}:${existingTrimCount}:${rangeKey}`,
                signal: operation.signal,
                canvasId: projectId,
            }));
            const uploadedItems = trimmed.videos;
            if (uploadedItems.length !== ranges.length) throw new Error("后端返回的视频片段数量与请求不一致");
            operation.run(() => progress.update(isSplit ? `保存 ${uploadedItems.length} 个视频片段` : "保存剪辑视频", 3));
            const children: CanvasNodeData[] = uploadedItems.map((uploaded, index) => {
                const range = ranges[index]!;
                const placement = buildInlineVideoSegmentPlacement(node, index, ranges.length, existingTrimCount, isSplit, range);
                return {
                    id: nanoid(),
                    type: CanvasNodeType.Video,
                    title: placement.title,
                    position: placement.position,
                    width: node.width,
                    height: node.height,
                    metadata: mediaResultMetadata("derived", {
                        ...applyInlineVideoTrimMetadata(node.metadata || {}, videoMetadata(uploaded), range),
                        status: NODE_STATUS_SUCCESS,
                        prompt: placement.prompt,
                        videoTrimSourceNodeId: node.id,
                        workflowOperation: { id: "video.trim", version: 1, config: { startSeconds: range.startMs / 1000, endSeconds: range.endMs / 1000 }, inputs: [{ nodeId: node.id, port: "video" }] },
                    }),
                };
            });
            const newConnections: CanvasConnection[] = children.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }));
            const nextNodes = [...nodesRef.current, ...children];
            const nextConnections = [...connectionsRef.current, ...newConnections];
            const selectedIds = new Set(children.map((child) => child.id));
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            selectedNodeIdsRef.current = selectedIds;
            setNodes(nextNodes);
            setConnections(nextConnections);
            pageUi.getState().setSelectedNodeIds(selectedIds);
            pageUi.getState().setSelectedConnectionId(null);
            pageUi.getState().setDialogNodeId(null);
            const savedAssets = await operation.wait(persistMediaNodes(children, newConnections, { signal: operation.signal }));
            if (children.some((child) => !savedAssets.get(child.id))) throw new Error("剪辑结果尚未确认保存，请重试");
            setInlineTrimNodeId(null);
            if (isSplit) {
                operation.run(() => progress.done(`已拆分为 ${children.length} 个视频片段`));
                message.success(`已拆分为 ${children.length} 个视频片段，原视频已保留`);
            } else {
                const onlyRange = ranges[0]!;
                operation.run(() => progress.done(`已生成 ${((onlyRange.endMs - onlyRange.startMs) / 1000).toFixed(2)} 秒剪辑视频`));
                message.success("已生成新的剪辑视频，原视频已保留");
            }
        } catch (error) {
            if (!operation.isCurrent()) return;
            const details = error instanceof Error ? error.message : (isSplit ? "视频分段失败" : "视频剪辑失败");
            operation.run(() => progress.fail(details));
            message.error(details);
        } finally {
            if (operation.isCurrent()) {
                inlineTrimRunningRef.current = false;
                setInlineTrimRunning(false);
            }
        }
    }, [beginMediaOperation, pageUi, projectId, connectionsRef, message, nodesRef, persistMediaNodes, selectedNodeIdsRef, setConnections, setNodes, startUploadStatus]);

    const confirmInlineVideoTrim = useCallback(
        (node: CanvasNodeData, requestedRange: InlineVideoTrimRange, probedDurationMs?: number) => runInlineVideoRanges(node, [requestedRange], "trim", probedDurationMs),
        [runInlineVideoRanges],
    );

    const confirmInlineVideoSplit = useCallback(
        (node: CanvasNodeData, requestedRanges: InlineVideoTrimRange[], probedDurationMs?: number) => runInlineVideoRanges(node, requestedRanges, "split", probedDurationMs),
        [runInlineVideoRanges],
    );

    // 音视频分离始终处理整段视频，同时产出独立音轨和无声视频，原视频始终保留。
    const runExtractVideoAudio = useCallback(async (node: CanvasNodeData) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent()) return;
        const progress = startUploadStatus("音视频分离", "正在使用本地 FFmpeg 分离无声视频与音轨", 3);
        try {
            const resourceId = ownedResourceIdFromMediaRef(node.metadata?.storageKey, node.metadata?.content);
            const existingSplitSlot = nodesRef.current.filter(
                (item) => item.metadata?.videoAudioSourceNodeId === node.id || item.metadata?.audioExtractSourceNodeId === node.id,
            ).length;
            const backendDerived = await operation.wait(deriveNodeSeparatedAudioViaBackend(node, {
                idempotencyKey: `video-separate:${projectId}:${node.id}:${resourceId || node.metadata?.storageKey || ""}:${existingSplitSlot}`,
                signal: operation.signal,
                canvasId: projectId,
            }));
            const uploadedVideo = backendDerived.mutedVideo;
            const uploadedAudio = backendDerived.audio;
            const resolvedDurationMs = backendDerived.durationMs || node.metadata?.durationMs || uploadedAudio.durationMs || 0;
            operation.run(() => progress.update("保存无声视频与独立音轨", 2));
            const videoSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
            const audioSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
            const outputX = node.position.x + node.width + 96;
            const silentVideo = createCanvasNode(CanvasNodeType.Video, { x: outputX + videoSpec.width / 2, y: node.position.y + videoSpec.height / 2 }, mediaResultMetadata("derived", {
                ...videoMetadata(uploadedVideo), prompt: `从「${node.title || "视频"}」移除声音`, status: NODE_STATUS_SUCCESS,
                videoAudioSourceNodeId: node.id, videoHasAudio: false,
            }));
            silentVideo.title = `${node.title || "视频"} · 无声视频`;
            const audioNode = createCanvasNode(CanvasNodeType.Audio, { x: outputX + audioSpec.width / 2, y: node.position.y + videoSpec.height + 96 + audioSpec.height / 2 }, mediaResultMetadata("derived", {
                ...audioMetadata(uploadedAudio), prompt: `从「${node.title || "视频"}」提取的声音`, status: NODE_STATUS_SUCCESS,
                audioExtractSourceNodeId: node.id, audioExtractStartMs: 0, audioExtractEndMs: resolvedDurationMs > 0 ? resolvedDurationMs : undefined,
            }));
            audioNode.title = `${node.title || "视频"} · 音轨`;
            const outputs = [silentVideo, audioNode];
            const outputIds = new Set(outputs.map((item) => item.id));
            const links = outputs.map((item) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: item.id }));
            const updatedCurrent = resolvedDurationMs > 0 && !node.metadata?.durationMs
                ? nodesRef.current.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, durationMs: resolvedDurationMs } } : item)
                : nodesRef.current;
            nodesRef.current = [...updatedCurrent, ...outputs];
            connectionsRef.current = [...connectionsRef.current, ...links];
            setNodes(nodesRef.current);
            setConnections(connectionsRef.current);
            selectedNodeIdsRef.current = outputIds;
            pageUi.getState().setSelectedNodeIds(outputIds);
            pageUi.getState().setSelectedConnectionId(null);
            const savedAssets = await operation.wait(persistMediaNodes(outputs, links, { signal: operation.signal }));
            if (outputs.some((output) => !savedAssets.get(output.id))) throw new Error("分离结果尚未确认保存，请重试；不要将当前节点视为已保存的成品");
            operation.run(() => progress.done("已生成并保存无声视频和独立音轨"));
            message.success("已生成并保存无声视频和独立音轨，原视频已保留");
        } catch (error) {
            if (!operation.isCurrent()) return;
            const details = error instanceof Error ? error.message : "音频提取失败";
            setNodes((current) => current.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, mediaOperationError: details } } : item));
            operation.run(() => progress.fail(details));
            modal.error({ title: "音视频分离未完成", content: details, okText: "知道了" });
        }
    }, [beginMediaOperation, pageUi, projectId, connectionsRef, message, modal, nodesRef, persistMediaNodes, selectedNodeIdsRef, setConnections, setNodes, startUploadStatus]);

    // 音视频分离始终处理整段视频，直接生成独立音轨节点，不再打开范围选择弹窗。
    const extractAudioFromVideo = useCallback((node: CanvasNodeData) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent()) return;
        if (!node.metadata?.content && !node.metadata?.storageKey) {
            message.warning("视频节点为空，无法进行音视频分离");
            return;
        }
        if (!canUseNativeVideoEditTools()) {
            message.warning(NATIVE_FFMPEG_REQUIRED_MESSAGE);
            return;
        }
        if (segmentRunningRef.current) return;
        segmentRunningRef.current = true;
        setSegmentRunningMode("audio");
        pageUi.getState().setHoveredNodeId(null);
        pageUi.getState().setToolbarNodeId(null);
        return runExtractVideoAudio(node).finally(() => {
            if (operation.isCurrent()) {
                segmentRunningRef.current = false;
                setSegmentRunningMode(null);
            }
        });
    }, [beginMediaOperation, pageUi, message, runExtractVideoAudio, setSegmentRunningMode]);

    const extractPureAudioNodeFromVideo = useCallback(async (node: CanvasNodeData) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent() || segmentRunningRef.current) return;
        if (!node.metadata?.content && !node.metadata?.storageKey) {
            message.warning("视频节点为空，无法提取音频");
            return;
        }
        let createdNodeId = "";
        let createdConnectionId = "";
        segmentRunningRef.current = true;
        setSegmentRunningMode("audio");
        setExtractingAudioNodeId(node.id);
        pageUi.getState().setHoveredNodeId(null);
        pageUi.getState().setToolbarNodeId(null);
        const progress = startUploadStatus("提取音频为节点", "解码视频音轨并保存 WAV", 3);
        try {
            const result = await operation.wait(extractVideoAudioToCanvasNode(node, nodesRef.current));
            if (!operation.isCurrent()) return;
            createdNodeId = result.audioNode.id;
            createdConnectionId = result.connection.id;
            const updatedCurrent = result.durationMs > 0 && !node.metadata?.durationMs
                ? nodesRef.current.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, durationMs: result.durationMs } } : item)
                : nodesRef.current;
            const nextNodes = [...updatedCurrent, result.audioNode];
            const nextConnections = [...connectionsRef.current, result.connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            const selection = new Set([result.audioNode.id]);
            selectedNodeIdsRef.current = selection;
            pageUi.getState().setSelectedNodeIds(selection);
            pageUi.getState().setSelectedConnectionId(null);
            progress.update("写入画布音频节点", 2);
            const saved = await operation.wait(persistMediaNodes([result.audioNode], [result.connection]));
            if (!saved.get(result.audioNode.id)) throw new Error("音频节点尚未确认保存，请稍后重试");
            progress.done("已提取独立音频节点");
            message.success("已提取纯音频节点，引用声音时不会带入原视频画面");
        } catch (error) {
            if (!operation.isCurrent()) return;
            if (createdNodeId) {
                const nextNodes = nodesRef.current.filter((item) => item.id !== createdNodeId);
                const nextConnections = connectionsRef.current.filter((item) => item.id !== createdConnectionId);
                nodesRef.current = nextNodes;
                connectionsRef.current = nextConnections;
                setNodes((current) => current.filter((item) => item.id !== createdNodeId));
                setConnections((current) => current.filter((item) => item.id !== createdConnectionId));
            }
            const detail = error instanceof Error ? error.message : "音频提取失败";
            progress.fail(detail);
            modal.error({ title: "音频提取未完成", content: detail, okText: "知道了" });
        } finally {
            if (operation.isCurrent()) {
                segmentRunningRef.current = false;
                setSegmentRunningMode(null);
                setExtractingAudioNodeId(null);
            }
        }
    }, [beginMediaOperation, connectionsRef, message, modal, nodesRef, pageUi, persistMediaNodes, selectedNodeIdsRef, setConnections, setNodes, startUploadStatus]);

    // 本地 FFmpeg 程序化自动拆镜：直接复用后端 canvas.video.split_shots 生成子视频、关键帧与分镜表。
    const splitVideoShotsFromNode = useCallback((node: CanvasNodeData) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent()) return;
        if (!node.metadata?.content && !node.metadata?.storageKey) {
            message.warning("视频节点为空，无法自动拆镜");
            return;
        }
        if (!canUseNativeVideoEditTools()) {
            message.warning(NATIVE_FFMPEG_REQUIRED_MESSAGE);
            return;
        }
        if (segmentRunningRef.current) return;
        segmentRunningRef.current = true;
        setSegmentRunningMode("split_shots");
        pageUi.getState().setHoveredNodeId(null);
        pageUi.getState().setToolbarNodeId(null);
        return runCanvasVideoSplitShots({
            projectId,
            node,
            operation,
            pageUi,
            startUploadStatus,
            message,
            modal,
        }).finally(() => {
            operation.dispose();
            if (operation.isCurrent()) {
                segmentRunningRef.current = false;
                setSegmentRunningMode(null);
            }
        });
    }, [beginMediaOperation, message, modal, pageUi, projectId, startUploadStatus]);

    const mergeVideosByIds = useCallback(async (videoNodeIds: string[]) => {
        const operation = beginMediaOperation();
        if (!operation.isCurrent()) return;
        if (mergeVideoRunningRef.current) return;
        const requestedIds = new Set(videoNodeIds);
        const videos = nodesRef.current
            .filter((node) => requestedIds.has(node.id) && node.type === CanvasNodeType.Video && Boolean(node.metadata?.content))
            .sort((left, right) => {
                const leftShot = left.metadata?.shotIndex ?? Number.MAX_SAFE_INTEGER;
                const rightShot = right.metadata?.shotIndex ?? Number.MAX_SAFE_INTEGER;
                return leftShot - rightShot || left.position.y - right.position.y || left.position.x - right.position.x;
            });
        if (videos.length < 2) {
            message.warning("请至少选择两个已有视频");
            return;
        }
        if (!canUseNativeVideoEditTools()) {
            message.warning(NATIVE_FFMPEG_REQUIRED_MESSAGE);
            return;
        }
        const orderedSourceIds = videos.map((node) => node.id);
        const existingMergeSlot = nodesRef.current.filter((item) => {
            if (item.metadata?.videoEditOperation !== "concat") return false;
            const prevIds = item.metadata?.videoMergeSourceNodeIds || [];
            return prevIds.length === orderedSourceIds.length && prevIds.every((id, index) => id === orderedSourceIds[index]);
        }).length;
        mergeVideoRunningRef.current = true;
        setMergeVideoProgress({ phase: "encoding", progress: 35 });
        try {
            const uploaded = await operation.wait(deriveMergedVideosViaBackend(videos, {
                idempotencyKey: `video-merge:${projectId}:${orderedSourceIds.join(",")}:${existingMergeSlot}`,
                signal: operation.signal,
                canvasId: projectId,
            }));
            setMergeVideoProgress({ phase: "saving", progress: 92 });
            const size = fitNodeSize(uploaded.width || 1280, uploaded.height || 720, VIDEO_NODE_MAX_SIZE.width, VIDEO_NODE_MAX_SIZE.height);
            const left = Math.max(...videos.map((node) => node.position.x + node.width)) + 120;
            const top = Math.min(...videos.map((node) => node.position.y));
            const mergedNode = createCanvasNode(CanvasNodeType.Video, { x: left + size.width / 2, y: top + size.height / 2 }, mediaResultMetadata("derived", {
                ...videoMetadata(uploaded), prompt: `按选中顺序合并 ${videos.length} 段视频`,
                workflowKind: "final", workflowTitle: "合并成片", videoEditOperation: "concat",
                videoMergeSourceNodeIds: videos.map((node) => node.id), status: NODE_STATUS_SUCCESS,
            }));
            mergedNode.title = `合并成片 · ${videos.length} 段`;
            mergedNode.width = size.width;
            mergedNode.height = size.height;
            mergedNode.position = { x: left, y: top };
            const links = videos.map((node) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: mergedNode.id }));
            const nextNodes = [...nodesRef.current, mergedNode];
            const nextConnections = [...connectionsRef.current, ...links];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            const selection = new Set([mergedNode.id]);
            selectedNodeIdsRef.current = selection;
            pageUi.getState().setSelectedNodeIds(selection);
            pageUi.getState().setSelectedConnectionId(null);
            pageUi.getState().setDialogNodeId(null);
            setMergeVideoProgress({ phase: "binding", progress: 98 });
            await operation.wait(persistMediaNodes([mergedNode], [], {}));
            setMergeVideoProgress({ phase: "done", progress: 100 });
            message.success(`已合并 ${videos.length} 段视频，成片节点已添加`);
        } catch (error) {
            if (!operation.isCurrent()) return;
            message.error(error instanceof Error ? error.message : "视频合并失败");
        } finally {
            if (operation.isCurrent()) {
                mergeVideoRunningRef.current = false;
                window.setTimeout(() => operation.run(() => setMergeVideoProgress(null)), 700);
            }
        }
    }, [beginMediaOperation, pageUi, projectId, connectionsRef, message, nodesRef, persistMediaNodes, selectedNodeIdsRef, setConnections, setNodes]);

    const mergeSelectedVideos = useCallback(() => mergeVideosByIds(Array.from(selectedNodeIdsRef.current)), [mergeVideosByIds, selectedNodeIdsRef]);

    return {
        clearDeletedVideoNodes, videoCropNodeId, setVideoCropNodeId, cropVideoNode, closeFrameDialog, extractAudioFromVideo, extractPureAudioNodeFromVideo, splitVideoShotsFromNode, extractingAudioNodeId, extractVideoFrameAt, extractVideoFrames,
        extractingVideoFramesNodeId, frameDialogNodeId, setFrameDialogNodeId, mergeSelectedVideos, mergeVideosByIds,
        mergeVideoProgress, segmentRunningMode, inlineTrimNodeId, inlineTrimRunning, setInlineTrimNodeId,
        openInlineVideoTrim, openVideoCrop, closeInlineVideoTrim, confirmInlineVideoTrim, confirmInlineVideoSplit,
    };
}

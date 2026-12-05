import { nanoid } from "nanoid";

import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { canGenerateMediaInPlace, findAvailableGenerationGroupPosition } from "@/lib/canvas/canvas-generation-layout";
import { nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { nextCanvasVersionLabel } from "@/lib/canvas/canvas-layout";
import { buildAudioGenerationMetadata, buildVideoGenerationMetadata, clearInPlaceMediaOutputMetadata, generationReferenceUrls, resetGenerationTaskMetadata, runCanvasGenerationTaskToConsumer } from "@/lib/canvas/canvas-project-generation";
import { canvasGenerationPromptMetadata } from "@/lib/canvas/canvas-generation-submission";
import { mediaResultMetadata } from "@/lib/canvas/canvas-node-semantics";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { projectCanvasGenerationSubmission, rebaseCanvasGenerationTarget } from "@/lib/canvas/canvas-generation-live-target";
import { audioGeneratedNodeTitle, doubaoAudioOutputNodeTitle, doubaoAudioTrackLabel } from "@/lib/audio-generation";
import { runningHubDoubaoProviderOptions } from "@/lib/runninghub-doubao-audio";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import type { CanvasGenerationExecution } from "./canvas-generation-executor-types";

const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;

export { clearInPlaceMediaOutputMetadata };

export async function executeVideoGeneration({
    resolveReferenceLinks,
    nodeId,
    sourceNode,
    canvasNodes,
    nodesRef,
    prompt,
    effectivePrompt,
    generationConfig,
    videoBatchCount,
    generationContext,
    controller,
    projectId,
    canvasConnections,
    setNodes,
    setConnections,
    startGenerationRequest,
    finishGenerationRequest,
    bindGenerationTask,
    applyGenerationTaskResult,
    registerPendingNodeIds,
    styleMetadata,
    skillMetadata,
    taskContext,
    retryContext,
    clientOperationId,
    onSubmissionPlan,
}: CanvasGenerationExecution) {
    const spec = nodeSizeFromRatio(generationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
    const requestedCount = Math.max(1, Math.min(15, Math.floor(Number(videoBatchCount) || 1)));
    const hasSourceVideo = sourceNode?.type === CanvasNodeType.Video && Boolean(sourceNode.metadata?.content || sourceNode.metadata?.storageKey);
    const reuseSourceNode = canGenerateMediaInPlace(sourceNode, CanvasNodeType.Video) && (requestedCount === 1 || !hasSourceVideo);
    const isExistingVideoNode = hasSourceVideo && !reuseSourceNode;
    const videoId = reuseSourceNode ? nodeId : nanoid();
    const plannedVideoIds = Array.from({ length: requestedCount }, (_, index) => index === 0 && reuseSourceNode ? nodeId : nanoid());
    const operationIds = plannedVideoIds.map((_, index) => requestedCount > 1 && clientOperationId ? `${clientOperationId}:${index}` : clientOperationId);
    if (onSubmissionPlan) {
        if (!clientOperationId) throw new Error("生成提交缺少确认标识");
        await onSubmissionPlan({ sourceNodeId: nodeId, submissions: plannedVideoIds.map((targetId, index) => ({ operationId: operationIds[index]!, outputNodeIds: [targetId] })) });
        controller.signal.throwIfAborted();
        if (!(nodesRef?.current || canvasNodes).some(node => node.id === nodeId)) throw new Error("原节点已删除，未开始生成");
    }
    const versionRootId = requestedCount === 1 && isExistingVideoNode && sourceNode ? sourceNode.metadata?.versionOfNodeId || sourceNode.id : undefined;
    const parent = sourceNode?.position || { x: 0, y: 0 };
    const videoGenerationMetadata = buildVideoGenerationMetadata(sourceNode, generationContext, generationConfig);
    const sourceVideoDurationMs = generationContext.referenceVideos.find((video) => Number(video.durationMs) > 0)?.durationMs;
    const runningHubProviderOptions = runningHubDoubaoProviderOptions(generationConfig);
    const videoNode: CanvasNodeData = {
        id: videoId,
        type: CanvasNodeType.Video,
        title: effectivePrompt.slice(0, 32) || "Generated Video",
        position: reuseSourceNode ? sourceNode!.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y },
        width: reuseSourceNode ? sourceNode!.width : spec.width,
        height: reuseSourceNode ? sourceNode!.height : spec.height,
        metadata: mediaResultMetadata("generated", {
            ...(reuseSourceNode ? resetGenerationTaskMetadata(sourceNode?.metadata, NODE_STATUS_LOADING) : {}),
            ...canvasGenerationPromptMetadata(prompt, effectivePrompt),
            status: NODE_STATUS_LOADING,
            errorDetails: undefined,
            generationErrorCode: undefined,
            generationErrorSummary: undefined,
            generationProviderCode: undefined,
            taskFailureDiagnostics: undefined,
            outputParameterWarning: undefined,
            taskOutcome: undefined,
            failedPromptFingerprint: undefined,
            model: generationConfig.model,
            size: generationConfig.size,
            seconds: generationConfig.videoSeconds,
            vquality: generationConfig.vquality,
            generateAudio: generationConfig.videoGenerateAudio,
            watermark: generationConfig.videoWatermark,
            draft: generationConfig.videoDraft,
            references: generationReferenceUrls(generationContext),
            ...videoGenerationMetadata,
            ...styleMetadata,
            ...skillMetadata,
            generatedFromNodeId: nodeId,
        }),
    };
    const batchCount = requestedCount;
    const batchNodes: CanvasNodeData[] = batchCount > 1
        ? plannedVideoIds.slice(1).map((id, index) => {
              return {
                  ...videoNode,
                  id,
                  position: { x: videoNode.position.x, y: videoNode.position.y + (index + 1) * (videoNode.height + 48) },
                  metadata: { ...videoNode.metadata },
              };
          })
        : [];
    const allVideoIds = [videoId, ...batchNodes.map((node) => node.id)];
    registerPendingNodeIds(allVideoIds);
    // 待生成版本先加入版本族，但只有成功结果才能替换当前主版本。
    const applyVideoNodes = (current: CanvasNodeData[]): CanvasNodeData[] => {
        if (reuseSourceNode) return [...current.map((node) => (node.id === nodeId ? rebaseCanvasGenerationTarget(node, videoNode, sourceNode) : node)), ...batchNodes];
        if (!versionRootId || !sourceNode) return [...current.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), videoNode, ...batchNodes];
        const rootId = versionRootId;
        const nextLabel = nextCanvasVersionLabel(rootId, current);
        const hasPrimaryVersion = current.some((node) => (node.metadata?.versionOfNodeId || node.id) === rootId && node.metadata?.versionPrimary);
        return [
            ...current.map((node) => {
                if ((node.metadata?.versionOfNodeId || node.id) !== rootId) return node;
                return { ...node, metadata: { ...node.metadata, versionOfNodeId: rootId, versionLabel: node.metadata?.versionLabel || "A", versionPrimary: node.metadata?.versionPrimary || (!hasPrimaryVersion && node.id === sourceNode.id), status: node.id === nodeId ? NODE_STATUS_SUCCESS : node.metadata?.status } };
            }),
            { ...videoNode, metadata: { ...videoNode.metadata, versionOfNodeId: rootId, versionLabel: nextLabel, versionPrimary: false } },
        ];
    };
    const storedVideoProject = projectId ? useCanvasStore.getState().projects.find((project) => project.id === projectId) : undefined;
    const workingVideoConnections = storedVideoProject?.connections?.length ? storedVideoProject.connections : canvasConnections;
    const inheritedVideoConnections = workingVideoConnections.filter((connection) => connection.toNodeId === nodeId);
    const newVideoConnections: CanvasConnection[] = plannedVideoIds.flatMap((targetId) => {
        if (targetId === nodeId) return [];
        if (isExistingVideoNode || reuseSourceNode) {
            return inheritedVideoConnections.map((connection) => ({ ...connection, id: nanoid(), toNodeId: targetId }));
        }
        return [{ id: nanoid(), fromNodeId: nodeId, toNodeId: targetId }];
    });
    const workingNodes = nodesRef?.current?.length ? nodesRef.current : storedVideoProject?.nodes?.length ? storedVideoProject.nodes : canvasNodes;
    if (workingNodes?.length) {
        const nextNodes = applyVideoNodes(workingNodes);
        const nextConnections = [...(workingVideoConnections || []), ...newVideoConnections];
        if (projectId) {
            useCanvasStore.getState().updateProject(projectId, reuseSourceNode ? { nodes: nextNodes } : { nodes: nextNodes, connections: nextConnections });
        }
        if (nodesRef) nodesRef.current = nextNodes;
        setNodes(nextNodes);
        if (!reuseSourceNode) setConnections(nextConnections);
    } else {
        setNodes(applyVideoNodes);
        // 重新生成已有视频时，新节点继承源视频的上游连接，与源视频保持并行关系，而不是作为其下游子节点。
        if (!reuseSourceNode) {
            setConnections((current) => [...current, ...newVideoConnections]);
        }
    }

    startGenerationRequest(videoId, nodeId, nodeId, controller);
    const batchControllers = batchNodes.map((node) => {
        const batchController = new AbortController();
        startGenerationRequest(node.id, nodeId, nodeId, batchController);
        return { nodeId: node.id, controller: batchController };
    });
    try {
        const runVideo = (targetNodeId: string, targetController: AbortController, operationId: string | undefined) =>
            runCanvasGenerationTaskToConsumer(
                {
                    projectId,
                    nodeId: targetNodeId,
                    ...retryContext,
                    ...(operationId ? { clientOperationId: operationId } : {}),
                    mode: "video",
                    resolveReferenceLinks,
                    prompt: effectivePrompt,
                    config: generationConfig,
                    singleVideoTask: targetCount > 1,
                    referenceImages: generationContext.referenceImages,
                    referenceVideos: generationContext.referenceVideos,
                    referenceAudios: generationContext.referenceAudios,
                    signal: targetController.signal,
                    metadata: {
                        sourceNodeId: nodeId,
                        ...taskContext,
                        resolvedCharacterVersions: generationContext.resolvedCharacterVersions,
                        resolvedCharacterVoices: generationContext.resolvedCharacterVoices,
                        promptTemplateOperation: sourceNode?.metadata?.promptTemplateOperation,
                        promptTemplateVariables: sourceNode?.metadata?.promptTemplateVariables,
                        ...(sourceVideoDurationMs ? { sourceDurationMs: sourceVideoDurationMs } : {}),
                        ...(runningHubProviderOptions ? { providerOptions: { ...(taskContext?.providerOptions as Record<string, unknown> | undefined), ...runningHubProviderOptions } } : {}),
                        ...videoGenerationMetadata,
                        ...styleMetadata,
                        ...skillMetadata,
                    },
                },
                {
                    onSubmission: (metadata) => projectCanvasGenerationSubmission(nodesRef, setNodes, [targetNodeId], metadata),
                    bindTask: (task) => bindGenerationTask(targetNodeId, task),
                    consumeTask: (task) => applyGenerationTaskResult(targetNodeId, task),
                },
            );
        const targetCount = 1 + batchControllers.length;
        const results = await Promise.allSettled([
            runVideo(videoId, controller, operationIds[0]),
            ...batchControllers.map((item, index) =>
                runVideo(item.nodeId, item.controller, operationIds[index + 1]),
            ),
        ]);
        const failures = results.filter((result) => result.status === "rejected");
        if (targetCount > 1 && failures.length) {
            const first = failures[0];
            throw first.status === "rejected" ? first.reason : new Error("视频批量生成失败");
        }
    } finally {
        finishGenerationRequest(videoId, controller);
        for (const item of batchControllers) finishGenerationRequest(item.nodeId, item.controller);
    }
}

export async function executeAudioGeneration({
    resolveReferenceLinks,
    nodeId,
    sourceNode,
    canvasNodes,
    canvasConnections,
    nodesRef,
    prompt,
    effectivePrompt,
    generationConfig,
    generationContext,
    controller,
    projectId,
    setNodes,
    setConnections,
    startGenerationRequest,
    finishGenerationRequest,
    bindGenerationTask,
    applyGenerationTaskResult,
    registerPendingNodeIds,
    taskContext,
    skillMetadata,
    retryContext,
    clientOperationId,
}: CanvasGenerationExecution) {
    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
    const reuseSourceNode = canGenerateMediaInPlace(sourceNode, CanvasNodeType.Audio);
    const isExistingAudioNode = sourceNode?.type === CanvasNodeType.Audio && Boolean(sourceNode.metadata?.content);
    const audioId = reuseSourceNode ? nodeId : nanoid();
    const parent = sourceNode?.position || { x: 0, y: 0 };
    const audioNode: CanvasNodeData = {
        id: audioId,
        type: CanvasNodeType.Audio,
        title: audioGeneratedNodeTitle({ model: generationConfig.model, prompt: effectivePrompt, sourceTitle: sourceNode?.title }),
        position: reuseSourceNode ? sourceNode!.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
        width: reuseSourceNode ? sourceNode!.width : spec.width,
        height: reuseSourceNode ? sourceNode!.height : spec.height,
        metadata: mediaResultMetadata("generated", {
            ...(reuseSourceNode ? clearInPlaceMediaOutputMetadata(sourceNode?.metadata) : {}),
            ...canvasGenerationPromptMetadata(prompt, effectivePrompt),
            status: NODE_STATUS_LOADING,
            ...buildAudioGenerationMetadata(generationConfig),
            ...skillMetadata,
            generatedFromNodeId: nodeId,
        }),
    };
    const sourceAudioDurationMs = generationContext.referenceAudios.find((audio) => Number(audio.durationMs) > 0)?.durationMs;
    registerPendingNodeIds([audioId]);
    const applyAudioNodes = (current: CanvasNodeData[]): CanvasNodeData[] =>
        reuseSourceNode ? current.map((node) => (node.id === nodeId ? rebaseCanvasGenerationTarget(node, audioNode, sourceNode) : node)) : [...current.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode];
    const newAudioConnection: CanvasConnection | null = !reuseSourceNode && !isExistingAudioNode ? { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId } : null;
    const storedAudioProject = projectId ? useCanvasStore.getState().projects.find((project) => project.id === projectId) : undefined;
    const workingAudioConnections = storedAudioProject?.connections?.length ? storedAudioProject.connections : canvasConnections;
    const workingNodes = nodesRef?.current?.length ? nodesRef.current : storedAudioProject?.nodes?.length ? storedAudioProject.nodes : canvasNodes;
    if (workingNodes?.length) {
        const nextNodes = applyAudioNodes(workingNodes);
        const nextConnections = newAudioConnection ? [...(workingAudioConnections || []), newAudioConnection] : workingAudioConnections;
        if (projectId) {
            useCanvasStore.getState().updateProject(projectId, newAudioConnection ? { nodes: nextNodes, connections: nextConnections } : { nodes: nextNodes });
        }
        if (nodesRef) nodesRef.current = nextNodes;
        setNodes(nextNodes);
        if (newAudioConnection) setConnections(nextConnections);
    } else {
        setNodes(applyAudioNodes);
        if (newAudioConnection) setConnections((current) => [...current, newAudioConnection]);
    }

    startGenerationRequest(audioId, nodeId, nodeId, controller);
    try {
        const consumeAudioTask = async (task: Parameters<typeof applyGenerationTaskResult>[1]) => {
            await applyGenerationTaskResult(audioId, task);
            const outputCount = Math.max(1, task.outputs?.length || 0);
            const outputAt = (index: number) => task.outputs?.find((output) => output.outputIndex === index) || task.outputs?.[index];
            const labelAudioTrackNodes = (current: CanvasNodeData[]) => current.map((node) => {
                if (node.type !== CanvasNodeType.Audio || node.metadata?.taskId !== task.id) return node;
                const index = node.id === audioId ? 0 : node.metadata?.taskOutputIndex ?? 0;
                const output = outputAt(index);
                const label = doubaoAudioTrackLabel(output);
                return {
                    ...node,
                    title: doubaoAudioOutputNodeTitle(audioNode.title, output, index, outputCount),
                    metadata: {
                        ...node.metadata,
                        taskOutputIndex: outputCount > 1 ? index : node.metadata?.taskOutputIndex,
                        audioTrackLabel: label || undefined,
                        audioTrackKey: output?.labelKey,
                    },
                };
            });
            const currentProject = projectId ? useCanvasStore.getState().projects.find((project) => project.id === projectId) : undefined;
            const currentNodes = nodesRef?.current?.length ? nodesRef.current : currentProject?.nodes?.length ? currentProject.nodes : canvasNodes;
            const currentConnections = currentProject?.connections?.length ? currentProject.connections : canvasConnections;
            if (outputCount <= 1) {
                const labeled = labelAudioTrackNodes(currentNodes);
                if (nodesRef) nodesRef.current = labeled;
                setNodes(labeled);
                if (projectId) useCanvasStore.getState().updateProject(projectId, { nodes: labeled });
                return;
            }
            const base = currentNodes.find((node) => node.id === audioId) || audioNode;
            const existingIds = new Set(currentNodes.map((node) => node.id));
            const extraNodes = Array.from({ length: outputCount - 1 }, (_, offset) => {
                const index = offset + 1;
                const output = outputAt(index);
                const label = doubaoAudioTrackLabel(output);
                const node = createCanvasNode(CanvasNodeType.Audio, {
                    x: base.position.x + (index % 2) * 360,
                    y: base.position.y + Math.floor(index / 2) * 180,
                }, {
                    ...audioNode.metadata,
                    status: NODE_STATUS_LOADING,
                    taskId: task.id,
                    taskType: task.type,
                    taskStatus: task.status,
                    taskOutputIndex: index,
                    audioTrackLabel: label || undefined,
                    audioTrackKey: output?.labelKey,
                });
                node.title = doubaoAudioOutputNodeTitle(audioNode.title, output, index, outputCount);
                return node;
            }).filter((node) => !existingIds.has(node.id));
            const extraConnections = extraNodes.map((node) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: node.id }));
            const nextNodes = [...currentNodes, ...extraNodes];
            const nextConnections = [...currentConnections, ...extraConnections];
            if (nodesRef) nodesRef.current = nextNodes;
            setNodes(nextNodes);
            setConnections(nextConnections);
            if (projectId) useCanvasStore.getState().updateProject(projectId, { nodes: nextNodes, connections: nextConnections });
            await Promise.all(extraNodes.map((node) => applyGenerationTaskResult(node.id, task, true)));
            const labeled = labelAudioTrackNodes(nodesRef?.current || nextNodes);
            if (nodesRef) nodesRef.current = labeled;
            setNodes(labeled);
            if (projectId) useCanvasStore.getState().updateProject(projectId, { nodes: labeled, connections: nextConnections });
        };
        await runCanvasGenerationTaskToConsumer(
            {
                projectId,
                nodeId: audioId,
                ...retryContext,
                ...(clientOperationId ? { clientOperationId } : {}),
                mode: "audio",
                resolveReferenceLinks,
                prompt: effectivePrompt,
                config: generationConfig,
                referenceImages: generationContext.referenceImages,
                referenceVideos: generationContext.referenceVideos,
                referenceAudios: generationContext.referenceAudios,
                signal: controller.signal,
                metadata: { sourceNodeId: nodeId, ...taskContext, ...(sourceAudioDurationMs ? { sourceDurationMs: sourceAudioDurationMs } : {}), resolvedCharacterVersions: generationContext.resolvedCharacterVersions, resolvedCharacterVoiceKey: generationContext.resolvedCharacterVoices[0]?.voiceKey, ...skillMetadata },
            },
            {
                onSubmission: (metadata) => projectCanvasGenerationSubmission(nodesRef, setNodes, [audioId], metadata),
                bindTask: (task) => bindGenerationTask(audioId, task),
                consumeTask: consumeAudioTask,
            },
        );
    } finally {
        finishGenerationRequest(audioId, controller);
    }
}

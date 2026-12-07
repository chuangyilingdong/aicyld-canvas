import { afterEach, expect, test } from "bun:test";

import { defaultModelCapabilityConfig } from "@/lib/model-capabilities";
import { setCanvasFeatureModels } from "@/lib/canvas/feature-models";
import { executeImageGeneration } from "@/pages/canvas/canvas-image-generation-executor";
import type { CanvasGenerationExecution } from "@/pages/canvas/canvas-generation-executor-types";
import { createCanvasPageUiStore } from "@/stores/canvas/use-canvas-page-ui-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { encodeChannelModel, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function imageCapability(maxImages: number) {
    const base = defaultModelCapabilityConfig();
    return {
        ...base,
        image: {
            ...base.image!,
            references: { ...base.image!.references, maxImages },
        },
    };
}

const profiles = [
    { model: "rh-midjourney-v8.2-fast-t2i", displayName: "悠船 V8.2", capability: "image" as const, imageCapabilitiesVersion: "test", capabilityConfig: imageCapability(2) },
    { model: "rh-text-only-t2i", displayName: "纯文生图", capability: "image" as const, imageCapabilitiesVersion: "test", capabilityConfig: imageCapability(0) },
    { model: "rh-platform-edit-i2i", displayName: "平台图片编辑", capability: "image" as const, imageCapabilitiesVersion: "test", capabilityConfig: imageCapability(4) },
];

const config = {
    channels: [{
        id: "managed",
        name: "系统模型",
        scope: "system",
        baseUrl: "https://example.invalid",
        apiKey: "test",
        apiFormat: "openai",
        models: profiles.map((item) => item.model),
        modelProfiles: profiles,
    }],
    models: [],
} as unknown as AiConfig;

const uhship = encodeChannelModel("managed", "rh-midjourney-v8.2-fast-t2i");
const textOnly = encodeChannelModel("managed", "rh-text-only-t2i");
const platformEdit = encodeChannelModel("managed", "rh-platform-edit-i2i");

function imageNode(id: string, status: "idle" | "success"): CanvasNodeData {
    return {
        id,
        type: CanvasNodeType.Image,
        title: id,
        position: { x: 0, y: 0 },
        width: 320,
        height: 240,
        metadata: status === "idle" ? { status } : { status, content: `/api/resources/${id}/file`, storageKey: `resource:${id}`, mimeType: "image/png" },
    };
}

function reference(id: string) {
    return { id, name: `${id}.png`, type: "image/png", dataUrl: `/api/resources/${id}/file`, storageKey: `resource:${id}` };
}

function resetCanvas(source: CanvasNodeData, references: CanvasNodeData[]) {
    useCanvasStore.setState({
        projects: [{
            id: "canvas-1",
            title: "画布",
            createdAt: "2026-01-01",
            updatedAt: "2026-01-01",
            revision: 1,
            nodes: [source, ...references],
            connections: [],
            chatSessions: [],
            activeChatId: null,
            backgroundMode: "grid",
            showImageInfo: false,
            viewport: { x: 0, y: 0, k: 1 },
            directorScenes: [],
        }],
    });
}

afterEach(() => {
    setCanvasFeatureModels({});
    useCanvasStore.setState({ projects: [] });
});

test("executor keeps Uhship V8.2 and two reference images on the selected model", async () => {
    setCanvasFeatureModels({ "image.edit": platformEdit });
    const source = imageNode("source", "idle");
    const refs = [imageNode("ref-1", "success"), imageNode("ref-2", "success")];
    resetCanvas(source, refs);
    let capturedNodes: CanvasNodeData[] = [];
    const stop = new Error("stop before upstream");
    let submissions = 0;

    await expect(executeImageGeneration({
        pageUi: createCanvasPageUiStore(),
        nodeId: source.id,
        sourceNode: source,
        canvasNodes: [source, ...refs],
        canvasConnections: [],
        prompt: "保持两个角色，生成 4:3 画面",
        effectivePrompt: "保持两个角色，生成 4:3 画面",
        generationConfig: { ...config, model: uhship, imageModel: uhship, size: "4:3", count: "1", quality: "auto", imageOutputFormat: "png" },
        generationContext: { referenceImages: [reference("ref-1"), reference("ref-2")], referenceVideos: [], referenceAudios: [] },
        controller: new AbortController(),
        projectId: "canvas-1",
        clientOperationId: "route-test-uhship",
        nodesRef: { current: [source, ...refs] },
        setNodes: (value) => { capturedNodes = typeof value === "function" ? value(capturedNodes) : value; },
        setConnections: () => undefined,
        startGenerationRequest: () => { submissions += 1; throw stop; },
        finishGenerationRequest: () => undefined,
        bindGenerationTask: () => undefined,
        applyGenerationTaskResult: async () => undefined,
        showError: () => undefined,
        registerPendingNodeIds: () => undefined,
        styleMetadata: {},
        skillMetadata: {},
    } as unknown as CanvasGenerationExecution)).rejects.toBe(stop);

    const generated = capturedNodes.find((node) => node.metadata?.generatedFromNodeId === source.id);
    expect(submissions).toBe(1);
    expect(generated?.metadata?.model).toBe(uhship);
    expect(generated?.metadata?.size).toBe("4:3");
});

test("executor blocks a family switch until the user confirms a new quote", async () => {
    setCanvasFeatureModels({ "image.edit": platformEdit });
    const source = imageNode("source", "idle");
    const refs = [imageNode("ref-1", "success")];
    resetCanvas(source, refs);
    let capturedNodes: CanvasNodeData[] = [source, ...refs];
    let submissions = 0;
    const errors: string[] = [];

    await executeImageGeneration({
        pageUi: createCanvasPageUiStore(),
        nodeId: source.id,
        sourceNode: source,
        canvasNodes: [source, ...refs],
        canvasConnections: [],
        prompt: "读取参考图",
        effectivePrompt: "读取参考图",
        generationConfig: { ...config, model: textOnly, imageModel: textOnly, size: "4:3", count: "1" },
        generationContext: { referenceImages: [reference("ref-1")], referenceVideos: [], referenceAudios: [] },
        controller: new AbortController(),
        projectId: "canvas-1",
        clientOperationId: "route-test-switch",
        nodesRef: { current: [source, ...refs] },
        setNodes: (value) => { capturedNodes = typeof value === "function" ? value(capturedNodes) : value; },
        setConnections: () => undefined,
        startGenerationRequest: () => { submissions += 1; },
        finishGenerationRequest: () => undefined,
        bindGenerationTask: () => undefined,
        applyGenerationTaskResult: async () => undefined,
        showError: (message) => errors.push(message),
        registerPendingNodeIds: () => undefined,
        styleMetadata: {},
        skillMetadata: {},
    } as unknown as CanvasGenerationExecution);

    expect(submissions).toBe(0);
    expect(capturedNodes).toHaveLength(2);
    expect(capturedNodes.find((node) => node.id === source.id)?.metadata?.model).toBeUndefined();
    expect(capturedNodes.find((node) => node.id === source.id)?.metadata?.generationPreflightError).toContain("未提交任务，也未扣费");
    expect(errors.at(-1)).toContain("切换模型后重新报价");
});

test("executor treats an undeclared default capability as unknown instead of text-only", async () => {
    const undeclaredModel = encodeChannelModel("custom", "rh-unversioned-t2i");
    const undeclaredConfig = {
        channels: [{
            id: "custom",
            name: "自定义模型",
            scope: "user",
            baseUrl: "https://example.invalid",
            apiKey: "test",
            apiFormat: "openai",
            models: ["rh-unversioned-t2i"],
            modelProfiles: [{
                model: "rh-unversioned-t2i",
                displayName: "未声明能力的图片模型",
                capability: "image",
                capabilityConfig: imageCapability(0),
            }],
        }],
        models: [],
    } as unknown as AiConfig;
    const source = imageNode("source", "idle");
    const refs = [imageNode("ref-1", "success")];
    resetCanvas(source, refs);
    let capturedNodes: CanvasNodeData[] = [];
    const stop = new Error("stop before upstream");

    await expect(executeImageGeneration({
        pageUi: createCanvasPageUiStore(),
        nodeId: source.id,
        sourceNode: source,
        canvasNodes: [source, ...refs],
        canvasConnections: [],
        prompt: "使用未声明能力的模型读取参考图",
        effectivePrompt: "使用未声明能力的模型读取参考图",
        generationConfig: { ...undeclaredConfig, model: undeclaredModel, imageModel: undeclaredModel, size: "1:1", count: "1" },
        generationContext: { referenceImages: [reference("ref-1")], referenceVideos: [], referenceAudios: [] },
        controller: new AbortController(),
        projectId: "canvas-1",
        clientOperationId: "route-test-undeclared",
        nodesRef: { current: [source, ...refs] },
        setNodes: (value) => { capturedNodes = typeof value === "function" ? value(capturedNodes) : value; },
        setConnections: () => undefined,
        startGenerationRequest: () => { throw stop; },
        finishGenerationRequest: () => undefined,
        bindGenerationTask: () => undefined,
        applyGenerationTaskResult: async () => undefined,
        showError: () => undefined,
        registerPendingNodeIds: () => undefined,
        styleMetadata: {},
        skillMetadata: {},
    } as unknown as CanvasGenerationExecution)).rejects.toBe(stop);

    expect(capturedNodes.find((node) => node.metadata?.generatedFromNodeId === source.id)?.metadata?.model).toBe(undeclaredModel);
});

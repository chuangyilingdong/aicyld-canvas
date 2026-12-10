import { expect, test } from "bun:test";

import { buildNodeGenerationContext, inspectNodeGenerationMentions } from "@/components/canvas/canvas-node-generation";
import { collectUpstreamVideoNodes } from "@/lib/canvas/canvas-resource-references";
import { runCanvasUploadsWithConcurrency } from "@/pages/canvas/canvas-upload-concurrency";
import type { Asset, TextAsset } from "@/stores/asset-types";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function targetNode(): CanvasNodeData {
    return {
        id: "target",
        type: CanvasNodeType.Video,
        title: "目标视频",
        position: { x: 0, y: 0 },
        width: 320,
        height: 180,
        metadata: { prompt: "保持人物一致" },
    };
}

function textAsset(id: string, content: string): TextAsset {
    return {
        id,
        kind: "text",
        title: id,
        coverUrl: "",
        tags: [],
        data: { content },
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
    };
}

test("mention inspection only materializes assets explicitly referenced by the prompt", () => {
    const used = textAsset("used", "引用中的正文");
    const unread = {
        get id() { return "unused"; },
        get kind() { return "text" as const; },
        get title(): string { throw new Error("unreferenced asset title was read"); },
        get coverUrl(): string { return ""; },
        get tags(): string[] { return []; },
        get data(): { content: string } { throw new Error("unreferenced asset data was read"); },
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
    } as Asset;

    const result = inspectNodeGenerationMentions(
        "target",
        [targetNode()],
        [],
        "使用 @[asset:used] 保持服装一致",
        [used, unread],
    );

    expect(result.unresolved).toEqual([]);
    expect(result.hasResolved).toBe(true);
});

test("missing explicit asset references remain unresolved", () => {
    const result = inspectNodeGenerationMentions(
        "target",
        [targetNode()],
        [],
        "使用 @[asset:missing] 保持服装一致",
        [textAsset("unused", "不应参与检查")],
    );

    expect(result.hasResolved).toBe(false);
    expect(result.unresolved).toEqual(["@[asset:missing]"]);
});

test("explicit node mentions retain bound Ark asset IDs without materializing unrelated assets", () => {
    const image: CanvasNodeData = {
        id: "image",
        type: CanvasNodeType.Image,
        title: "人物图",
        position: { x: 0, y: 0 },
        width: 320,
        height: 320,
        metadata: { content: "data:image/png;base64,AA", assetId: "bound" },
    };
    const boundAsset: Asset = {
        id: "bound",
        kind: "image",
        title: "已同步人物图",
        arkAssetId: "ark-bound",
        coverUrl: "",
        tags: [],
        data: { dataUrl: "data:image/png;base64,AA", width: 1, height: 1, bytes: 1, mimeType: "image/png" },
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
    };

    const context = buildNodeGenerationContext("target", [image, targetNode()], [], "参考 @[node:image]", [boundAsset]);

    expect(context.referenceImages.map((item) => item.id)).toEqual(["image"]);
    expect(context.referenceImages[0]?.arkAssetId).toBe("ark-bound");
});

test("canvas batch uploads use bounded concurrency and finish every item", async () => {
    let active = 0;
    let maxActive = 0;
    const completed: number[] = [];

    await runCanvasUploadsWithConcurrency([1, 2, 3, 4, 5, 6, 7], async (item) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        completed.push(item);
        active -= 1;
    });

    expect(maxActive).toBeLessThanOrEqual(3);
    expect(completed.sort((left, right) => left - right)).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

test("upstream video collection stays linear across a 5,000-node chain", () => {
    const nodeCount = 5_000;
    const nodes: CanvasNodeData[] = Array.from({ length: nodeCount }, (_, index) => ({
        id: `video-${index}`,
        type: CanvasNodeType.Video,
        title: `视频 ${index}`,
        position: { x: index * 10, y: 0 },
        width: 320,
        height: 180,
        metadata: { content: `https://cdn.example.com/${index}.mp4` },
    }));
    const connections = Array.from({ length: nodeCount - 1 }, (_, index) => ({
        id: `edge-${index}`,
        fromNodeId: `video-${index}`,
        toNodeId: `video-${index + 1}`,
    }));

    const startedAt = performance.now();
    const result = collectUpstreamVideoNodes(`video-${nodeCount - 1}`, nodes, connections);
    const elapsedMs = performance.now() - startedAt;

    expect(result).toHaveLength(nodeCount);
    expect(result[0]?.id).toBe(`video-${nodeCount - 1}`);
    expect(result.at(-1)?.id).toBe("video-0");
    expect(elapsedMs).toBeLessThan(100);
});

test("reference validation keeps 10,000 nodes and 20,000 assets within the release budget", () => {
    const nodes: CanvasNodeData[] = Array.from({ length: 10_000 }, (_, index) => ({
        id: `node-${index}`,
        type: index === 0 ? CanvasNodeType.Video : CanvasNodeType.Text,
        title: `节点 ${index}`,
        position: { x: index * 20, y: 0 },
        width: 320,
        height: 180,
        metadata: { content: index === 0 ? "" : `文本 ${index}` },
    }));
    const assets: Asset[] = Array.from({ length: 20_000 }, (_, index) => textAsset(`asset-${index}`, `素材 ${index}`));
    const median = (samples: number[]) => {
        samples.sort((left, right) => left - right);
        return samples[Math.floor(samples.length / 2)];
    };
    const measure = (prompt: string) => median(Array.from({ length: 3 }, () => {
        const startedAt = performance.now();
        inspectNodeGenerationMentions("node-0", nodes, [], prompt, assets);
        return performance.now() - startedAt;
    }));

    const withoutReferences = measure("根据分镜生成视频");
    expect(inspectNodeGenerationMentions("node-0", nodes, [], "@[asset:asset-19999] 保持服装一致", assets).unresolved).toEqual([]);
    const withOneAsset = measure("@[asset:asset-19999] 保持服装一致");

    expect(withoutReferences).toBeLessThan(20);
    expect(withOneAsset).toBeLessThan(50);
});

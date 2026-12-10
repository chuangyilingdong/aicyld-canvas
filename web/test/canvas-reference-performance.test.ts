import { expect, test } from "bun:test";

import { buildNodeGenerationContext, inspectNodeGenerationMentions } from "@/components/canvas/canvas-node-generation";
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

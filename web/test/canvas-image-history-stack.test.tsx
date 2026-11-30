import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";

import { CanvasHistoryStackBadge, CanvasHistoryStackFrame } from "@/components/canvas/canvas-node-history-stack";
import { activeImageHistoryIndex, resolveCanvasNodeImageHistory, stepCanvasNodeImageHistory } from "@/lib/canvas/canvas-image-history";
import { canvasThemes } from "@/lib/canvas-theme";
import { buildGenerationTaskNodeResult } from "@/lib/canvas/canvas-generation-task-sync";
import { CanvasNodeType, type CanvasImageHistoryItem, type CanvasNodeData } from "@/types/canvas";
import type { GenerationTask } from "@/services/api/task-center";

const history: CanvasImageHistoryItem[] = [
    { id: "v1", storageKey: "resource:v1", content: "/api/resources/v1/file", createdAt: "2026-11-30T10:00:00Z", naturalWidth: 1280, naturalHeight: 720 },
    { id: "v2", storageKey: "resource:v2", content: "/api/resources/v2/file", createdAt: "2026-11-30T10:01:00Z", naturalWidth: 1920, naturalHeight: 1080 },
];

const node: CanvasNodeData = {
    id: "image-1",
    type: CanvasNodeType.Image,
    title: "版本测试图",
    position: { x: 0, y: 0 },
    width: 480,
    height: 270,
    metadata: {
        status: "success",
        storageKey: "resource:v2",
        content: "/api/resources/v2/file",
        naturalWidth: 1920,
        naturalHeight: 1080,
        imageHistory: history,
    },
};

describe("canvas image history stack", () => {
    test("resolves, displays and switches image history", () => {
        const items = resolveCanvasNodeImageHistory(node);
        expect(items.map((item) => item.storageKey)).toEqual(["resource:v1", "resource:v2"]);
        expect(activeImageHistoryIndex(node, items)).toBe(1);

        const previous = stepCanvasNodeImageHistory(node, -1);
        expect(previous.metadata?.status).toBe("success");
        expect(previous.metadata?.storageKey).toBe("resource:v1");
        expect(previous.metadata?.naturalWidth).toBe(1280);
        expect(previous.metadata?.imageHistory).toHaveLength(2);

        const badge = renderToStaticMarkup(
            <CanvasHistoryStackBadge node={node} theme={canvasThemes.dark} interactiveSwitch onStepHistory={() => {}} />,
        );
        expect(badge).toContain("2/2");
        expect(badge).toContain("切换上一版生成图");
        expect(badge).toContain("切换下一版生成图");

        const stack = renderToStaticMarkup(
            <CanvasHistoryStackFrame items={items} activeIndex={1} theme={canvasThemes.dark}>
                <div>current image</div>
            </CanvasHistoryStackFrame>,
        );
        expect(stack).toContain("data-history-stack-layer");
        expect(stack).toContain("current image");
    });

    test("archives the outgoing image before applying a regenerated result", async () => {
        const task: GenerationTask = {
            id: "task-v3",
            type: "canvas_image",
            status: "succeeded",
            prompt: "第三版",
            model: "image-model",
            attempts: 1,
            createdAt: "2026-11-30T10:02:00Z",
            completedAt: "2026-11-30T10:02:10Z",
            resultJson: JSON.stringify({ mode: "image", images: [{ dataUrl: "data:image/png;base64,new", width: 1600, height: 900, bytes: 4096, mimeType: "image/png" }] }),
        };
        const updated = await buildGenerationTaskNodeResult(node, task, [node], {
            resolveImageUrl: async () => "data:image/png;base64,new",
            uploadImage: async () => ({ url: "/api/resources/v3/file", storageKey: "resource:v3", width: 1600, height: 900, bytes: 4096, mimeType: "image/png" }),
            resolveMediaUrl: async () => "",
            storeGeneratedVideo: async () => ({ url: "", storageKey: "" }),
            storeGeneratedAudio: async () => ({ url: "", storageKey: "" }),
            fetchBlob: async () => new Blob(),
        });
        expect(updated.metadata?.storageKey).toBe("resource:v3");
        expect(updated.metadata?.imageHistory?.some((item) => item.storageKey === "resource:v2")).toBe(true);
        expect(resolveCanvasNodeImageHistory(updated).map((item) => item.storageKey)).toEqual(["resource:v1", "resource:v2", "resource:v3"]);
    });

    test("keeps image content and node badge wired to the shared history contract", () => {
        const content = readFileSync(new URL("../src/components/canvas/canvas-node-content.tsx", import.meta.url), "utf8");
        const canvasNode = readFileSync(new URL("../src/components/canvas/canvas-node.tsx", import.meta.url), "utf8");
        expect(content).toContain("CanvasHistoryStackFrame");
        expect(content).toContain("activeImageHistoryIndex(node, historyItems)");
        expect(canvasNode).toContain("CanvasHistoryStackBadge");
        expect(canvasNode).toContain("stepCanvasNodeImageHistory");
    });
});

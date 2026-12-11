import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { generationTaskMetadata } from "@/lib/canvas/canvas-project-generation";
import { canvasGenerationTaskNodes } from "@/pages/canvas/canvas-generation-failure";
import type { GenerationTask } from "@/services/api/task-center";
import {
    generationTaskTelemetry,
    getGenerationTaskTelemetry,
    publishGenerationTaskTelemetry,
    useGenerationTaskTelemetryStore,
} from "@/stores/use-generation-task-telemetry";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function imageNode(metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    return {
        id: "image-1",
        type: CanvasNodeType.Image,
        title: "生成图",
        position: { x: 0, y: 0 },
        width: 320,
        height: 320,
        metadata: {
            status: "loading",
            prompt: "猫",
            content: "resource:source",
            storageKey: "resource:source",
            ...metadata,
        },
    };
}

function task(patch: Partial<GenerationTask> = {}): GenerationTask {
    return {
        id: "task-1",
        type: "canvas_image",
        status: "running",
        progress: 30,
        stage: "generating",
        prompt: "猫",
        attempts: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:02.000Z",
        ...patch,
    } as GenerationTask;
}

beforeEach(() => {
    useGenerationTaskTelemetryStore.setState({ byTask: {} });
});

describe("generation task telemetry", () => {
    test("running progress and stage stay out of canvas node metadata", () => {
        const metadata = generationTaskMetadata(task());
        expect(metadata).toMatchObject({
            taskId: "task-1",
            taskType: "canvas_image",
            taskProvider: undefined,
            taskProgress: undefined,
            taskStage: undefined,
            taskUpdatedAt: undefined,
            taskStatus: undefined,
        });
    });

    test("polling progress does not change the node array", () => {
        const initial = task();
        const bound = canvasGenerationTaskNodes([imageNode()], "image-1", initial);
        const progressed = canvasGenerationTaskNodes(bound, "image-1", task({
            progress: 70,
            stage: "rendering",
            updatedAt: "2026-01-01T00:00:08.000Z",
        }));
        expect(progressed).toBe(bound);
        expect(progressed[0]?.metadata?.taskProgress).toBeUndefined();
        expect(progressed[0]?.metadata?.taskStage).toBeUndefined();
        expect(progressed[0]?.metadata?.taskUpdatedAt).toBeUndefined();
    });

    test("terminal facts are persisted once while live telemetry remains in memory", () => {
        const initial = canvasGenerationTaskNodes([imageNode()], "image-1", task());
        const completed = task({
            status: "succeeded",
            progress: 100,
            stage: "completed",
            completedAt: "2026-01-01T00:00:10.000Z",
            providerRequestId: "req-1",
            outputs: [{ outputIndex: 0, mediaType: "image", materializedAssetId: "asset-1" }],
        });
        const terminal = canvasGenerationTaskNodes(initial, "image-1", completed);
        expect(terminal).not.toBe(initial);
        expect(terminal[0]?.metadata).toMatchObject({
            taskId: "task-1",
            taskStatus: "succeeded",
            taskCompletedAt: "2026-01-01T00:00:10.000Z",
            taskProgress: undefined,
            taskStage: undefined,
            taskUpdatedAt: undefined,
        });

        const repeated = canvasGenerationTaskNodes(terminal, "image-1", completed);
        expect(repeated).toBe(terminal);
    });

    test("the transient store keeps only the latest task fields", () => {
        publishGenerationTaskTelemetry(task());
        const first = getGenerationTaskTelemetry("task-1");
        expect(first).toMatchObject({ status: "running", progress: 30, stage: "generating" });

        const beforeNoop = useGenerationTaskTelemetryStore.getState().byTask;
        publishGenerationTaskTelemetry(task());
        expect(useGenerationTaskTelemetryStore.getState().byTask).toBe(beforeNoop);

        publishGenerationTaskTelemetry(task({ progress: 65, stage: "rendering", updatedAt: "2026-01-01T00:00:05.000Z" }));
        expect(getGenerationTaskTelemetry("task-1")).toMatchObject({ progress: 65, stage: "rendering", updatedAt: "2026-01-01T00:00:05.000Z" });
        expect(generationTaskTelemetry(task())).toMatchObject({ taskId: "task-1", status: "running" });
    });

    test("task transport publishes telemetry and canvas UI reads it", () => {
        const root = new URL("../src/", import.meta.url);
        const transport = readFileSync(new URL("services/api/task-center.ts", root), "utf8");
        expect(transport).toContain("publishGenerationTaskTelemetry(task)");
        expect(transport).toContain("publishTextTaskUpdate(lastTask)");
        const progress = readFileSync(new URL("components/canvas/canvas-node-generation-progress.tsx", root), "utf8");
        expect(progress).toContain("useGenerationTaskTelemetry(taskId)");
        const storyboard = readFileSync(new URL("pages/canvas/use-canvas-storyboard.ts", root), "utf8");
        expect(storyboard).toContain("Live progress is published to the non-persisted telemetry");
        expect(storyboard).not.toContain("onTaskUpdate: (next) =>");
    });
});

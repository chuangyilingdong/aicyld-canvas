import { describe, expect, test } from "bun:test";
import type { AxiosRequestConfig, AxiosResponse } from "axios";

import { apiClient, type BackendEnvelope } from "@/services/api/request";
import { createGenerationTask, findGenerationTaskByOperation, TASK_ADMISSION_TIMEOUT_MS, type CreateTaskInput, type GenerationTask } from "@/services/api/task-center";

const task: GenerationTask = {
    id: "task-1",
    type: "canvas_video",
    status: "queued",
    prompt: "fixture",
    attempts: 1,
    createdAt: "2026-12-04T06:09:42Z",
    updatedAt: "2026-12-04T06:09:42Z",
};

describe("generation admission transport", () => {
    test("create and operation receipt use a bounded admission timeout instead of the 4s generic timeout", async () => {
        const originalRequest = apiClient.request.bind(apiClient);
        const captured: AxiosRequestConfig[] = [];
        apiClient.request = (async <T, R = AxiosResponse<T>>(config: AxiosRequestConfig) => {
            captured.push(config);
            const envelope: BackendEnvelope<GenerationTask> = { code: 0, data: task, msg: "ok" };
            return { data: envelope, status: 200, statusText: "OK", headers: {}, config } as unknown as R;
        }) as typeof apiClient.request;
        try {
            await createGenerationTask({ prompt: "fixture" } as CreateTaskInput);
            await findGenerationTaskByOperation("canvas:operation", "canvas-1");
            expect(captured).toHaveLength(2);
            expect(captured[0].url).toBe("/tasks");
            expect(captured[1].url).toBe("/tasks/by-operation/canvas%3Aoperation");
            expect(TASK_ADMISSION_TIMEOUT_MS).toBeGreaterThan(apiClient.defaults.timeout || 0);
            expect(TASK_ADMISSION_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
            expect(captured[0].timeout).toBe(TASK_ADMISSION_TIMEOUT_MS);
            expect(captured[1].timeout).toBe(TASK_ADMISSION_TIMEOUT_MS);
        } finally {
            apiClient.request = originalRequest;
        }
    });
});

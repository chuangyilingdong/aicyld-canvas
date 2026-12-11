import { describe, expect, test } from "bun:test";
import type { InternalAxiosRequestConfig } from "axios";

import { getActiveUserScope, setActiveUserScope } from "../src/lib/user-scope";
import { apiClient } from "../src/services/api/request";
import { createGenerationTaskSubscriptionService, listGenerationTasks, queryGenerationTasksBatch, type GenerationTask } from "../src/services/api/task-center";

function makeTask(id: string, overrides: Partial<GenerationTask> = {}): GenerationTask {
    return {
        id,
        type: "canvas_image",
        status: "running",
        prompt: `prompt-${id}`,
        attempts: 1,
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
        ...overrides,
    };
}

async function flushMicrotasks(rounds = 12) {
    for (let index = 0; index < rounds; index += 1) await Promise.resolve();
}

function createFakeTimerHarness() {
    let nextId = 1;
    const timers = new Map<number, { callback: () => void; delayMs: number }>();
    const scheduledDelays: number[] = [];
    const setTimer = (callback: () => void, delayMs: number) => {
        const id = nextId++;
        timers.set(id, { callback, delayMs });
        scheduledDelays.push(delayMs);
        return id as unknown as ReturnType<typeof setTimeout>;
    };
    const clearTimer = (timer: ReturnType<typeof setTimeout>) => {
        timers.delete(timer as unknown as number);
    };
    const runNextTimer = async () => {
        const first = timers.entries().next();
        if (first.done) throw new Error("expected a scheduled timer");
        const [id, entry] = first.value;
        timers.delete(id);
        entry.callback();
        await flushMicrotasks(24);
    };
    return { setTimer, clearTimer, timers, scheduledDelays, runNextTimer };
}

describe("batched generation task subscription", () => {
    test("coalesces 116 subscribers into 50 + 50 + 16 batch queries and skips unchanged updates", async () => {
        const harness = createFakeTimerHarness();
        const batchCalls: string[][] = [];
        const snapshots = new Map<string, GenerationTask>();
        for (let index = 0; index < 116; index += 1) {
            const id = `task-${String(index).padStart(3, "0")}`;
            snapshots.set(id, makeTask(id, { progress: 10 }));
        }
        const service = createGenerationTaskSubscriptionService({
            queryTask: async (id) => snapshots.get(id)!,
            queryTasksBatch: async (ids) => {
                batchCalls.push([...ids]);
                return ids.map((id) => snapshots.get(id)!).filter(Boolean);
            },
            waitTask: async () => {
                throw new Error("batched subscription should not invoke waitTask");
            },
            pollIntervalMs: 2_000,
            setTimer: harness.setTimer,
            clearTimer: harness.clearTimer,
        });
        const received = new Map<string, GenerationTask[]>();
        const unsubscribe: Array<() => void> = [];
        for (let index = 0; index < 116; index += 1) {
            const id = `task-${String(index).padStart(3, "0")}`;
            received.set(id, []);
            unsubscribe.push(service.subscribe([id], (task) => received.get(id)!.push(task)));
        }

        await flushMicrotasks(36);
        expect(batchCalls.map((chunk) => chunk.length)).toEqual([50, 50, 16]);
        expect(received.get("task-000")).toHaveLength(1);
        expect(received.get("task-115")).toHaveLength(1);
        expect(harness.scheduledDelays).toEqual([2_000]);

        await harness.runNextTimer();
        expect(batchCalls).toHaveLength(6);
        expect(received.get("task-000")).toHaveLength(1);
        expect(received.get("task-055")).toHaveLength(1);

        snapshots.set("task-055", makeTask("task-055", { progress: 65, updatedAt: "2026-12-10T00:00:05.000Z" }));
        await harness.runNextTimer();
        expect(received.get("task-000")).toHaveLength(1);
        expect(received.get("task-055")).toHaveLength(2);
        expect(received.get("task-055")?.[1]?.progress).toBe(65);
        unsubscribe.forEach((stop) => stop());
        await flushMicrotasks();
    });

    test("shares one observation between subscribers and keeps an in-flight poll across a fast reconnect", async () => {
        let queries = 0;
        const service = createGenerationTaskSubscriptionService({
            queryTask: async () => {
                queries += 1;
                return makeTask("shared-task");
            },
            queryTasksBatch: async () => {
                queries += 1;
                return [makeTask("shared-task")];
            },
            waitTask: async () => {
                throw new Error("unexpected waitTask");
            },
            pollIntervalMs: 60_000,
        });
        const first: GenerationTask[] = [];
        const second: GenerationTask[] = [];
        const disconnectFirst = service.subscribe(["shared-task"], (task) => first.push(task));
        const disconnectSecond = service.subscribe(["shared-task"], (task) => second.push(task));
        await flushMicrotasks(24);
        disconnectFirst();
        const reconnect = service.subscribe(["shared-task"], (task) => second.push(task));
        await flushMicrotasks(12);
        expect(queries).toBe(1);
        expect(first).toHaveLength(1);
        expect(second.length).toBeGreaterThanOrEqual(2);
        disconnectSecond();
        reconnect();
        await flushMicrotasks();
    });

    test("aborts an in-flight batch request when the final subscriber leaves", async () => {
        const harness = createFakeTimerHarness();
        let capturedSignal: AbortSignal | undefined;
        let resolveRequest!: () => void;
        const service = createGenerationTaskSubscriptionService({
            queryTask: async () => makeTask("unused"),
            queryTasksBatch: async (_ids, options) => {
                capturedSignal = options?.signal;
                await new Promise<void>((resolve) => {
                    resolveRequest = resolve;
                });
                return [makeTask("inflight-task")];
            },
            waitTask: async () => {
                throw new Error("unexpected waitTask");
            },
            setTimer: harness.setTimer,
            clearTimer: harness.clearTimer,
        });
        const unsubscribe = service.subscribe(["inflight-task"], () => undefined);
        await flushMicrotasks(12);
        expect(capturedSignal?.aborted).toBe(false);
        unsubscribe();
        await flushMicrotasks(12);
        expect(capturedSignal?.aborted).toBe(true);
        resolveRequest();
        await flushMicrotasks();
    });

    test("backs off with jitter and returns to the normal interval after recovery", async () => {
        const runBackoffSample = async (randomValue: number) => {
            const harness = createFakeTimerHarness();
            let failures = 0;
            const service = createGenerationTaskSubscriptionService({
                queryTask: async () => makeTask("unused"),
                queryTasksBatch: async () => {
                    failures += 1;
                    if (failures <= 3) throw new Error(`transient-${failures}`);
                    return [makeTask("flaky-task", { progress: 25 })];
                },
                waitTask: async () => {
                    throw new Error("unexpected waitTask");
                },
                baseRetryDelayMs: 1_000,
                maxRetryDelayMs: 10_000,
                pollIntervalMs: 2_000,
                random: () => randomValue,
                setTimer: harness.setTimer,
                clearTimer: harness.clearTimer,
            });
            const unsubscribe = service.subscribe(["flaky-task"], () => undefined);
            await flushMicrotasks(24);
            await harness.runNextTimer();
            await harness.runNextTimer();
            await harness.runNextTimer();
            unsubscribe();
            await flushMicrotasks();
            expect(harness.timers.size).toBe(0);
            return harness.scheduledDelays;
        };

        expect(await runBackoffSample(0)).toEqual([750, 1_500, 3_000, 2_000]);
        expect(await runBackoffSample(1)).toEqual([1_250, 2_500, 5_000, 2_000]);
    });

    test("uses the hidden interval while the page is hidden and refreshes immediately when visible", async () => {
        const harness = createFakeTimerHarness();
        let hidden = true;
        let visibilityListener: (() => void) | undefined;
        let batchCalls = 0;
        const service = createGenerationTaskSubscriptionService({
            queryTask: async () => makeTask("unused"),
            queryTasksBatch: async () => {
                batchCalls += 1;
                return [makeTask("visibility-task")];
            },
            waitTask: async () => {
                throw new Error("unexpected waitTask");
            },
            pollIntervalMs: 2_000,
            hiddenPollIntervalMs: 30_000,
            isDocumentHidden: () => hidden,
            watchVisibility: (listener) => {
                visibilityListener = listener;
                return () => {
                    visibilityListener = undefined;
                };
            },
            setTimer: harness.setTimer,
            clearTimer: harness.clearTimer,
        });
        const unsubscribe = service.subscribe(["visibility-task"], () => undefined);
        await flushMicrotasks(24);
        expect(batchCalls).toBe(1);
        expect(harness.scheduledDelays).toEqual([30_000]);

        hidden = false;
        visibilityListener?.();
        await flushMicrotasks(24);
        expect(batchCalls).toBe(2);
        expect(harness.scheduledDelays).toEqual([30_000, 2_000]);
        unsubscribe();
        await flushMicrotasks();
    });

    test("stops polling a task missing from three consecutive batch responses", async () => {
        const harness = createFakeTimerHarness();
        let polls = 0;
        const service = createGenerationTaskSubscriptionService({
            queryTask: async (id) => makeTask(id),
            queryTasksBatch: async () => {
                polls += 1;
                return [];
            },
            waitTask: async () => {
                throw new Error("unexpected waitTask");
            },
            pollIntervalMs: 1_000,
            setTimer: harness.setTimer,
            clearTimer: harness.clearTimer,
        });
        const unsubscribe = service.subscribe(["ghost-task"], () => undefined);
        await flushMicrotasks(24);
        await harness.runNextTimer();
        await harness.runNextTimer();
        expect(polls).toBe(3);
        expect(harness.timers.size).toBe(0);
        unsubscribe();
        await flushMicrotasks();
    });
});

describe("task batch HTTP contract", () => {
    test("queryGenerationTasksBatch chunks 116 IDs into three GET /tasks?ids= requests", async () => {
        const requests: Array<{ method?: string; url?: string; ids?: string }> = [];
        const previousAdapter = apiClient.defaults.adapter;
        apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
            const ids = typeof config.params?.ids === "string" ? config.params.ids : "";
            requests.push({ method: config.method, url: config.url, ids });
            return {
                data: {
                    code: 0,
                    data: ids
                        .split(",")
                        .filter(Boolean)
                        .map((id) => makeTask(id)),
                    msg: "ok",
                },
                status: 200,
                statusText: "OK",
                headers: {},
                config,
            };
        };
        try {
            const ids = Array.from({ length: 116 }, (_, index) => `task-${index}`);
            const rows = await queryGenerationTasksBatch([...ids, "task-0", " "]);
            expect(rows).toHaveLength(116);
            expect(requests).toHaveLength(3);
            expect(requests.map((request) => request.ids?.split(",").length)).toEqual([50, 50, 16]);
            expect(requests.every((request) => request.method === "get" && request.url === "/tasks")).toBe(true);
        } finally {
            apiClient.defaults.adapter = previousAdapter;
        }
    });

    test("coalesces identical in-flight list reads and isolates one consumer's cancellation", async () => {
        const previousAdapter = apiClient.defaults.adapter;
        let requests = 0;
        let capturedSignal: AbortSignal | undefined;
        let resolveRequest!: () => void;
        apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
            requests += 1;
            capturedSignal = config.signal as AbortSignal;
            await new Promise<void>((resolve) => {
                resolveRequest = resolve;
            });
            return {
                data: { code: 0, data: [makeTask("list-task", { projectId: "coalesced-project" })], msg: "ok" },
                status: 200,
                statusText: "OK",
                headers: {},
                config,
            };
        };
        try {
            const firstController = new AbortController();
            const secondController = new AbortController();
            const first = listGenerationTasks(77, { projectId: "coalesced-project" }, undefined, firstController.signal);
            const second = listGenerationTasks(77, { projectId: "coalesced-project" }, undefined, secondController.signal);
            firstController.abort();
            await expect(first).rejects.toMatchObject({ name: "AbortError" });
            expect(capturedSignal?.aborted).toBe(false);
            resolveRequest();
            await expect(second).resolves.toHaveLength(1);
            expect(requests).toBe(1);
        } finally {
            apiClient.defaults.adapter = previousAdapter;
        }
    });

    test("aborts the shared list request when its last consumer cancels", async () => {
        const previousAdapter = apiClient.defaults.adapter;
        let capturedSignal: AbortSignal | undefined;
        let resolveRequest!: () => void;
        apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
            capturedSignal = config.signal as AbortSignal;
            await new Promise<void>((resolve) => {
                resolveRequest = resolve;
            });
            return {
                data: { code: 0, data: [], msg: "ok" },
                status: 200,
                statusText: "OK",
                headers: {},
                config,
            };
        };
        try {
            const controller = new AbortController();
            const request = listGenerationTasks(78, { projectId: "last-cancel-project" }, undefined, controller.signal);
            await flushMicrotasks(4);
            controller.abort();
            await expect(request).rejects.toMatchObject({ name: "AbortError" });
            expect(capturedSignal?.aborted).toBe(true);
            resolveRequest();
        } finally {
            apiClient.defaults.adapter = previousAdapter;
        }
    });

    test("never shares identical list reads across workspace scopes", async () => {
        const previousScope = getActiveUserScope();
        const previousAdapter = apiClient.defaults.adapter;
        const resolvers: Array<() => void> = [];
        let requests = 0;
        apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
            requests += 1;
            await new Promise<void>((resolve) => resolvers.push(resolve));
            return {
                data: { code: 0, data: [makeTask("scope-task", { projectId: "scope-project" })], msg: "ok" },
                status: 200,
                statusText: "OK",
                headers: {},
                config,
            };
        };
        try {
            setActiveUserScope("scope-a");
            const first = listGenerationTasks(79, { projectId: "scope-project" });
            await flushMicrotasks(4);
            setActiveUserScope("scope-b");
            const second = listGenerationTasks(79, { projectId: "scope-project" });
            await flushMicrotasks(4);
            expect(requests).toBe(2);
            resolvers.splice(0).forEach((resolve) => resolve());
            await expect(Promise.all([first, second])).resolves.toHaveLength(2);
        } finally {
            resolvers.splice(0).forEach((resolve) => resolve());
            apiClient.defaults.adapter = previousAdapter;
            setActiveUserScope(previousScope);
        }
    });
});

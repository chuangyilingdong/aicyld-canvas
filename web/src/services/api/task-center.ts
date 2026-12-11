import { generationErrorMessage } from "@/lib/generation-error";
import { GENERATION_RESULT_FETCH_STAGE } from "@/lib/generation-delivery-progress";
import { ApiError, http, apiBaseURL, type BackendEnvelope, type HttpRequestConfig } from "@/services/api/request";
import { consumeTaskTextStream, createTaskTextStreamParser, type TaskTextStreamEvent } from "@/services/api/task-text-stream";
import { getDiagnosticTraceId, recordDiagnosticEvent } from "@/services/diagnostics/client-diagnostics";
import { createDiagnosticTrace, diagnosticTraceHeaders } from "@/services/diagnostics/diagnostic-trace";
import { publishGenerationDeliveryProgress } from "@/stores/use-generation-delivery-progress";
import { publishGenerationTaskTelemetry } from "@/stores/use-generation-task-telemetry";
import { beginTaskReferenceObservation, publishTaskReferenceProgress } from "@/services/task-reference-progress";
import { normalizeTaskOutcome, taskOutcomeCopy, type TaskOutcome } from "@/lib/task-outcome";
import { triggerSoundForCompletedTask } from "@/lib/task-completion-sound";
import { getActiveUserScope } from "@/lib/user-scope";
import { createGenerationTaskSubscriptionService } from "@/services/api/task-subscription";

export type { BackendEnvelope } from "@/services/api/request";
export { createGenerationTaskSubscriptionService, type GenerationTaskSubscriptionDependencies } from "@/services/api/task-subscription";

export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type ProviderCancelStatus = "requested" | "confirmed" | "uncertain";
export type GenerationTaskResultState = "NOT_AVAILABLE" | "PENDING_MATERIALIZATION" | "MATERIALIZING" | "READY" | "FAILED_RETRYABLE" | "FAILED_PERMANENT";
export type GenerationTaskOutput = {
    outputIndex: number;
    mediaType: "image" | "video" | "audio";
    providerArtifactRef?: string;
    materializedAssetId?: string;
    materializationErrorCode?: string;
    resourceId?: string;
    label?: string;
    labelKey?: string;
    effectKey?: string;
    targetBinding?: { source?: string; [key: string]: unknown };
};

export type GenerationTaskDeliveryProgress = {
    outputIndex: number;
    downloadedBytes: number;
    /** -1 when the remote size is unknown. */
    totalBytes: number;
    bytesPerSecond: number;
    updatedAt?: number;
    state: "downloading" | "retrying" | "waiting";
};

export type GenerationTask = {
    failureDiagnostics?: import("@/lib/generation-error").GenerationFailureDiagnostics;
    outcome?: import("@/lib/task-outcome").TaskOutcome;
    id: string;
    traceId?: string;
    clientOperationId?: string;
    retryOf?: string;
    attemptGroupId?: string;
    projectId?: string;
    type: string;
    status: TaskStatus;
    progress?: number;
    stage?: string;
    prompt: string;
    operation?: string;
    provider?: string;
    model?: string;
    billingStatus?: "reserved" | "settled" | "refunded" | "refund_pending" | "pending_reconcile" | string;
    billingPoints?: number;
    providerRequestId?: string;
    providerCancelStatus?: ProviderCancelStatus;
    providerCancelError?: string;
    providerCancelAttempts?: number;
    providerCancelRequestedAt?: string;
    providerCancelledAt?: string;
    errorCode?: string;
    officialStatus?: "pending" | "processing" | "completed" | "failed" | "cancelled";
    receiptRecorded?: boolean;
    previewUrl?: string;
    previewKind?: "image" | "video";
    previewPosterUrl?: string;
    inputJson?: string;
    resultJson?: string;
    resultState?: GenerationTaskResultState;
    outputs?: GenerationTaskOutput[];
    /** Present only while the backend is fetching a result to local storage. */
    delivery?: { outputs: GenerationTaskDeliveryProgress[] };
    referenceProgress?: { label: string; phase: "preparing" | "transferring" | "processing"; loadedBytes: number; totalBytes: number; bytesPerSecond: number; startedAt: number; updatedAt: number };
    textDraft?: string;
    error?: string;
    attempts: number;
    startedAt?: string;
    completedAt?: string;
    createdAt: string;
    updatedAt: string;
    clientContext?: {
        source?: string;
        sceneId?: string;
        conversationId?: string;
        messageId?: string;
        nodeId?: string;
        batchIndex?: number;
        batchCount?: number;
        domainProjectId?: string;
        chapterId?: string;
        chapterOperation?: "characters" | "storyboard";
        shotId?: string;
        workflowStepId?: string;
        artifactType?: string;
    };
    created_at?: string;
    updated_at?: string;
};

export type TaskTextDelta = {
    id: string;
    taskId: string;
    sequence: number;
    content: string;
    byteCount: number;
    createdAt: string;
    expiresAt: string;
};

export type TaskTextReplay = {
    deltas: TaskTextDelta[];
    textDraft?: string;
    finalText?: string;
    complete: boolean;
    status: TaskStatus;
    stage?: string;
    progress: number;
    error?: string;
};

export type TaskLog = {
    summary?: string;
    id: string;
    taskId: string;
    level: "info" | "warn" | "error";
    stage: string;
    errorCode?: string;
    provenance: "task_state" | "provider_observation" | "background_reconcile" | "manual_refresh" | "backend";
    observedAt?: string;
    createdAt: string;
};

export const TASK_ADMISSION_TIMEOUT_MS = 120_000;

export type CreateTaskInput = {
    projectId?: string;
    type?: string;
    operation?: string;
    prompt: string;
    provider?: string;
    model?: string;
    logicalModelId?: string;
    input?: Record<string, unknown>;
    /** Quote-only real prompt for advisory prechecks; excluded from the live price key. */
    precheckPrompt?: string;
    /** Quote-only normalized generation parameters for advisory prechecks. */
    precheckParameters?: Record<string, string>;
};
export async function createGenerationTask(input: CreateTaskInput, config?: HttpRequestConfig) {
    const trace = createDiagnosticTrace();
    try {
        const task = await http.post<GenerationTask>("/tasks", input, {
            timeout: TASK_ADMISSION_TIMEOUT_MS,
            ...config,
            headers: { ...(typeof config?.headers === "object" && !Array.isArray(config.headers) ? config.headers : {}), ...diagnosticTraceHeaders(trace) },
        });
        recordDiagnosticEvent({
            level: "info",
            category: "task",
            code: "task_created",
            message: "任务已创建",
            taskId: task.id,
            projectId: task.projectId,
            canvasId: task.projectId,
            nodeId: task.clientContext?.nodeId,
            clientOperationId: task.clientOperationId,
            traceId: task.traceId || trace.traceId || getDiagnosticTraceId(task.id),
        });
        publishGenerationTaskTelemetry(task);
        notifyCanvasTaskCreated(task);
        return task;
    } catch (error) {
        if (error instanceof ApiError && !error.traceId) {
            throw new ApiError(error.message, {
                status: error.status,
                code: error.code,
                reason: error.reason,
                details: error.details,
                requestId: error.requestId,
                traceId: trace.traceId,
                retryable: error.retryable,
                retryAfterMs: error.retryAfterMs,
                cause: error,
            });
        }
        throw error;
    }
}

export type GenerationTaskPageRequest = {
    limit: number;
    projectId?: string;
    activeOnly: boolean;
    cursor?: string;
};

/** A missing receipt never authorizes another paid generation. */
export async function findGenerationTaskByOperation(operationId: string, projectId: string, signal?: AbortSignal): Promise<GenerationTask | undefined> {
    if (typeof operationId !== "string" || !operationId.trim()) throw new Error("缺少提交标识，无法查询原任务");
    try {
        const task = await http.get<GenerationTask>(`/tasks/by-operation/${encodeURIComponent(operationId)}`, { params: { projectId }, signal, timeout: TASK_ADMISSION_TIMEOUT_MS });
        publishGenerationTaskTelemetry(task);
        return task;
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) return undefined;
        throw error;
    }
}

type GenerationTaskPage<T> = { tasks: T[]; nextCursor?: string };
type GenerationTaskListOptions = { projectId?: string; activeOnly?: boolean };
type GenerationTaskListDependencies = {
    listBackend?(limit: number, options?: GenerationTaskListOptions, signal?: AbortSignal): Promise<GenerationTask[]>;
    listBackendPage?(request: GenerationTaskPageRequest, signal?: AbortSignal): Promise<GenerationTaskPage<GenerationTask>>;
};

const defaultGenerationTaskListDependencies: GenerationTaskListDependencies = {
    listBackendPage: async (page, signal) => ({
        tasks: await http.get<GenerationTask[]>("/tasks", {
            params: { pageSize: Math.min(page.limit, 100), projectId: page.projectId, activeOnly: page.activeOnly || undefined },
            signal,
        }),
    }),
};

type SharedGenerationTaskListRead = {
    promise: Promise<GenerationTask[]>;
    controller: AbortController;
    consumers: Set<symbol>;
};

const sharedGenerationTaskListReads = new Map<string, SharedGenerationTaskListRead>();

function shareAbortableGenerationTaskList(key: string, signal: AbortSignal | undefined, read: (signal: AbortSignal) => Promise<GenerationTask[]>) {
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
    let shared = sharedGenerationTaskListReads.get(key);
    if (!shared) {
        const controller = new AbortController();
        let entry: SharedGenerationTaskListRead;
        const promise = Promise.resolve()
            .then(() => read(controller.signal))
            .finally(() => {
                if (sharedGenerationTaskListReads.get(key) === entry) sharedGenerationTaskListReads.delete(key);
            });
        entry = { promise, controller, consumers: new Set() };
        shared = entry;
        sharedGenerationTaskListReads.set(key, entry);
    }
    const consumer = Symbol(key);
    const activeShared = shared;
    activeShared.consumers.add(consumer);
    return new Promise<GenerationTask[]>((resolve, reject) => {
        let settled = false;
        const finish = (callback: () => void) => {
            if (settled) return;
            settled = true;
            signal?.removeEventListener("abort", handleAbort);
            callback();
        };
        const handleAbort = () => {
            activeShared.consumers.delete(consumer);
            if (activeShared.consumers.size === 0 && sharedGenerationTaskListReads.get(key) === activeShared) {
                sharedGenerationTaskListReads.delete(key);
                activeShared.controller.abort();
            }
            finish(() => reject(new DOMException("Aborted", "AbortError")));
        };
        signal?.addEventListener("abort", handleAbort, { once: true });
        activeShared.promise.then(
            (tasks) => finish(() => resolve(tasks)),
            (error) => finish(() => reject(error)),
        );
    });
}

export function listGenerationTasks(limit = 30, options?: { projectId?: string; activeOnly?: boolean }, dependencies: GenerationTaskListDependencies = defaultGenerationTaskListDependencies, signal?: AbortSignal) {
    if (dependencies !== defaultGenerationTaskListDependencies) {
        return fetchGenerationTasks(limit, options, dependencies, signal);
    }
    const key = JSON.stringify({
        limit,
        projectId: options?.projectId?.trim() || "",
        activeOnly: options?.activeOnly === true,
        userScope: getActiveUserScope(),
    });
    return shareAbortableGenerationTaskList(key, signal, (sharedSignal) => fetchGenerationTasks(limit, options, dependencies, sharedSignal));
}

async function fetchGenerationTasks(limit: number, options: { projectId?: string; activeOnly?: boolean } | undefined, dependencies: GenerationTaskListDependencies, signal?: AbortSignal) {
    const observationRequest = beginTaskReferenceObservation();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const boundedLimit = Number.isFinite(limit) ? Math.max(1, Math.min(10_000, Math.trunc(limit))) : 30;
    const baseRequest = {
        limit: Math.min(100, boundedLimit),
        ...(options?.projectId ? { projectId: options.projectId } : {}),
        activeOnly: options?.activeOnly === true,
    } satisfies GenerationTaskPageRequest;
    const backendPageReader =
        dependencies.listBackendPage ??
        (async (page: GenerationTaskPageRequest, pageSignal?: AbortSignal) => ({
            tasks:
                (await dependencies.listBackend?.(
                    page.limit,
                    {
                        ...(page.projectId ? { projectId: page.projectId } : {}),
                        activeOnly: page.activeOnly,
                    },
                    pageSignal,
                )) ?? [],
        }));
    const backendTasks = await collectGenerationTaskPages(backendPageReader, baseRequest, boundedLimit, signal);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    backendTasks.forEach((task) => {
        publishTaskReferenceProgress(task, observationRequest);
        publishGenerationTaskTelemetry(task);
    });
    return backendTasks
        .filter((task) => !options?.projectId || task.projectId === options.projectId)
        .filter((task) => !options?.activeOnly || task.status === "queued" || task.status === "running")
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id))
        .slice(0, boundedLimit);
}

async function collectGenerationTaskPages<T>(readPage: (request: GenerationTaskPageRequest, signal?: AbortSignal) => Promise<GenerationTaskPage<T>>, baseRequest: GenerationTaskPageRequest, limit: number, signal?: AbortSignal) {
    const items: T[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    do {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const response = await readPage({ ...baseRequest, ...(cursor ? { cursor } : {}) }, signal);
        const page = Array.isArray(response) ? { tasks: response as T[] } : response;
        items.push(...page.tasks);
        if (!page.nextCursor || seenCursors.has(page.nextCursor)) break;
        seenCursors.add(page.nextCursor);
        cursor = page.nextCursor;
    } while (items.length < limit);
    return items.slice(0, limit);
}

export function queryGenerationTask(id: string, options?: { signal?: AbortSignal }) {
    const observationRequest = beginTaskReferenceObservation();
    return http.get<GenerationTask>(`/tasks/${encodeURIComponent(id)}`, { signal: options?.signal }).then((task) => {
        if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        publishTaskReferenceProgress(task, observationRequest);
        publishGenerationTaskTelemetry(task);
        return task;
    });
}

const MAX_BATCH_TASK_QUERY_IDS = 50;

export async function queryGenerationTasksBatch(ids: readonly string[], options?: { signal?: AbortSignal }) {
    const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (uniqueIds.length === 0) return [];
    const observationRequest = beginTaskReferenceObservation();
    const collected: GenerationTask[] = [];
    for (let offset = 0; offset < uniqueIds.length; offset += MAX_BATCH_TASK_QUERY_IDS) {
        if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const chunk = uniqueIds.slice(offset, offset + MAX_BATCH_TASK_QUERY_IDS);
        const rows = await http.get<GenerationTask[]>("/tasks", {
            params: { ids: chunk.join(",") },
            signal: options?.signal,
        });
        if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        for (const task of rows) {
            publishTaskReferenceProgress(task, observationRequest);
            publishGenerationTaskTelemetry(task);
            collected.push(task);
        }
    }
    return collected;
}

const generationTaskSubscriptionService = createGenerationTaskSubscriptionService({
    queryTask: (id, options) => queryGenerationTask(id, options),
    queryTasksBatch: (ids, options) => queryGenerationTasksBatch(ids, options),
    waitTask: (id, options) => waitForGenerationTask(id, options),
    publishDeliveryProgress: (taskId, progress) => publishGenerationDeliveryProgress(taskId, progress),
    onTaskCompleted: (task) => triggerSoundForCompletedTask(task.id),
});

export function subscribeGenerationTasks(ids: readonly string[], listener: (task: GenerationTask) => void) {
    return generationTaskSubscriptionService.subscribe(ids, listener);
}

export function appendTaskTextDelta(id: string, content: string) {
    return http.post<TaskTextDelta>(`/tasks/${encodeURIComponent(id)}/text-deltas`, { content });
}

export function completeTextReplayTask(id: string, text: string) {
    return http.post<GenerationTask>(`/tasks/${encodeURIComponent(id)}/text-replay-complete`, { text });
}

export function queryTaskTextReplay(id: string, after = 0) {
    return http.get<TaskTextReplay>(`/tasks/${encodeURIComponent(id)}/text-deltas`, { params: { after } });
}

export function retryGenerationTask(id: string, options?: { signal?: AbortSignal }) {
    return http.post<GenerationTask>(`/tasks/${encodeURIComponent(id)}/retry`, undefined, options);
}

// Backend result delivery can take 15 minutes. Allow time for its final response.
export const TASK_RECOVER_TIMEOUT_MS = 16 * 60 * 1000;

export function recoverTask(id: string, options?: { signal?: AbortSignal }) {
    return http.post<GenerationTask>(`/tasks/${encodeURIComponent(id)}/recover`, undefined, {
        ...options,
        timeout: TASK_RECOVER_TIMEOUT_MS,
    });
}

export function cancelGenerationTask(id: string) {
    return http.post<GenerationTask>(`/tasks/${encodeURIComponent(id)}/cancel`).then((task) => {
        window.dispatchEvent(new CustomEvent("canvas:task-cancelled", { detail: { task } }));
        return task;
    });
}

export function refreshGenerationTaskStatus(id: string, options?: { signal?: AbortSignal }) {
    return http.get<GenerationTask>(`/tasks/${encodeURIComponent(id)}`, { signal: options?.signal });
}

export function deleteGenerationTask(id: string) {
    return http.delete<void>(`/tasks/${encodeURIComponent(id)}`);
}

export async function listTaskLogs(id: string, options?: { signal?: AbortSignal }) {
    const raw = await http.get<Array<{ summary?: unknown; level?: unknown; message?: unknown; payload?: unknown; createdAt?: unknown }>>(`/tasks/${encodeURIComponent(id)}/logs`, { signal: options?.signal });
    return raw.map((log, index) => projectBackendSafeTaskLog(id, log, index));
}

export function formatTaskLog(log: TaskLog) {
    if (log.summary) return log.summary;
    return [`stage=${log.stage}`, ...(log.errorCode ? [`error=${log.errorCode}`] : []), `provenance=${log.provenance}`, ...(log.observedAt ? [`observedAt=${log.observedAt}`] : [])].join(" ");
}

export function projectBackendSafeTaskLog(taskId: string, raw: { summary?: unknown; level?: unknown; message?: unknown; payload?: unknown; createdAt?: unknown }, index: number): TaskLog {
    const text = [raw.message, raw.payload].filter((value): value is string => typeof value === "string").join(" ");
    const stage = safeTaskLogStage(text) || "backend_event";
    const errorCode = safeTaskLogErrorCode(text);
    const createdAt = typeof raw.createdAt === "string" && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : "1970-01-01T00:00:00.000Z";
    return {
        id: `safe:${taskId}:${index}`,
        ...(typeof raw.summary === "string" ? { summary: raw.summary } : {}),
        taskId,
        level: raw.level === "error" ? "error" : raw.level === "warn" ? "warn" : "info",
        stage,
        ...(errorCode ? { errorCode } : {}),
        provenance: "backend",
        createdAt,
    };
}

function safeTaskLogStage(value: unknown) {
    if (typeof value !== "string") return undefined;
    const match = value.match(/(?:^|[^a-z0-9_])(queued|submitting|submitted|generating|submission_unknown|processing|completed|succeeded|failed|cancelled)(?:$|[^a-z0-9_])/i);
    return match?.[1]?.toLowerCase();
}

const SAFE_TASK_LOG_ERROR_CODES = new Set(["provider_query_failed", "provider_submission_unknown", "provider_reference_invalid"]);

function safeTaskLogErrorCode(value: unknown) {
    if (typeof value !== "string") return undefined;
    for (const match of value.matchAll(/(?:model|provider)_[a-z0-9_]{2,80}/gi)) {
        const errorCode = match[0].toLowerCase();
        if (SAFE_TASK_LOG_ERROR_CODES.has(errorCode)) return errorCode;
    }
    return undefined;
}

export type WaitForGenerationTaskOptions = {
    signal?: AbortSignal;
    intervalMs?: number;
    timeoutMs?: number;
    initialTask?: GenerationTask;
    onTaskUpdate?: (task: GenerationTask) => void;
    onTextDelta?: (text: string) => void;
    useTextEvents?: boolean;
};

export function shouldUseTaskTextEvents(options?: Pick<WaitForGenerationTaskOptions, "onTextDelta" | "useTextEvents">) {
    return Boolean(options?.onTextDelta || options?.useTextEvents);
}

export async function waitForGenerationTask(id: string, options?: WaitForGenerationTaskOptions) {
    if (shouldUseTaskTextEvents(options)) return waitForGenerationTaskTextEvents(id, options || {});
    const startedAt = Date.now();
    const intervalMs = options?.intervalMs || 2000;
    const timeoutMs = explicitObservationTimeoutMs(options?.timeoutMs);
    let lastTask = options?.initialTask;
    let lastQueryError: unknown;
    let consecutiveFailures = 0;
    if (lastTask) publishGenerationTaskTelemetry(lastTask);
    // Only the progress this waiter published is cleared on exit, so a second
    // waiter for the same task keeps its own view.
    let publishedDelivery = false;
    try {
        while (Date.now() - startedAt < timeoutMs) {
            if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
            let task: GenerationTask;
            try {
                task = await queryGenerationTask(id, { signal: options?.signal });
                lastTask = task;
                lastQueryError = undefined;
                consecutiveFailures = 0;
                options?.onTaskUpdate?.(task);
            } catch (error) {
                lastQueryError = error;
                consecutiveFailures += 1;
                // 连续失败说明查询通道已不可用，继续轮询只会空转到整体超时；
                // 保留少量容忍度（约 10 秒）以跳过瞬时抖动后直接报错，便于用户尽早处理。
                if (consecutiveFailures >= 5) {
                    throw error instanceof Error ? error : new Error(String(error));
                }
                await delay(intervalMs, options?.signal);
                continue;
            }
            const settled = settleGenerationTaskWait(task);
            if (settled.kind === "ready") {
                notifyNewlyCompletedGenerationTask(settled.task, options?.initialTask);
                return settled.task;
            }
            if (settled.kind === "failed") {
                const error = new Error(generationTaskWaitFailureMessage(task, settled.outcome)) as Error & { code?: string; taskOutcome?: TaskOutcome; failureDiagnostics?: import("@/lib/generation-error").GenerationFailureDiagnostics };
                if (task.errorCode) error.code = task.errorCode;
                const taskOutcome = settled.outcome ?? task.outcome;
                if (taskOutcome) error.taskOutcome = taskOutcome;
                if (task.failureDiagnostics) error.failureDiagnostics = task.failureDiagnostics;
                throw error;
            }
            const progress = task.delivery?.outputs[0];
            if (progress) {
                publishGenerationDeliveryProgress(id, progress);
                publishedDelivery = true;
            } else if (publishedDelivery) {
                publishGenerationDeliveryProgress(id, undefined);
                publishedDelivery = false;
            }
            const retrieving = Boolean(task.delivery) || task.stage === GENERATION_RESULT_FETCH_STAGE || settled.outcome?.phase === "fetching" || settled.outcome?.phase === "retrievable";
            await delay(retrieving ? Math.min(intervalMs, 500) : intervalMs, options?.signal);
        }
    } catch (error) {
        if (options?.signal?.aborted) {
            // Abort 只停止当前页面的状态监听，不能把已发起的上游任务改成取消状态。
            throw new DOMException("Aborted", "AbortError");
        }
        throw error;
    } finally {
        if (publishedDelivery) publishGenerationDeliveryProgress(id, undefined);
    }
    throw new Error(lastQueryError instanceof Error ? `任务状态同步失败：${lastQueryError.message}` : "任务执行超时，请稍后重试");
}

async function waitForGenerationTaskTextEvents(id: string, options: WaitForGenerationTaskOptions) {
    const startedAt = Date.now();
    const intervalMs = options.intervalMs || 1000;
    const timeoutMs = explicitObservationTimeoutMs(options.timeoutMs);
    let lastTask = options.initialTask;
    let lastEventId = 0;
    // 已有草稿先落到文本里，重开对话时同一批增量不会被当成新内容重复拼接。
    let fullText = lastTask?.textDraft || "";
    let lastStreamError: unknown;
    const publishTextTaskUpdate = (task: GenerationTask) => {
        publishGenerationTaskTelemetry(task);
        options.onTaskUpdate?.(task);
    };
    if (lastTask) publishGenerationTaskTelemetry(lastTask);
    if (!lastTask) {
        lastTask = await queryGenerationTask(id, { signal: options.signal });
        publishTextTaskUpdate(lastTask);
    }
    const initialSettled = settleTerminalTextEventTask(lastTask);
    if (initialSettled) {
        notifyNewlyCompletedGenerationTask(initialSettled, options.initialTask);
        return initialSettled;
    }
    while (Date.now() - startedAt < timeoutMs) {
        if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        let terminalReceived = false;
        try {
            const base = String(apiBaseURL).replace(/\/+$/, "");
            const cursor = lastEventId > 0 ? `?after=${encodeURIComponent(String(lastEventId))}` : "";
            const path = `/tasks/${encodeURIComponent(id)}/text-events`;
            const response = await fetch(`${base}${path}${cursor}`, {
                headers: { Accept: "text/event-stream" },
                credentials: "include",
                signal: options.signal,
            });
            if (!response.ok) throw new TaskTextStreamFatalError(await taskTextStreamHTTPError(response));
            if (!(response.headers.get("content-type") || "").toLowerCase().includes("text/event-stream")) {
                throw new TaskTextStreamFatalError("任务文本流接口未返回事件流，请检查后端地址和反向代理配置");
            }
            if (!response.body) throw new Error("任务文本流不可用");
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            const parser = createTaskTextStreamParser();
            const onEvent = (event: TaskTextStreamEvent) => {
                const payload = asTaskTextStreamRecord(event.data);
                if (event.event === "delta") {
                    const sequence = numberValue(payload.sequence) || event.id || 0;
                    if (sequence <= lastEventId) return;
                    const content = typeof payload.content === "string" ? payload.content : "";
                    lastEventId = sequence;
                    if (!content) return;
                    fullText += content;
                    options.onTextDelta?.(fullText);
                    if (lastTask) {
                        lastTask = { ...lastTask, textDraft: fullText };
                        publishTextTaskUpdate(lastTask);
                    }
                    return;
                }
                if (event.event === "progress") {
                    if (!lastTask) return;
                    lastTask = {
                        ...lastTask,
                        ...(isTaskStatus(payload.status) ? { status: payload.status } : {}),
                        ...(typeof payload.stage === "string" ? { stage: payload.stage } : {}),
                        ...(numberValue(payload.progress) !== undefined ? { progress: numberValue(payload.progress) } : {}),
                    };
                    publishTextTaskUpdate(lastTask);
                    return;
                }
                if (event.event === "terminal") {
                    terminalReceived = true;
                    if (typeof payload.finalText === "string" && payload.finalText !== fullText) {
                        fullText = payload.finalText;
                        options.onTextDelta?.(fullText);
                    }
                    return;
                }
                if (event.event === "error") throw new Error(typeof payload.message === "string" ? payload.message : "任务文本流不可用");
            };
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    consumeTaskTextStream(parser, decoder.decode(value, { stream: true }), onEvent);
                }
                consumeTaskTextStream(parser, decoder.decode(), onEvent, true);
            } finally {
                await reader.cancel().catch(() => undefined);
                reader.releaseLock();
            }
            if (terminalReceived) {
                const completed = await queryGenerationTask(id, { signal: options.signal });
                publishTextTaskUpdate(completed);
                const settled = settleTerminalTextEventTask(completed);
                if (settled) {
                    notifyNewlyCompletedGenerationTask(settled, options.initialTask);
                    return settled;
                }
            }
            lastStreamError = new Error("任务文本流连接提前结束");
        } catch (error) {
            if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
            if (error instanceof TaskTextStreamFatalError) throw error;
            try {
                const latest = await queryGenerationTask(id, { signal: options.signal });
                publishTextTaskUpdate(latest);
                const settled = settleTerminalTextEventTask(latest);
                if (settled) {
                    notifyNewlyCompletedGenerationTask(settled, options.initialTask);
                    return settled;
                }
            } catch (queryError) {
                if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
                if (queryError instanceof TaskTextStreamFatalError) throw queryError;
            }
            lastStreamError = error;
        }
        await delay(intervalMs, options.signal);
    }
    throw new Error(lastStreamError instanceof Error ? `任务文本流同步失败：${lastStreamError.message}` : "任务执行超时，请稍后重试");
}

function asTaskTextStreamRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function numberValue(value: unknown) {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isTaskStatus(value: unknown): value is TaskStatus {
    return value === "queued" || value === "running" || value === "succeeded" || value === "failed" || value === "cancelled";
}

class TaskTextStreamFatalError extends Error {
    code?: string;
    taskOutcome?: TaskOutcome;
    failureDiagnostics?: import("@/lib/generation-error").GenerationFailureDiagnostics;
    constructor(message: string, code?: string, taskOutcome?: TaskOutcome, failureDiagnostics?: import("@/lib/generation-error").GenerationFailureDiagnostics) {
        super(message);
        this.name = "TaskTextStreamFatalError";
        if (code) this.code = code;
        if (taskOutcome) this.taskOutcome = taskOutcome;
        if (failureDiagnostics) this.failureDiagnostics = failureDiagnostics;
    }
}

async function taskTextStreamHTTPError(response: Response) {
    try {
        const payload = (await response.json()) as { msg?: unknown };
        if (typeof payload.msg === "string" && payload.msg.trim()) return payload.msg;
    } catch {
        // SSE 错误响应可能是空正文或网关 HTML，只返回状态码，避免泄露正文。
    }
    return `任务文本流请求失败（HTTP ${response.status}）`;
}

function isPausedGenerationDelivery(task: Pick<GenerationTask, "stage" | "outputs">) {
    if (task.stage === "delivery_paused" || task.stage === "delivery_timed_out") return true;
    return (task.outputs ?? []).some((item) => item?.materializationErrorCode === "delivery_paused" || item?.materializationErrorCode === "delivery_timed_out");
}

function settleGenerationTaskWait(task: GenerationTask): { kind: "ready"; task: GenerationTask } | { kind: "failed"; outcome?: TaskOutcome } | { kind: "waiting"; outcome?: TaskOutcome } {
    const explicitOutcome = normalizeTaskOutcome(task.outcome);
    if (explicitOutcome) {
        if (explicitOutcome.phase === "ready") return { kind: "ready", task };
        if (explicitOutcome.phase === "failed") return { kind: "failed", outcome: explicitOutcome };
        if (explicitOutcome.phase === "retrievable" && task.status === "succeeded" && isPausedGenerationDelivery(task)) {
            return { kind: "ready", task };
        }
        return { kind: "waiting", outcome: explicitOutcome };
    }
    if (task.status === "succeeded") return { kind: "ready", task };
    if (task.status === "failed" || task.status === "cancelled") return { kind: "failed" };
    return { kind: "waiting" };
}

function generationTaskWaitFailureMessage(task: GenerationTask, outcome?: TaskOutcome) {
    if (task.error) return generationErrorMessage(task.errorCode ? { code: task.errorCode, message: task.error } : task.error);
    if (task.status === "cancelled") return "任务已取消";
    if (outcome?.phase === "failed") return taskOutcomeCopy(outcome).message;
    return "任务失败";
}

function settleTerminalTextEventTask(task: GenerationTask): GenerationTask | undefined {
    const settled = settleGenerationTaskWait(task);
    if (settled.kind === "ready") return settled.task;
    if (settled.kind === "failed") {
        throw new TaskTextStreamFatalError(generationTaskWaitFailureMessage(task, settled.outcome), task.errorCode, settled.outcome ?? task.outcome, task.failureDiagnostics);
    }
    return undefined;
}

function notifyNewlyCompletedGenerationTask(task: GenerationTask, initialTask?: GenerationTask) {
    if (initialTask?.status === "succeeded" && initialTask.resultState !== "PENDING_MATERIALIZATION" && initialTask.resultState !== "MATERIALIZING") {
        return;
    }
    triggerSoundForCompletedTask(task.id);
}

function explicitObservationTimeoutMs(timeoutMs?: number) {
    return typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : Number.POSITIVE_INFINITY;
}

function delay(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(resolve, ms);
        signal?.addEventListener(
            "abort",
            () => {
                window.clearTimeout(timer);
                reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
        );
    });
}

function notifyCanvasTaskCreated(task: GenerationTask) {
    if (typeof window === "undefined" || !task.projectId) return;
    window.dispatchEvent(new CustomEvent("canvas:task-created", { detail: { task } }));
}

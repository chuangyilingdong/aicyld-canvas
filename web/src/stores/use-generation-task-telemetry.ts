import { create } from "zustand";

import type { TaskOutcome } from "@/lib/task-outcome";
import type { GenerationTask, ProviderCancelStatus, TaskStatus } from "@/services/api/task-center";

/**
 * Live task fields used by the canvas UI while a task is running.
 *
 * This state is intentionally not persisted. Canvas nodes keep stable task
 * identity and terminal facts; progress ticks must never become document
 * revisions, autosaves or undo entries.
 */
export type GenerationTaskTelemetry = {
    taskId: string;
    type: string;
    status: TaskStatus;
    progress?: number;
    stage?: string;
    prompt?: string;
    provider?: string;
    outcome?: TaskOutcome;
    providerCancelStatus?: ProviderCancelStatus;
    officialStatus?: GenerationTask["officialStatus"];
    errorCode?: string;
    error?: string;
    attempts?: number;
    createdAt?: string;
    updatedAt?: string;
    startedAt?: string;
    completedAt?: string;
};

type GenerationTaskTelemetryState = {
    byTask: Record<string, GenerationTaskTelemetry>;
    publish: (task: GenerationTask) => void;
    clear: (taskId: string) => void;
};

const MAX_RETAINED_TERMINAL_TASKS = 500;

export function generationTaskTelemetry(task: GenerationTask): GenerationTaskTelemetry {
    return {
        taskId: task.id,
        type: task.type,
        status: task.status,
        progress: Number.isFinite(task.progress) ? task.progress : undefined,
        stage: task.stage,
        prompt: task.prompt,
        provider: task.provider,
        outcome: task.outcome,
        providerCancelStatus: task.providerCancelStatus,
        officialStatus: task.officialStatus,
        errorCode: task.errorCode,
        error: task.error,
        attempts: task.attempts,
        createdAt: task.createdAt || task.created_at,
        updatedAt: task.updatedAt || task.updated_at,
        startedAt: task.startedAt,
        completedAt: task.completedAt,
    };
}

function sameOutcome(left?: TaskOutcome, right?: TaskOutcome) {
    if (left === right) return true;
    if (!left || !right) return false;
    return left.phase === right.phase
        && left.regenerate === right.regenerate
        && left.reason === right.reason
        && left.reconcileDeadline === right.reconcileDeadline;
}

export function sameGenerationTaskTelemetry(left: GenerationTaskTelemetry | undefined, right: GenerationTaskTelemetry) {
    if (!left) return false;
    return left.taskId === right.taskId
        && left.type === right.type
        && left.status === right.status
        && left.progress === right.progress
        && left.stage === right.stage
        && left.prompt === right.prompt
        && left.provider === right.provider
        && sameOutcome(left.outcome, right.outcome)
        && left.providerCancelStatus === right.providerCancelStatus
        && left.officialStatus === right.officialStatus
        && left.errorCode === right.errorCode
        && left.error === right.error
        && left.attempts === right.attempts
        && left.createdAt === right.createdAt
        && left.updatedAt === right.updatedAt
        && left.startedAt === right.startedAt
        && left.completedAt === right.completedAt;
}

function trimTerminalTasks(byTask: Record<string, GenerationTaskTelemetry>) {
    const ids = Object.keys(byTask);
    if (ids.length <= MAX_RETAINED_TERMINAL_TASKS) return byTask;
    const next = { ...byTask };
    for (const id of ids.slice(0, ids.length - MAX_RETAINED_TERMINAL_TASKS)) delete next[id];
    return next;
}

export const useGenerationTaskTelemetryStore = create<GenerationTaskTelemetryState>((set) => ({
    byTask: {},
    publish: (task) => set((state) => {
        const next = generationTaskTelemetry(task);
        if (sameGenerationTaskTelemetry(state.byTask[task.id], next)) return state;
        return { byTask: trimTerminalTasks({ ...state.byTask, [task.id]: next }) };
    }),
    clear: (taskId) => set((state) => {
        if (!(taskId in state.byTask)) return state;
        const { [taskId]: _removed, ...rest } = state.byTask;
        return { byTask: rest };
    }),
}));

export function publishGenerationTaskTelemetry(task: GenerationTask) {
    useGenerationTaskTelemetryStore.getState().publish(task);
}

export function clearGenerationTaskTelemetry(taskId: string) {
    useGenerationTaskTelemetryStore.getState().clear(taskId);
}

export function getGenerationTaskTelemetry(taskId: string | undefined) {
    if (!taskId) return undefined;
    return useGenerationTaskTelemetryStore.getState().byTask[taskId];
}

export function useGenerationTaskTelemetry(taskId: string | undefined) {
    return useGenerationTaskTelemetryStore((state) => taskId ? state.byTask[taskId] : undefined);
}

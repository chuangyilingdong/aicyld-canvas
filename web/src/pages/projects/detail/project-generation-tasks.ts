import { listGenerationTasks, type GenerationTask } from "@/services/api/task-center";

export const PROJECT_GENERATION_TASKS_LIMIT = 100;

export function projectGenerationTasksQueryKey(projectId: string) {
    return ["project-generation-tasks", projectId] as const;
}

export function fetchProjectGenerationTasks(projectId: string, signal?: AbortSignal): Promise<GenerationTask[]> {
    return listGenerationTasks(PROJECT_GENERATION_TASKS_LIMIT, { projectId }, undefined, signal);
}

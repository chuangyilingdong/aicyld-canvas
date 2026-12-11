import { http, type HttpRequestConfig } from "@/services/api/request";
import { createGenerationTask, type CreateTaskInput, type GenerationTask } from "@/services/api/task-center";

export const GENERATION_QUOTE_TIMEOUT_MS = 15_000;

export type GenerationPromptWarning = {
    nodeId?: string;
    code: string;
    severity?: "high" | "medium" | string;
    message: string;
    fixHint?: string;
};

export type GenerationBillingQuote = {
    enabled: boolean;
    points: number;
    modelKey?: string;
    displayName?: string;
    ruleId?: string;
    ruleVersion?: number;
    balance?: number;
    estimatedCostCny?: number;
    breakdown?: Record<string, unknown>;
    /** Advisory only: quote still succeeds and the user may continue. */
    promptWarnings?: GenerationPromptWarning[];
};

export function quoteGenerationTask(input: CreateTaskInput, config?: HttpRequestConfig) {
    return http.post<GenerationBillingQuote>("/tasks/quote", input, { timeout: GENERATION_QUOTE_TIMEOUT_MS, ...config });
}

export async function createGenerationTaskWithConfirmation(
    input: CreateTaskInput,
    confirmTask?: (input: CreateTaskInput) => Promise<boolean>,
    config?: HttpRequestConfig,
) {
    if (confirmTask && !(await confirmTask(input))) throw new DOMException("用户取消生成", "AbortError");
    if (config?.signal?.aborted) throw new DOMException("用户取消生成", "AbortError");
    return createGenerationTask(input, config);
}

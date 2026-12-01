import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { quoteGenerationTask, type GenerationBillingQuote } from "@/services/api/task-billing";
import type { CreateTaskInput } from "@/services/api/task-center";

export function useCanvasGenerationQuote(input: CreateTaskInput | null) {
    const normalizedInput = normalizeCanvasQuoteInput(input);
    const requestKey = normalizedInput ? JSON.stringify(normalizedInput) : "";
    const inputRef = useRef(normalizedInput);
    inputRef.current = normalizedInput;
    const [debouncedInput, setDebouncedInput] = useState<CreateTaskInput | null>(normalizedInput);
    useEffect(() => {
        if (!inputRef.current) {
            setDebouncedInput(null);
            return;
        }
        const timer = window.setTimeout(() => setDebouncedInput(inputRef.current), 500);
        return () => window.clearTimeout(timer);
    }, [requestKey]);
    const debouncedKey = debouncedInput ? JSON.stringify(debouncedInput) : "";
    const debouncing = Boolean(normalizedInput) && requestKey !== debouncedKey;
    const query = useQuery<GenerationBillingQuote>({
        queryKey: ["canvas-generation-quote", debouncedKey],
        queryFn: ({ signal }) => quoteGenerationTask(debouncedInput!, { signal }),
        enabled: Boolean(debouncedInput),
        staleTime: 10_000,
        refetchOnWindowFocus: false,
        retry: false,
    });
    return {
        quote: query.data,
        loading: Boolean(normalizedInput) && (debouncing || query.isFetching),
        error: query.error,
        refetch: query.refetch,
    };
}

/** Non-text generation prices do not depend on prompt text; keep typing out of the quote key. */
export function normalizeCanvasQuoteInput(input: CreateTaskInput | null): CreateTaskInput | null {
    if (!input || input.type === "canvas_text") return input;
    const nested = input.input && typeof input.input === "object" && !Array.isArray(input.input)
        ? { ...(input.input as Record<string, unknown>), prompt: "生成" }
        : input.input;
    return { ...input, prompt: "生成", ...(nested ? { input: nested } : {}) };
}

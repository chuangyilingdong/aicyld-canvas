import { buildGenerationConfig } from "@/lib/canvas/canvas-generation-config";
import { buildBackendGenerationTaskQuoteInput } from "@/services/api/generation-task";
import type { GenerationBillingQuote } from "@/services/api/task-billing";
import type { CreateTaskInput } from "@/services/api/task-center";
import type { AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export function canConvertCanvasVideoDraft(node: CanvasNodeData) {
    const metadata = node.metadata;
    return node.type === CanvasNodeType.Video
        && metadata?.draft === "true"
        && metadata.status !== "loading"
        && Boolean(metadata.content || metadata.storageKey)
        && Boolean(metadata.taskProviderRequestId?.trim() || metadata.taskId?.trim());
}

export function resolveCanvasVideoDraftSeconds(node: CanvasNodeData): string | undefined {
    const rawSeconds = node.metadata?.seconds?.trim();
    if (rawSeconds && Number(rawSeconds) > 0) return rawSeconds;
    const durationMs = node.metadata?.durationMs;
    if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
        return String(Math.max(1, Math.round(durationMs / 1000)));
    }
    return undefined;
}

/** Builds the same paid task that the final conversion submits, for pre-click quoting. */
export function buildDraftToFinalQuoteInput(node: CanvasNodeData, config: AiConfig): CreateTaskInput | null {
    if (!canConvertCanvasVideoDraft(node)) return null;
    const providerRequestId = node.metadata?.taskProviderRequestId?.trim();
    if (!providerRequestId) return null;
    try {
        const generationConfig = {
            ...buildGenerationConfig(config, node, "video"),
            vquality: "1080p",
            videoDraft: "false",
        };
        return buildBackendGenerationTaskQuoteInput({
            mode: "video",
            prompt: node.metadata?.prompt?.trim() || "生成",
            config: generationConfig,
            metadata: {
                nodeId: node.id,
                videoEditOperation: "draft_to_final",
                videoDraftTaskId: providerRequestId,
            },
        });
    } catch {
        return null;
    }
}

export function describeDraftToFinalQuote(quote: Pick<GenerationBillingQuote, "enabled" | "points"> | null | undefined) {
    if (!quote?.enabled || !Number.isFinite(quote.points)) return null;
    const points = Math.max(0, Math.round(quote.points));
    return {
        label: `${points}积分`,
        description: `预计 ${points} 积分；点击后再次确认费用`,
    };
}

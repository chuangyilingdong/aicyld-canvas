import {
    INPUT_REJECTED_ERROR_CATEGORIES,
    type GenerationErrorCategory,
    type GenerationFailureExplanation,
} from "@/lib/generation-error";
import type { TaskOutcome } from "@/lib/task-outcome";

export type FailureBillingBadge = {
    label: string;
    tone: "safe";
};

export type FailureReferenceTarget = {
    nodeId: string;
    kind: "image" | "video" | "audio";
    badgeLabel: string;
    title: string;
    previewUrl?: string;
    storageKey?: string;
    exact?: boolean;
};

type BillingBadgeInput = {
    explanation: GenerationFailureExplanation;
    outcome?: TaskOutcome;
    taskId?: string;
    isLocalTool?: boolean;
};

const CONFIRM_UNCHANGED_MODERATION_CATEGORIES: ReadonlySet<GenerationErrorCategory> = new Set([
    "moderation_input",
    "moderation_reference",
]);

const LOCAL_UNSENT_CATEGORIES: ReadonlySet<GenerationErrorCategory> = new Set([
    "request_not_sent",
    "local_storage",
    "local_disk_full",
    "local_credential",
]);

export function isCreativeInputFailureCategory(category: GenerationErrorCategory): boolean {
    return INPUT_REJECTED_ERROR_CATEGORIES.has(category);
}

export function shouldConfirmUnchangedModerationRetry(category: GenerationErrorCategory): boolean {
    return CONFIRM_UNCHANGED_MODERATION_CATEGORIES.has(category);
}

export function resolveFailureBillingBadge({
    explanation,
    outcome,
    taskId,
    isLocalTool = false,
}: BillingBadgeInput): FailureBillingBadge | undefined {
    if (isLocalTool) return undefined;
    const hasTask = Boolean(taskId?.trim() || explanation.taskId?.trim());
    if (outcome) {
        if (outcome.phase !== "failed" || outcome.regenerate !== "allowed") return undefined;
        if (
            outcome.reason === "request_not_sent" ||
            outcome.reason === "not_charged" ||
            explanation.category === "request_not_sent" ||
            !hasTask
        ) {
            return { label: "本次未扣费", tone: "safe" };
        }
        return { label: "未扣费 · 已自动退回", tone: "safe" };
    }
    if (!hasTask && LOCAL_UNSENT_CATEGORIES.has(explanation.category)) {
        return { label: "本次未扣费", tone: "safe" };
    }
    return undefined;
}

export function resolveModerationStageHint(explanation: GenerationFailureExplanation): string | undefined {
    if (explanation.category === "moderation_output") {
        return "已通过前置检查，仅成片画面触发审核；微调描述或直接重试即可";
    }
    return undefined;
}

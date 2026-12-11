import type { AssistantPendingApproval } from "@/services/api/agent-assistant";

export type ApprovalQuoteFilter = "all" | "quoted" | "unquoted";

export function approvalOperationLabel(approval: AssistantPendingApproval): string {
    if (approval.kinds?.includes("media_upscale")) return "AI 超分";
    if (approval.kinds?.includes("media_erase")) return "智能擦除";
    switch (approval.opName) {
        case "canvas.media.upscale": return "AI 超分";
        case "canvas.video.smart_erase": return "智能擦除";
        default: return approval.toolName || approval.opName || "付费操作";
    }
}

export function approvalModelSummary(approval: AssistantPendingApproval): string {
    const details = approval.details || {};
    const summary = typeof details.modelSummary === "string" ? details.modelSummary.trim() : "";
    if (summary) return summary;
    const model = typeof details.model === "string" ? details.model.trim() : "";
    if (model) return model;
    if (Array.isArray(details.models)) {
        const models = details.models.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
        if (models.length) return models.join(" / ");
    }
    return "未记录模型";
}

export function approvalQuoteComplete(approval: AssistantPendingApproval): boolean {
    if (approval.batchApproveEligible === true) return true;
    if (approval.batchApproveEligible === false) return false;
    const points = Number(approval.estimatedPoints) || 0;
    const cny = Number(approval.estimatedCny) || 0;
    return Number(approval.unquotedCount) === 0
        && (points > 0 || cny > 0)
        && Boolean(approval.canvasId)
        && Boolean(approval.nodeIds?.length)
        && Boolean(approval.summary?.trim())
        && approvalModelSummary(approval) !== "未记录模型";
}

export function approvalBatchApproveBlocker(approval: AssistantPendingApproval): string {
    if (approval.batchApproveBlocker?.trim()) return approval.batchApproveBlocker.trim();
    if (approvalQuoteComplete(approval)) return "";
    if (Number(approval.unquotedCount) > 0) return "仍有未报价任务";
    if ((Number(approval.estimatedPoints) || 0) <= 0 && (Number(approval.estimatedCny) || 0) <= 0) return "缺少可靠报价";
    if (!approval.canvasId) return "缺少画布信息";
    if (!approval.nodeIds?.length) return "缺少目标节点";
    if (!approval.summary?.trim()) return "缺少操作摘要";
    if (approvalModelSummary(approval) === "未记录模型") return "缺少模型信息";
    return "信息不完整";
}

export function filterApprovals(
    approvals: AssistantPendingApproval[],
    filters: { projectId?: string; operation?: string; quote?: ApprovalQuoteFilter; query?: string },
    projectIdOf: (approval: AssistantPendingApproval) => string,
): AssistantPendingApproval[] {
    const query = filters.query?.trim().toLowerCase() || "";
    return approvals.filter((approval) => {
        if (filters.projectId && filters.projectId !== "all" && projectIdOf(approval) !== filters.projectId) return false;
        if (filters.operation && filters.operation !== "all" && approval.opName !== filters.operation) return false;
        if (filters.quote === "quoted" && !approvalQuoteComplete(approval)) return false;
        if (filters.quote === "unquoted" && approvalQuoteComplete(approval)) return false;
        if (query) {
            const haystack = [approval.summary, approval.toolName, approval.opName, approvalModelSummary(approval), ...(approval.kinds || []), ...(approval.nodeIds || [])]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
            if (!haystack.includes(query)) return false;
        }
        return true;
    });
}

export function summarizeApprovalSelection(approvals: AssistantPendingApproval[], selectedIds: ReadonlySet<string>) {
    const selected = approvals.filter((approval) => selectedIds.has(approval.proposalId));
    const blockers = selected
        .map((approval) => ({ approval, blocker: approvalBatchApproveBlocker(approval) }))
        .filter((item) => Boolean(item.blocker));
    return {
        selected,
        count: selected.length,
        points: selected.reduce((total, approval) => total + (Number(approval.estimatedPoints) || 0), 0),
        cny: selected.reduce((total, approval) => total + (Number(approval.estimatedCny) || 0), 0),
        approvable: selected.length > 0 && blockers.length === 0,
        blockers,
    };
}

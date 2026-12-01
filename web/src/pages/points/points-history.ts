import { friendlyModelDisplayName } from "@/lib/model-display-names";
import type { PointsLedgerItem, PointsLedgerQuery } from "@/services/api/points";

export type PointsLedgerFilter = "spend" | "earn" | "expire";
export type PointsDatePreset = "7d" | "30d" | "90d" | "365d" | "custom";

export const TASK_TYPE_OPTIONS = [
    { value: "image", label: "图片生成" },
    { value: "video", label: "视频生成" },
    { value: "audio", label: "音频生成" },
    { value: "text", label: "文本生成" },
    { value: "upscale", label: "高清放大" },
    { value: "review", label: "智能审片" },
];

const SOURCE_LABELS: Record<string, string> = {
    recharge: "积分充值",
    subscribe_grant: "订阅赠送",
    canvas_generate: "画布生成",
    canvas_refund: "画布退款",
    canvas_adjust: "画布调整",
    kuaixue_vibecoding: "快学 VibeCoding",
    kuaixue_vibecoding_refund: "快学 VibeCoding 退款",
    tutorial_unlock: "教程解锁",
    tutorial_income: "教程收益",
    admin_adjust: "系统调整",
    admin_grant: "系统赠送",
    expire: "积分过期",
};

export function dateInputValue(date: Date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

export function dateRangeForPreset(preset: Exclude<PointsDatePreset, "custom">, now = new Date()) {
    const days = preset === "7d" ? 7 : preset === "30d" ? 30 : preset === "90d" ? 90 : 365;
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
    return { from: dateInputValue(from), to: dateInputValue(now) };
}

export function buildPointsLedgerQuery(input: {
    filter: PointsLedgerFilter;
    page: number;
    pageSize: number;
    from?: string;
    to?: string;
    category?: string;
    modelKey?: string;
    projectId?: string;
    taskId?: string;
}): PointsLedgerQuery {
    const page = Math.max(1, Math.trunc(input.page || 1));
    const pageSize = Math.max(1, Math.trunc(input.pageSize || 20));
    return {
        filter: input.filter,
        limit: pageSize,
        offset: (page - 1) * pageSize,
        from: input.from?.trim() || undefined,
        to: input.to?.trim() || undefined,
        category: input.category?.trim() || undefined,
        modelKey: input.modelKey?.trim() || undefined,
        projectId: input.projectId?.trim() || undefined,
        taskId: input.taskId?.trim() || undefined,
    };
}

export function ledgerSourceLabel(source: string | null | undefined) {
    return SOURCE_LABELS[String(source || "").trim()] || String(source || "").trim() || "积分变动";
}

export function taskTypeLabel(item: Pick<PointsLedgerItem, "taskType" | "taskOperation" | "operation" | "modelCategory">) {
    const source = [item.taskType, item.taskOperation, item.operation, item.modelCategory].filter(Boolean).join(" ").toLowerCase();
    if (/upscale|放大|enhance/.test(source)) return "高清放大";
    if (/video|视频/.test(source)) return "视频生成";
    if (/audio|音乐|voice|音频/.test(source)) return "音频生成";
    if (/text|chat|script|文本|剧本/.test(source)) return "文本生成";
    if (/review|critique|审片/.test(source)) return "智能审片";
    if (/image|图片|draw/.test(source)) return "图片生成";
    return "其他任务";
}

export function ledgerModelLabel(item: Pick<PointsLedgerItem, "modelDisplayName" | "modelKey" | "taskModel">) {
    const raw = item.taskModel || item.modelKey || "";
    const mapped = item.modelDisplayName || friendlyModelDisplayName(raw);
    return mapped || "—";
}

export function ledgerTaskID(item: Pick<PointsLedgerItem, "taskId" | "refId">) {
    return item.taskId || item.refId || "—";
}

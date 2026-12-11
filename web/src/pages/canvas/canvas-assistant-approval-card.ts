export type AssistantApprovalView = {
    summaryLine: string;
    badgeText: string | null;
    kindLabel: string;
    statusHeading: string;
};

export function describeAssistantApproval(approval: {
    kind?: string;
    kinds?: string[];
    summary?: string;
    message?: string;
    reason?: string;
    estimatedPoints?: number;
    unquotedCount?: number;
}): AssistantApprovalView {
    const labels: Record<string, string> = {
        image: "图片生成",
        video: "视频生成",
        audio: "配音/音频",
        media_review: "媒体审片",
        media_transcribe: "云端转写",
        media_upscale: "画质超分",
        media_erase: "视频智能擦除",
        mixed: "组合素材",
        workspace_config: "工作区配置",
        plugin_install: "安装插件",
        skill_install: "安装技能",
        external_mcp: "外部工具调用",
    };
    const rawKinds = approval.kinds?.length ? approval.kinds : approval.kind ? [approval.kind] : [];
    const kindLabels = rawKinds.map((item) => labels[item] || item).filter(Boolean);
    const points = typeof approval.estimatedPoints === "number" && approval.estimatedPoints > 0 ? approval.estimatedPoints : 0;
    const unquoted = typeof approval.unquotedCount === "number" && approval.unquotedCount > 0 ? approval.unquotedCount : 0;
    const badgeText = points > 0
        ? `预计 ${points} 积分${unquoted > 0 ? ` + ${unquoted} 项无报价` : ""}`
        : unquoted > 0
            ? `${unquoted} 项无报价`
            : null;
    return {
        summaryLine: approval.summary?.trim() || approval.message?.trim() || approval.reason?.trim() || "助手请求执行一项付费操作，请确认是否继续。",
        badgeText,
        kindLabel: kindLabels.join(" / ") || "付费操作",
        statusHeading: "待确认 · 付费操作",
    };
}

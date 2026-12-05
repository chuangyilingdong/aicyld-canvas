import { create } from "zustand";

import {
    decideAssistantApproval,
    getAssistantActiveSummary,
    type AssistantActiveSessionSummary,
    type AssistantPendingApproval,
} from "@/services/api/agent-assistant";

let latestRefreshSeq = 0;

export function projectPhaseRank(phase: string | undefined, unread: boolean): number {
    if (phase === "approval") return 0;
    if (phase === "running" || phase === "gpu_parked" || phase === "retrying") return 1;
    if (unread) return 2;
    return 3;
}

export function resolveActiveCanvasId(pathname: string, search: string): string {
    if (pathname.startsWith("/canvas/")) {
        const raw = pathname.slice("/canvas/".length).split("/")[0] || "";
        if (!raw) return "";
        try {
            return decodeURIComponent(raw);
        } catch {
            return raw;
        }
    }
    if (pathname === "/" || pathname === "/create" || pathname === "/launch") {
        return new URLSearchParams(search).get("canvasId")?.trim() || "";
    }
    return "";
}

function buildSummarySignature(
    sessionsByCanvas: Record<string, AssistantActiveSessionSummary>,
    pendingApprovals: AssistantPendingApproval[],
    unreadCompletedIds: string[],
): string {
    const sessionPart = Object.keys(sessionsByCanvas)
        .sort()
        .map((id) => {
            const session = sessionsByCanvas[id];
            return `${id}:${session.phase}:${session.busy ? 1 : 0}:${session.parkedCount ?? 0}:${session.pendingApprovalCount ?? 0}:${session.lifecycle?.phase ?? ""}:${session.lifecycle?.attempt ?? 0}`;
        })
        .join("|");
    const approvalPart = pendingApprovals
        .map((approval) => `${approval.proposalId}:${approval.canvasId ?? ""}:${approval.estimatedPoints ?? 0}:${approval.estimatedCny ?? 0}:${approval.unquotedCount ?? 0}`)
        .join("|");
    const unreadPart = unreadCompletedIds.slice().sort().join(",");
    return `${sessionPart}#${approvalPart}#${unreadPart}`;
}

export type ApprovalDecisionOutcome = {
    ok: boolean;
    signaled: boolean;
};

type MultiProjectState = {
    sessionsByCanvas: Record<string, AssistantActiveSessionSummary>;
    pendingApprovals: AssistantPendingApproval[];
    unreadCompletedIds: string[];
    decidingProposalIds: Record<string, boolean>;
    hostDegraded: boolean;
    lastSignature: string;
    markCanvasVisited: (canvasId: string) => void;
    refreshSummary: (options?: { activeCanvasId?: string; signal?: AbortSignal }) => Promise<void>;
    decideApprovalInPlace: (proposalId: string, decision: "approve" | "reject") => Promise<ApprovalDecisionOutcome>;
};

export const useWorkspaceMultiProjectStore = create<MultiProjectState>((set, get) => ({
    sessionsByCanvas: {},
    pendingApprovals: [],
    unreadCompletedIds: [],
    decidingProposalIds: {},
    hostDegraded: false,
    lastSignature: "",

    markCanvasVisited: (canvasId) => {
        const clean = canvasId.trim();
        if (!clean) return;
        set((state) => {
            if (!state.unreadCompletedIds.includes(clean)) return state;
            const nextUnread = state.unreadCompletedIds.filter((id) => id !== clean);
            return {
                unreadCompletedIds: nextUnread,
                lastSignature: buildSummarySignature(state.sessionsByCanvas, state.pendingApprovals, nextUnread),
            };
        });
    },

    refreshSummary: async (options) => {
        const seq = ++latestRefreshSeq;
        try {
            const summary = await getAssistantActiveSummary({ signal: options?.signal });
            if (options?.signal?.aborted || seq !== latestRefreshSeq) return;
            const hostReachable = summary.hostReachable !== false;
            const activeCanvas = options?.activeCanvasId?.trim() || "";
            set((state) => {
                const nextByCanvas: Record<string, AssistantActiveSessionSummary> = hostReachable
                    ? {}
                    : { ...state.sessionsByCanvas };
                for (const item of summary.sessions) {
                    if (item.canvasId) nextByCanvas[item.canvasId] = item;
                }
                const unread = new Set(state.unreadCompletedIds);
                if (hostReachable) {
                    for (const [previousId, previousSession] of Object.entries(state.sessionsByCanvas)) {
                        if (previousSession.busy && !nextByCanvas[previousId]?.busy && previousId !== activeCanvas) {
                            unread.add(previousId);
                        }
                    }
                }
                if (activeCanvas) unread.delete(activeCanvas);
                const nextUnread = Array.from(unread);
                const nextSignature = buildSummarySignature(nextByCanvas, summary.pendingApprovals, nextUnread);
                const nextDegraded = !hostReachable;
                if (nextSignature === state.lastSignature && nextDegraded === state.hostDegraded) return state;
                return {
                    sessionsByCanvas: nextByCanvas,
                    pendingApprovals: summary.pendingApprovals,
                    unreadCompletedIds: nextUnread,
                    hostDegraded: nextDegraded,
                    lastSignature: nextSignature,
                };
            });
        } catch {
            // A temporary host outage must not erase running sessions or approvals.
        }
    },

    decideApprovalInPlace: async (proposalId, decision) => {
        const clean = proposalId.trim();
        if (!clean || get().decidingProposalIds[clean]) return { ok: false, signaled: false };
        set((state) => ({ decidingProposalIds: { ...state.decidingProposalIds, [clean]: true } }));
        try {
            const response = await decideAssistantApproval(clean, { decision });
            const signaled = response?.signaled !== false;
            latestRefreshSeq += 1;
            set((state) => {
                const nextApprovals = state.pendingApprovals.filter((item) => item.proposalId !== clean);
                return {
                    pendingApprovals: nextApprovals,
                    lastSignature: buildSummarySignature(state.sessionsByCanvas, nextApprovals, state.unreadCompletedIds),
                };
            });
            await get().refreshSummary();
            return { ok: true, signaled };
        } catch {
            return { ok: false, signaled: false };
        } finally {
            set((state) => {
                const next = { ...state.decidingProposalIds };
                delete next[clean];
                return { decidingProposalIds: next };
            });
        }
    },
}));

export function sessionPhaseLabel(session: AssistantActiveSessionSummary | undefined): string {
    if (!session || session.phase === "idle") return "";
    if (session.phase === "approval") {
        return session.pendingApprovalCount && session.pendingApprovalCount > 1 ? `${session.pendingApprovalCount} 项待确认` : "等待确认";
    }
    if (session.phase === "retrying") {
        const attempt = typeof session.lifecycle?.attempt === "number" ? session.lifecycle.attempt : 0;
        const reason = String(session.lifecycle?.reason || "").toLowerCase();
        const prefix = reason.includes("rate") || reason.includes("429") || reason.includes("limit") ? "限流重试" : "自动重试";
        return attempt > 0 ? `${prefix} #${attempt}` : prefix;
    }
    if (session.phase === "gpu_parked") {
        return session.parkedCount && session.parkedCount > 1 ? `等待生成 · ${session.parkedCount} 个任务` : "等待生成结果";
    }
    if (session.lifecycle?.phase === "tool" && session.lifecycle.toolName) return "执行工具中";
    return "思考中";
}

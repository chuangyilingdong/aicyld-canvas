import { create } from "zustand";

import { canvasWorkspaceProjectId, type CanvasWorkspaceProjectRecord } from "@/lib/canvas/canvas-workspace-project";
import { decideAssistantApproval, decideAssistantApprovalsBatch, getAssistantActiveSummary, type AssistantActiveSessionPhase, type AssistantActiveSessionSummary, type AssistantPendingApproval, type CanvasActiveTaskSummary } from "@/services/api/agent-assistant";

let latestRefreshSeq = 0;

export type WorkspaceProjectActivityPhase = AssistantActiveSessionPhase | "generating" | "unread";

export type WorkspaceProjectActivity = {
    phase: WorkspaceProjectActivityPhase;
    isLive: boolean;
    hasApproval: boolean;
    unread: boolean;
    subtitle: string;
    targetCanvasId: string;
    activeTaskCount: number;
    approvalCount: number;
};

export function projectPhaseRank(phase: string | undefined, unread: boolean): number {
    if (phase === "approval") return 0;
    if (phase === "running" || phase === "gpu_parked" || phase === "retrying" || phase === "generating") return 1;
    if (unread || phase === "unread") return 2;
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

export function buildProjectMemberCanvasMap<T extends Pick<CanvasWorkspaceProjectRecord, "id" | "workspaceProjectId">>(canvases: readonly T[]): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const canvas of canvases) {
        const rootId = canvasWorkspaceProjectId(canvas);
        const list = map.get(rootId);
        if (list) {
            if (canvas.id === rootId) list.unshift(canvas.id);
            else list.push(canvas.id);
        } else {
            map.set(rootId, [canvas.id]);
        }
    }
    return map;
}

export function summarizeWorkspaceProjectActivity(options: {
    projectId: string;
    memberCanvasIds?: readonly string[];
    sessionsByCanvas: Record<string, AssistantActiveSessionSummary>;
    activeTasksByCanvas: Record<string, CanvasActiveTaskSummary>;
    unreadSet: ReadonlySet<string>;
}): WorkspaceProjectActivity {
    const { projectId, sessionsByCanvas, activeTasksByCanvas, unreadSet } = options;
    const members = options.memberCanvasIds && options.memberCanvasIds.length > 0 ? options.memberCanvasIds : [projectId];

    let bestSession: AssistantActiveSessionSummary | undefined;
    let bestSessionCanvasId = "";
    let approvalCanvasId = "";
    let totalApprovals = 0;
    let runningTasks = 0;
    let totalTasks = 0;
    let taskCanvasId = "";
    let unreadCanvasId = "";

    for (const canvasId of members) {
        const session = sessionsByCanvas[canvasId];
        if (session && (session.busy || session.phase === "approval")) {
            if (session.phase === "approval") {
                totalApprovals += Math.max(1, session.pendingApprovalCount ?? 1);
                if (!approvalCanvasId) approvalCanvasId = canvasId;
            }
            if (!bestSession || projectPhaseRank(session.phase, false) < projectPhaseRank(bestSession.phase, false)) {
                bestSession = session;
                bestSessionCanvasId = canvasId;
            }
        }
        const tasks = activeTasksByCanvas[canvasId];
        if (tasks && tasks.totalCount > 0) {
            runningTasks += Math.max(0, tasks.runningCount);
            totalTasks += Math.max(0, tasks.totalCount);
            if (!taskCanvasId) taskCanvasId = canvasId;
        }
        if (!unreadCanvasId && unreadSet.has(canvasId)) {
            unreadCanvasId = canvasId;
        }
    }

    const hasApproval = totalApprovals > 0 || bestSession?.phase === "approval";
    const unread = Boolean(unreadCanvasId);
    let phase: WorkspaceProjectActivityPhase = "idle";
    if (hasApproval) {
        phase = "approval";
    } else if (bestSession && bestSession.phase !== "idle") {
        phase = bestSession.phase;
    } else if (totalTasks > 0) {
        phase = "generating";
    } else if (unread) {
        phase = "unread";
    }

    let subtitle = "";
    if (phase === "approval") {
        subtitle = totalApprovals > 1 ? `${totalApprovals} 项待确认` : "等待确认";
    } else if (bestSession && bestSession.phase !== "idle") {
        if (bestSession.phase === "gpu_parked") {
            const count = Math.max(bestSession.parkedCount ?? 0, totalTasks);
            subtitle = count > 1 ? `等待生成 · ${count} 个任务` : "等待生成结果";
        } else {
            const base = sessionPhaseLabel(bestSession);
            subtitle = totalTasks > 0 ? `${base} · ${totalTasks} 个生成中` : base;
        }
    } else if (phase === "generating") {
        if (runningTasks > 0) {
            subtitle = totalTasks > 1 ? `生成中 · ${totalTasks} 个任务` : "生成中";
        } else {
            subtitle = totalTasks > 1 ? `排队生成 · ${totalTasks} 个任务` : "排队生成中";
        }
    } else if (phase === "unread") {
        subtitle = "刚完成";
    }

    const targetCanvasId = approvalCanvasId || bestSessionCanvasId || taskCanvasId || unreadCanvasId || projectId;
    const isLive = phase === "approval" || phase === "running" || phase === "gpu_parked" || phase === "retrying" || phase === "generating";

    return {
        phase,
        isLive,
        hasApproval,
        unread,
        subtitle,
        targetCanvasId,
        activeTaskCount: totalTasks,
        approvalCount: totalApprovals,
    };
}

export function countWorkspaceLiveProjects<T extends Pick<CanvasWorkspaceProjectRecord, "id" | "workspaceProjectId">>(options: {
    canvases: readonly T[];
    sessionsByCanvas: Record<string, AssistantActiveSessionSummary>;
    activeTasksByCanvas: Record<string, CanvasActiveTaskSummary>;
}): number {
    const { canvases, sessionsByCanvas, activeTasksByCanvas } = options;
    const rootByCanvasId = new Map<string, string>();
    for (const canvas of canvases) {
        rootByCanvasId.set(canvas.id, canvasWorkspaceProjectId(canvas));
    }
    const liveRoots = new Set<string>();
    for (const [canvasId, session] of Object.entries(sessionsByCanvas)) {
        if (session.busy || session.phase === "approval") {
            liveRoots.add(rootByCanvasId.get(canvasId) ?? canvasId);
        }
    }
    for (const [canvasId, tasks] of Object.entries(activeTasksByCanvas)) {
        if (tasks.totalCount > 0) {
            liveRoots.add(rootByCanvasId.get(canvasId) ?? canvasId);
        }
    }
    return liveRoots.size;
}

function buildSummarySignature(sessionsByCanvas: Record<string, AssistantActiveSessionSummary>, activeTasksByCanvas: Record<string, CanvasActiveTaskSummary>, pendingApprovals: AssistantPendingApproval[], unreadCompletedIds: string[]): string {
    const sessionPart = Object.keys(sessionsByCanvas)
        .sort()
        .map((id) => {
            const session = sessionsByCanvas[id];
            return `${id}:${session.phase}:${session.busy ? 1 : 0}:${session.parkedCount ?? 0}:${session.pendingApprovalCount ?? 0}:${session.lifecycle?.phase ?? ""}:${session.lifecycle?.attempt ?? 0}`;
        })
        .join("|");
    const taskPart = Object.keys(activeTasksByCanvas)
        .sort()
        .map((id) => {
            const tasks = activeTasksByCanvas[id];
            return `${id}:${tasks.runningCount}:${tasks.queuedCount}:${tasks.totalCount}`;
        })
        .join("|");
    const approvalPart = pendingApprovals.map((approval) => `${approval.proposalId}:${approval.canvasId ?? ""}:${approval.estimatedPoints ?? 0}:${approval.estimatedCny ?? 0}:${approval.unquotedCount ?? 0}`).join("|");
    const unreadPart = unreadCompletedIds.slice().sort().join(",");
    return `${sessionPart}#${taskPart}#${approvalPart}#${unreadPart}`;
}

export type ApprovalDecisionOutcome = {
    ok: boolean;
    signaled: boolean;
};

export type BatchApprovalDecisionOutcome = {
    ok: boolean;
    signaledCount: number;
    unsignaledCount: number;
    decidedProposalIds: string[];
};

type MultiProjectState = {
    sessionsByCanvas: Record<string, AssistantActiveSessionSummary>;
    activeTasksByCanvas: Record<string, CanvasActiveTaskSummary>;
    pendingApprovals: AssistantPendingApproval[];
    unreadCompletedIds: string[];
    decidingProposalIds: Record<string, boolean>;
    hostDegraded: boolean;
    lastSignature: string;
    markCanvasVisited: (canvasId: string) => void;
    refreshSummary: (options?: { activeCanvasId?: string; signal?: AbortSignal }) => Promise<void>;
    decideApprovalInPlace: (proposalId: string, decision: "approve" | "reject") => Promise<ApprovalDecisionOutcome>;
    decideApprovalsBatchInPlace: (proposalIds: string[], decision: "approve" | "reject", reason?: string) => Promise<BatchApprovalDecisionOutcome>;
};

export const useWorkspaceMultiProjectStore = create<MultiProjectState>((set, get) => ({
    sessionsByCanvas: {},
    activeTasksByCanvas: {},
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
                lastSignature: buildSummarySignature(state.sessionsByCanvas, state.activeTasksByCanvas, state.pendingApprovals, nextUnread),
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
                // A transient assistant host outage must not erase known sessions. SQLite task
                // counts still refresh because they do not depend on the agent host process.
                const nextByCanvas: Record<string, AssistantActiveSessionSummary> = hostReachable ? {} : { ...state.sessionsByCanvas };
                for (const item of summary.sessions) {
                    if (item.canvasId) nextByCanvas[item.canvasId] = item;
                }
                const nextTasksByCanvas: Record<string, CanvasActiveTaskSummary> = {};
                for (const item of summary.activeTasks ?? []) {
                    if (item.canvasId && item.totalCount > 0) {
                        nextTasksByCanvas[item.canvasId] = item;
                    }
                }
                const unread = new Set(state.unreadCompletedIds);
                if (hostReachable) {
                    for (const [previousId, previousSession] of Object.entries(state.sessionsByCanvas)) {
                        if (previousSession.busy && !nextByCanvas[previousId]?.busy && previousId !== activeCanvas) {
                            unread.add(previousId);
                        }
                    }
                }
                for (const [previousId, previousTasks] of Object.entries(state.activeTasksByCanvas)) {
                    if (previousTasks.totalCount > 0 && !nextTasksByCanvas[previousId] && !nextByCanvas[previousId]?.busy && previousId !== activeCanvas) {
                        unread.add(previousId);
                    }
                }
                if (activeCanvas) unread.delete(activeCanvas);
                const nextUnread = Array.from(unread);
                const nextSignature = buildSummarySignature(nextByCanvas, nextTasksByCanvas, summary.pendingApprovals, nextUnread);
                const nextDegraded = !hostReachable;
                if (nextSignature === state.lastSignature && nextDegraded === state.hostDegraded) return state;
                return {
                    sessionsByCanvas: nextByCanvas,
                    activeTasksByCanvas: nextTasksByCanvas,
                    pendingApprovals: summary.pendingApprovals,
                    unreadCompletedIds: nextUnread,
                    hostDegraded: nextDegraded,
                    lastSignature: nextSignature,
                };
            });
        } catch {
            // A temporary host outage must not erase running sessions, task counts or approvals.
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
                    lastSignature: buildSummarySignature(state.sessionsByCanvas, state.activeTasksByCanvas, nextApprovals, state.unreadCompletedIds),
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

    decideApprovalsBatchInPlace: async (proposalIds, decision, reason) => {
        const ids = [...new Set(proposalIds.map((item) => item.trim()).filter(Boolean))];
        if (!ids.length || ids.some((id) => get().decidingProposalIds[id])) {
            return { ok: false, signaledCount: 0, unsignaledCount: 0, decidedProposalIds: [] };
        }
        set((state) => ({
            decidingProposalIds: ids.reduce<Record<string, boolean>>((next, id) => {
                next[id] = true;
                return next;
            }, { ...state.decidingProposalIds }),
        }));
        try {
            const response = await decideAssistantApprovalsBatch(ids, { decision, reason });
            const decidedProposalIds = response.approvals?.map((item) => item.proposalId).filter(Boolean) || ids;
            const signaledCount = Number(response.signaledCount) || 0;
            const unsignaledCount = Math.max(0, Number(response.unsignaledCount) || 0);
            const decidedSet = new Set(decidedProposalIds);
            latestRefreshSeq += 1;
            set((state) => {
                const nextApprovals = state.pendingApprovals.filter((item) => !decidedSet.has(item.proposalId));
                return {
                    pendingApprovals: nextApprovals,
                    lastSignature: buildSummarySignature(state.sessionsByCanvas, state.activeTasksByCanvas, nextApprovals, state.unreadCompletedIds),
                };
            });
            await get().refreshSummary();
            return { ok: true, signaledCount, unsignaledCount, decidedProposalIds };
        } catch {
            return { ok: false, signaledCount: 0, unsignaledCount: 0, decidedProposalIds: [] };
        } finally {
            set((state) => {
                const next = { ...state.decidingProposalIds };
                for (const id of ids) delete next[id];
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

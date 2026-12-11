import { App, Popover } from "antd";
import { Check, ChevronDown, Layers, List, Maximize2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { approvalBatchApproveBlocker, approvalModelSummary, approvalOperationLabel, approvalQuoteComplete, summarizeApprovalSelection } from "@/lib/approval-inbox";
import { approvalKeyboardCommand } from "@/lib/approval-keyboard";
import { canvasWorkspaceProjectId } from "@/lib/canvas/canvas-workspace-project";
import type { AssistantPendingApproval } from "@/services/api/agent-assistant";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useWorkspaceMultiProjectStore } from "@/stores/use-workspace-multi-project-store";
import { WorkspaceApprovalInbox } from "./workspace-approval-inbox";
import "./workspace-approval-triage.css";

type TriageViewMode = "stack" | "list";

export function WorkspaceApprovalTriagePopover({ count, currentCanvasId }: { count: number; currentCanvasId?: string }) {
    const [open, setOpen] = useState(false);
    const [inboxOpen, setInboxOpen] = useState(false);
    const refreshSummary = useWorkspaceMultiProjectStore((state) => state.refreshSummary);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") setOpen(false);
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [open]);

    if (count <= 0 && !open) return null;
    const handleOpenChange = (nextOpen: boolean) => {
        setOpen(nextOpen);
        if (nextOpen) void refreshSummary({ activeCanvasId: currentCanvasId });
    };

    return (
        <>
            <Popover
                open={open}
                onOpenChange={handleOpenChange}
                trigger="click"
                placement="rightTop"
                align={{ offset: [10, 0] }}
                arrow={false}
                destroyOnHidden
                className="workspace-approval-triage-popover"
                classNames={{ root: "workspace-approval-triage-popover" }}
                styles={{ container: { background: "transparent", boxShadow: "none", padding: 0 }, content: { padding: 0 } }}
                content={<WorkspaceApprovalTriageContent currentCanvasId={currentCanvasId} onClose={() => setOpen(false)} onOpenInbox={() => { setOpen(false); setInboxOpen(true); }} />}
            >
                <button type="button" className="workspace-sidebar-inbox-row" data-open={open ? "true" : "false"} aria-label={`待确认 ${count} 项`} aria-expanded={open}>
                    <span className="workspace-sidebar-inbox-left">
                        <span className="workspace-project-status-dot" data-phase="approval" aria-hidden="true" />
                        <span>待确认</span>
                    </span>
                    <span className="workspace-sidebar-inbox-count">{count}</span>
                </button>
            </Popover>
            <WorkspaceApprovalInbox open={inboxOpen} onClose={() => setInboxOpen(false)} currentCanvasId={currentCanvasId} />
        </>
    );
}

export function WorkspaceApprovalTriageContent({ onClose, onOpenInbox, currentCanvasId, initialViewMode = "stack" }: { onClose: () => void; onOpenInbox: () => void; currentCanvasId?: string; initialViewMode?: TriageViewMode }) {
    const navigate = useNavigate();
    const { message } = App.useApp();
    const localProjects = useCanvasStore((state) => state.projects);
    const approvals = useWorkspaceMultiProjectStore((state) => state.pendingApprovals);
    const decidingProposalIds = useWorkspaceMultiProjectStore((state) => state.decidingProposalIds);
    const decideApprovalInPlace = useWorkspaceMultiProjectStore((state) => state.decideApprovalInPlace);
    const decideApprovalsBatchInPlace = useWorkspaceMultiProjectStore((state) => state.decideApprovalsBatchInPlace);
    const [viewMode, setViewMode] = useState<TriageViewMode>(initialViewMode);
    const [focusIndex, setFocusIndex] = useState(0);
    const [batchMenuOpen, setBatchMenuOpen] = useState(false);
    const [lastOutcome, setLastOutcome] = useState<"approve" | "reject" | "mixed" | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);

    const count = approvals.length;
    const safeIndex = count > 0 ? focusIndex % count : 0;
    const focused = approvals[safeIndex];
    const selectedSummary = useMemo(() => summarizeApprovalSelection(approvals, new Set(approvals.map((item) => item.proposalId))), [approvals]);
    const quotedCount = approvals.filter(approvalQuoteComplete).length;
    const totalPoints = approvals.reduce((total, item) => total + (Number(item.estimatedPoints) || 0), 0);
    const totalUnquoted = approvals.reduce((total, item) => total + (Number(item.unquotedCount) || 0), 0);
    const anyBusy = approvals.some((item) => Boolean(decidingProposalIds[item.proposalId]));
    const projectTitle = (approval: AssistantPendingApproval) => {
        const canvas = localProjects.find((project) => project.id === approval.canvasId);
        const rootID = canvas ? canvasWorkspaceProjectId(canvas) : approval.canvasId || "";
        return localProjects.find((project) => project.id === rootID)?.title?.trim() || canvas?.title?.trim() || (approval.canvasId ? "未命名项目" : "工作区");
    };

    useEffect(() => {
        if (!batchMenuOpen) return;
        const onPointerDown = (event: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) setBatchMenuOpen(false);
        };
        document.addEventListener("mousedown", onPointerDown);
        return () => document.removeEventListener("mousedown", onPointerDown);
    }, [batchMenuOpen]);

    useEffect(() => {
        if (count > 0 && focusIndex >= count) setFocusIndex(0);
    }, [count, focusIndex]);

    const openCanvas = (approval: AssistantPendingApproval) => {
        if (!approval.canvasId) return;
        onClose();
        void navigate(`/canvas/${encodeURIComponent(approval.canvasId)}`);
    };
    const decideOne = async (proposalId: string, decision: "approve" | "reject") => {
        setBatchMenuOpen(false);
        const result = await decideApprovalInPlace(proposalId, decision);
        if (!result.ok) {
            message.error("处理待确认项失败，请进入对应项目查看");
            return;
        }
        setLastOutcome((previous) => previous && previous !== decision ? "mixed" : decision);
        if (!result.signaled) {
            message.warning(decision === "approve" ? "已记录确认，但后台助手未能自动唤醒，请打开对应项目查看" : "已记录拒绝，但后台助手未能自动唤醒，请打开对应项目查看");
        } else {
            message.success(decision === "approve" ? "已放行，后台继续执行" : "已拒绝本次请求");
        }
    };
    const decideAll = async (decision: "approve" | "reject") => {
        setBatchMenuOpen(false);
        if (decision === "approve" && !selectedSummary.approvable) {
            message.error(`有 ${selectedSummary.blockers.length} 项缺少模型、报价或目标，不能全部放行`);
            return;
        }
        const result = await decideApprovalsBatchInPlace(selectedSummary.selected.map((item) => item.proposalId), decision);
        if (!result.ok) {
            message.error(decision === "approve" ? "全部放行失败，审批未部分执行" : "全部拒绝失败，请刷新后重试");
            return;
        }
        setLastOutcome((previous) => previous && previous !== decision ? "mixed" : decision);
        if (result.unsignaledCount > 0) {
            message.warning(`已处理 ${result.decidedProposalIds.length} 项，其中 ${result.unsignaledCount} 项未能自动唤醒助手`);
        } else {
            message.success(decision === "approve" ? `已全部放行 ${result.decidedProposalIds.length} 项` : `已全部拒绝 ${result.decidedProposalIds.length} 项`);
        }
    };

    useEffect(() => {
        if (count === 0) return;
        const onKeyDown = (event: KeyboardEvent) => {
            const command = approvalKeyboardCommand(event);
            if (!command) return;
            if (command === "next" || command === "previous") {
                event.preventDefault();
                setBatchMenuOpen(false);
                setFocusIndex((index) => command === "next" ? (index + 1) % count : (index - 1 + count) % count);
                return;
            }
            if (command === "batch") {
                if (count > 1) {
                    event.preventDefault();
                    setBatchMenuOpen(true);
                }
                return;
            }
            if (!focused || anyBusy) return;
            event.preventDefault();
            if (command === "approve" || command === "reject") void decideOne(focused.proposalId, command === "approve" ? "approve" : "reject");
            if (command === "detail") onOpenInbox();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [anyBusy, count, focused, onOpenInbox]);

    useEffect(() => {
        if (!count) return;
        const timer = window.setTimeout(() => contentRef.current?.focus({ preventScroll: true }), 30);
        return () => window.clearTimeout(timer);
    }, [count, viewMode]);

    if (count === 0) {
        return (
            <div className="workspace-glass-sheet workspace-approval-empty">
                <span className="workspace-approval-empty-badge"><Check size={14} strokeWidth={2.5} /></span>
                <b className="workspace-approval-empty-title">{lastOutcome === "reject" ? "已全部拒绝" : lastOutcome === "approve" ? "全部已放行" : lastOutcome === "mixed" ? "已处理完毕" : "暂无待确认项"}</b>
                <span className="workspace-approval-empty-sub">{lastOutcome === "mixed" ? "已放行项将在后台继续运行" : "对应项目已在后台继续运行"}</span>
                <button type="button" className="workspace-approval-text-btn" onClick={onOpenInbox}>打开完整收件箱</button>
            </div>
        );
    }

    const priceLabel = (approval: AssistantPendingApproval) => {
        const points = Number(approval.estimatedPoints) || 0;
        const unquoted = Number(approval.unquotedCount) || 0;
        return points > 0 ? `${points} 积分${unquoted > 0 ? ` + ${unquoted} 项无报价` : ""}` : unquoted > 0 ? `${unquoted} 项无报价` : "";
    };
    const focusedPrice = priceLabel(focused);
    const focusedBusy = Boolean(decidingProposalIds[focused.proposalId]);

    if (viewMode === "list") {
        return (
            <div ref={contentRef} tabIndex={-1} className="workspace-glass-sheet workspace-approval-list-sheet">
                <div className="workspace-approval-list-header">
                    <div className="workspace-approval-header-copy">
                        <span className="workspace-approval-header-title">待确认</span>
                        <span className="workspace-approval-header-meta">{count} 项 · {totalPoints} 积分{totalUnquoted > 0 ? ` + ${totalUnquoted} 项无报价` : ""}</span>
                    </div>
                    <div className="workspace-approval-header-actions">
                        <button type="button" className="workspace-approval-batch-trigger" disabled={anyBusy} onClick={() => setBatchMenuOpen((value) => !value)} aria-label="全部处理" aria-expanded={batchMenuOpen}>全部处理 <ChevronDown size={12} /></button>
                        <button type="button" className="workspace-approval-mode-btn" title="切换为叠卡视图" aria-label="切换为叠卡视图" onClick={() => setViewMode("stack")}><Layers size={12} /><span>叠卡</span></button>
                        <button type="button" className="workspace-approval-mode-btn" title="打开完整收件箱" aria-label="打开完整收件箱" onClick={onOpenInbox}><Maximize2 size={12} /><span>完整</span></button>
                        <button type="button" className="workspace-approval-close-btn" aria-label="关闭待确认浮层" onClick={onClose}><X size={13} /></button>
                    </div>
                    {batchMenuOpen ? <div ref={menuRef} className="workspace-approval-batch-anchor"><ApprovalBatchMenu count={count} points={totalPoints} unquoted={totalUnquoted} canApprove={selectedSummary.approvable} blockedCount={selectedSummary.blockers.length} disabled={anyBusy} onDecideAll={(decision) => void decideAll(decision)} /></div> : null}
                </div>
                <div className="workspace-approval-list-scroll">
                    {approvals.map((approval, index) => {
                        const busy = Boolean(decidingProposalIds[approval.proposalId]);
                        return (
                            <div key={approval.proposalId} className="workspace-approval-list-row" data-focused={safeIndex === index ? "true" : "false"}>
                                <div className="workspace-approval-row-top">
                                    <button type="button" className="workspace-approval-project-link" onClick={() => openCanvas(approval)}><span className="workspace-approval-project-name">{projectTitle(approval)}</span><span className="workspace-approval-kind">{approvalOperationLabel(approval)}</span></button>
                                    <span className="workspace-approval-price">{priceLabel(approval)}</span>
                                </div>
                                <div className="workspace-approval-row-bottom">
                                    <span className="workspace-approval-summary">{approvalModelSummary(approval)} · {approval.summary || "等待确认"}</span>
                                    <div className="workspace-approval-row-actions">
                                        <button type="button" className="workspace-approval-reject-quiet" disabled={busy} onClick={() => void decideOne(approval.proposalId, "reject")}>拒绝</button>
                                        <button type="button" className="workspace-approval-approve-soft" disabled={busy} onClick={() => void decideOne(approval.proposalId, "approve")}>{busy ? "处理中…" : "放行"}</button>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
                <div className="workspace-approval-list-footer"><span>{quotedCount} 项信息完整</span><span>{approvals.length - quotedCount} 项需补全</span></div>
            </div>
        );
    }

    return (
        <div ref={contentRef} tabIndex={-1} className="workspace-approval-stack-wrap" aria-keyshortcuts="J K ArrowDown ArrowUp A R Enter Shift+A" title="快捷键：J/K 切换，A 放行，R 拒绝，Enter 打开完整收件箱，Shift+A 批量审批">
            {count >= 3 ? <div className="workspace-approval-stack-layer-3" aria-hidden="true" /> : null}
            {count >= 2 ? <div className="workspace-approval-stack-layer-2" aria-hidden="true" /> : null}
            <div className="workspace-glass-sheet workspace-approval-stack-front">
                <div className="workspace-approval-stack-top">
                    <div className="workspace-approval-stack-meta"><span className="workspace-project-status-dot" data-phase="approval" /><span>待确认 {safeIndex + 1}/{count}</span>{count > 1 ? <span>· {totalPoints} 积分</span> : null}{count > 1 && totalUnquoted > 0 ? <span>· +{totalUnquoted} 未报价</span> : null}</div>
                    <div className="workspace-approval-header-actions">
                        {count > 1 ? <button type="button" className="workspace-approval-mode-btn" aria-label="展开全部列表" title="展开全部列表" onClick={() => setViewMode("list")}><List size={12} /><span>列表</span></button> : null}
                        <button type="button" className="workspace-approval-mode-btn" aria-label="打开完整收件箱" title="打开完整收件箱" onClick={onOpenInbox}><Maximize2 size={12} /></button>
                        <button type="button" className="workspace-approval-close-btn" aria-label="关闭待确认浮层" onClick={onClose}><X size={13} /></button>
                    </div>
                </div>
                <div className="workspace-approval-stack-body">
                    <div className="workspace-approval-stack-title-row">
                        <button type="button" className="workspace-approval-stack-title" title={`打开画布：${projectTitle(focused)}`} onClick={() => openCanvas(focused)}>{projectTitle(focused)}</button>
                        {focusedPrice ? <span className="workspace-approval-stack-price">{focusedPrice}</span> : null}
                    </div>
                    <div className="workspace-approval-stack-summary">{approvalOperationLabel(focused)} · {approvalModelSummary(focused)} · {focused.summary || focused.reason || "助手请求执行付费操作"}</div>
                    {approvalBatchApproveBlocker(focused) ? <div className="workspace-approval-stack-blocker">批量放行需补全：{approvalBatchApproveBlocker(focused)}</div> : null}
                </div>
                <div className="workspace-approval-stack-footer">
                    {count > 1 ? <button type="button" className="workspace-approval-skip-btn" onClick={() => { setBatchMenuOpen(false); setFocusIndex((index) => (index + 1) % count); }}>下一条 ›</button> : <span />}
                    <div className="workspace-approval-stack-actions">
                        <button type="button" className="workspace-approval-reject-quiet" disabled={focusedBusy || anyBusy} onClick={() => void decideOne(focused.proposalId, "reject")}>拒绝</button>
                        <div className="workspace-approval-dropdown-anchor" ref={menuRef}>
                            <div className="workspace-approval-split-pill">
                                <button type="button" className="workspace-approval-split-main" data-has-more={count > 1 ? "true" : "false"} disabled={focusedBusy || anyBusy} onClick={() => void decideOne(focused.proposalId, "approve")}>{focusedBusy ? "处理中…" : "确认放行"}</button>
                                {count > 1 ? <><span className="workspace-approval-split-sep" /><button type="button" className="workspace-approval-split-more" aria-label="批量审批选项" aria-expanded={batchMenuOpen} disabled={anyBusy} onClick={(event) => { event.stopPropagation(); setBatchMenuOpen((value) => !value); }}><ChevronDown size={12} /></button></> : null}
                            </div>
                            {count > 1 && batchMenuOpen ? <ApprovalBatchMenu count={count} points={totalPoints} unquoted={totalUnquoted} canApprove={selectedSummary.approvable} blockedCount={selectedSummary.blockers.length} disabled={anyBusy} onDecideAll={(decision) => void decideAll(decision)} /> : null}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

const ApprovalBatchMenu = ({ count, points, unquoted, canApprove, blockedCount, disabled, onDecideAll }: { count: number; points: number; unquoted: number; canApprove: boolean; blockedCount: number; disabled: boolean; onDecideAll: (decision: "approve" | "reject") => void }) => (
    <div className="workspace-approval-batch-menu" role="menu" aria-label="批量审批菜单" onClick={(event) => event.stopPropagation()}>
        <button type="button" role="menuitem" className="workspace-approval-batch-item" disabled={disabled || !canApprove} onClick={() => onDecideAll("approve")}>
            <span>全部放行</span><small>{count} 项 · {points} 积分{unquoted > 0 ? ` + ${unquoted} 项无报价` : ""}{!canApprove && blockedCount > 0 ? ` · ${blockedCount} 项需补全` : ""}</small>
        </button>
        <button type="button" role="menuitem" className="workspace-approval-batch-item" data-tone="danger" disabled={disabled} onClick={() => onDecideAll("reject")}>
            <span>全部拒绝</span><small>{count} 项</small>
        </button>
    </div>
);

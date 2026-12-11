import { App, Checkbox, Input, Modal, Tooltip } from "antd";
import { ArrowUpRight, CheckSquare, ChevronRight, CircleDollarSign, Columns3, List, RefreshCw, Search, ShieldAlert, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { Select } from "@/components/ui/base/select";
import { approvalBatchApproveBlocker, approvalModelSummary, approvalOperationLabel, approvalQuoteComplete, filterApprovals, summarizeApprovalSelection, type ApprovalQuoteFilter } from "@/lib/approval-inbox";
import { approvalKeyboardCommand } from "@/lib/approval-keyboard";
import { canvasWorkspaceProjectId } from "@/lib/canvas/canvas-workspace-project";
import type { AssistantPendingApproval } from "@/services/api/agent-assistant";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useWorkspaceMultiProjectStore } from "@/stores/use-workspace-multi-project-store";
import "./workspace-approval-inbox.css";

type ApprovalInboxProps = {
    open: boolean;
    onClose: () => void;
    currentCanvasId?: string;
};

type ApprovalViewMode = "stack" | "list";

export function WorkspaceApprovalInbox({ open, onClose, currentCanvasId }: ApprovalInboxProps) {
    const navigate = useNavigate();
    const { message, modal } = App.useApp();
    const localProjects = useCanvasStore((state) => state.projects);
    const approvals = useWorkspaceMultiProjectStore((state) => state.pendingApprovals);
    const decidingProposalIds = useWorkspaceMultiProjectStore((state) => state.decidingProposalIds);
    const decideApprovalInPlace = useWorkspaceMultiProjectStore((state) => state.decideApprovalInPlace);
    const decideApprovalsBatchInPlace = useWorkspaceMultiProjectStore((state) => state.decideApprovalsBatchInPlace);
    const refreshSummary = useWorkspaceMultiProjectStore((state) => state.refreshSummary);
    const [viewMode, setViewMode] = useState<ApprovalViewMode>("stack");
    const [projectFilter, setProjectFilter] = useState("all");
    const [operationFilter, setOperationFilter] = useState("all");
    const [quoteFilter, setQuoteFilter] = useState<ApprovalQuoteFilter>("all");
    const [query, setQuery] = useState("");
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [detailApproval, setDetailApproval] = useState<AssistantPendingApproval | null>(null);
    const [batchBusy, setBatchBusy] = useState(false);
    const [focusIndex, setFocusIndex] = useState(0);
    const batchBarRef = useRef<HTMLDivElement>(null);
    const inboxRef = useRef<HTMLDivElement>(null);
    const keyboardHandlerRef = useRef<{ focusedApproval?: AssistantPendingApproval; decideSingle: (approval: AssistantPendingApproval, decision: "approve" | "reject") => Promise<void>; openDetail: (approval: AssistantPendingApproval) => void; openBatch: () => void }>({ decideSingle: async () => {}, openDetail: () => {}, openBatch: () => {} });

    useEffect(() => {
        if (!open) return;
        void refreshSummary({ activeCanvasId: currentCanvasId });
    }, [currentCanvasId, open, refreshSummary]);

    useEffect(() => {
        if (!open || detailApproval) return;
        const timer = window.setTimeout(() => inboxRef.current?.focus({ preventScroll: true }), 30);
        return () => window.clearTimeout(timer);
    }, [detailApproval, open]);

    useEffect(() => {
        const liveIds = new Set(approvals.map((approval) => approval.proposalId));
        setSelectedIds((current) => new Set([...current].filter((id) => liveIds.has(id))));
        setDetailApproval((current) => current && liveIds.has(current.proposalId) ? approvals.find((item) => item.proposalId === current.proposalId) || null : null);
    }, [approvals]);

    const rootProjectById = useMemo(() => new Map(localProjects.map((project) => [project.id, project])), [localProjects]);
    const projectRootId = (approval: AssistantPendingApproval) => {
        const canvas = localProjects.find((project) => project.id === approval.canvasId);
        return canvas ? canvasWorkspaceProjectId(canvas) : approval.canvasId || "workspace";
    };
    const projectTitle = (approval: AssistantPendingApproval) => {
        const canvas = localProjects.find((project) => project.id === approval.canvasId);
        const root = rootProjectById.get(projectRootId(approval));
        return root?.title?.trim() || canvas?.title?.trim() || "未命名项目";
    };

    const projectOptions = useMemo(() => {
        const ids = new Set(approvals.map(projectRootId));
        return [
            { value: "all", label: "全部项目" },
            ...[...ids].filter(Boolean).map((id) => ({ value: id, label: rootProjectById.get(id)?.title?.trim() || "未命名项目" })),
        ];
    }, [approvals, localProjects, rootProjectById]);

    const operationOptions = useMemo(() => {
        const values = new Map<string, string>();
        for (const approval of approvals) values.set(approval.opName || approval.toolName, approvalOperationLabel(approval));
        return [{ value: "all", label: "全部操作" }, ...[...values].map(([value, label]) => ({ value, label }))];
    }, [approvals]);

    const filtered = useMemo(() => filterApprovals(approvals, {
        projectId: projectFilter,
        operation: operationFilter,
        quote: quoteFilter,
        query,
    }, projectRootId), [approvals, operationFilter, projectFilter, query, quoteFilter, localProjects]);

    const selectedSummary = useMemo(() => summarizeApprovalSelection(approvals, selectedIds), [approvals, selectedIds]);
    const quotedCount = approvals.filter(approvalQuoteComplete).length;
    const riskyCount = approvals.length - quotedCount;
    const totalPoints = approvals.reduce((total, approval) => total + (Number(approval.estimatedPoints) || 0), 0);
    const selectedOnPage = filtered.filter((approval) => selectedIds.has(approval.proposalId)).length;
    const allFilteredSelected = filtered.length > 0 && selectedOnPage === filtered.length;
    const safeFocusIndex = filtered.length ? focusIndex % filtered.length : 0;
    const focusedApproval = filtered[safeFocusIndex];

    useEffect(() => {
        if (filtered.length > 0 && focusIndex >= filtered.length) setFocusIndex(0);
    }, [filtered.length, focusIndex]);

    const toggleApproval = (proposalId: string, checked: boolean) => {
        setSelectedIds((current) => {
            const next = new Set(current);
            checked ? next.add(proposalId) : next.delete(proposalId);
            return next;
        });
    };
    const toggleAllFiltered = (checked: boolean) => {
        setSelectedIds((current) => {
            const next = new Set(current);
            for (const approval of filtered) checked ? next.add(approval.proposalId) : next.delete(approval.proposalId);
            return next;
        });
    };
    const openCanvas = (approval: AssistantPendingApproval) => {
        if (!approval.canvasId) return;
        onClose();
        void navigate(`/canvas/${encodeURIComponent(approval.canvasId)}`);
    };
    const decideSingle = async (approval: AssistantPendingApproval, decision: "approve" | "reject") => {
        const result = await decideApprovalInPlace(approval.proposalId, decision);
        if (!result.ok) {
            message.error("处理待确认项失败，请刷新后重试");
            return;
        }
        setSelectedIds((current) => {
            const next = new Set(current);
            next.delete(approval.proposalId);
            return next;
        });
        if (!result.signaled) {
            message.warning(decision === "approve" ? "已记录确认，但后台助手未能自动唤醒，请打开对应画布查看" : "已记录拒绝，但后台助手未能自动唤醒");
        } else {
            message.success(decision === "approve" ? "已确认，后台继续执行" : "已拒绝本次请求");
        }
    };
    const openBatchActions = useCallback(() => {
        setSelectedIds(new Set(filtered.map((approval) => approval.proposalId)));
        window.requestAnimationFrame(() => batchBarRef.current?.focus());
    }, [filtered]);
    const decideBatch = async (decision: "approve" | "reject") => {
        if (!selectedSummary.count || batchBusy) return;
        if (decision === "approve" && !selectedSummary.approvable) {
            message.error(`有 ${selectedSummary.blockers.length} 项信息不完整，不能批量放行`);
            return;
        }
        const confirmed = await new Promise<boolean>((resolve) => {
            let settled = false;
            const finish = (value: boolean) => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            modal.confirm({
                title: decision === "approve" ? `确认放行 ${selectedSummary.count} 项付费操作？` : `拒绝 ${selectedSummary.count} 项待确认？`,
                width: 560,
                centered: true,
                okText: decision === "approve" ? `确认放行 ${selectedSummary.count} 项` : "确认批量拒绝",
                cancelText: "取消",
                okButtonProps: decision === "reject" ? { danger: true } : undefined,
                content: (
                    <div className="space-y-3 text-sm">
                        <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/35 p-3">
                            <div><span className="block text-xs text-foreground/45">选中共</span><b>{selectedSummary.count} 项</b></div>
                            <div><span className="block text-xs text-foreground/45">预计积分</span><b>{selectedSummary.points || "—"}</b></div>
                        </div>
                        {decision === "approve" ? <p className="m-0 text-xs leading-5 text-foreground/55">所有项目均具备完整模型、目标节点、可靠报价且没有未报价任务。每项审批仍会在执行时单独消费，不能重复使用。</p> : <p className="m-0 text-xs leading-5 text-foreground/55">批量拒绝不会创建任务，也不会扣减积分；对应助手回合会收到拒绝结果。</p>}
                        <div className="max-h-44 overflow-auto rounded-lg border border-border/70">
                            {selectedSummary.selected.slice(0, 12).map((approval) => (
                                <div key={approval.proposalId} className="flex items-center justify-between gap-3 border-b border-border/50 px-3 py-2 text-xs last:border-b-0">
                                    <span className="min-w-0 truncate">{projectTitle(approval)} · {approvalOperationLabel(approval)}</span>
                                    <span className="shrink-0 text-foreground/45">{approval.estimatedPoints || 0} 积分</span>
                                </div>
                            ))}
                            {selectedSummary.count > 12 ? <div className="px-3 py-2 text-xs text-foreground/45">另有 {selectedSummary.count - 12} 项</div> : null}
                        </div>
                    </div>
                ),
                onOk: () => finish(true),
                onCancel: () => finish(false),
                afterClose: () => finish(false),
            });
        });
        if (!confirmed) return;
        setBatchBusy(true);
        const result = await decideApprovalsBatchInPlace(selectedSummary.selected.map((approval) => approval.proposalId), decision);
        setBatchBusy(false);
        if (!result.ok) {
            message.error(decision === "approve" ? "批量放行失败，审批未部分执行" : "批量拒绝失败，请刷新后重试");
            return;
        }
        setSelectedIds(new Set());
        setDetailApproval(null);
        if (result.unsignaledCount > 0) {
            message.warning(`已处理 ${result.decidedProposalIds.length} 项，其中 ${result.unsignaledCount} 项未能自动唤醒助手，请打开对应项目查看`);
        } else {
            message.success(decision === "approve" ? `已放行 ${result.decidedProposalIds.length} 项` : `已拒绝 ${result.decidedProposalIds.length} 项`);
        }
    };

    keyboardHandlerRef.current = {
        focusedApproval,
        decideSingle,
        openDetail: setDetailApproval,
        openBatch: openBatchActions,
    };

    useEffect(() => {
        if (!open || detailApproval) return;
        const onKeyDown = (event: KeyboardEvent) => {
            const command = approvalKeyboardCommand(event);
            const current = keyboardHandlerRef.current;
            if (!command || !current.focusedApproval) return;
            if (command === "next" || command === "previous") {
                event.preventDefault();
                if (filtered.length > 1) setFocusIndex((index) => command === "next" ? (index + 1) % filtered.length : (index - 1 + filtered.length) % filtered.length);
                return;
            }
            if (command === "batch") {
                event.preventDefault();
                current.openBatch();
                return;
            }
            if (batchBusy || decidingProposalIds[current.focusedApproval.proposalId]) return;
            event.preventDefault();
            if (command === "detail") current.openDetail(current.focusedApproval);
            if (command === "approve" || command === "reject") void current.decideSingle(current.focusedApproval, command === "approve" ? "approve" : "reject");
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [batchBusy, decidingProposalIds, detailApproval, filtered.length, open]);

    const renderCard = (approval: AssistantPendingApproval, focused = false) => {
        const checked = selectedIds.has(approval.proposalId);
        const quoteComplete = approvalQuoteComplete(approval);
        const blocker = approvalBatchApproveBlocker(approval);
        return (
            <article key={approval.proposalId} className="approval-inbox-card" data-focused={focused ? "true" : "false"} data-selected={checked ? "true" : "false"} data-blocked={blocker ? "true" : "false"}>
                <div className="approval-inbox-card-topline">
                    <Checkbox checked={checked} onChange={(event) => toggleApproval(approval.proposalId, event.target.checked)} aria-label={`选择 ${projectTitle(approval)} 的审批`} />
                    <span className="approval-inbox-card-project">{projectTitle(approval)}</span>
                    <span className="approval-inbox-card-operation">{approvalOperationLabel(approval)}</span>
                    <button type="button" className="approval-inbox-link" onClick={() => setDetailApproval(approval)}>详情 <ChevronRight size={12} /></button>
                </div>
                <div className="approval-inbox-card-summary">{approval.summary || approval.reason || "助手请求执行一项付费操作"}</div>
                <div className="approval-inbox-card-meta">
                    <span><ShieldAlert size={13} />{approvalModelSummary(approval)}</span>
                    <span><CircleDollarSign size={13} />{approval.estimatedPoints || 0} 积分</span>
                </div>
                <div className="approval-inbox-card-tags">
                    <span>{approval.nodeIds?.length || 0} 个节点</span>
                    <span>{quoteComplete ? "报价完整" : "需补全信息"}</span>
                    <span>{formatApprovalTime(approval.createdAt)}</span>
                </div>
                {blocker ? <div className="approval-inbox-blocker">批量放行限制：{blocker}</div> : null}
                <div className="approval-inbox-card-actions">
                    <button type="button" className="approval-inbox-action" onClick={() => openCanvas(approval)} disabled={!approval.canvasId}>查看画布 <ArrowUpRight size={13} /></button>
                    <button type="button" className="approval-inbox-action" data-tone="danger" disabled={Boolean(decidingProposalIds[approval.proposalId])} onClick={() => void decideSingle(approval, "reject")}><XCircle size={13} />拒绝</button>
                    <button type="button" className="approval-inbox-action" data-tone="primary" disabled={Boolean(decidingProposalIds[approval.proposalId])} onClick={() => void decideSingle(approval, "approve")}><CheckSquare size={13} />{decidingProposalIds[approval.proposalId] ? "处理中" : "确认放行"}</button>
                </div>
            </article>
        );
    };

    return (
        <>
            <Modal
                open={open}
                onCancel={onClose}
                footer={null}
                width={1180}
                centered
                destroyOnHidden
                className="workspace-approval-inbox-modal"
                title={<div className="approval-inbox-title"><div><span className="approval-inbox-eyebrow">WORKSPACE CONTROL</span><h2>审批收件箱</h2><p>逐项核对模型、目标与报价；批量放行只在信息完整时开放。</p></div><span className="approval-inbox-title-count">{approvals.length} 项待确认</span></div>}
            >
                <div ref={inboxRef} tabIndex={-1} className="workspace-approval-inbox" aria-keyshortcuts="J K ArrowDown ArrowUp A R Enter Shift+A" title="快捷键：J/K 切换，A 放行，R 拒绝，Enter 打开详情，Shift+A 批量操作">
                    <div className="approval-inbox-stats">
                        <div className="approval-inbox-stat"><span>待确认</span><b>{approvals.length}</b><small>{quotedCount} 项可批量放行</small></div>
                        <div className="approval-inbox-stat" data-tone="warning"><span>需补全</span><b>{riskyCount}</b><small>缺模型、目标或报价</small></div>
                        <div className="approval-inbox-stat"><span>预计积分</span><b>{totalPoints}</b><small>全部待确认合计</small></div>
                        <div className="approval-inbox-stat"><span>可批量放行</span><b>{quotedCount}</b><small>模型、目标与报价完整</small></div>
                    </div>

                    <div className="approval-inbox-toolbar">
                        <Input className="approval-inbox-search" allowClear prefix={<Search size={14} />} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索项目、节点、模型或操作" />
                        <Select className="w-36" value={projectFilter} options={projectOptions} onChange={setProjectFilter} ariaLabel="按项目筛选审批" />
                        <Select className="w-36" value={operationFilter} options={operationOptions} onChange={setOperationFilter} ariaLabel="按操作筛选审批" />
                        <Select className="w-32" value={quoteFilter} options={[{ value: "all", label: "全部报价" }, { value: "quoted", label: "报价完整" }, { value: "unquoted", label: "需补全" }]} onChange={(value) => setQuoteFilter(value as ApprovalQuoteFilter)} ariaLabel="按报价状态筛选审批" />
                        <Tooltip title="刷新审批列表"><button type="button" className="approval-inbox-icon-btn" onClick={() => void refreshSummary({ activeCanvasId: currentCanvasId })}><RefreshCw size={15} /></button></Tooltip>
                        <div className="approval-inbox-view-toggle">
                            <button type="button" data-active={viewMode === "stack"} onClick={() => setViewMode("stack")} title="叠卡视图"><Columns3 size={15} /></button>
                            <button type="button" data-active={viewMode === "list"} onClick={() => setViewMode("list")} title="列表视图"><List size={15} /></button>
                        </div>
                    </div>

                    <div className="approval-inbox-selectbar">
                        <Checkbox checked={allFilteredSelected} indeterminate={selectedOnPage > 0 && !allFilteredSelected} onChange={(event) => toggleAllFiltered(event.target.checked)}>全选当前筛选（{filtered.length}）</Checkbox>
                        <span>{selectedSummary.count ? `已选 ${selectedSummary.count} 项 · ${selectedSummary.points} 积分` : "选择审批后可批量处理"}</span>
                    </div>

                    {filtered.length === 0 ? (
                        <div className="approval-inbox-empty"><CheckSquare size={28} /><b>没有符合条件的待确认项</b><span>可以调整筛选，或刷新查看最新审批。</span></div>
                    ) : viewMode === "stack" ? (
                        <div className="approval-inbox-stack">{filtered.map((approval, index) => renderCard(approval, index === safeFocusIndex))}</div>
                    ) : (
                        <div className="approval-inbox-list">
                            {filtered.map((approval, index) => {
                                const checked = selectedIds.has(approval.proposalId);
                                const blocker = approvalBatchApproveBlocker(approval);
                                return (
                                    <div key={approval.proposalId} className="approval-inbox-list-row" data-focused={index === safeFocusIndex ? "true" : "false"} data-selected={checked ? "true" : "false"}>
                                        <Checkbox checked={checked} onChange={(event) => toggleApproval(approval.proposalId, event.target.checked)} />
                                        <button type="button" className="approval-inbox-list-main" onClick={() => setDetailApproval(approval)}>
                                            <span className="approval-inbox-list-title">{projectTitle(approval)} · {approvalOperationLabel(approval)}</span>
                                            <span className="approval-inbox-list-summary">{approval.summary || approval.reason || "等待确认"}</span>
                                        </button>
                                        <span className="approval-inbox-list-model">{approvalModelSummary(approval)}</span>
                                        <span className="approval-inbox-list-cost">{approval.estimatedPoints || 0} 积分</span>
                                        <span className="approval-inbox-list-state" data-blocked={blocker ? "true" : "false"}>{blocker || "信息完整"}</span>
                                        <div className="approval-inbox-list-actions">
                                            <button type="button" className="approval-inbox-action" data-tone="danger" onClick={() => void decideSingle(approval, "reject")}>拒绝</button>
                                            <button type="button" className="approval-inbox-action" data-tone="primary" onClick={() => void decideSingle(approval, "approve")}>放行</button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {selectedSummary.count > 0 ? (
                        <div ref={batchBarRef} tabIndex={-1} className="approval-inbox-batchbar" aria-label="批量审批操作">
                            <div><b>已选择 {selectedSummary.count} 项</b><span>{selectedSummary.approvable ? "全部信息完整，可批量放行" : `${selectedSummary.blockers.length} 项需补全后才能批量放行`}</span></div>
                            <div className="approval-inbox-batch-actions">
                                <button type="button" className="approval-inbox-action" data-tone="danger" disabled={batchBusy} onClick={() => void decideBatch("reject")}>批量拒绝</button>
                                <button type="button" className="approval-inbox-action" data-tone="primary" disabled={batchBusy || !selectedSummary.approvable} onClick={() => void decideBatch("approve")}>批量放行</button>
                            </div>
                        </div>
                    ) : null}
                </div>
            </Modal>

            <Modal open={Boolean(detailApproval)} onCancel={() => setDetailApproval(null)} footer={null} width={620} centered destroyOnHidden title={detailApproval ? `${projectTitle(detailApproval)} · ${approvalOperationLabel(detailApproval)}` : "审批详情"}>
                {detailApproval ? <ApprovalDetail approval={detailApproval} projectTitle={projectTitle(detailApproval)} onOpenCanvas={() => openCanvas(detailApproval)} onReject={() => void decideSingle(detailApproval, "reject")} onApprove={() => void decideSingle(detailApproval, "approve")} /> : null}
            </Modal>
        </>
    );
}

function ApprovalDetail({ approval, projectTitle, onOpenCanvas, onReject, onApprove }: { approval: AssistantPendingApproval; projectTitle: string; onOpenCanvas: () => void; onReject: () => void; onApprove: () => void }) {
    const blocker = approvalBatchApproveBlocker(approval);
    const detailEntries = Object.entries(approval.details || {}).filter(([, value]) => value !== undefined && value !== null && value !== "" && (!Array.isArray(value) || value.length > 0));
    return (
        <div className="approval-inbox-detail">
            <div className="approval-inbox-detail-hero"><span>预计消耗</span><b>{approval.estimatedPoints || 0} 积分</b><small>按当前积分报价结算</small></div>
            <div className="approval-inbox-detail-grid">
                <DetailItem label="项目" value={projectTitle} />
                <DetailItem label="操作" value={approvalOperationLabel(approval)} />
                <DetailItem label="模型" value={approvalModelSummary(approval)} />
                <DetailItem label="目标节点" value={`${approval.nodeIds?.length || 0} 个`} />
                <DetailItem label="创建时间" value={formatApprovalTime(approval.createdAt)} />
                <DetailItem label="报价状态" value={blocker || "信息完整"} tone={blocker ? "warning" : "ready"} />
            </div>
            <div className="approval-inbox-detail-summary">{approval.summary || approval.reason || "助手请求执行一项付费操作。"}</div>
            {approval.nodeIds?.length ? <div className="approval-inbox-detail-nodes">{approval.nodeIds.map((nodeId) => <code key={nodeId}>{nodeId}</code>)}</div> : null}
            {detailEntries.length ? <div className="approval-inbox-detail-facts">{detailEntries.map(([key, value]) => <DetailItem key={key} label={detailFactLabel(key)} value={formatDetailValue(value)} />)}</div> : null}
            <div className="approval-inbox-detail-actions">
                <button type="button" className="approval-inbox-action" onClick={onOpenCanvas} disabled={!approval.canvasId}>查看画布</button>
                <button type="button" className="approval-inbox-action" data-tone="danger" onClick={onReject}>拒绝</button>
                <button type="button" className="approval-inbox-action" data-tone="primary" onClick={onApprove}>确认放行</button>
            </div>
        </div>
    );
}

function DetailItem({ label, value, tone }: { label: string; value: string; tone?: "warning" | "ready" }) {
    return <div className="approval-inbox-detail-item" data-tone={tone}><span>{label}</span><b>{value}</b></div>;
}

function detailFactLabel(key: string) {
    const labels: Record<string, string> = { modelSummary: "模型摘要", models: "模型", mode: "模式", scale: "倍率", outputFormat: "输出格式", eraseType: "擦除类型", eraseMethod: "擦除方式", subtitleLang: "字幕语言", translate: "翻译" };
    return labels[key] || key;
}

function formatDetailValue(value: unknown) {
    if (Array.isArray(value)) return value.join(" / ");
    if (typeof value === "object") return JSON.stringify(value);
    return String(value);
}

function formatApprovalTime(value?: string) {
    if (!value) return "时间未知";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}

import { Button, Input, Select } from "antd";
import { CalendarDays, Coins, LoaderCircle, Plus, RefreshCw, Search, WalletCards } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { PointsCenterModal } from "@/components/canvas/points-center-modal";
import { PageHeader, PaginationBar, WorkspacePage } from "@/components/layout/workspace-page";
import { getPointsLedger, getPointsSummary, getPointsWallet, type PointsLedgerItem, type PointsSummary, type PointsWallet } from "@/services/api/points";
import { listWorkspaceCanvasProjectsPage } from "@/services/api/workspace-data";
import {
    buildPointsLedgerQuery,
    dateRangeForPreset,
    ledgerModelLabel,
    ledgerSourceLabel,
    ledgerTaskID,
    taskTypeLabel,
    TASK_TYPE_OPTIONS,
    type PointsDatePreset,
    type PointsLedgerFilter,
} from "./points-history";
import "./points-history.css";

const DATE_PRESETS: Array<{ value: PointsDatePreset; label: string }> = [
    { value: "7d", label: "近 7 天" },
    { value: "30d", label: "近 30 天" },
    { value: "90d", label: "近 90 天" },
    { value: "365d", label: "近一年" },
    { value: "custom", label: "自定义" },
];

const FILTER_OPTIONS: Array<{ value: PointsLedgerFilter; label: string }> = [
    { value: "spend", label: "消耗" },
    { value: "earn", label: "获取" },
    { value: "expire", label: "过期" },
];

type ProjectOption = { value: string; label: string };
type ModelOption = { value: string; label: string };

function formatPoints(value: number | null | undefined) {
    return Number(value || 0).toLocaleString("zh-CN");
}

function formatTime(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || "—";
    return new Intl.DateTimeFormat("zh-CN", {
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(date).replaceAll("/", "-");
}

function membershipLabel(wallet: PointsWallet | null) {
    const plan = wallet?.subPlan;
    if (!plan || plan === "free") return "普通用户";
    return ({ standard: "标准会员", premium: "高级会员", luxury: "至尊会员", monthly: "标准会员", yearly: "至尊会员" } as Record<string, string>)[plan] || "会员";
}

export default function PointsHistoryPage() {
    const initialRange = useMemo(() => dateRangeForPreset("30d"), []);
    const [filter, setFilter] = useState<PointsLedgerFilter>("spend");
    const [preset, setPreset] = useState<PointsDatePreset>("30d");
    const [from, setFrom] = useState(initialRange.from);
    const [to, setTo] = useState(initialRange.to);
    const [category, setCategory] = useState("");
    const [modelKey, setModelKey] = useState("");
    const [projectId, setProjectId] = useState("");
    const [taskIDDraft, setTaskIDDraft] = useState("");
    const [taskID, setTaskID] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);
    const [items, setItems] = useState<PointsLedgerItem[]>([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [wallet, setWallet] = useState<PointsWallet | null>(null);
    const [summary, setSummary] = useState<PointsSummary | null>(null);
    const [projects, setProjects] = useState<ProjectOption[]>([]);
    const [modelOptions, setModelOptions] = useState<ModelOption[]>([]);
    const [rechargeOpen, setRechargeOpen] = useState(false);
    const [refreshToken, setRefreshToken] = useState(0);

    const loadAccount = async () => {
        const [nextWallet, nextSummary] = await Promise.all([getPointsWallet(), getPointsSummary()]);
        setWallet(nextWallet);
        setSummary(nextSummary);
    };

    useEffect(() => {
        void loadAccount().catch((reason) => setError(reason instanceof Error ? reason.message : "积分账户读取失败"));
    }, []);

    useEffect(() => {
        let cancelled = false;
        const loadProjects = async () => {
            const collected: ProjectOption[] = [];
            for (let current = 1; current <= 20; current += 1) {
                const result = await listWorkspaceCanvasProjectsPage({ page: current, pageSize: 50, sort: "updated" });
                collected.push(...result.projects.map((project) => ({ value: project.id, label: project.title || "未命名项目" })));
                if (!result.hasMore) break;
            }
            if (!cancelled) {
                setProjects(Array.from(new Map(collected.map((project) => [project.value, project])).values()));
            }
        };
        void loadProjects().catch(() => undefined);
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError("");
        const query = buildPointsLedgerQuery({ filter, page, pageSize, from, to, category, modelKey, projectId, taskId: taskID });
        getPointsLedger(query)
            .then((result) => {
                if (cancelled) return;
                setItems(result.items);
                setTotal(result.total);
                setModelOptions((current) => {
                    const merged = new Map(current.map((option) => [option.value, option]));
                    for (const item of result.items) {
                        const key = String(item.modelKey || item.taskModel || "").trim();
                        if (key) merged.set(key, { value: key, label: ledgerModelLabel(item) });
                    }
                    return Array.from(merged.values()).sort((left, right) => left.label.localeCompare(right.label, "zh-CN"));
                });
            })
            .catch((reason) => {
                if (!cancelled) {
                    setItems([]);
                    setTotal(0);
                    setError(reason instanceof Error ? reason.message : "积分明细读取失败");
                }
            })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [category, filter, from, modelKey, page, pageSize, projectId, refreshToken, taskID, to]);

    const applyPreset = (value: PointsDatePreset) => {
        setPreset(value);
        if (value !== "custom") {
            const range = dateRangeForPreset(value);
            setFrom(range.from);
            setTo(range.to);
        }
        setPage(1);
    };

    const applyTaskID = () => {
        setTaskID(taskIDDraft.trim());
        setPage(1);
    };

    const resetFilters = () => {
        const range = dateRangeForPreset("30d");
        setPreset("30d");
        setFrom(range.from);
        setTo(range.to);
        setCategory("");
        setModelKey("");
        setProjectId("");
        setTaskIDDraft("");
        setTaskID("");
        setPage(1);
    };

    const modelSelectOptions = modelKey && !modelOptions.some((option) => option.value === modelKey)
        ? [{ value: modelKey, label: modelKey }, ...modelOptions]
        : modelOptions;
    const amountHeader = filter === "spend" ? "消耗积分" : filter === "earn" ? "获取积分" : "过期积分";
    const timeHeader = filter === "spend" ? "消耗时间" : filter === "earn" ? "获取时间" : "过期时间";

    return (
        <WorkspacePage className="points-history-page">
            <div className="points-history-shell">
                <PageHeader
                    title="积分明细"
                    description="查看近一年积分获取、消耗和过期记录；画布任务会关联项目、模型和任务详情。"
                    leading={<span className="points-history-page-icon"><Coins /></span>}
                    meta={<span className="points-history-balance-pill">{wallet ? `${formatPoints(wallet.total)} 积分` : "积分读取中"}</span>}
                    actions={<Button type="primary" icon={<Plus className="size-4" />} onClick={() => setRechargeOpen(true)}>充值积分</Button>}
                />

                <section className="points-history-account" aria-label="积分账户概览">
                    <div className="points-history-balance-card">
                        <span>当前积分</span>
                        <strong>{formatPoints(wallet?.total)}</strong>
                        <small>{membershipLabel(wallet)}{wallet?.subExpiresAt ? ` · ${new Date(wallet.subExpiresAt).toLocaleDateString("zh-CN")} 到期` : ""}</small>
                    </div>
                    <div className="points-history-summary-card is-earn"><span>累计获取</span><strong>{formatPoints(summary?.totalEarn)}</strong></div>
                    <div className="points-history-summary-card is-spend"><span>累计消耗</span><strong>{formatPoints(summary?.totalSpend)}</strong></div>
                    <div className="points-history-summary-card is-expire"><span>已过期</span><strong>{formatPoints(summary?.totalExpire)}</strong></div>
                </section>

                <section className="points-history-panel">
                    <div className="points-history-filter-head">
                        <div className="points-history-filter-tabs" role="tablist" aria-label="积分明细类型">
                            {FILTER_OPTIONS.map((option) => (
                                <button key={option.value} type="button" role="tab" aria-selected={filter === option.value} className={filter === option.value ? "is-active" : ""} onClick={() => { setFilter(option.value); setPage(1); }}>
                                    {option.label}
                                </button>
                            ))}
                        </div>
                        <button type="button" className="points-history-refresh" onClick={() => { void loadAccount(); setRefreshToken((value) => value + 1); }}>
                            <RefreshCw />刷新
                        </button>
                    </div>

                    <div className="points-history-filters">
                        <label className="points-history-field">
                            <span><CalendarDays />时间范围</span>
                            <Select value={preset} options={DATE_PRESETS} onChange={(value) => applyPreset(value as PointsDatePreset)} />
                        </label>
                        <label className="points-history-field points-history-date-field">
                            <span>开始日期</span>
                            <input type="date" value={from} max={to || undefined} onChange={(event) => { setPreset("custom"); setFrom(event.target.value); setPage(1); }} />
                        </label>
                        <label className="points-history-field points-history-date-field">
                            <span>结束日期</span>
                            <input type="date" value={to} min={from || undefined} onChange={(event) => { setPreset("custom"); setTo(event.target.value); setPage(1); }} />
                        </label>
                        {filter === "spend" ? <>
                            <label className="points-history-field">
                                <span>任务类型</span>
                                <Select allowClear value={category || undefined} placeholder="全部类型" options={TASK_TYPE_OPTIONS} onChange={(value) => { setCategory(value || ""); setPage(1); }} />
                            </label>
                            <label className="points-history-field">
                                <span>模型</span>
                                <Select allowClear showSearch optionFilterProp="label" value={modelKey || undefined} placeholder="全部模型" options={modelSelectOptions} onChange={(value) => { setModelKey(value || ""); setPage(1); }} />
                            </label>
                            <label className="points-history-field">
                                <span>项目</span>
                                <Select allowClear showSearch optionFilterProp="label" value={projectId || undefined} placeholder="全部项目" options={projects} onChange={(value) => { setProjectId(value || ""); setPage(1); }} />
                            </label>
                        </> : null}
                        <label className="points-history-field points-history-id-field">
                            <span>任务 ID</span>
                            <Input value={taskIDDraft} placeholder="输入任务 ID 查询" allowClear onChange={(event) => setTaskIDDraft(event.target.value)} onPressEnter={applyTaskID} />
                        </label>
                        <div className="points-history-filter-actions">
                            <Button icon={<Search className="size-4" />} onClick={applyTaskID}>查询</Button>
                            <Button type="text" onClick={resetFilters}>重置</Button>
                        </div>
                    </div>

                    {error ? <div className="points-history-error">{error}</div> : null}
                    <div className="points-history-table-wrap">
                        <table className="points-history-table">
                            <thead>
                                <tr>
                                    <th>名称</th>
                                    <th>{timeHeader}</th>
                                    <th>任务类型</th>
                                    <th>模型</th>
                                    <th>项目名称</th>
                                    <th>任务详情</th>
                                    <th>任务 ID</th>
                                    <th className="is-amount">{amountHeader}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? <tr><td colSpan={8}><div className="points-history-empty"><LoaderCircle className="is-spinning" />正在读取积分明细</div></td></tr> : items.length ? items.map((item) => {
                                    const taskIDValue = ledgerTaskID(item);
                                    const detail = item.taskDetail || item.note || "—";
                                    return <tr key={item.id}>
                                        <td><div className="points-history-name"><span><WalletCards /></span><strong>{ledgerSourceLabel(item.source)}</strong></div></td>
                                        <td className="points-history-time">{formatTime(item.createdAt)}</td>
                                        <td>{filter === "spend" ? <span className="points-history-type">{taskTypeLabel(item)}</span> : "—"}</td>
                                        <td className="points-history-model" title={filter === "spend" ? ledgerModelLabel(item) : undefined}>{filter === "spend" ? ledgerModelLabel(item) : "—"}</td>
                                        <td className="points-history-project" title={item.projectName || item.projectId || undefined}>{item.projectName || (item.projectId ? "项目已删除" : "—")}</td>
                                        <td><p className="points-history-detail" title={detail}>{detail}</p></td>
                                        <td><code className="points-history-task-id" title={taskIDValue}>{taskIDValue}</code></td>
                                        <td className={`points-history-amount ${item.amount > 0 ? "is-positive" : "is-negative"}`}>{item.amount > 0 ? "+" : ""}{formatPoints(item.amount)}</td>
                                    </tr>;
                                }) : <tr><td colSpan={8}><div className="points-history-empty">当前筛选条件下没有积分记录</div></td></tr>}
                            </tbody>
                        </table>
                    </div>
                    <PaginationBar current={page} pageSize={pageSize} total={total} onChange={(nextPage, nextPageSize) => { setPage(nextPageSize === pageSize ? nextPage : 1); setPageSize(nextPageSize); }} alwaysShow />
                </section>
            </div>
            <PointsCenterModal open={rechargeOpen} initialTab="recharge" onClose={() => setRechargeOpen(false)} onBalanceChange={() => { void loadAccount(); setRefreshToken((value) => value + 1); }} />
        </WorkspacePage>
    );
}

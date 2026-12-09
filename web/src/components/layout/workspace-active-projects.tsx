import { Dropdown, type MenuProps } from "antd";
import { ArrowUpRight, Check, ChevronDown, Clock, Layers } from "lucide-react";
import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router";

import { canvasWorkspaceProjectId, listCanvasWorkspaceProjectRoots } from "@/lib/canvas/canvas-workspace-project";
import { scopedLocalStorage } from "@/lib/user-scope";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { buildProjectMemberCanvasMap, projectPhaseRank, resolveActiveCanvasId, summarizeWorkspaceProjectActivity, useWorkspaceMultiProjectStore, type WorkspaceProjectActivity } from "@/stores/use-workspace-multi-project-store";
import { WorkspaceApprovalTriagePopover } from "./workspace-approval-triage";
import "./workspace-active-projects.css";

type SidebarProjectGroupBy = "time" | "status";
type SidebarProject = ReturnType<typeof useCanvasStore.getState>["projects"][number];

type ProjectBucket = {
    key: string;
    label: string;
    showCount?: boolean;
    projects: SidebarProject[];
};

const GROUP_BY_STORAGE_KEY = "workspace_sidebar_projects_group_by";

function readStoredGroupBy(): SidebarProjectGroupBy {
    return scopedLocalStorage.getItem(GROUP_BY_STORAGE_KEY) === "status" ? "status" : "time";
}

function timeBucketFor(updatedAt: string, now: Date): { key: string; label: string; order: number } {
    const parsed = new Date(updatedAt);
    if (Number.isNaN(parsed.getTime())) {
        return { key: "time:earlier", label: "更早", order: 4 };
    }
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfTarget = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
    const diffDays = Math.floor((startOfToday - startOfTarget) / 86_400_000);
    if (diffDays <= 0) return { key: "time:today", label: "今天", order: 1 };
    if (diffDays === 1) return { key: "time:yesterday", label: "昨天", order: 2 };
    if (diffDays < 7) return { key: "time:week", label: "近 7 天", order: 3 };
    return { key: "time:earlier", label: "更早", order: 4 };
}

function buildProjectBuckets(projects: SidebarProject[], groupBy: SidebarProjectGroupBy, onlyActive: boolean, activityByProject: ReadonlyMap<string, WorkspaceProjectActivity>): ProjectBucket[] {
    // Keep every live project visible. Historical projects are capped only after
    // assistant sessions and GPU tasks have both been considered.
    const liveAll = projects.filter((project) => Boolean(activityByProject.get(project.id)?.isLive));
    const liveIds = new Set(liveAll.map((project) => project.id));
    const idleCapped = onlyActive ? [] : projects.filter((project) => !liveIds.has(project.id)).slice(0, 14);

    if (liveAll.length === 0 && idleCapped.length === 0) return [];

    if (groupBy === "status") {
        const approval: SidebarProject[] = [];
        const running: SidebarProject[] = [];
        const unread: SidebarProject[] = [];
        const rest: SidebarProject[] = [];

        for (const project of liveAll) {
            const activity = activityByProject.get(project.id);
            if (activity?.hasApproval) approval.push(project);
            else running.push(project);
        }
        for (const project of idleCapped) {
            const activity = activityByProject.get(project.id);
            if (activity?.unread) unread.push(project);
            else rest.push(project);
        }

        const hasLiveBucket = approval.length > 0 || running.length > 0 || unread.length > 0;
        const buckets: ProjectBucket[] = [];
        if (approval.length > 0) buckets.push({ key: "status:approval", label: "待确认", showCount: true, projects: approval });
        if (running.length > 0) buckets.push({ key: "status:running", label: "进行中", showCount: true, projects: running });
        if (unread.length > 0) buckets.push({ key: "status:unread", label: "刚完成", showCount: true, projects: unread });
        if (rest.length > 0) buckets.push({ key: "status:rest", label: hasLiveBucket ? "其余" : "全部项目", projects: rest });
        return buckets;
    }

    const timeMap = new Map<string, { label: string; order: number; projects: SidebarProject[] }>();
    const now = new Date();
    for (const project of idleCapped) {
        const bucket = timeBucketFor(project.updatedAt, now);
        const existing = timeMap.get(bucket.key);
        if (existing) existing.projects.push(project);
        else timeMap.set(bucket.key, { label: bucket.label, order: bucket.order, projects: [project] });
    }

    const buckets: ProjectBucket[] = [];
    if (liveAll.length > 0) {
        buckets.push({ key: "time:live", label: "进行中", showCount: true, projects: liveAll });
    }
    const sortedTimeBuckets = [...timeMap.entries()].sort((a, b) => a[1].order - b[1].order);
    for (const [key, entry] of sortedTimeBuckets) {
        buckets.push({ key, label: entry.label, projects: entry.projects });
    }
    return buckets;
}

export function WorkspaceActiveProjects({ collapsed, onNavigate }: { collapsed: boolean; onNavigate: () => void }) {
    const navigate = useNavigate();
    const { pathname, search } = useLocation();
    const [groupBy, setGroupBy] = useState<SidebarProjectGroupBy>(readStoredGroupBy);
    const [onlyActive, setOnlyActive] = useState(false);
    const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

    const localProjects = useCanvasStore((state) => state.projects);
    const sessionsByCanvas = useWorkspaceMultiProjectStore((state) => state.sessionsByCanvas);
    const activeTasksByCanvas = useWorkspaceMultiProjectStore((state) => state.activeTasksByCanvas);
    const pendingApprovals = useWorkspaceMultiProjectStore((state) => state.pendingApprovals);
    const unreadCompletedIds = useWorkspaceMultiProjectStore((state) => state.unreadCompletedIds);

    const activeCanvasId = useMemo(() => resolveActiveCanvasId(pathname, search), [pathname, search]);
    const activeWorkspaceProjectId = useMemo(() => {
        const current = localProjects.find((project) => project.id === activeCanvasId);
        return current ? canvasWorkspaceProjectId(current) : activeCanvasId;
    }, [activeCanvasId, localProjects]);

    const unreadSet = useMemo(() => new Set(unreadCompletedIds), [unreadCompletedIds]);
    const projectRoots = useMemo(() => listCanvasWorkspaceProjectRoots(localProjects), [localProjects]);
    const memberCanvasIdsByProject = useMemo(() => buildProjectMemberCanvasMap(localProjects), [localProjects]);
    const activityByProject = useMemo(() => {
        const activities = new Map<string, WorkspaceProjectActivity>();
        for (const project of projectRoots) {
            activities.set(
                project.id,
                summarizeWorkspaceProjectActivity({
                    projectId: project.id,
                    memberCanvasIds: memberCanvasIdsByProject.get(project.id),
                    sessionsByCanvas,
                    activeTasksByCanvas,
                    unreadSet,
                }),
            );
        }
        return activities;
    }, [activeTasksByCanvas, memberCanvasIdsByProject, projectRoots, sessionsByCanvas, unreadSet]);

    const sortedProjects = useMemo(() => {
        return projectRoots.slice().sort((a, b) => {
            if (groupBy === "status") {
                const rankDiff = projectPhaseRank(activityByProject.get(a.id)?.phase, Boolean(activityByProject.get(a.id)?.unread)) - projectPhaseRank(activityByProject.get(b.id)?.phase, Boolean(activityByProject.get(b.id)?.unread));
                if (rankDiff !== 0) return rankDiff;
            }
            return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        });
    }, [activityByProject, groupBy, projectRoots]);

    const activeCount = useMemo(() => sortedProjects.filter((project) => Boolean(activityByProject.get(project.id)?.isLive)).length, [activityByProject, sortedProjects]);

    const effectiveOnlyActive = onlyActive && activeCount > 0;

    const buckets = useMemo(() => buildProjectBuckets(sortedProjects, groupBy, effectiveOnlyActive, activityByProject), [activityByProject, effectiveOnlyActive, groupBy, sortedProjects]);

    if (collapsed) {
        return null;
    }

    const onStudioRoute = pathname === "/" || pathname === "/create" || pathname === "/launch";

    const handleOpenProject = (projectId: string, forceCanvas = false) => {
        onNavigate();
        if (!forceCanvas && onStudioRoute) {
            void navigate(`/?canvasId=${encodeURIComponent(projectId)}`);
            return;
        }
        void navigate(`/canvas/${encodeURIComponent(projectId)}`);
    };

    const handleChangeGroupBy = (next: SidebarProjectGroupBy) => {
        setGroupBy(next);
        scopedLocalStorage.setItem(GROUP_BY_STORAGE_KEY, next);
    };

    const toggleGroup = (key: string) => {
        setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const groupMenuItems: MenuProps["items"] = [
        {
            key: "time",
            label: (
                <span className="workspace-group-menu-row">
                    <span>按时间</span>
                    {groupBy === "time" ? <Check size={13} aria-hidden="true" /> : null}
                </span>
            ),
            onClick: () => handleChangeGroupBy("time"),
        },
        {
            key: "status",
            label: (
                <span className="workspace-group-menu-row">
                    <span>按状态</span>
                    {groupBy === "status" ? <Check size={13} aria-hidden="true" /> : null}
                </span>
            ),
            onClick: () => handleChangeGroupBy("status"),
        },
        ...(activeCount > 0
            ? [
                  { type: "divider" as const },
                  {
                      key: "only-active",
                      label: (
                          <span className="workspace-group-menu-row">
                              <span>仅看进行中 ({activeCount})</span>
                              {effectiveOnlyActive ? <Check size={13} aria-hidden="true" /> : null}
                          </span>
                      ),
                      onClick: () => setOnlyActive((current) => !current),
                  },
              ]
            : []),
    ];

    const groupModeTrigger = (
        <Dropdown trigger={["click"]} placement="bottomRight" menu={{ items: groupMenuItems }}>
            <button type="button" className="workspace-project-group-mode-btn" aria-label="切换项目分组方式" title="切换项目分组方式（按时间 / 按状态）">
                {groupBy === "status" ? <Layers size={11.5} strokeWidth={1.9} aria-hidden="true" /> : <Clock size={11.5} strokeWidth={1.9} aria-hidden="true" />}
                <span>{effectiveOnlyActive ? "进行中" : groupBy === "status" ? "状态" : "时间"}</span>
            </button>
        </Dropdown>
    );

    return (
        <section className="workspace-active-projects" aria-label="项目列表">
            <WorkspaceApprovalTriagePopover count={pendingApprovals.length} />

            {buckets.length === 0 ? (
                <div className="workspace-project-group">
                    <div className="workspace-project-group-divider">
                        <span className="workspace-project-group-label">今天</span>
                        <span className="workspace-project-group-line" aria-hidden="true" />
                        {groupModeTrigger}
                    </div>
                    <div className="px-2.5 py-1 text-xs text-foreground/45">暂无项目</div>
                </div>
            ) : (
                buckets.map((bucket, index) => {
                    const isCollapsed = Boolean(collapsedGroups[bucket.key]);
                    return (
                        <div key={bucket.key} className="workspace-project-group">
                            <div className="workspace-project-group-divider">
                                <button type="button" className="workspace-project-group-toggle" aria-expanded={!isCollapsed} onClick={() => toggleGroup(bucket.key)}>
                                    <span>{bucket.label}</span>
                                    {bucket.showCount ? <span className="workspace-project-group-count">{bucket.projects.length}</span> : null}
                                    <ChevronDown size={11} strokeWidth={2} className="workspace-project-group-chevron" data-collapsed={isCollapsed ? "true" : "false"} aria-hidden="true" />
                                </button>
                                <span className="workspace-project-group-line" aria-hidden="true" />
                                {index === 0 ? groupModeTrigger : null}
                            </div>

                            {!isCollapsed ? (
                                <div className="workspace-active-projects-list">
                                    {bucket.projects.map((project) => {
                                        const activity = activityByProject.get(project.id);
                                        const dotPhase = activity?.phase ?? "idle";
                                        const hasLiveState = dotPhase !== "idle";
                                        const subtitle = activity?.subtitle ?? "";
                                        const targetCanvasId = activity?.targetCanvasId ?? project.id;
                                        const isCurrent = activeWorkspaceProjectId === canvasWorkspaceProjectId(project);
                                        const label = project.title?.trim() || "未命名项目";
                                        return (
                                            <div key={project.id} className="workspace-active-project-row" data-current={isCurrent ? "true" : "false"}>
                                                <button type="button" className="workspace-active-project-main" title={subtitle ? `${label} · ${subtitle}` : label} onClick={() => handleOpenProject(targetCanvasId)}>
                                                    <span className="workspace-active-project-title-line">
                                                        {hasLiveState ? <span className="workspace-project-status-dot" data-phase={dotPhase} /> : null}
                                                        <span className="workspace-active-project-title">{label}</span>
                                                    </span>
                                                    {subtitle ? (
                                                        <span className="workspace-active-project-sub" data-with-dot={hasLiveState ? "true" : "false"}>
                                                            {subtitle}
                                                        </span>
                                                    ) : null}
                                                </button>
                                                <button type="button" className="workspace-active-project-canvas-btn" aria-label={`在画布中打开 ${label}`} title="在画布中打开" onClick={() => handleOpenProject(targetCanvasId, true)}>
                                                    <ArrowUpRight className="size-3.5" strokeWidth={1.8} />
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : null}
                        </div>
                    );
                })
            )}
        </section>
    );
}

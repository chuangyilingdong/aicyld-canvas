import { lazy, Suspense, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App } from "antd";
import { ArrowLeft } from "lucide-react";
import { Link, Navigate, useNavigate, useParams } from "react-router";

import { getProjectCore, getProjectOverview, getProjectUnitWorkspace, linkCanvasUnit, listProjectUnits } from "@/services/api/projects";
import type { GenerationTask } from "@/services/api/task-center";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { WorkspaceErrorState, WorkspaceLoadingState } from "@/components/layout/workspace-state";
import type { ProjectDetail, ProjectStatusSnapshot } from "@/services/api/projects";

import { WorkflowChapterNavigator } from "./detail/workflow-chapter-navigator";
import { fetchProjectGenerationTasks, projectGenerationTasksQueryKey } from "./detail/project-generation-tasks";
import { createLocalCanvasProject } from "@/services/local-workspace-repository";
import { isLocalWorkspaceMode } from "@/services/workspace-mode";

const ProjectAssetsView = lazy(() => import("./detail/assets"));
const ProjectChaptersView = lazy(() => import("./detail/chapters"));
const ProjectOverviewView = lazy(() => import("./detail/overview"));
const ProjectSettingsView = lazy(() => import("./detail/settings"));
const ProjectWorkflowView = lazy(() => import("./detail/workflow"));

type DetailView = "overview" | "chapters" | "workflow" | "assets" | "settings";

const views: Array<{ key: DetailView; label: string }> = [
    { key: "overview", label: "制作概览" },
    { key: "chapters", label: "剧情章节" },
    { key: "workflow", label: "分镜制作" },
    { key: "assets", label: "角色与资产" },
    { key: "settings", label: "项目设置" },
];

export default function ProjectDetailPage() {
    const { projectId = "", view, chapterId, unitId, stage } = useParams();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { message } = App.useApp();
    const activeView: DetailView = unitId || view === "workflow" ? "workflow" : chapterId ? "chapters" : views.some((item) => item.key === view) ? view as DetailView : "overview";
    const coreQuery = useQuery({
        queryKey: ["project", projectId, "core"],
        queryFn: () => getProjectCore(projectId),
        enabled: Boolean(projectId),
        refetchOnMount: "always",
    });
    const unitsQuery = useQuery({ queryKey: ["project", projectId, "units"], queryFn: () => listProjectUnits(projectId), enabled: Boolean(projectId) });
    const units = unitsQuery.data?.units || [];
    const firstUnitId = units.slice().sort((left, right) => left.position - right.position)[0]?.id || "";
    const requestedUnitId = chapterId || unitId || "";
    const activeUnitId = units.some((unit) => unit.id === requestedUnitId) ? requestedUnitId : firstUnitId;
    const overviewQuery = useQuery({ queryKey: ["project", projectId, "overview"], queryFn: () => getProjectOverview(projectId), enabled: Boolean(projectId) && activeView === "overview" });
    const workspaceQuery = useQuery({
        queryKey: ["project", projectId, "unit-workspace", activeUnitId],
        queryFn: () => getProjectUnitWorkspace(projectId, activeUnitId),
        enabled: Boolean(projectId && activeUnitId) && (activeView === "chapters" || activeView === "workflow"),
        refetchInterval: (query) => activeView === "workflow" && !(query.state.data?.shots?.length) ? 3_000 : false,
        refetchIntervalInBackground: false,
        staleTime: 1_000,
    });
    const projectTasksQuery = useQuery({
        queryKey: projectGenerationTasksQueryKey(projectId),
        queryFn: ({ signal }) => fetchProjectGenerationTasks(projectId, signal),
        enabled: Boolean(projectId) && (activeView === "chapters" || activeView === "workflow"),
        refetchInterval: activeView === "chapters" || activeView === "workflow" ? 3_000 : false,
        refetchIntervalInBackground: false,
        staleTime: 1_000,
    });
    const terminalTaskIdsRef = useRef<string>("");
    useEffect(() => {
        const tasks = projectTasksQuery.data;
        if (!tasks) return;
        const terminal = JSON.stringify(tasks.filter((task) => task.status === "succeeded" || task.status === "failed" || task.status === "cancelled").map((task) => [task.id, task.status, task.resultState, task.outputs]));
        const previous = terminalTaskIdsRef.current;
        terminalTaskIdsRef.current = terminal;
        const changed = terminal !== previous;
        if (!changed) return;
        const refreshArtifacts = () => {
            void queryClient.invalidateQueries({ queryKey: ["project", projectId, "unit-workspace", activeUnitId] });
            void queryClient.invalidateQueries({ queryKey: ["project-unit-artifacts", projectId, activeUnitId] });
        };
        refreshArtifacts();
        const retryTimer = window.setTimeout(refreshArtifacts, 2_000);
        return () => window.clearTimeout(retryTimer);
    }, [activeUnitId, projectId, projectTasksQuery.data, queryClient]);
    useEffect(() => {
        const tasks = projectTasksQuery.data || [];
        const pending = tasks.some((task) => {
            if (task.status !== "succeeded" || task.clientContext?.artifactType !== "storyboard" || !task.clientContext.shotId) return false;
            if (task.resultState === "FAILED_RETRYABLE" || task.resultState === "FAILED_PERMANENT") return false;
            const finishedAt = Date.parse(task.completedAt || task.updatedAt || task.createdAt);
            if (!Number.isFinite(finishedAt) || Date.now() - finishedAt > 60_000) return false;
            return !workspaceQuery.data?.shotArtifacts?.some((artifact) => artifact.shotId === task.clientContext?.shotId && artifact.type === "storyboard" && artifact.resourceId && artifact.status === "ready");
        });
        if (!pending) return;
        const timer = window.setInterval(() => {
            void queryClient.invalidateQueries({ queryKey: ["project", projectId, "unit-workspace", activeUnitId] });
        }, 3_000);
        const stopTimer = window.setTimeout(() => window.clearInterval(timer), 60_000);
        return () => { window.clearInterval(timer); window.clearTimeout(stopTimer); };
    }, [activeUnitId, projectId, projectTasksQuery.data, queryClient, workspaceQuery.data]);
    const project = coreQuery.data?.project;
    const projectStatus = coreQuery.data?.status;
    const workspace = workspaceQuery.data;
    const mergedTasks = (() => {
        const merged = new Map<string, GenerationTask>();
        for (const task of [...(workspace?.tasks || []), ...(projectTasksQuery.data || [])]) {
            const current = merged.get(task.id);
            merged.set(task.id, { ...current, ...task, clientContext: task.clientContext || current?.clientContext });
        }
        return Array.from(merged.values()).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    })();
    const detail: ProjectDetail | undefined = project ? {
        project,
        units: workspace?.unit ? units.map((unit) => unit.id === workspace.unit.id ? workspace.unit : unit) : units,
        canvases: [],
        canvasUnitLinks: [],
        unitCanvasCounts: unitsQuery.data?.canvasCounts || {},
        assets: workspace?.assets || [],
        assetFolders: [],
        workflows: workspace?.workflows || [],
        shots: workspace?.shots || [],
        shotRevisions: workspace?.shotRevisions || [],
        shotArtifacts: workspace?.shotArtifacts || [],
        shotReferences: workspace?.shotReferences || [],
        assetCandidates: workspace?.assetCandidates || [],
        tasks: mergedTasks,
    } : undefined;
    const refreshProject = () => { void queryClient.invalidateQueries({ queryKey: ["project", projectId] }); void queryClient.invalidateQueries({ queryKey: ["projects"] }); };
    const createCanvas = async () => {
        if (detail?.project.status === "archived") { message.warning("项目已归档，请先在项目设置中恢复"); return; }
        const activeChapterId = chapterId || sessionStorage.getItem(`project-active-chapter:${projectId}`) || "";
        const unit = activeView === "chapters"
            ? detail?.units.find((item) => item.id === activeChapterId) || detail?.units.slice().sort((left, right) => left.position - right.position)[0]
            : undefined;
        const shots = unit ? detail?.shots.filter((shot) => shot.unitId === unit.id) || [] : [];
        try {
            const [{ createCanvasProjectWithRemoteSync }, storyboard] = await Promise.all([
                import("@/services/local-workspace-sync"),
                unit && shots.length ? import("@/lib/canvas/project-chapter-storyboard") : Promise.resolve(null),
            ]);
            const seed = unit && shots.length ? storyboard?.upsertProjectChapterStoryboard([], [], { unit, shots }) : undefined;
            const initialContent = seed ? { nodes: seed.nodes, connections: seed.connections } : undefined;
            const title = unit ? `${unit.title} · ${shots.length ? "分镜画布" : "画布"}` : `${detail?.project.name || "项目"} · 新画布`;
            // 本地 灵动TV 项目库不建立云端项目关联；章节/项目 API 仍可供
            // 显式 hosted build 使用，但默认创建路径只写入本地画布存储。
            // Use the central workspace capability boundary so a local
            // session remains local even when the build also supports hosted
            // mode or is still finishing session hydration.
            if (isLocalWorkspaceMode()) {
                const { id } = await createLocalCanvasProject(title, projectId, initialContent);
                message.success(unit && shots.length ? `已创建本地章节画布并导入 ${shots.length} 个分镜` : "本地画布已创建");
                navigate(`/canvas/${id}`);
                return;
            }
            const { id, syncError } = await createCanvasProjectWithRemoteSync(title, projectId, initialContent);
            if (syncError) {
                message.warning(syncError instanceof Error ? `画布已保存在本地，项目关联稍后重试：${syncError.message}` : "画布已保存在本地，项目关联稍后重试");
                navigate(`/canvas/${id}`);
                return;
            }
            if (unit) {
                try {
                    await linkCanvasUnit(projectId, { canvasId: id, unitId: unit.id, role: "storyboard" });
                } catch (error) {
                    refreshProject();
                    message.error(error instanceof Error ? `画布已创建，但章节关联失败：${error.message}` : "画布已创建，但章节关联失败");
                    return;
                }
            }
            refreshProject();
            message.success(unit && shots.length ? `已创建章节画布并导入 ${shots.length} 个分镜` : unit ? "章节画布已创建并关联" : "项目画布已创建");
            navigate(`/canvas/${id}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "画布创建失败");
        }
    };
    if (coreQuery.isLoading || unitsQuery.isLoading) return <WorkspacePage><WorkspaceLoadingState label="正在打开项目工作台" detail="读取项目与章节索引" /></WorkspacePage>;
    // 已加载过项目时，后台刷新失败不能把整个工作台替换成“项目不可用”；保留可用数据并让局部请求自行重试。
    if (!detail) return <WorkspacePage><WorkspaceErrorState title="项目不可用" description="项目不存在、已被删除，或当前账号没有访问权限。" actionLabel="返回项目中心" onRetry={() => navigate("/projects")} /></WorkspacePage>;
    if (!chapterId && !unitId && (!view || !views.some((item) => item.key === view))) return <Navigate to={`/projects/${projectId}/overview`} replace />;
    if (chapterId && !units.some((unit) => unit.id === chapterId)) return <Navigate to={firstUnitId ? `/projects/${projectId}/chapters/${firstUnitId}` : `/projects/${projectId}/chapters`} replace />;
    if (unitId && !units.some((unit) => unit.id === unitId)) return <Navigate to={firstUnitId ? `/projects/${projectId}/workflow/${firstUnitId}/${stage || "video"}` : `/projects/${projectId}/workflow`} replace />;
    if (activeView === "workflow" && !unitId && detail.units.length) return <Navigate to={`/projects/${projectId}/workflow/${detail.units.slice().sort((left, right) => left.position - right.position)[0].id}/video`} replace />;
    return (
        <WorkspacePage className="project-workbench-page !overflow-hidden" fluid>
            <div className="flex h-full min-h-0 flex-col">
                <ProjectWorkspaceHeader
                    detail={detail}
                    projectId={projectId}
                    activeView={activeView}
                    unitId={unitId}
                    stage={stage}
                    status={projectStatus}
                />
                {detail.project.status === "archived" ? <Alert type="warning" showIcon banner message="项目已归档，恢复后才能创建画布和生成任务" className="!border-x-0 !border-t-0" /> : null}
                <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    <div className={activeView === "chapters" || activeView === "workflow" ? "min-h-0 flex-1" : "thin-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-5 sm:px-5 lg:px-8 lg:py-7"}>
                        <Suspense fallback={<WorkspaceLoadingState label="正在准备当前项目视图" detail="只加载当前使用的工作区模块" />}>
                            <div className={activeView === "overview" ? "w-full" : activeView === "chapters" || activeView === "workflow" ? "h-full w-full" : "w-full"}>
                                {activeView === "overview" ? overviewQuery.isLoading ? <WorkspaceLoadingState label="正在统计制作进度" detail="只读取聚合数据，不加载全部镜头历史" /> : overviewQuery.data ? <ProjectOverviewView detail={detail} overview={overviewQuery.data} refreshProject={refreshProject} onCreateCanvas={createCanvas} /> : <WorkspaceErrorState title="制作概览读取失败" description="请稍后重试。" onRetry={() => void overviewQuery.refetch()} /> : null}
                                {activeView === "chapters" ? workspaceQuery.isLoading ? <WorkspaceLoadingState label="正在读取当前章节" detail="正文与制作数据按章节加载" /> : workspaceQuery.isError && !workspaceQuery.data ? <WorkspaceErrorState title="章节读取失败" description="当前章节可能已被删除，或服务暂时不可用。" onRetry={() => void workspaceQuery.refetch()} /> : <ProjectChaptersView detail={detail} refreshProject={refreshProject} onCreateCanvas={createCanvas} /> : null}
                                {activeView === "workflow" ? workspaceQuery.isLoading ? <WorkspaceLoadingState label="正在读取当前章节分镜" detail="仅加载本章镜头、版本和产物" /> : workspaceQuery.isError && !workspaceQuery.data ? <WorkspaceErrorState title="分镜工作区读取失败" description="当前章节制作数据暂时不可用。" onRetry={() => void workspaceQuery.refetch()} /> : <ProjectWorkflowView detail={detail} projectId={projectId} unitId={unitId || ""} stage={stage || "video"} /> : null}
                                {activeView === "assets" ? <ProjectAssetsView detail={detail} refreshProject={refreshProject} onCreateCanvas={createCanvas} /> : null}
                                {activeView === "settings" ? <ProjectSettingsView detail={detail} refreshProject={refreshProject} onCreateCanvas={createCanvas} /> : null}
                            </div>
                        </Suspense>
                    </div>
                </main>
            </div>
        </WorkspacePage>
    );
}

function ProjectWorkspaceHeader({ detail, projectId, activeView, unitId, stage, status }: { detail: ProjectDetail; projectId: string; activeView: DetailView; unitId?: string; stage?: string; status?: ProjectStatusSnapshot }) {
    const overviewActive = activeView === "overview";
    return (
        <header className="project-workspace-header">
            <div className="project-workspace-identity">
                <Link to="/projects" className="project-workspace-back" aria-label="返回项目列表">
                    <ArrowLeft />
                    <span className="sr-only">返回</span>
                </Link>
                <div className="project-workspace-title">
                    <h1 title={detail.project.name}>{detail.project.name}</h1>
                    {status ? <span className={`project-workspace-status is-${status.tone}`} title={status.detail}>{status.label}</span> : null}
                </div>
            </div>
            <nav className="project-workspace-tabs" aria-label="项目导航">
                <Link
                    to={`/projects/${projectId}/overview`}
                    aria-current={overviewActive ? "page" : undefined}
                    className={`project-workspace-tab ${overviewActive ? "is-active" : ""}`}
                >
                    制作概览
                </Link>
                <Link
                    to={`/projects/${projectId}/settings`}
                    aria-current={activeView === "settings" ? "page" : undefined}
                    className={`project-workspace-tab ${activeView === "settings" ? "is-active" : ""}`}
                >
                    项目设置
                </Link>
            </nav>
            <div className="project-workspace-actions">
                {detail.project.batchId ? <Link to={`/smart-film/batches/${detail.project.batchId}`} className="project-workspace-batch-link">返回生成记录</Link> : null}
                {activeView === "workflow" ? <WorkflowChapterNavigator projectId={projectId} units={detail.units} unitId={unitId} stage={stage} /> : null}
            </div>
        </header>
    );
}

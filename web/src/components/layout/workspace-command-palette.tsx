import { Command, Database, FileText, FolderKanban, HardDrive, Home, Plus, Search, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useNavigate } from "react-router";

import { navigationTools } from "@/constant/navigation-tools";
import { Kbd } from "@/components/ui/base/kbd";
import { listCanvasWorkspaceProjectRoots } from "@/lib/canvas/canvas-workspace-project";
import { navigateToSettings, type SettingsSection } from "@/lib/settings-navigation";
import { cn } from "@/lib/utils";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { buildProjectMemberCanvasMap, projectPhaseRank, summarizeWorkspaceProjectActivity, useWorkspaceMultiProjectStore } from "@/stores/use-workspace-multi-project-store";
import { useUserStore } from "@/stores/use-user-store";

type PaletteEntry = {
    id: string;
    title: string;
    subtitle?: string;
    statusPhase?: string;
    keywords?: string[];
    shortcut?: string;
    icon: ComponentType<{ className?: string; strokeWidth?: number }>;
    to?: string;
    run?: () => void;
};

/** 全局 ⌘K / Ctrl+K 命令面板：页面跳转与设置直达使用与侧栏一致的命名。 */
export function WorkspaceCommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
    const navigate = useNavigate();
    const [query, setQuery] = useState("");
    const [highlight, setHighlight] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    const pluginCenterEnabled = useUserStore((state) => state.features.pluginCenterEnabled);
    const localProjects = useCanvasStore((state) => state.projects);
    const sessionsByCanvas = useWorkspaceMultiProjectStore((state) => state.sessionsByCanvas);
    const activeTasksByCanvas = useWorkspaceMultiProjectStore((state) => state.activeTasksByCanvas);
    const unreadCompletedIds = useWorkspaceMultiProjectStore((state) => state.unreadCompletedIds);
    const entries = useMemo<PaletteEntry[]>(() => {
        const toolEntry = (slug: string, to?: string, keywords?: string[]): PaletteEntry => {
            const tool = navigationTools.find((item) => item.slug === slug);
            return { id: slug, title: tool?.label ?? slug, keywords, icon: tool?.icon ?? Home, to };
        };
        const unreadSet = new Set(unreadCompletedIds);
        const roots = listCanvasWorkspaceProjectRoots(localProjects);
        const memberMap = buildProjectMemberCanvasMap(localProjects);
        const activityByProject = new Map(
            roots.map((project) => [
                project.id,
                summarizeWorkspaceProjectActivity({
                    projectId: project.id,
                    memberCanvasIds: memberMap.get(project.id),
                    sessionsByCanvas,
                    activeTasksByCanvas,
                    unreadSet,
                }),
            ]),
        );
        const projectEntries: PaletteEntry[] = roots
            .slice()
            .sort((left, right) => {
                const activityLeft = activityByProject.get(left.id);
                const activityRight = activityByProject.get(right.id);
                const rankDiff = projectPhaseRank(activityLeft?.phase, Boolean(activityLeft?.unread)) - projectPhaseRank(activityRight?.phase, Boolean(activityRight?.unread));
                if (rankDiff !== 0) return rankDiff;
                return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
            })
            .map((project) => {
                const activity = activityByProject.get(project.id);
                return {
                    id: `project:${project.id}`,
                    title: project.title?.trim() || "未命名项目",
                    subtitle: activity?.subtitle || "画布项目",
                    statusPhase: activity && activity.phase !== "idle" ? activity.phase : undefined,
                    keywords: ["project", "canvas", "项目", "画布", "画布项目", activity?.subtitle || ""],
                    icon: FolderKanban,
                    to: `/canvas/${encodeURIComponent(activity?.targetCanvasId || project.id)}`,
                };
            });
        const settingsEntry = (id: string, title: string, section: SettingsSection, icon: PaletteEntry["icon"], keywords: string[]): PaletteEntry => ({
            id,
            title,
            keywords,
            icon,
            run: () => navigateToSettings({ section }),
        });
        return [
            ...projectEntries,
            { id: "create", title: "新建并行创作（AI 导演台）", keywords: ["create", "agent", "home", "主页", "对话", "导演", "助手"], icon: Sparkles, to: "/" },
            { id: "new-canvas", title: "新建空白画布", keywords: ["new", "canvas", "新建项目", "画布"], icon: Plus, to: "/canvas?mode=new" },
            toolEntry("canvas", "/project", ["project", "projects", "画布", "项目库"]),
            toolEntry("assets", "/assets", ["assets", "素材", "历史", "挂载"]),
            toolEntry("skills", "/skills", ["skills", "技能库", "工作流"]),
            ...(pluginCenterEnabled ? [toolEntry("plugins", "/plugins", ["plugins", "插件市场"])] : []),
            settingsEntry("settings:assistant", "设置 · 助手设置", "assistant", Command, ["settings", "assistant", "agent", "助手", "设置"]),
            settingsEntry("settings:channels", "设置 · 模型与渠道", "channels", Database, ["settings", "models", "channels", "api", "key", "模型配置", "模型", "渠道", "默认模型"]),
            settingsEntry("settings:storage", "设置 · 存储与缓存", "storage", HardDrive, ["storage", "cache", "download", "directory", "存储设置", "存储", "目录", "自动下载", "迁移", "容量"]),
            settingsEntry("settings:prompts", "设置 · 提示词偏好", "prompts", FileText, ["prompts", "reverse", "提示词", "反推", "反推指令"]),
        ];
    }, [activeTasksByCanvas, localProjects, pluginCenterEnabled, sessionsByCanvas, unreadCompletedIds]);
    const filtered = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        if (!keyword) {
            let projectCount = 0;
            return entries.filter((entry) => {
                if (!entry.id.startsWith("project:")) return true;
                projectCount += 1;
                return projectCount <= 12;
            });
        }
        return entries.filter((entry) => entry.title.toLowerCase().includes(keyword) || (entry.keywords ?? []).some((kw) => kw.toLowerCase().includes(keyword)));
    }, [entries, query]);

    const activateEntry = (entry: PaletteEntry) => {
        onClose();
        if (entry.run) {
            entry.run();
            return;
        }
        if (entry.to) navigate(entry.to);
    };

    useEffect(() => {
        if (!open) return;
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setQuery("");
        const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
        return () => {
            window.clearTimeout(timer);
            const previous = previousFocusRef.current;
            window.requestAnimationFrame(() => {
                if (previous?.isConnected) previous.focus({ preventScroll: true });
            });
        };
    }, [open]);

    useEffect(() => {
        setHighlight(0);
    }, [filtered.length, open]);

    useEffect(() => {
        if (!open) return;
        const handler = (event: KeyboardEvent) => {
            if (event.key === "Tab") {
                const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled]),input:not([disabled]),[href],[tabindex]") || []).filter((element) => element.tabIndex >= 0 && element.getAttribute("aria-hidden") !== "true");
                if (!focusable.length) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                const active = document.activeElement as HTMLElement | null;
                const activeIndex = active ? focusable.indexOf(active) : -1;
                if (activeIndex < 0) {
                    event.preventDefault();
                    first.focus();
                } else if (event.shiftKey && activeIndex === 0) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && activeIndex === focusable.length - 1) {
                    event.preventDefault();
                    first.focus();
                }
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                onClose();
                return;
            }
            if (event.key === "ArrowDown") {
                event.preventDefault();
                setHighlight((index) => Math.min(index + 1, Math.max(filtered.length - 1, 0)));
                return;
            }
            if (event.key === "ArrowUp") {
                event.preventDefault();
                setHighlight((index) => Math.max(index - 1, 0));
                return;
            }
            if (event.key === "Enter" && filtered[highlight]) {
                event.preventDefault();
                activateEntry(filtered[highlight]);
            }
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [activateEntry, filtered, highlight, onClose, open]);

    if (!open) return null;

    return (
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="快速切换项目与设置" className="absolute inset-0 z-50 flex items-start justify-center bg-background/40 px-4 pt-28 backdrop-blur-sm lg:pt-32">
            <div className="absolute inset-0" onClick={onClose} />
            <div className="relative w-full max-w-xl overflow-hidden rounded-xl border border-[var(--workspace-border)] bg-[var(--workspace-surface-strong)] shadow-2xl animate-in fade-in zoom-in-95 duration-200">
                <div className="p-3 pb-2">
                    <div className="flex h-10 items-center gap-2 rounded-[var(--r-md)] border border-[var(--workspace-border)] bg-foreground/5 px-3 transition-colors hover:border-[var(--workspace-border-strong)] focus-within:border-[var(--workspace-border-strong)] focus-within:bg-foreground/[.06]">
                        <Search className="size-4 shrink-0 text-foreground/45" strokeWidth={1.6} />
                        <input
                            ref={inputRef}
                            role="combobox"
                            aria-label="搜索命令"
                            aria-autocomplete="list"
                            aria-expanded="true"
                            aria-controls="workspace-command-listbox"
                            aria-activedescendant={filtered[highlight] ? `workspace-command-option-${highlight}` : undefined}
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            className="min-w-0 flex-1 bg-transparent text-[var(--fs-body)] outline-none placeholder:text-foreground/45"
                            placeholder="搜索页面、设置或操作（如「代理」「存储」）…"
                        />
                        <Kbd onClick={onClose} className="hidden shrink-0 cursor-pointer transition-colors hover:bg-surface-hover hover:text-foreground sm:inline-flex">
                            ⌘K
                        </Kbd>
                        <button type="button" onClick={onClose} className="ml-0.5 shrink-0 rounded-md p-1 text-foreground/50 transition-colors hover:bg-surface-hover hover:text-foreground" aria-label="关闭搜索">
                            <X className="size-4" strokeWidth={1.6} />
                        </button>
                    </div>
                </div>

                <div className="max-h-80 overflow-y-auto p-2">
                    {filtered.length ? (
                        <ul id="workspace-command-listbox" role="listbox" aria-label="命令结果" className="flex flex-col gap-0.5">
                            {filtered.map((entry, index) => {
                                const Icon = entry.icon;
                                return (
                                    <li key={entry.id} role="none">
                                        <button
                                            id={`workspace-command-option-${index}`}
                                            type="button"
                                            role="option"
                                            aria-selected={index === highlight}
                                            tabIndex={-1}
                                            onMouseEnter={() => setHighlight(index)}
                                            onClick={() => activateEntry(entry)}
                                            className={cn(
                                                "flex w-full items-center justify-between gap-2.5 rounded-[var(--r-sm)] px-3 py-2.5 text-left text-[var(--fs-body)] transition-colors",
                                                index === highlight ? "bg-surface-hover text-foreground" : "text-foreground/65",
                                            )}
                                        >
                                            <span className="flex min-w-0 items-center gap-2.5">
                                                {entry.statusPhase ? (
                                                    <span className="workspace-project-status-dot" data-phase={entry.statusPhase} />
                                                ) : (
                                                    <Icon className={cn("size-4 shrink-0", index === highlight ? "text-foreground" : "text-foreground/55")} strokeWidth={1.6} />
                                                )}
                                                <span className="truncate">{entry.title}</span>
                                            </span>
                                            {entry.shortcut ? <Kbd className="shrink-0">{entry.shortcut}</Kbd> : entry.subtitle ? <span className="shrink-0 text-xs text-foreground/45">{entry.subtitle}</span> : null}
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <div role="status" className="flex flex-col items-center justify-center py-8">
                            <Command className="mb-2 size-6 text-foreground/30" strokeWidth={1.5} />
                            <p className="text-[var(--fs-caption)] font-medium text-foreground/55">未找到「{query}」相关页面或设置</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

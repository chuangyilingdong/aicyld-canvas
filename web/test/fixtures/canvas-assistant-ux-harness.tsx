import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { getAntThemeConfig } from "@/lib/app-theme";
import { scopedLocalStorage } from "@/lib/user-scope";
import { WorkspaceActiveProjects } from "@/components/layout/workspace-active-projects";
import { WorkspaceRunningCapsule } from "@/components/layout/workspace-running-capsule";
import { WorkspaceApprovalTriageContent } from "@/components/layout/workspace-approval-triage";
import { WorkspaceCommandPalette } from "@/components/layout/workspace-command-palette";
import { CanvasAgentFollowHud } from "@/pages/canvas/canvas-agent-follow-hud";
import { useCanvasAgentFollow } from "@/pages/canvas/use-canvas-agent-follow";
import { notifyCanvasAgentActivity } from "@/services/canvas-external-writes";
import { CanvasAssistantComposer } from "@/pages/canvas/canvas-assistant-composer";
import { CanvasAssistantTurnView } from "@/pages/canvas/canvas-assistant-turn";
import type { AssistantSkillSelection, AssistantTurn } from "@/services/api/agent-assistant";
import type { Skill } from "@/services/api/skills";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useWorkspaceMultiProjectStore } from "@/stores/use-workspace-multi-project-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const skills: Skill[] = [
    { skillId: "storyboard", versionId: "v1", contentHash: "a".repeat(64), skillName: "分镜检查", version: "1.0", status: 1, isAdded: true, description: "检查镜头连贯性" } as Skill,
    { skillId: "drama", versionId: "v2", contentHash: "b".repeat(64), skillName: "微短剧预检", version: "1.0", status: 1, isAdded: true, description: "成片合规与精品体检" } as Skill,
];

const compareNodes: CanvasNodeData[] = [
    { id: "img-a", type: CanvasNodeType.Image, title: "主角定妆 A", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { status: "success", content: "/api/resources/a", versionLabel: "A", versionPrimary: true } },
    { id: "img-b", type: CanvasNodeType.Image, title: "主角定妆 B", position: { x: 340, y: 0 }, width: 320, height: 180, metadata: { status: "success", content: "/api/resources/b", versionOfNodeId: "img-a", versionLabel: "B" } },
];
const compareTurn: AssistantTurn = { turnId: "turn-1", userText: "生成两个版本", selectedNodeIds: [], reply: "已生成两版方案", toolCalls: [], reasoning: [], change: { createdNodeIds: ["img-b"], updatedNodeIds: [], deletedNodeIds: [], connectionDelta: 0 }, proposals: [], scriptProposals: [], outputs: [], plan: null, error: null, cancelled: false, supplements: [], attachments: [], skills: [], createdAt: "2026-12-03T00:00:00Z" };

function SlashHarness() {
    const [value, setValue] = useState("");
    const [selected, setSelected] = useState<AssistantSkillSelection[]>([]);
    const [sent, setSent] = useState(0);
    return <main style={{ width: 420, padding: 12 }}>
        <CanvasAssistantComposer
            value={value}
            onChange={setValue}
            onSend={() => setSent(count => count + 1)}
            onStop={() => {}}
            streaming={false}
            disabled={false}
            references={[]}
            selectedCount={0}
            selectionAttached={false}
            onDetachSelection={() => {}}
            availableSkills={skills}
            selectedSkills={selected}
            onSelectSlashSkill={(skill) => setSelected(items => items.some(item => item.skillId === skill.skillId) ? items : [...items, { skillId: skill.skillId, versionId: skill.versionId, contentHash: skill.contentHash, skillName: skill.skillName, version: skill.version }])}
        />
        <output data-testid="value">{value}</output>
        <output data-testid="selected">{selected.map(item => item.skillName || item.skillId).join(",")}</output>
        <output data-testid="sent">{sent}</output>
    </main>;
}

function CompareHarness() {
    const [picked, setPicked] = useState("");
    const [located, setLocated] = useState("");
    return <main style={{ width: 520, padding: 16 }}>
        <CanvasAssistantTurnView
            turn={compareTurn}
            handledProposals={new Set<string>()}
            onLocate={(ids) => setLocated(ids.join(","))}
            onUndo={() => {}}
            onRunProposal={() => {}}
            onDismissProposal={() => {}}
            nodes={compareNodes}
            onPickVersionCandidate={(candidate, action) => setPicked(`${candidate.node.id}:${action}`)}
        />
        <output data-testid="picked">{picked}</output>
        <output data-testid="located">{located}</output>
    </main>;
}

function CapsuleHarness() {
    useEffect(() => {
        useCanvasStore.setState({ projects: [] });
        useWorkspaceMultiProjectStore.setState({
            sessionsByCanvas: {
                "canvas-running": { canvasId: "canvas-running", busy: true, phase: "running" },
                "canvas-approval": { canvasId: "canvas-approval", busy: true, phase: "approval", pendingApprovalCount: 1 },
            },
            pendingApprovals: [{
                proposalId: "ap-capsule-1",
                canvasId: "canvas-approval",
                toolName: "canvas_media_upscale",
                opName: "canvas.media.upscale",
                kinds: ["media_upscale"],
                summary: "对「主角定妆」执行 AI 超分（precision · 2x）",
                estimatedPoints: 18,
                status: "pending",
            }],
            unreadCompletedIds: [],
            decidingProposalIds: {},
            hostDegraded: false,
            lastSignature: "",
        });
    }, []);
    return <main style={{ padding: 24 }}>
        <MemoryRouter initialEntries={["/canvas/canvas-current"]}>
            <WorkspaceRunningCapsule currentCanvasId="canvas-current" />
        </MemoryRouter>
    </main>;
}

function SidebarProjectsHarness() {
    useEffect(() => {
        scopedLocalStorage.removeItem("workspace_sidebar_projects_group_by");
        const now = new Date().toISOString();
        useCanvasStore.setState({ projects: [
            { id: "canvas-approval", title: "待确认项目", createdAt: now, updatedAt: now, nodes: [], connections: [], chatSessions: [], activeChatId: null, backgroundMode: "dots", showImageInfo: false, viewport: { x: 0, y: 0, scale: 1 }, directorScenes: [] },
            { id: "canvas-running", title: "进行中画布", createdAt: now, updatedAt: now, nodes: [], connections: [], chatSessions: [], activeChatId: null, backgroundMode: "dots", showImageInfo: false, viewport: { x: 0, y: 0, scale: 1 }, directorScenes: [] },
            { id: "canvas-idle", title: "空闲历史项目", createdAt: now, updatedAt: now, nodes: [], connections: [], chatSessions: [], activeChatId: null, backgroundMode: "dots", showImageInfo: false, viewport: { x: 0, y: 0, scale: 1 }, directorScenes: [] },
        ] });
        useWorkspaceMultiProjectStore.setState({
            sessionsByCanvas: {
                "canvas-running": { canvasId: "canvas-running", busy: true, phase: "running" },
                "canvas-approval": { canvasId: "canvas-approval", busy: true, phase: "approval", pendingApprovalCount: 1 },
            },
            pendingApprovals: [{
                proposalId: "ap-sidebar-1",
                canvasId: "canvas-approval",
                toolName: "canvas_media_upscale",
                kinds: ["media_upscale"],
                summary: "对「主角定妆」执行 AI 超分",
                estimatedPoints: 18,
                status: "pending",
            }],
            unreadCompletedIds: [],
            decidingProposalIds: {},
            hostDegraded: false,
            lastSignature: "",
        });
    }, []);
    return <main style={{ width: 320, padding: 24 }}>
        <MemoryRouter initialEntries={["/canvas/canvas-running"]}>
            <WorkspaceActiveProjects collapsed={false} onNavigate={() => {}} />
        </MemoryRouter>
    </main>;
}

function ApprovalTriageHarness() {
    useEffect(() => {
        const now = new Date().toISOString();
        useCanvasStore.setState({ projects: [
            { id: "canvas-triage-a", title: "雨夜拍卖行", createdAt: now, updatedAt: now, nodes: [], connections: [], chatSessions: [], activeChatId: null, backgroundMode: "dots", showImageInfo: false, viewport: { x: 0, y: 0, scale: 1 }, directorScenes: [] },
            { id: "canvas-triage-b", title: "产品宣传片", createdAt: now, updatedAt: now, nodes: [], connections: [], chatSessions: [], activeChatId: null, backgroundMode: "dots", showImageInfo: false, viewport: { x: 0, y: 0, scale: 1 }, directorScenes: [] },
        ] });
        useWorkspaceMultiProjectStore.setState({
            pendingApprovals: [
                { proposalId: "ap-triage-1", canvasId: "canvas-triage-a", toolName: "canvas_media_upscale", opName: "canvas.media.upscale", kinds: ["media_upscale"], nodeIds: ["node-a"], targetDigest: "digest-a", summary: "主角定妆 · AI 超分", estimatedPoints: 18, unquotedCount: 0, batchApproveEligible: true, details: { modelSummary: "Topaz Precision", models: ["Topaz Precision"] }, status: "pending", createdAt: now },
                { proposalId: "ap-triage-2", canvasId: "canvas-triage-b", toolName: "canvas_video_smart_erase", opName: "canvas.video.smart_erase", kinds: ["media_erase"], nodeIds: ["node-b"], targetDigest: "digest-b", summary: "产品视频 · 去字幕", estimatedPoints: 24, unquotedCount: 0, batchApproveEligible: true, details: { modelSummary: "RunningHub Smart Erase", models: ["RunningHub Smart Erase"] }, status: "pending", createdAt: now },
                { proposalId: "ap-triage-3", canvasId: "canvas-triage-a", toolName: "canvas_media_upscale", opName: "canvas.media.upscale", kinds: ["media_upscale"], nodeIds: ["node-c"], targetDigest: "digest-c", summary: "场景图 · AI 超分", estimatedPoints: 10, unquotedCount: 2, batchApproveEligible: false, batchApproveBlocker: "仍有未报价任务", details: { modelSummary: "Topaz Precision", models: ["Topaz Precision"] }, status: "pending", createdAt: now },
            ],
            decidingProposalIds: {},
        });
    }, []);
    return <main style={{ width: 420, padding: 24 }}>
        <MemoryRouter initialEntries={["/canvas/canvas-triage-a"]}>
            <WorkspaceApprovalTriageContent currentCanvasId="canvas-triage-a" onClose={() => {}} onOpenInbox={() => {}} />
        </MemoryRouter>
    </main>;
}

function CommandPaletteHarness() {
    const [open, setOpen] = useState(false);
    return <main style={{ width: 720, height: 600 }}>
        <MemoryRouter initialEntries={["/"]}>
            <button id="palette-opener" type="button" onClick={() => setOpen(true)}>打开命令面板</button>
            {open ? <WorkspaceCommandPalette open onClose={() => setOpen(false)} /> : null}
        </MemoryRouter>
    </main>;
}

function AgentFollowHarness() {
    const containerRef = useRef<HTMLDivElement>(null);
    const nodesRef = useRef<CanvasNodeData[]>([
        { id: "follow-node-1", type: CanvasNodeType.Image, title: "镜 1 首帧", position: { x: 100, y: 120 }, width: 320, height: 220, metadata: { status: "idle" } },
        { id: "follow-node-2", type: CanvasNodeType.Video, title: "镜 1 视频", position: { x: 520, y: 120 }, width: 360, height: 240, metadata: { status: "idle" } },
    ]);
    const [followCalls, setFollowCalls] = useState(0);
    const follow = useCanvasAgentFollow({
        projectId: "canvas-agent-follow",
        projectLoaded: true,
        containerRef,
        nodes: nodesRef.current,
        nodesRef,
        connections: [],
        assistantStreaming: false,
        followCanvasNodes: (_ids, options) => { setFollowCalls((value) => value + 1); options?.onComplete?.(); return true; },
        cancelViewportTransition: () => {},
    });
    return <main style={{ width: 900, height: 620, padding: 24 }}>
        <button type="button" id="follow-emit" onClick={() => notifyCanvasAgentActivity("canvas-agent-follow", {
            id: "act-follow-1", canvasId: "canvas-agent-follow", op: "canvas.node.update", phase: "write", callerKind: "assistant",
            clientLabel: "创作助手", summary: "修改镜 1 首帧", focusNodeIds: ["follow-node-1", "follow-node-2"], updatedNodeIds: ["follow-node-1"],
        })}>模拟助手活动</button>
        <output id="follow-calls">{followCalls}</output>
        <div ref={containerRef} data-canvas-viewport style={{ position: "relative", width: 760, height: 420, marginTop: 20, border: "1px solid #ccc" }}>
            {nodesRef.current.map((node) => <div key={node.id} data-node-id={node.id} style={{ position: "absolute", left: node.position.x, top: node.position.y, width: node.width, height: node.height }} />)}
        </div>
        <CanvasAgentFollowHud
            visible={follow.visible}
            working={follow.working}
            followEnabled={follow.followEnabled}
            pausedByUser={follow.pausedByUser}
            statusText={follow.statusText}
            hasTargetNodes={follow.hasTargetNodes}
            onJumpToActive={follow.jumpToActive}
            onToggleFollow={follow.toggleFollow}
        />
    </main>;
}

const mode = new URLSearchParams(location.search).get("mode");
createRoot(document.getElementById("root")!).render(<ConfigProvider theme={getAntThemeConfig(false)}><App><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{mode === "compare" ? <CompareHarness /> : mode === "capsule" ? <CapsuleHarness /> : mode === "sidebar" ? <SidebarProjectsHarness /> : mode === "triage" ? <ApprovalTriageHarness /> : mode === "palette" ? <CommandPaletteHarness /> : mode === "agent-follow" ? <AgentFollowHarness /> : <SlashHarness />}</QueryClientProvider></App></ConfigProvider>);

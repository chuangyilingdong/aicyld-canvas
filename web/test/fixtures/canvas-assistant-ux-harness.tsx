import { useState } from "react";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { getAntThemeConfig } from "@/lib/app-theme";
import { scopedLocalStorage } from "@/lib/user-scope";
import { WorkspaceActiveProjects } from "@/components/layout/workspace-active-projects";
import { WorkspaceRunningCapsule } from "@/components/layout/workspace-running-capsule";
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

const mode = new URLSearchParams(location.search).get("mode");
createRoot(document.getElementById("root")!).render(<ConfigProvider theme={getAntThemeConfig(false)}><App><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{mode === "compare" ? <CompareHarness /> : mode === "capsule" ? <CapsuleHarness /> : mode === "sidebar" ? <SidebarProjectsHarness /> : <SlashHarness />}</QueryClientProvider></App></ConfigProvider>);

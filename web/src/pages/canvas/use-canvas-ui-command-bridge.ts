import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type { ExternalTimelineSeekRequest } from "@/components/canvas/canvas-timeline-dialog";
import { subscribeCanvasUiCommand, type CanvasUiCommand } from "@/services/canvas-external-writes";
import type { CanvasPageUiStoreHook } from "@/stores/canvas/use-canvas-page-ui-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import type { CanvasWorkflowsHandle } from "./canvas-workflow-workspace";
import type { useCanvasMediaTools } from "./use-canvas-media-tools";
import type { useCanvasProjectDialogs } from "./use-canvas-project-dialogs";
import type { useCanvasViewportController } from "./use-canvas-viewport-controller";

export type CanvasUiCommandBridgeTarget = {
    readOnly: boolean;
    nodesRef: { current: CanvasNodeData[] };
    selectedNodeIdsRef: { current: Set<string> };
    pageUi: CanvasPageUiStoreHook;
    viewportController: Pick<
        ReturnType<typeof useCanvasViewportController>,
        "focusCanvasNode" | "fitCanvasContent" | "fitCanvasSelection" | "setZoomScale"
    >;
    dialogs: Pick<
        ReturnType<typeof useCanvasProjectDialogs>,
        | "timelineNodeId"
        | "setTimelineNodeId"
        | "setPreviewNodeId"
        | "setInfoNodeId"
        | "setSubtitleNodeId"
        | "setTextEditorNodeId"
        | "setCharacterReferenceNodeId"
        | "setScriptEditorNodeId"
        | "setDirectorNodeId"
        | "setDrawingNodeId"
        | "setGenerationHistoryOpen"
        | "setStylePickerOpen"
        | "setNodeSearchOpen"
        | "openTextNodeEditor"
        | "openDrawingNode"
    >;
    mediaTools: Pick<
        ReturnType<typeof useCanvasMediaTools>,
        | "setSubtitleEraseNodeId"
        | "setFrameDialogNodeId"
        | "closeFrameDialog"
        | "setMaskEditNodeId"
        | "setCropNodeId"
        | "setAnnotationNodeId"
        | "setAngleNodeId"
        | "setLightingNodeId"
        | "setEmotionNodeId"
        | "setUpscaleNodeId"
    >;
    openAssistant?: () => void;
    closeAssistant?: () => void;
    workflowsRef?: RefObject<CanvasWorkflowsHandle | null>;
    requestTimelineSeek: (timeMs: number, play?: boolean) => void;
    clearTimelineSeek?: () => void;
};

function selectNodes(target: CanvasUiCommandBridgeTarget, nodeIds: string[]): boolean {
    const existing = new Set(target.nodesRef.current.map((node) => node.id));
    const selection = new Set(nodeIds.filter((id) => existing.has(id)));
    target.selectedNodeIdsRef.current = selection;
    target.pageUi.getState().setSelectedNodeIds(selection);
    target.pageUi.getState().setSelectedConnectionId(null);
    target.pageUi.getState().setContextMenu(null);
    return true;
}

function closeAllOverlayPanels(target: CanvasUiCommandBridgeTarget) {
    const { dialogs, mediaTools, pageUi } = target;
    dialogs.setPreviewNodeId(null);
    dialogs.setInfoNodeId(null);
    dialogs.setSubtitleNodeId(null);
    dialogs.setTextEditorNodeId(null);
    dialogs.setCharacterReferenceNodeId(null);
    dialogs.setScriptEditorNodeId(null);
    dialogs.setDirectorNodeId(null);
    dialogs.setDrawingNodeId(null);
    dialogs.setGenerationHistoryOpen(false);
    dialogs.setStylePickerOpen(false);
    dialogs.setNodeSearchOpen(false);
    dialogs.setTimelineNodeId(null);
    mediaTools.setSubtitleEraseNodeId(null);
    mediaTools.closeFrameDialog();
    mediaTools.setMaskEditNodeId(null);
    mediaTools.setCropNodeId(null);
    mediaTools.setAnnotationNodeId(null);
    mediaTools.setAngleNodeId(null);
    mediaTools.setLightingNodeId(null);
    mediaTools.setEmotionNodeId(null);
    mediaTools.setUpscaleNodeId(null);
    pageUi.getState().setDialogNodeId(null);
    pageUi.getState().setContextMenu(null);
}

function timelineTargetNode(command: CanvasUiCommand, target: CanvasUiCommandBridgeTarget): CanvasNodeData | null {
    if (command.nodeId) {
        return target.nodesRef.current.find((node) => node.id === command.nodeId) || null;
    }
    if (target.dialogs.timelineNodeId) {
        return target.nodesRef.current.find((node) => node.id === target.dialogs.timelineNodeId) || null;
    }
    return target.nodesRef.current.find((node) => node.type === CanvasNodeType.Video) || null;
}

export function executeCanvasUiCommand(command: CanvasUiCommand, target: CanvasUiCommandBridgeTarget): boolean {
    if (!command || typeof command.action !== "string") return false;
    const nodes = target.nodesRef.current || [];
    const findNode = (id?: string) => (id ? nodes.find((node) => node.id === id) || null : null);

    switch (command.action) {
        case "focus_node": {
            if (command.nodeId) {
                const node = findNode(command.nodeId);
                if (!node) return false;
                target.viewportController.focusCanvasNode(node.id);
                return true;
            }
            const matches = (command.nodeIds || [])
                .map((id) => findNode(id))
                .filter((node): node is CanvasNodeData => node !== null);
            if (matches.length === 0) return false;
            selectNodes(target, matches.map((node) => node.id));
            return target.viewportController.fitCanvasSelection();
        }
        case "fit_view":
            return command.scope === "selection"
                ? target.viewportController.fitCanvasSelection()
                : target.viewportController.fitCanvasContent();
        case "select_nodes":
            return selectNodes(target, command.nodeIds || []);
        case "set_zoom":
            if (typeof command.scale !== "number" || !Number.isFinite(command.scale)) return false;
            target.viewportController.setZoomScale(command.scale);
            return true;
        case "open_timeline": {
            if (target.readOnly) return false;
            const node = timelineTargetNode(command, target);
            if (!node) return false;
            target.dialogs.setTimelineNodeId(node.id);
            if (typeof command.timeMs === "number") target.requestTimelineSeek(command.timeMs, command.play);
            return true;
        }
        case "seek_timeline": {
            if (target.readOnly || typeof command.timeMs !== "number") return false;
            const node = timelineTargetNode(command, target);
            if (!node) return false;
            target.dialogs.setTimelineNodeId(node.id);
            target.requestTimelineSeek(command.timeMs, command.play);
            return true;
        }
        case "close_timeline":
            target.dialogs.setTimelineNodeId(null);
            target.clearTimelineSeek?.();
            return true;
        case "open_panel": {
            const panel = command.panel;
            if (!panel) return false;
            if (panel === "history") return target.dialogs.setGenerationHistoryOpen(true), true;
            if (panel === "style_picker") return target.dialogs.setStylePickerOpen(true), true;
            if (panel === "node_search") return target.dialogs.setNodeSearchOpen(true), true;
            if (panel === "assistant") {
                if (!target.openAssistant) return false;
                target.openAssistant();
                return true;
            }
            if (panel === "workflows") {
                const workflows = target.workflowsRef?.current;
                if (!workflows) return false;
                workflows.openLibrary();
                return true;
            }
            const node = findNode(command.nodeId);
            if (!node) return false;
            if (panel === "preview") {
                target.dialogs.setPreviewNodeId(node.id);
                return true;
            }
            if (panel === "info") {
                target.dialogs.setInfoNodeId(node.id);
                return true;
            }
            if (target.readOnly) return false;
            switch (panel) {
                case "subtitle":
                    if (node.type !== CanvasNodeType.Video) return false;
                    target.dialogs.setSubtitleNodeId(node.id);
                    return true;
                case "subtitle_erase":
                    if (node.type !== CanvasNodeType.Video) return false;
                    target.mediaTools.setSubtitleEraseNodeId(node.id);
                    return true;
                case "frames":
                    if (node.type !== CanvasNodeType.Video) return false;
                    target.mediaTools.setFrameDialogNodeId(node.id);
                    return true;
                case "mask_edit":
                    if (node.type !== CanvasNodeType.Image) return false;
                    target.mediaTools.setMaskEditNodeId(node.id);
                    return true;
                case "crop":
                    if (node.type !== CanvasNodeType.Image) return false;
                    target.mediaTools.setCropNodeId(node.id);
                    return true;
                case "annotation":
                    if (node.type !== CanvasNodeType.Image) return false;
                    target.mediaTools.setAnnotationNodeId(node.id);
                    return true;
                case "angle":
                    if (node.type !== CanvasNodeType.Image) return false;
                    target.mediaTools.setAngleNodeId(node.id);
                    return true;
                case "lighting":
                    if (node.type !== CanvasNodeType.Image) return false;
                    target.mediaTools.setLightingNodeId(node.id);
                    return true;
                case "emotion":
                    if (node.type !== CanvasNodeType.Image) return false;
                    target.mediaTools.setEmotionNodeId(node.id);
                    return true;
                case "image_resize":
                    if (node.type !== CanvasNodeType.Image) return false;
                    target.mediaTools.setUpscaleNodeId(node.id);
                    return true;
                case "text_editor":
                    if (node.type !== CanvasNodeType.Text) return false;
                    target.dialogs.openTextNodeEditor(node);
                    return true;
                case "script_editor":
                    if (node.type !== CanvasNodeType.Script) return false;
                    target.dialogs.setScriptEditorNodeId(node.id);
                    return true;
                case "director":
                    target.dialogs.setDirectorNodeId(node.id);
                    return true;
                case "drawing":
                    if (node.type !== CanvasNodeType.Drawing) return false;
                    target.dialogs.openDrawingNode(node);
                    return true;
                default:
                    return false;
            }
        }
        case "close_panel":
            if (!command.panel || command.panel === "all") {
                closeAllOverlayPanels(target);
                return true;
            }
            switch (command.panel) {
                case "preview": target.dialogs.setPreviewNodeId(null); return true;
                case "info": target.dialogs.setInfoNodeId(null); return true;
                case "subtitle": target.dialogs.setSubtitleNodeId(null); return true;
                case "subtitle_erase": target.mediaTools.setSubtitleEraseNodeId(null); return true;
                case "frames": target.mediaTools.closeFrameDialog(); return true;
                case "mask_edit": target.mediaTools.setMaskEditNodeId(null); return true;
                case "crop": target.mediaTools.setCropNodeId(null); return true;
                case "annotation": target.mediaTools.setAnnotationNodeId(null); return true;
                case "angle": target.mediaTools.setAngleNodeId(null); return true;
                case "lighting": target.mediaTools.setLightingNodeId(null); return true;
                case "emotion": target.mediaTools.setEmotionNodeId(null); return true;
                case "image_resize": target.mediaTools.setUpscaleNodeId(null); return true;
                case "text_editor": target.dialogs.setTextEditorNodeId(null); return true;
                case "script_editor": target.dialogs.setScriptEditorNodeId(null); return true;
                case "director": target.dialogs.setDirectorNodeId(null); return true;
                case "drawing": target.dialogs.setDrawingNodeId(null); return true;
                case "history": target.dialogs.setGenerationHistoryOpen(false); return true;
                case "style_picker": target.dialogs.setStylePickerOpen(false); return true;
                case "node_search": target.dialogs.setNodeSearchOpen(false); return true;
                case "assistant":
                    if (!target.closeAssistant) return false;
                    target.closeAssistant();
                    return true;
                case "workflows": {
                    const workflows = target.workflowsRef?.current;
                    if (!workflows) return false;
                    workflows.closeLibrary();
                    return true;
                }
                default: return false;
            }
        default:
            return false;
    }
}

export function useCanvasUiCommandBridge(
    projectId: string,
    target: Omit<CanvasUiCommandBridgeTarget, "requestTimelineSeek" | "clearTimelineSeek">,
) {
    const [timelineSeekRequest, setTimelineSeekRequest] = useState<ExternalTimelineSeekRequest | null>(null);
    const sequenceRef = useRef(0);
    const consumeTimelineSeekRequest = useCallback((seq: number) => {
        setTimelineSeekRequest((current) => (current?.seq === seq ? null : current));
    }, []);
    const targetRef = useRef<CanvasUiCommandBridgeTarget>({
        ...target,
        requestTimelineSeek: () => {},
        clearTimelineSeek: () => {},
    });
    targetRef.current = {
        ...target,
        requestTimelineSeek(timeMs, play) {
            sequenceRef.current += 1;
            setTimelineSeekRequest({ seq: sequenceRef.current, timeMs, play });
        },
        clearTimelineSeek() {
            setTimelineSeekRequest(null);
        },
    };

    useEffect(() => {
        setTimelineSeekRequest(null);
    }, [projectId]);

    useEffect(() => {
        if (!projectId) return;
        return subscribeCanvasUiCommand(projectId, (command) => {
            if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
            executeCanvasUiCommand(command, targetRef.current);
        });
    }, [projectId]);

    return { timelineSeekRequest, consumeTimelineSeekRequest };
}

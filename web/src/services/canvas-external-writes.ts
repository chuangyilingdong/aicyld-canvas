import { apiBaseURL, apiClient, http } from "@/services/api/request";

export type CanvasNodeRef = {
    id: string;
    type?: string;
    title?: string;
};

export type ExternalCanvasWrite = {
    opId: string;
    canvasId: string;
    op: string;
    callerKind: string;
    clientId?: string;
    clientLabel: string;
    turnId?: string;
    revisionBefore: number;
    revisionAfter: number;
    createdNodeIds?: string[];
    updatedNodeIds?: string[];
    deletedNodeIds?: string[];
    changedNodeIds: string[];
    createdEdgeIds?: string[];
    deletedEdgeIds?: string[];
    timelineUpdated?: boolean;
    documentUpdated?: boolean;
    modifiedNodes?: CanvasNodeRef[];
    summary: string;
    undone?: boolean;
    undoneRevision?: number;
    createdAt: string;
    updatedAt?: string;
};

export type ExternalCanvasWriteUndoResult = {
    canvasId: string;
    opId: string;
    clientId?: string;
    clientLabel: string;
    revision: number;
    restoredNodeIds: string[];
    undone: boolean;
    write?: ExternalCanvasWrite;
};

export type CanvasUiCommand = {
    id: string;
    canvasId: string;
    action: string;
    nodeId?: string;
    nodeIds?: string[];
    scope?: string;
    scale?: number;
    timeMs?: number;
    play?: boolean;
    panel?: string;
    openPromptPanel?: boolean;
    openToolbar?: boolean;
    issuedAt?: string;
};

const externalCanvasEventListeners = new Set<(canvasId: string) => void>();

export function notifyExternalCanvasEvent(canvasId: string) {
    if (!canvasId) return;
    for (const listener of externalCanvasEventListeners) {
        listener(canvasId);
    }
}

export function subscribeExternalCanvasEvent(listener: (canvasId: string) => void) {
    externalCanvasEventListeners.add(listener);
    return () => {
        externalCanvasEventListeners.delete(listener);
    };
}

export async function fetchExternalCanvasWrites(canvasId: string): Promise<ExternalCanvasWrite[]> {
    if (!canvasId) return [];
    const res = await http.get<{ writes?: ExternalCanvasWrite[]; items?: ExternalCanvasWrite[] }>("/ops/external-writes", {
        params: { canvasId },
    });
    if (Array.isArray(res?.writes)) return res.writes;
    return Array.isArray(res?.items) ? res.items : [];
}

export async function undoExternalCanvasWrite(canvasId: string, opId: string): Promise<ExternalCanvasWriteUndoResult> {
    return http.post<ExternalCanvasWriteUndoResult>(`/ops/external-writes/${encodeURIComponent(opId)}/undo`, {
        canvasId,
    });
}

const canvasUiCommandListeners = new Set<(canvasId: string, command: CanvasUiCommand) => void>();

export function notifyCanvasUiCommand(canvasId: string, command: CanvasUiCommand) {
    if (!canvasId || !command || command.canvasId !== canvasId) return;
    for (const listener of canvasUiCommandListeners) listener(canvasId, command);
}

export function subscribeCanvasUiCommand(canvasId: string, listener: (command: CanvasUiCommand) => void): () => void {
    const wrapped = (notifiedCanvasId: string, command: CanvasUiCommand) => {
        if (notifiedCanvasId === canvasId) listener(command);
    };
    canvasUiCommandListeners.add(wrapped);
    const unsubscribeStream = subscribeCanvasStream(canvasId, {});
    return () => {
        canvasUiCommandListeners.delete(wrapped);
        unsubscribeStream();
    };
}

type CanvasStreamHandlers = {
    onUpdate?: () => void;
    onUiCommand?: (command: CanvasUiCommand) => void;
};

type CanvasStreamGroup = {
    listeners: Set<CanvasStreamHandlers>;
    close: () => void;
};

const canvasStreamGroups = new Map<string, CanvasStreamGroup>();
const canvasStreamClientId = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

function subscribeCanvasStream(projectId: string, handlers: CanvasStreamHandlers): () => void {
    if (typeof window === "undefined" || !projectId) return () => {};
    let group = canvasStreamGroups.get(projectId);
    if (!group) {
        const listeners = new Set<CanvasStreamHandlers>();
        const dispatch = (event: { update?: true; command?: CanvasUiCommand }) => {
            if (event.update) {
                for (const listener of listeners) listener.onUpdate?.();
            }
            if (event.command) {
                notifyCanvasUiCommand(projectId, event.command);
            }
        };
        group = { listeners, close: openCanvasEventsStream(projectId, dispatch) };
        canvasStreamGroups.set(projectId, group);
    }
    group.listeners.add(handlers);
    const active = group;
    return () => {
        active.listeners.delete(handlers);
        if (active.listeners.size === 0 && canvasStreamGroups.get(projectId) === active) {
            canvasStreamGroups.delete(projectId);
            active.close();
        }
    };
}

/**
 * 订阅画布实时更新事件（SSE）。
 * 浏览器 http:/https: 环境且未配置桌面端 Token 时优先使用原生 EventSource；
 * Wails 桌面环境（wails: 协议或携带 X-Desktop-Token）使用流式 fetch，确保桌面版外部改动实时推送（消除 4 秒轮询延迟）。
 */
export function subscribeCanvasEventsStream(projectId: string, onUpdate: () => void): () => void {
    return subscribeCanvasStream(projectId, { onUpdate });
}

function openCanvasEventsStream(projectId: string, dispatch: (event: { update?: true; command?: CanvasUiCommand }) => void): () => void {
    const desktopToken = apiClient.defaults.headers.common["X-Desktop-Token"];
    const hasDesktopToken = typeof desktopToken === "string" && desktopToken.trim().length > 0;
    const base = (apiBaseURL || "/api").replace(/\/+$/, "");
    const streamURL = `${base}/canvas-projects/${encodeURIComponent(projectId)}/events?streamClient=${encodeURIComponent(canvasStreamClientId)}`;

    if ((window.location.protocol === "http:" || window.location.protocol === "https:") && !hasDesktopToken && typeof EventSource !== "undefined") {
        const source = new EventSource(streamURL);
        const handleUpdate = () => dispatch({ update: true });
        const handleUiCommand = (event: Event) => {
            const command = parseCanvasUiCommand((event as MessageEvent<string>).data);
            if (command) dispatch({ command });
        };
        source.addEventListener("canvas.updated", handleUpdate);
        source.addEventListener("canvas.ui_command", handleUiCommand as EventListener);
        return () => {
            source.removeEventListener("canvas.updated", handleUpdate);
            source.removeEventListener("canvas.ui_command", handleUiCommand as EventListener);
            source.close();
        };
    }

    if (typeof globalThis.fetch !== "function") return () => {};
    let disposed = false;
    let controller: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const connect = async () => {
        if (disposed) return;
        controller = new AbortController();
        const headers: Record<string, string> = { Accept: "text/event-stream" };
        headers["X-Canvas-Stream-Client"] = canvasStreamClientId;
        if (hasDesktopToken) {
            headers["X-Desktop-Token"] = String(desktopToken);
        }
        try {
            const response = await globalThis.fetch(streamURL, {
                method: "GET",
                headers,
                signal: controller.signal,
            });
            if (response.status === 401 || response.status === 403) {
                return;
            }
            if (!response.ok || !response.body) {
                throw new Error(`SSE status ${response.status}`);
            }
            attempts = 0;
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            while (!disposed) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
                let boundary = buffer.indexOf("\n\n");
                while (boundary >= 0) {
                    const frame = buffer.slice(0, boundary);
                    buffer = buffer.slice(boundary + 2);
                    dispatchCanvasEventFrame(frame, dispatch);
                    boundary = buffer.indexOf("\n\n");
                }
            }
        } catch {
            // Reconnect below unless disposed.
        }
        if (!disposed) {
            const delayMs = 1500 * Math.min(8, 2 ** attempts);
            attempts = Math.min(attempts + 1, 4);
            reconnectTimer = setTimeout(() => {
                void connect();
            }, delayMs);
        }
    };

    void connect();

    return () => {
        disposed = true;
        if (reconnectTimer !== null) clearTimeout(reconnectTimer);
        controller?.abort();
    };
}

function dispatchCanvasEventFrame(frame: string, dispatch: (event: { update?: true; command?: CanvasUiCommand }) => void) {
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (eventName === "canvas.updated") {
        dispatch({ update: true });
        return;
    }
    if (eventName === "canvas.ui_command") {
        const command = parseCanvasUiCommand(dataLines.join("\n"));
        if (command) dispatch({ command });
    }
}

function parseCanvasUiCommand(raw: string): CanvasUiCommand | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as CanvasUiCommand;
        if (!parsed || typeof parsed.canvasId !== "string" || typeof parsed.action !== "string") return null;
        return parsed;
    } catch {
        return null;
    }
}

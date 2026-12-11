import { create } from "zustand";

import { withAgentUiSessionRetry } from "@/services/api/agent-assistant";
import { http } from "@/services/api/request";
import {
    normalizeAssistantModelPreference,
    normalizeCanvasAgentFollowPreference,
    normalizeVideoDefaultAudioPreference,
    type VideoDefaultAudioPreference,
    type WorkspacePreferencesSnapshot,
} from "@/services/api/workspace-preferences";
import { scopedLocalStorage } from "@/lib/user-scope";
import { withoutModelConfigAutosave } from "@/services/model-config-repository";
import { isLocalWorkspaceMode } from "@/services/workspace-mode";
import { useConfigStore } from "@/stores/use-config-store";
import type { CanvasNodeMetadata } from "@/types/canvas";

const VIDEO_DEFAULT_AUDIO_KEY = "workspace.videoDefaultAudio";
const ASSISTANT_MODEL_KEY = "workspace.assistantModel";
const CANVAS_AGENT_FOLLOW_KEY = "canvas:agent-follow";
let platformDefaultAssistantModel = "";

function readLocal(): VideoDefaultAudioPreference {
    return normalizeVideoDefaultAudioPreference(scopedLocalStorage.getItem(VIDEO_DEFAULT_AUDIO_KEY));
}

function writeLocal(value: VideoDefaultAudioPreference): void {
    scopedLocalStorage.setItem(VIDEO_DEFAULT_AUDIO_KEY, normalizeVideoDefaultAudioPreference(value));
}

function readLocalAssistantModel(): string {
    return normalizeAssistantModelPreference(scopedLocalStorage.getItem(ASSISTANT_MODEL_KEY));
}

function writeLocalAssistantModel(value: string): void {
    scopedLocalStorage.setItem(ASSISTANT_MODEL_KEY, normalizeAssistantModelPreference(value));
}

function readLocalCanvasAgentFollow(): boolean {
    return normalizeCanvasAgentFollowPreference(scopedLocalStorage.getItem(CANVAS_AGENT_FOLLOW_KEY) !== "0");
}

function writeLocalCanvasAgentFollow(value: boolean): void {
    scopedLocalStorage.setItem(CANVAS_AGENT_FOLLOW_KEY, value ? "1" : "0");
}

/** Remember the platform selection before applying a user-scoped preference. */
export function prepareAssistantModelPreference(defaultModel: string): void {
    platformDefaultAssistantModel = normalizeAssistantModelPreference(defaultModel);
}

function applyAssistantModelToConfig(preference: string): void {
    if (isLocalWorkspaceMode()) return;
    const target = normalizeAssistantModelPreference(preference) || platformDefaultAssistantModel;
    if (!target || useConfigStore.getState().config.assistantModel === target) return;
    withoutModelConfigAutosave(() => useConfigStore.getState().updateConfig("assistantModel", target));
}

type WorkspacePreferencesState = {
    revision: number;
    videoDefaultAudio: VideoDefaultAudioPreference;
    assistantModel: string;
    canvasAgentFollow: boolean;
    loaded: boolean;
    applySnapshot: (snapshot: WorkspacePreferencesSnapshot) => void;
    hydrate: (signal?: AbortSignal) => Promise<void>;
    updateVideoDefaultAudio: (value: VideoDefaultAudioPreference) => Promise<boolean>;
    updateAssistantModel: (value: string) => Promise<boolean>;
    updateCanvasAgentFollow: (value: boolean) => Promise<boolean>;
};

let latestHydrateSeq = 0;

export const useWorkspacePreferencesStore = create<WorkspacePreferencesState>((set, get) => ({
    revision: 0,
    videoDefaultAudio: readLocal(),
    assistantModel: readLocalAssistantModel(),
    canvasAgentFollow: readLocalCanvasAgentFollow(),
    loaded: false,

    applySnapshot: (snapshot) => {
        if (get().loaded && snapshot.revision < get().revision) return;
        const videoDefaultAudio = normalizeVideoDefaultAudioPreference(snapshot.preferences?.videoDefaultAudio);
        const assistantModel = normalizeAssistantModelPreference(snapshot.preferences?.assistantModel);
        const canvasAgentFollow = normalizeCanvasAgentFollowPreference(snapshot.preferences?.canvasAgentFollow);
        writeLocal(videoDefaultAudio);
        writeLocalAssistantModel(assistantModel);
        writeLocalCanvasAgentFollow(canvasAgentFollow);
        applyAssistantModelToConfig(assistantModel);
        set({ revision: snapshot.revision, videoDefaultAudio, assistantModel, canvasAgentFollow, loaded: true });
    },

    hydrate: async (signal) => {
        const seq = ++latestHydrateSeq;
        try {
            if (signal?.aborted) return;
            const snapshot = await withAgentUiSessionRetry((sessionConfig) => http.get<WorkspacePreferencesSnapshot>("/assistant/workspace-preferences", {
                ...sessionConfig,
                signal,
            }));
            if (signal?.aborted || seq !== latestHydrateSeq) return;
            get().applySnapshot(snapshot);
        } catch {
            // Keep the bounded local value when the temporary backend or UI
            // session is unavailable. Generation must remain usable in local mode.
        }
    },

    updateVideoDefaultAudio: async (value) => {
        const previous = get().videoDefaultAudio;
        const next = normalizeVideoDefaultAudioPreference(value);
        writeLocal(next);
        set({ videoDefaultAudio: next });
        try {
            const snapshot = await withAgentUiSessionRetry((sessionConfig) => http.patch<WorkspacePreferencesSnapshot>(
                "/assistant/workspace-preferences",
                { videoDefaultAudio: next },
                sessionConfig,
            ));
            get().applySnapshot(snapshot);
            return true;
        } catch {
            writeLocal(previous);
            set({ videoDefaultAudio: previous });
            return false;
        }
    },

    updateCanvasAgentFollow: async (value) => {
        const previous = get().canvasAgentFollow;
        const next = Boolean(value);
        writeLocalCanvasAgentFollow(next);
        set({ canvasAgentFollow: next });
        try {
            const snapshot = await withAgentUiSessionRetry((sessionConfig) => http.patch<WorkspacePreferencesSnapshot>(
                "/assistant/workspace-preferences",
                { canvasAgentFollow: next },
                sessionConfig,
            ));
            get().applySnapshot(snapshot);
            return true;
        } catch {
            writeLocalCanvasAgentFollow(previous);
            set({ canvasAgentFollow: previous });
            return false;
        }
    },

    updateAssistantModel: async (value) => {
        const previous = get().assistantModel;
        const next = normalizeAssistantModelPreference(value);
        if (next !== String(value ?? "").trim()) return false;
        try {
            const snapshot = await withAgentUiSessionRetry((sessionConfig) => http.patch<WorkspacePreferencesSnapshot>(
                "/assistant/workspace-preferences",
                { assistantModel: next },
                sessionConfig,
            ));
            get().applySnapshot(snapshot);
            return true;
        } catch {
            set({ assistantModel: previous });
            return false;
        }
    },
}));

/** Explicit node value > forced workspace setting > model/recent default. */
export function resolveWorkspaceVideoAudioOverride(
    supported: boolean,
    nodeGenerateAudio: CanvasNodeMetadata["generateAudio"],
    preference = useWorkspacePreferencesStore.getState().videoDefaultAudio,
): "true" | "false" | undefined {
    if (nodeGenerateAudio === "true" || nodeGenerateAudio === "false") return nodeGenerateAudio;
    if (!supported || preference === "model") return undefined;
    return preference === "on" ? "true" : "false";
}

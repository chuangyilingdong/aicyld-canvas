import { create } from "zustand";

import { ensureAgentUiSession } from "@/services/api/agent-assistant";
import { http } from "@/services/api/request";
import {
    normalizeAssistantModelPreference,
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
    loaded: boolean;
    applySnapshot: (snapshot: WorkspacePreferencesSnapshot) => void;
    hydrate: (signal?: AbortSignal) => Promise<void>;
    updateVideoDefaultAudio: (value: VideoDefaultAudioPreference) => Promise<boolean>;
    updateAssistantModel: (value: string) => Promise<boolean>;
};

let latestHydrateSeq = 0;

export const useWorkspacePreferencesStore = create<WorkspacePreferencesState>((set, get) => ({
    revision: 0,
    videoDefaultAudio: readLocal(),
    assistantModel: readLocalAssistantModel(),
    loaded: false,

    applySnapshot: (snapshot) => {
        if (get().loaded && snapshot.revision < get().revision) return;
        const videoDefaultAudio = normalizeVideoDefaultAudioPreference(snapshot.preferences?.videoDefaultAudio);
        const assistantModel = normalizeAssistantModelPreference(snapshot.preferences?.assistantModel);
        writeLocal(videoDefaultAudio);
        writeLocalAssistantModel(assistantModel);
        applyAssistantModelToConfig(assistantModel);
        set({ revision: snapshot.revision, videoDefaultAudio, assistantModel, loaded: true });
    },

    hydrate: async (signal) => {
        const seq = ++latestHydrateSeq;
        try {
            const token = await ensureAgentUiSession();
            if (signal?.aborted) return;
            const snapshot = await http.get<WorkspacePreferencesSnapshot>("/assistant/workspace-preferences", {
                headers: { "X-Beeftv-Ui-Session": token },
                signal,
            });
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
            const token = await ensureAgentUiSession();
            const snapshot = await http.patch<WorkspacePreferencesSnapshot>(
                "/assistant/workspace-preferences",
                { videoDefaultAudio: next },
                { headers: { "X-Beeftv-Ui-Session": token } },
            );
            get().applySnapshot(snapshot);
            return true;
        } catch {
            writeLocal(previous);
            set({ videoDefaultAudio: previous });
            return false;
        }
    },

    updateAssistantModel: async (value) => {
        const previous = get().assistantModel;
        const next = normalizeAssistantModelPreference(value);
        if (next !== String(value ?? "").trim()) return false;
        try {
            const token = await ensureAgentUiSession();
            const snapshot = await http.patch<WorkspacePreferencesSnapshot>(
                "/assistant/workspace-preferences",
                { assistantModel: next },
                { headers: { "X-Beeftv-Ui-Session": token } },
            );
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

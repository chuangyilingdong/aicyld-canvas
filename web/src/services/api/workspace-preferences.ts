export type VideoDefaultAudioPreference = "model" | "on" | "off";

export type WorkspacePreferences = {
    videoDefaultAudio: VideoDefaultAudioPreference;
    assistantModel: string;
    canvasAgentFollow: boolean;
};

export type WorkspacePreferencesSnapshot = {
    revision: number;
    preferences: WorkspacePreferences;
};

export type WorkspacePreferencesPatch = {
    videoDefaultAudio?: VideoDefaultAudioPreference;
    assistantModel?: string;
    canvasAgentFollow?: boolean;
};

export function normalizeVideoDefaultAudioPreference(value: unknown): VideoDefaultAudioPreference {
    const normalized = String(value ?? "").trim().toLowerCase();
    return normalized === "on" || normalized === "off" || normalized === "model" ? normalized : "model";
}

export function normalizeAssistantModelPreference(value: unknown): string {
    const normalized = String(value ?? "").trim();
    if (!normalized || normalized.length > 256 || /[\r\n\0]/.test(normalized)) return "";
    if (normalized.includes("::")) {
        const [channelId, modelId] = normalized.split("::", 2);
        return channelId.trim() && modelId.trim() ? normalized : "";
    }
    return normalized;
}

export function normalizeCanvasAgentFollowPreference(value: unknown): boolean {
    return value !== false;
}

export type VideoDefaultAudioPreference = "model" | "on" | "off";

export type WorkspacePreferences = {
    videoDefaultAudio: VideoDefaultAudioPreference;
};

export type WorkspacePreferencesSnapshot = {
    revision: number;
    preferences: WorkspacePreferences;
};

export type WorkspacePreferencesPatch = {
    videoDefaultAudio: VideoDefaultAudioPreference;
};

export function normalizeVideoDefaultAudioPreference(value: unknown): VideoDefaultAudioPreference {
    const normalized = String(value ?? "").trim().toLowerCase();
    return normalized === "on" || normalized === "off" || normalized === "model" ? normalized : "model";
}

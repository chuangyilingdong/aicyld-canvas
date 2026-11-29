import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { channelModelProfile, encodeChannelModel, modelOptionName, normalizeModelOptionValue, resolveModelChannel, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";

// Match the verified video + audio adapters exposed by RunningHub/BeefTV.
const MEDIA_REVIEW_MODEL = "wand-vega-vl-1.0-flash";
const QWEN_OMNI_MODEL = "qwen/qwen3.8-omni-flash";
const MEDIA_REVIEW_MODELS = new Set([MEDIA_REVIEW_MODEL, QWEN_OMNI_MODEL]);

export function mediaReviewModelOptions(config: AiConfig): string[] {
    const options: string[] = [];
    for (const channel of config.channels) {
        if (channel.enabled === false) continue;
        for (const model of channel.models) {
            const profile = channel.modelProfiles?.find((item) => item.model === model);
            const aliasedReviewModel = Object.entries(channel.modelAliases || {}).some(([canonical, alias]) => alias === model && MEDIA_REVIEW_MODELS.has(canonical));
            if ((!MEDIA_REVIEW_MODELS.has(model) && !aliasedReviewModel) || !profile || profile.capability !== "text" || (profile.protocol?.trim() || "chat-completion") !== "chat-completion") continue;
            options.push(encodeChannelModel(channel.id, model));
        }
    }
    return options;
}

export function normalizeMediaReviewModel(config: AiConfig, value: unknown): string {
    const candidate = normalizeModelOptionValue(value, config.channels);
    return mediaReviewModelOptions(config).includes(candidate) ? candidate : "";
}

/**
 * How many media references of one kind a text model declares it can accept.
 * `null` means the channel has not declared text media capabilities, so the UI
 * must not invent a limit. The verified media-review adapter is treated as
 * supporting one image or video even when older catalogs omit text limits.
 */
export function textMediaReferenceLimit(config: AiConfig, value: string, kind: "image" | "video"): number | null {
    const candidate = normalizeModelOptionValue(value, config.channels);
    if (!candidate) return null;
    const channel = resolveModelChannel(config, candidate);
    const profile = channelModelProfile(channel, modelOptionName(candidate));
    const references = profile?.capabilityConfig?.text
        ? modelCapabilityConfigFor(config, candidate).text?.references
        : undefined;
    if (references) return kind === "video" ? references.maxVideos : references.maxImages;
    return mediaReviewModelOptions(config).includes(candidate) ? 1 : null;
}

/** Pick a text model that can understand the media attached to reverse-prompt nodes. */
export function resolveTextMediaModel(config: AiConfig, kind: "image" | "video"): string {
    const candidates = [
        normalizeMediaReviewModel(config, config.mediaReviewModel),
        ...mediaReviewModelOptions(config),
        ...selectableModelsByCapability(config, "text"),
    ].filter(Boolean);
    const seen = new Set<string>();
    for (const candidate of candidates) {
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        const limit = textMediaReferenceLimit(config, candidate, kind);
        if (limit !== null && limit > 0) return candidate;
    }
    return "";
}

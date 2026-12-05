import { sanitizeMediaCapabilities, type MediaCapability } from "@/lib/media-capabilities";
import type { AiConfig } from "@/stores/use-config-store";

export type SeedAudioToolMatch = {
    modelOption: string;
    modelId: string;
    channelId: string;
    capability: MediaCapability;
};

export const SEED_AUDIO_TRANSLATION_LANG_LABELS: Record<string, string> = {
    zh: "简体中文 (zh)",
    en: "英语 (en)",
    ja: "日语 (ja)",
    ko: "韩语 (ko)",
    de: "德语 (de)",
    fr: "法语 (fr)",
    "pt-BR": "巴西葡萄牙语 (pt-BR)",
    th: "泰语 (th)",
    id: "印尼语 (id)",
    vi: "越南语 (vi)",
    ms: "马来语 (ms)",
    fil: "菲律宾语 (fil)",
    it: "意大利语 (it)",
    ru: "俄语 (ru)",
    nl: "荷兰语 (nl)",
    pl: "波兰语 (pl)",
    tr: "土耳其语 (tr)",
    sv: "瑞典语 (sv)",
    "es-ES": "西班牙语 - 西班牙 (es-ES)",
    "es-MX": "西班牙语 - 墨西哥 (es-MX)",
    ar: "阿拉伯语 (ar)",
    "pt-PT": "葡萄牙语 - 葡萄牙 (pt-PT)",
    fi: "芬兰语 (fi)",
    da: "丹麦语 (da)",
    no: "挪威语 (no)",
    cs: "捷克语 (cs)",
    hu: "匈牙利语 (hu)",
    el: "希腊语 (el)",
    ro: "罗马尼亚语 (ro)",
    hi: "印地语 (hi)",
};

export const SEED_AUDIO_TRANSLATION_LANG_CODES = Object.keys(SEED_AUDIO_TRANSLATION_LANG_LABELS);

export const SEED_AUDIO_DIALOGUE_ENHANCEMENT_OPTIONS: Array<{ value: "off" | "low" | "medium" | "high"; label: string }> = [
    { value: "off", label: "关闭" },
    { value: "low", label: "低" },
    { value: "medium", label: "中" },
    { value: "high", label: "高" },
];

export const SEED_AUDIO_STEM_TYPE_LABELS: Record<string, string> = {
    speaker: "人声",
    vocal: "人声",
    vocals: "人声",
    voice: "人声",
    speech: "人声",
    sfx: "音效",
    sound_effects: "音效",
    bgm: "背景音乐",
    music: "背景音乐",
    accompaniment: "伴奏",
    drums: "鼓点",
    bass: "贝斯",
    composite: "复合音轨",
    other: "其他音轨",
};

export const DEFAULT_STEM_SEPARATION_PROMPT = "请拆分人声、背景音乐和音效";

export function resolveStemSeparationPrompt(value: string): string {
    return value.trim() || DEFAULT_STEM_SEPARATION_PROMPT;
}

export function findDeclaredMediaTool(
    config: AiConfig,
    kind: "audio" | "video",
    operation: "stem_separation" | "video_dubbing" | "video_translation",
): SeedAudioToolMatch | null {
    for (const channel of config.channels || []) {
        if (channel.enabled === false) continue;
        for (const profile of channel.modelProfiles || []) {
            const declaredCapability = profile.mediaCapabilitiesVersion?.trim()
                ? sanitizeMediaCapabilities(profile.mediaCapabilities)?.[kind]
                : undefined;
            const cap = declaredCapability || capabilityFromModelConfig(profile, kind, operation);
            if (cap?.operations?.includes(operation)) {
                return {
                    modelOption: `${channel.id}::${profile.model}`,
                    modelId: profile.model,
                    channelId: channel.id,
                    capability: cap,
                };
            }
        }
    }
    return null;
}

type SeedAudioProfile = NonNullable<NonNullable<AiConfig["channels"]>[number]["modelProfiles"]>[number];

const SEED_AUDIO_OPERATION_CONFIG: Partial<Record<"stem_separation" | "video_dubbing" | "video_translation", { kind: "audio" | "video"; referenceKinds: Array<"image" | "video" | "audio" | "subtitle">; maxOutputs: number; formats: string[]; sampleRates: number[] }>> = {
    stem_separation: { kind: "audio", referenceKinds: ["audio"], maxOutputs: 6, formats: ["wav", "mp3"], sampleRates: [8000, 16000, 24000, 32000, 44100, 48000] },
    video_dubbing: { kind: "audio", referenceKinds: ["video", "audio"], maxOutputs: 1, formats: ["wav", "mp3", "pcm", "ogg_opus"], sampleRates: [8000, 16000, 24000, 32000, 44100, 48000] },
    video_translation: { kind: "video", referenceKinds: ["video", "subtitle"], maxOutputs: 2, formats: ["wav", "mp3", "pcm", "ogg_opus"], sampleRates: [8000, 16000, 24000, 32000, 44100, 48000] },
};

const RUNNINGHUB_SEED_AUDIO_ENDPOINTS: Record<"stem_separation" | "video_dubbing" | "video_translation", string> = {
    stem_separation: "bytedance/doubao-seed-audio-1.5/audio-separation",
    video_dubbing: "bytedance/doubao-seed-audio-1.5/video-voice-over",
    video_translation: "bytedance/doubao-seed-audio-1.5/video-dubbing",
};

function capabilityFromModelConfig(profile: SeedAudioProfile, kind: "audio" | "video", operation: "stem_separation" | "video_dubbing" | "video_translation"): MediaCapability | undefined {
    if (profile.providerModelKey?.replace(/^\/+/, "") !== RUNNINGHUB_SEED_AUDIO_ENDPOINTS[operation]) return undefined;
    const declared = SEED_AUDIO_OPERATION_CONFIG[operation];
    if (!declared || declared.kind !== kind) return undefined;
    const references = profile.capabilityConfig?.[kind]?.references;
    return {
        operations: [operation],
        options: ["output_format", "sample_rate"],
        referenceKinds: declared.referenceKinds,
        maxOutputs: declared.maxOutputs,
        promptMaxChars: references?.promptMaxChars,
        controls: {
            output_format: { type: "string", enum: declared.formats, default: declared.formats[0] },
            sample_rate: { type: "number", enum: declared.sampleRates, default: 44100 },
            ...(operation === "video_translation"
                ? {
                      target_language: { type: "string", enum: Object.keys(SEED_AUDIO_TRANSLATION_LANG_LABELS), default: "en" },
                      dialogue_enhancement: { type: "string", enum: ["off", "low", "medium", "high"], default: "off" },
                      translation_glossaries: { type: "boolean", default: false },
                      custom_target_subtitle: { type: "boolean", default: false },
                      companion_audio_format: { type: "boolean", default: false },
                  }
                : {}),
        },
    };
}
export function formatSeedAudioStemLabel(stemType?: string, description?: string, index = 0): string {
    const normalized = String(stemType || "").trim().toLowerCase();
    const baseLabel = SEED_AUDIO_STEM_TYPE_LABELS[normalized] || (normalized ? stemType!.trim() : `音轨 ${index + 1}`);
    const desc = String(description || "").trim();
    if (!desc || desc.toLowerCase() === baseLabel.toLowerCase() || desc.toLowerCase() === normalized) return baseLabel;
    const shortDesc = desc.length > 22 ? `${desc.slice(0, 22)}…` : desc;
    return `${baseLabel} · ${shortDesc}`;
}

export function translationLanguageLabel(code: string, cap?: MediaCapability | null): string {
    return cap?.controls?.target_language?.labels?.[code] || SEED_AUDIO_TRANSLATION_LANG_LABELS[code] || code;
}

export function allowedDialogueEnhancementOptions(cap?: MediaCapability | null): Array<{ value: string; label: string }> {
    const ctrl = cap?.controls?.dialogue_enhancement;
    const raw = ctrl?.enum?.length ? ctrl.enum.map(String) : SEED_AUDIO_DIALOGUE_ENHANCEMENT_OPTIONS.map((item) => item.value);
    const fallbackLabels = new Map<string, string>(SEED_AUDIO_DIALOGUE_ENHANCEMENT_OPTIONS.map((item) => [item.value, item.label]));
    return raw.map((value) => ({
        value,
        label: ctrl?.labels?.[value] || fallbackLabels.get(value) || value,
    }));
}

export function allowedFormatsFromCapability(cap?: MediaCapability | null): Array<{ value: string; label: string }> {
    const ctrl = cap?.controls?.output_format;
    const raw = ctrl?.enum?.length ? ctrl.enum.map(String) : ["mp3", "wav", "ogg_opus"];
    return raw.map((value) => ({
        value,
        label: ctrl?.labels?.[value] || (value === "ogg_opus" ? "OGG Opus" : value.toUpperCase()),
    }));
}

export function allowedSampleRatesFromCapability(cap?: MediaCapability | null): number[] {
    const raw = cap?.controls?.sample_rate?.enum;
    if (raw?.length) {
        const nums = raw.map(Number).filter((n) => Number.isFinite(n) && n > 0);
        if (nums.length) return nums;
    }
    return [8000, 16000, 24000, 32000, 44100, 48000];
}

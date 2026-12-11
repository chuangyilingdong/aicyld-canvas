export const audioVoiceOptions = [
    { value: "alloy", label: "Alloy" },
    { value: "ash", label: "Ash" },
    { value: "ballad", label: "Ballad" },
    { value: "coral", label: "Coral" },
    { value: "echo", label: "Echo" },
    { value: "fable", label: "Fable" },
    { value: "nova", label: "Nova" },
    { value: "onyx", label: "Onyx" },
    { value: "sage", label: "Sage" },
    { value: "shimmer", label: "Shimmer" },
    { value: "verse", label: "Verse" },
    { value: "marin", label: "Marin" },
    { value: "cedar", label: "Cedar" },
];

export const audioFormatOptions = [
    { value: "mp3", label: "MP3" },
    { value: "wav", label: "WAV" },
    { value: "opus", label: "Opus" },
    { value: "aac", label: "AAC" },
    { value: "flac", label: "FLAC" },
    { value: "pcm", label: "PCM" },
];

// MiniMax native TTS content types: mp3/wav/flac/aac/pcm. Opus is OpenAI-only;
// TokenHub will forward it, but MiniMax does not declare a content type for it.
export const minimaxAudioFormatOptions = audioFormatOptions.filter((item) => item.value !== "opus");

const doubaoAudioFormatOptions = [
    { value: "wav", label: "WAV" },
    { value: "mp3", label: "MP3" },
    { value: "pcm", label: "PCM" },
    { value: "ogg_opus", label: "OGG Opus" },
];

const doubaoAudioSeparationFormatOptions = doubaoAudioFormatOptions.filter((item) => item.value === "wav" || item.value === "mp3");

export const doubaoAudioDurationOptions = ["15", "30", "60", "120", "180", "360"];

// BeefAPI MiniMax speech: voice is a MiniMax system/cloned ID, not OpenAI alloy.
// Documented example is male-qn-qingse; these are the T2A 系统音色.
export const minimaxSpeechVoiceOptions = [
    { value: "male-qn-qingse", label: "青涩青年" },
    { value: "male-qn-jingying", label: "精英青年" },
    { value: "male-qn-badao", label: "霸道青年" },
    { value: "male-qn-daxuesheng", label: "青年大学生" },
    { value: "female-shaonv", label: "少女" },
    { value: "female-yujie", label: "御姐" },
    { value: "female-chengshu", label: "成熟女性" },
    { value: "female-tianmei", label: "甜美女性" },
    { value: "presenter_male", label: "男主持人" },
    { value: "presenter_female", label: "女主持人" },
    { value: "audiobook_male_1", label: "男有声书 1" },
    { value: "audiobook_male_2", label: "男有声书 2" },
    { value: "audiobook_female_1", label: "女有声书 1" },
    { value: "audiobook_female_2", label: "女有声书 2" },
];

export type AudioSpeechKind = "openai" | "minimax-speech" | "minimax-music" | "mureka-song" | "doubao-audio";

export type AudioSpeechProfile = {
    kind: AudioSpeechKind;
    voices: Array<{ value: string; label: string }>;
    formats: Array<{ value: string; label: string }>;
    defaultVoice: string;
    defaultFormat: string;
    speedMin: number;
    speedMax: number;
    speedOptions: string[];
    showVoice: boolean;
    showSpeed: boolean;
    showPitch: boolean;
    showVolume: boolean;
    showInstructions: boolean;
    showLyrics: boolean;
};

const OPENAI_SPEECH_VOICES = new Set(audioVoiceOptions.map((item) => item.value));

export function audioModelId(model: string) {
    const trimmed = model.trim();
    const separator = trimmed.lastIndexOf("::");
    return (separator >= 0 ? trimmed.slice(separator + 2) : trimmed).toLowerCase();
}

export function audioSpeechKind(model: string): AudioSpeechKind {
    const id = audioModelId(model);
    if (id.includes("doubao-seed-audio") || id.includes("seed-audio-1.5")) return "doubao-audio";
    if (id.includes("mureka") && id.includes("song")) return "mureka-song";
    if (id.includes("minimax-speech")) return "minimax-speech";
    if (id.includes("minimax-music")) return "minimax-music";
    return "openai";
}

export function isDoubaoAudioGeneration(model = "") {
    const id = audioModelId(model);
    return (id.includes("doubao-seed-audio") || id.includes("seed-audio-1.5")) && id.includes("generation");
}

export function isDoubaoAudioSeparation(model = "") {
    const id = audioModelId(model);
    return (id.includes("doubao-seed-audio") || id.includes("seed-audio-1.5")) && id.includes("separation");
}

export function isDoubaoAudioVoiceOver(model = "") {
    const id = audioModelId(model);
    return (id.includes("doubao-seed-audio") || id.includes("seed-audio-1.5")) && id.includes("voice-over");
}

const doubaoAudioTrackLabels: Record<string, string> = {
    speaker: "人声",
    sfx: "音效",
    bgm: "背景音乐",
    composite: "合轨",
};

/** 上游分轨标签既可能是中文 text，也可能只有稳定的 name 类别。 */
export function doubaoAudioTrackLabel(output?: { label?: string; labelKey?: string }) {
    const label = output?.label?.trim();
    if (label) return label;
    return doubaoAudioTrackLabels[output?.labelKey?.trim().toLowerCase() || ""] || "";
}

export function doubaoAudioOutputNodeTitle(baseTitle: string, output: { label?: string; labelKey?: string } | undefined, index: number, outputCount: number) {
    const label = doubaoAudioTrackLabel(output);
    if (label) return label;
    const fallback = baseTitle.trim() || "音频";
    return outputCount > 1 ? `${fallback} · ${index + 1}` : fallback;
}

/** 视频配音的输出是音频，节点标题优先保留用户可读的来源名称，而不是长台词。 */
export function audioGeneratedNodeTitle({ model = "", prompt = "", sourceTitle = "" }: { model?: string; prompt?: string; sourceTitle?: string }) {
    if (isDoubaoAudioVoiceOver(model)) return sourceTitle.trim() || "视频配音";
    return prompt.trim().slice(0, 32) || "Generated Audio";
}

export function doubaoAudioModelHint(model = "") {
    if (isDoubaoAudioSeparation(model)) {
        return "最多返回 6 个音频输出，可包含 1 条合轨和最多 5 条独立分轨；实际轨数由上游决定。";
    }
    if (isDoubaoAudioVoiceOver(model)) {
        return "参考视频用于生成声音，结果输出 WAV 音频，不返回视频。提示词必须写明完整朗读台词（例如“完整台词：……”），并说明目标时长与氛围。";
    }
    if (isDoubaoAudioGeneration(model)) {
        return "参考音频与参考图二选一；预计时长只用于报价，具体节奏请在提示词中描述。";
    }
    return "";
}

/** 音乐 / BGM 模型与语音合成模型共用音频能力，但生成操作和参数不同。 */
export function isMusicAudioModel(model: string) {
    const id = audioModelId(model);
    return id.includes("music") || id.includes("mureka") || id.includes("bgm");
}

export function requiresAudioLyrics(model: string) {
    const id = audioModelId(model);
    return id.includes("mureka") && id.includes("song");
}

export function audioSpeechProfile(model = ""): AudioSpeechProfile {
    const kind = audioSpeechKind(model);
    if (kind === "doubao-audio") {
        return {
            kind,
            voices: [],
            formats: isDoubaoAudioSeparation(model) ? doubaoAudioSeparationFormatOptions : doubaoAudioFormatOptions,
            defaultVoice: "",
            defaultFormat: "wav",
            speedMin: 1,
            speedMax: 1,
            speedOptions: ["1"],
            showVoice: false,
            showSpeed: false,
            showPitch: false,
            showVolume: false,
            showInstructions: false,
            showLyrics: false,
        };
    }
    if (kind === "minimax-speech") {
        return {
            kind,
            voices: minimaxSpeechVoiceOptions,
            formats: minimaxAudioFormatOptions,
            defaultVoice: "male-qn-qingse",
            defaultFormat: "mp3",
            speedMin: 0.5,
            speedMax: 2,
            speedOptions: ["0.5", "0.75", "1", "1.25", "1.5", "2"],
            showVoice: true,
            showSpeed: true,
            showPitch: false,
            showVolume: false,
            showInstructions: false,
            showLyrics: false,
        };
    }
    if (kind === "minimax-music") {
        return {
            kind,
            voices: [],
            formats: audioFormatOptions.filter((item) => item.value === "mp3"),
            defaultVoice: "",
            defaultFormat: "mp3",
            speedMin: 1,
            speedMax: 1,
            speedOptions: ["1"],
            showVoice: false,
            showSpeed: false,
            showPitch: false,
            showVolume: false,
            showInstructions: false,
            showLyrics: requiresAudioLyrics(model),
        };
    }
    if (kind === "mureka-song") {
        return {
            kind,
            voices: [],
            formats: audioFormatOptions.filter((item) => item.value === "mp3"),
            defaultVoice: "",
            defaultFormat: "mp3",
            speedMin: 1,
            speedMax: 1,
            speedOptions: ["1"],
            showVoice: false,
            showSpeed: false,
            showPitch: false,
            showVolume: false,
            showInstructions: false,
            showLyrics: true,
        };
    }
    return {
        kind,
        voices: audioVoiceOptions,
        formats: audioFormatOptions,
        defaultVoice: "alloy",
        defaultFormat: "mp3",
        speedMin: 0.25,
        speedMax: 4,
        speedOptions: ["0.75", "1", "1.25", "1.5"],
        showVoice: true,
        showSpeed: true,
        showPitch: false,
        showVolume: false,
        showInstructions: true,
        showLyrics: false,
    };
}

export function normalizeAudioVoiceValue(value: string, model?: string) {
    const profile = audioSpeechProfile(model);
    if (!profile.showVoice) return "";
    const trimmed = String(value || "").trim();
    if (profile.voices.some((item) => item.value === trimmed)) return trimmed;
    if (profile.kind === "minimax-speech") {
        if (!trimmed || OPENAI_SPEECH_VOICES.has(trimmed) || trimmed === "中文") return profile.defaultVoice;
        return trimmed;
    }
    return OPENAI_SPEECH_VOICES.has(trimmed) ? trimmed : profile.defaultVoice;
}

export function normalizeAudioFormatValue(value: string, model?: string) {
    const profile = audioSpeechProfile(model);
    const trimmed = String(value || "")
        .trim()
        .toLowerCase();
    return profile.formats.some((item) => item.value === trimmed) ? trimmed : profile.defaultFormat;
}

export function normalizeAudioSpeedValue(value: string, model?: string) {
    const profile = audioSpeechProfile(model);
    if (!String(value ?? "").trim()) return "1";
    const speed = Number(value);
    if (!Number.isFinite(speed) || speed <= 0) return "1";
    return String(Math.max(profile.speedMin, Math.min(profile.speedMax, Number(speed.toFixed(2)))));
}

export function normalizeAudioPitchValue(value: string) {
    const pitch = Number(value);
    if (!Number.isFinite(pitch)) return "0";
    return String(Math.max(-12, Math.min(12, Number(pitch.toFixed(2)))));
}

export function normalizeAudioVolumeValue(value: string) {
    const volume = Number(value);
    if (!Number.isFinite(volume)) return "1";
    return String(Math.max(0, Math.min(1, Number(volume.toFixed(2)))));
}

export function normalizeAudioDurationValue(value: string) {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return "60";
    return String(Math.max(1, Math.min(360, Math.round(seconds))));
}

export function audioVoiceLabel(value: string, model?: string) {
    const profile = audioSpeechProfile(model);
    const voice = normalizeAudioVoiceValue(value, model);
    return profile.voices.find((item) => item.value === voice)?.label || voice;
}

export function audioFormatLabel(value: string, model?: string) {
    const format = normalizeAudioFormatValue(value, model);
    const profile = audioSpeechProfile(model);
    return profile.formats.find((item) => item.value === format)?.label || format;
}

export function audioSpeedLabel(value: string, model?: string) {
    return `${normalizeAudioSpeedValue(value, model)}x`;
}

export function audioPitchLabel(value: string) {
    const pitch = normalizeAudioPitchValue(value);
    return `${Number(pitch) > 0 ? "+" : ""}${pitch}`;
}

export function audioVolumeLabel(value: string) {
    return `${Math.round(Number(normalizeAudioVolumeValue(value)) * 100)}%`;
}

export function resolveAudioSpeechSettings(
    model: string,
    values: {
        audioVoice?: string;
        audioFormat?: string;
        audioSpeed?: string;
        audioPitch?: string;
        audioVolume?: string;
        audioInstructions?: string;
        audioLyrics?: string;
    },
) {
    const profile = audioSpeechProfile(model);
    return {
        audioVoice: normalizeAudioVoiceValue(values.audioVoice || "", model),
        audioFormat: normalizeAudioFormatValue(values.audioFormat || "", model),
        audioSpeed: normalizeAudioSpeedValue(values.audioSpeed || "", model),
        audioPitch: profile.showPitch ? normalizeAudioPitchValue(values.audioPitch || "") : "0",
        audioVolume: profile.showVolume ? normalizeAudioVolumeValue(values.audioVolume || "") : "1",
        audioInstructions: profile.showInstructions ? String(values.audioInstructions || "") : "",
        audioLyrics: profile.showLyrics ? String(values.audioLyrics || "").trim() : "",
    };
}

export function audioSampleRateLabel(value: string | number) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return "";
    return `${num / 1000} kHz`;
}
export function audioSettingsSummary(config: { model?: string; audioVoice?: string; audioFormat?: string; audioSpeed?: string; audioPitch?: string; audioVolume?: string; audioLyrics?: string; audioDurationSeconds?: string }) {
    const model = config.model || "";
    const profile = audioSpeechProfile(model);
    const parts: string[] = [];
    if (profile.showVoice) parts.push(audioVoiceLabel(config.audioVoice || "", model));
    parts.push(audioFormatLabel(config.audioFormat || "", model));
    if (isDoubaoAudioGeneration(model)) parts.push(`预计 ${normalizeAudioDurationValue(config.audioDurationSeconds || "")} 秒`);
    if (profile.kind === "minimax-music") parts.push("256 kbps");
    if (profile.showSpeed) parts.push(audioSpeedLabel(config.audioSpeed || "", model));
    if (profile.showPitch) parts.push(`音调${audioPitchLabel(config.audioPitch || "")}`);
    if (profile.showVolume) parts.push(`音量${audioVolumeLabel(config.audioVolume || "")}`);
    if (profile.showLyrics) {
        const length = [...String(config.audioLyrics || "").trim()].length;
        parts.push(length ? `歌词 ${length} 字` : "歌词未填写");
    }
    return parts.join(" · ");
}

export function buildAudioSpeechRequest(
    config: {
        model: string;
        audioVoice?: string;
        audioFormat?: string;
        audioSpeed?: string;
        audioInstructions?: string;
        audioLyrics?: string;
    },
    prompt: string,
) {
    const model = config.model.trim();
    const profile = audioSpeechProfile(model);
    const settings = resolveAudioSpeechSettings(model, config);
    const payload: Record<string, unknown> = {
        model,
        input: prompt,
        response_format: settings.audioFormat,
    };
    if (profile.showVoice) payload.voice = settings.audioVoice;
    if (profile.showSpeed) payload.speed = Number(settings.audioSpeed);
    if (profile.showLyrics) payload.lyrics = settings.audioLyrics;
    if (profile.kind === "minimax-music") {
        payload.metadata = { audio_setting: { sample_rate: 44100, bitrate: 256000, format: "mp3" } };
    }
    const instructions = settings.audioInstructions.trim();
    if (profile.showInstructions && instructions) payload.instructions = instructions;
    return payload;
}

export function audioMimeType(format: string) {
    if (format === "wav") return "audio/wav";
    if (format === "opus") return "audio/opus";
    if (format === "aac") return "audio/aac";
    if (format === "flac") return "audio/flac";
    if (format === "pcm") return "audio/pcm";
    return "audio/mpeg";
}

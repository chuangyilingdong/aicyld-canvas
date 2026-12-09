import { isDedicatedMediaToolCapability, sanitizeMediaCapabilities, type MediaCapability } from "@/lib/media-capabilities";
import { findDeclaredMediaTool } from "@/lib/seed-audio-tools";
import {
    configuredModelMatchesCapability,
    modelOptionName,
    resolveModelChannel,
    selectableModelsByCapability,
    type AiConfig,
} from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export type CanvasAudioModeId = "voiceover" | "stem_separation" | "video_dubbing" | "video_translation";

type AudioModeDefinition = {
    id: CanvasAudioModeId;
    label: string;
    shortLabel: string;
    description: string;
    sourceType: "audio" | "video";
    capabilityKind: "audio" | "video";
    resultType: "audio" | "video_audio";
};

const AUDIO_MODE_DEFINITIONS: AudioModeDefinition[] = [
    {
        id: "voiceover",
        label: "全能配音",
        shortLabel: "配音",
        description: "直接在音频节点输入台词、音色和格式，生成旁白、对白或音乐。",
        sourceType: "audio",
        capabilityKind: "audio",
        resultType: "audio",
    },
    {
        id: "stem_separation",
        label: "声音分离",
        shortLabel: "分轨",
        description: "把现有混音拆成人声、音效、背景音乐等独立音轨。",
        sourceType: "audio",
        capabilityKind: "audio",
        resultType: "audio",
    },
    {
        id: "video_dubbing",
        label: "视频配音",
        shortLabel: "视频配音",
        description: "结合视频画面和参考音色生成口型同步对白，输出独立音频。",
        sourceType: "video",
        capabilityKind: "audio",
        resultType: "audio",
    },
    {
        id: "video_translation",
        label: "视频翻译",
        shortLabel: "翻译",
        description: "翻译视频对白并保留音色，输出翻译视频、配音轨和字幕。",
        sourceType: "video",
        capabilityKind: "video",
        resultType: "video_audio",
    },
];

const DEDICATED_AUDIO_PROVIDER_SUFFIXES = ["/audio-separation", "/video-voice-over", "/video-dubbing"] as const;

export type CanvasAudioModeOption = AudioModeDefinition & {
    available: boolean;
    disabledReason?: string;
    modelOption?: string;
    capability?: MediaCapability;
    operation?: "stem_separation" | "video_dubbing" | "video_translation";
    outputCount?: number;
};

export type CanvasAudioModeBundle = {
    nodeId: string;
    nodeType: CanvasNodeData["type"];
    hasMedia: boolean;
    defaultMode?: CanvasAudioModeId;
    options: CanvasAudioModeOption[];
};

function nodeHasMedia(node: CanvasNodeData) {
    return Boolean(node.metadata?.content || node.metadata?.storageKey || node.metadata?.assetId || node.metadata?.previewContent);
}

function profileForModel(config: AiConfig, modelOption: string) {
    const channel = resolveModelChannel(config, modelOption);
    const model = modelOptionName(modelOption);
    return channel.modelProfiles?.find((profile) => profile.model === model);
}

function isDedicatedAudioProfile(config: AiConfig, modelOption: string) {
    const profile = profileForModel(config, modelOption);
    if (!profile) return false;
    const providerKey = String(profile.providerModelKey || "").trim().toLowerCase();
    if (DEDICATED_AUDIO_PROVIDER_SUFFIXES.some((suffix) => providerKey.endsWith(suffix))) return true;
    if (!profile.mediaCapabilitiesVersion?.trim()) return false;
    const capabilities = sanitizeMediaCapabilities(profile.mediaCapabilities);
    return isDedicatedMediaToolCapability(capabilities);
}

export function resolveVoiceoverModelOption(config: AiConfig, node?: CanvasNodeData) {
    const explicit = node?.metadata?.model?.trim() || "";
    if (explicit && configuredModelMatchesCapability(config, explicit, "audio") && !isDedicatedAudioProfile(config, explicit)) return explicit;
    const configured = config.audioModel?.trim() || "";
    if (configured && configuredModelMatchesCapability(config, configured, "audio") && !isDedicatedAudioProfile(config, configured)) return configured;
    return selectableModelsByCapability(config, "audio").find((model) => !isDedicatedAudioProfile(config, model));
}

function operationMode(
    definition: AudioModeDefinition,
    config: AiConfig,
    node: CanvasNodeData,
    hasMedia: boolean,
    operation: "stem_separation" | "video_dubbing" | "video_translation",
): CanvasAudioModeOption {
    const expectedType = definition.sourceType === "audio" ? CanvasNodeType.Audio : CanvasNodeType.Video;
    if (node.type !== expectedType) {
        return { ...definition, available: false, disabledReason: definition.sourceType === "audio" ? "仅音频节点可用" : "仅视频节点可用" };
    }
    if (!hasMedia) {
        return { ...definition, available: false, disabledReason: definition.sourceType === "audio" ? "请先连接可用的音频素材" : "请先连接可用的视频素材" };
    }
    const tool = findDeclaredMediaTool(config, definition.capabilityKind, operation);
    if (!tool) {
        return { ...definition, available: false, disabledReason: "当前账号尚未开通这项能力，请先同步官方模型目录" };
    }
    return {
        ...definition,
        available: true,
        modelOption: tool.modelOption,
        capability: tool.capability,
        operation,
        outputCount: tool.capability.maxOutputs,
    };
}

export function buildCanvasAudioModeBundle(config: AiConfig, node: CanvasNodeData): CanvasAudioModeBundle {
    const hasMedia = nodeHasMedia(node);
    const voiceoverModel = resolveVoiceoverModelOption(config, node);
    const voiceover = AUDIO_MODE_DEFINITIONS[0]!;
    const voiceoverOption: CanvasAudioModeOption = node.type !== CanvasNodeType.Audio
        ? { ...voiceover, available: false, disabledReason: "仅音频节点可用" }
        : voiceoverModel
          ? { ...voiceover, available: true, modelOption: voiceoverModel, outputCount: 1 }
          : { ...voiceover, available: false, disabledReason: "当前账号没有可用的音频生成模型" };
    const options = [
        voiceoverOption,
        operationMode(AUDIO_MODE_DEFINITIONS[1]!, config, node, hasMedia, "stem_separation"),
        operationMode(AUDIO_MODE_DEFINITIONS[2]!, config, node, hasMedia, "video_dubbing"),
        operationMode(AUDIO_MODE_DEFINITIONS[3]!, config, node, hasMedia, "video_translation"),
    ];
    const defaultMode = node.type === CanvasNodeType.Video
        ? options.find((option) => option.id === "video_dubbing" && option.available)?.id || options.find((option) => option.available)?.id
        : options.find((option) => option.id === "voiceover" && option.available)?.id || options.find((option) => option.available)?.id;
    return { nodeId: node.id, nodeType: node.type, hasMedia, defaultMode, options };
}

export function audioModeLabel(mode: CanvasAudioModeId) {
    return AUDIO_MODE_DEFINITIONS.find((item) => item.id === mode)?.label || mode;
}

export function audioModeOption(bundle: CanvasAudioModeBundle, mode: CanvasAudioModeId) {
    return bundle.options.find((option) => option.id === mode);
}

import { modelOptionName, resolveModelChannel, type AiConfig } from "@/stores/use-config-store";

export const RUNNINGHUB_DOUBAO_AUDIO_ENDPOINTS = {
    generation: "bytedance/doubao-seed-audio-1.5/audio-generation",
    separation: "bytedance/doubao-seed-audio-1.5/audio-separation",
    voiceOver: "bytedance/doubao-seed-audio-1.5/video-voice-over",
    dubbing: "bytedance/doubao-seed-audio-1.5/video-dubbing",
} as const;

export const runningHubDubbingLanguageOptions = [
    { value: "zh", label: "中文" },
    { value: "en", label: "英语" },
    { value: "ja", label: "日语" },
    { value: "ko", label: "韩语" },
    { value: "de", label: "德语" },
    { value: "fr", label: "法语" },
    { value: "pt-BR", label: "葡萄牙语（巴西）" },
    { value: "th", label: "泰语" },
    { value: "id", label: "印尼语" },
    { value: "vi", label: "越南语" },
    { value: "ms", label: "马来语" },
    { value: "fil", label: "菲律宾语" },
    { value: "it", label: "意大利语" },
    { value: "ru", label: "俄语" },
    { value: "nl", label: "荷兰语" },
    { value: "pl", label: "波兰语" },
    { value: "tr", label: "土耳其语" },
    { value: "sv", label: "瑞典语" },
    { value: "es-ES", label: "西班牙语（西班牙）" },
    { value: "es-MX", label: "西班牙语（墨西哥）" },
    { value: "ar", label: "阿拉伯语" },
    { value: "pt-PT", label: "葡萄牙语（葡萄牙）" },
    { value: "fi", label: "芬兰语" },
    { value: "da", label: "丹麦语" },
    { value: "no", label: "挪威语" },
    { value: "cs", label: "捷克语" },
    { value: "hu", label: "匈牙利语" },
    { value: "el", label: "希腊语" },
    { value: "ro", label: "罗马尼亚语" },
    { value: "hi", label: "印地语" },
] as const;

export const runningHubDialogueEnhancementOptions = [
    { value: "off", label: "关闭" },
    { value: "low", label: "轻度" },
    { value: "medium", label: "中度" },
    { value: "high", label: "强化" },
] as const;

export function runningHubDoubaoEndpoint(config: AiConfig, model = config.model) {
    const channel = resolveModelChannel(config, model);
    return channel.modelProfiles?.find((item) => item.model === modelOptionName(model))?.providerModelKey?.replace(/^\/+/, "") || "";
}

export function isRunningHubDoubaoVideoDubbing(config: AiConfig, model = config.model) {
    return runningHubDoubaoEndpoint(config, model) === RUNNINGHUB_DOUBAO_AUDIO_ENDPOINTS.dubbing;
}

export function runningHubDoubaoProviderOptions(
    config: AiConfig,
    overrides?: { targetLanguage?: string; dialogueEnhancement?: string },
) {
    if (!isRunningHubDoubaoVideoDubbing(config)) return undefined;
    const requestedLanguage = overrides?.targetLanguage ?? config.runningHubDubbingTargetLanguage;
    const requestedEnhancement = overrides?.dialogueEnhancement ?? config.runningHubDialogueEnhancement;
    const targetLanguage = runningHubDubbingLanguageOptions.some((item) => item.value === requestedLanguage) ? requestedLanguage! : "en";
    const dialogueEnhancement = runningHubDialogueEnhancementOptions.some((item) => item.value === requestedEnhancement) ? requestedEnhancement! : "off";
    return {
        "runninghub-standard-video": {
            targetLanguage,
            dialogueEnhancement,
        },
    };
}

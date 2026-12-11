import { modelCapabilityConfigFor, videoDurationOptions } from "@/lib/model-capabilities";
import type { GenerationPromptWarning } from "@/services/api/task-billing";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";

export type CanvasPromptWarningSuggestion = {
    metadataPatch: CanvasNodeMetadata;
    summary: string;
};

export function canvasPromptWarningKey(warning: GenerationPromptWarning) {
    return `${warning.nodeId || ""}|${warning.code || ""}|${warning.message || ""}`;
}

/**
 * Only returns an action when the fix is deterministic and safe to apply to the
 * current node. Free-form prompt rewrites remain manual so a warning can never
 * silently replace creative intent.
 */
export function canvasPromptWarningSuggestion(
    warning: GenerationPromptWarning,
    node: CanvasNodeData | undefined,
    config: AiConfig,
): CanvasPromptWarningSuggestion | null {
    if (!node) return null;
    switch (warning.code) {
        case "video_duration_out_of_range":
        case "video_duration_exceeded":
        case "video_duration_below_min":
            return videoDurationSuggestion(warning.code, node, config);
        case "seed_audio_forbidden_voice_field":
            return { metadataPatch: { audioVoice: "" }, summary: "已清除 Seed Audio 不支持的音色字段" };
        case "seedream50_transparent_requires_alpha":
            return { metadataPatch: { transparentBackground: "false" }, summary: "已关闭透明背景，改为普通背景生成" };
        case "wan3_missing_no_bgm": {
            const prompt = updatePrompt(node, prompt => appendInstruction(prompt, "声音：无背景音乐（无BGM），仅保留真实环境音与拟音。"));
            return prompt ? { metadataPatch: prompt, summary: "已补充无背景音乐约束" } : null;
        }
        case "seedance20_plaque_direction_missing": {
            const prompt = updatePrompt(node, prompt => appendInstruction(prompt, "牌匾文字从左到右横排书写，字形完整，不镜像、不颠倒字序。"));
            return prompt ? { metadataPatch: prompt, summary: "已补充牌匾阅读方向" } : null;
        }
        case "seedance20_literal_breath_risk": {
            const prompt = updatePrompt(node, prompt => replaceFirst(prompt, /(?:轻呼半口气|轻叹一口气|深吸一口气|叹了口气|轻叹气)(?:后抬眼)?/, "肩线微沉，停顿半秒后抬眼"));
            return prompt ? { metadataPatch: prompt, summary: "已把呼吸动词改为纯视觉表演" } : null;
        }
        case "seedance20_mini_literal_lightning": {
            const prompt = updatePrompt(node, prompt => replaceFirst(prompt, /一道闪电|一道雷光|闪电劈|锯齿闪电/, "窗面与镜片掠过一瞬淡冷反光"));
            return prompt ? { metadataPatch: prompt, summary: "已把字面闪电改为受光面变化" } : null;
        }
        default:
            return null;
    }
}

export function canApplyCanvasPromptWarningSuggestion(
    warning: GenerationPromptWarning,
    node: CanvasNodeData | undefined,
    config: AiConfig,
) {
    return Boolean(canvasPromptWarningSuggestion(warning, node, config));
}

function videoDurationSuggestion(
    code: string,
    node: CanvasNodeData,
    config: AiConfig,
): CanvasPromptWarningSuggestion | null {
    const model = node.metadata?.model || config.videoModel || config.model;
    const profile = modelCapabilityConfigFor(config, model).video;
    if (!profile || profile.durationSupported === false) return null;
    const options = Array.from(new Set(videoDurationOptions(profile).filter((value) => Number.isFinite(value) && value > 0)));
    if (!options.length) return null;
    const current = Number(node.metadata?.seconds || config.videoSeconds);
    if (!Number.isFinite(current)) return null;
    const next = code === "video_duration_below_min"
        ? Math.min(...options)
        : code === "video_duration_exceeded"
            ? Math.max(...options)
            : options.reduce((closest, value) => Math.abs(value - current) < Math.abs(closest - current) ? value : closest, options[0]);
    if (!Number.isFinite(next) || Math.abs(next - current) < 1e-6) return null;
    return {
        metadataPatch: { seconds: String(next) },
        summary: `已将视频时长调整为 ${next} 秒`,
    };
}

function updatePrompt(node: CanvasNodeData, update: (prompt: string) => string | null): CanvasNodeMetadata | null {
    const current = String(node.metadata?.prompt || node.metadata?.composerContent || "").trim();
    if (!current) return null;
    const next = update(current)?.trim();
    if (!next || next === current) return null;
    return { prompt: next, composerContent: next };
}

function appendInstruction(prompt: string, instruction: string) {
    return prompt.includes(instruction) ? prompt : `${prompt}
${instruction}`;
}

function replaceFirst(prompt: string, pattern: RegExp, replacement: string) {
    return pattern.test(prompt) ? prompt.replace(pattern, replacement) : null;
}

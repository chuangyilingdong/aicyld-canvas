import { FileText, ImagePlus, Music2, Video } from "lucide-react";

import { isDoubaoAudioVoiceOver } from "@/lib/audio-generation";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData } from "@/types/canvas";

import type { CanvasAudioSettingKey } from "./canvas-audio-settings-popover";

export function GenerationModeIcon({ mode }: { mode: CanvasGenerationMode }) {
    if (mode === "image") return <ImagePlus className="size-3" />;
    if (mode === "video") return <Video className="size-3" />;
    if (mode === "audio") return <Music2 className="size-3" />;
    return <FileText className="size-3" />;
}

export function modeDisplayName(mode: CanvasGenerationMode) {
    if (mode === "image") return "图片";
    if (mode === "video") return "视频";
    if (mode === "audio") return "音频";
    return "文本";
}

export function defaultGenerationMode(type: CanvasNodeData["type"]): CanvasGenerationMode {
    return type === CanvasNodeType.Text || type === CanvasNodeType.Skill ? "text" : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : "image";
}

export function promptPlaceholder(mode: CanvasGenerationMode, hasImageContent: boolean, hasTextContent: boolean, model = "") {
    if (mode === "video") return "描述你想要生成的画面内容，可用 @ 引用图片、视频、音频或角色";
    if (mode === "audio" && isDoubaoAudioVoiceOver(model)) return "填写完整朗读台词（例如：完整台词：“……”），并说明目标时长与氛围";
    if (mode === "audio") return "描述你想要的音频效果，可用 @ 引用音频";
    if (mode === "image") return hasImageContent ? "输入新提示词，重新生成当前图片" : "描述要生成的图片内容";
    return hasTextContent ? "请输入你想要将本段文本修改成什么" : "请输入你想要生成的文本内容";
}

export function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    if (key === "audioVoice") return { audioVoice: value };
    if (key === "audioFormat") return { audioFormat: value };
    if (key === "audioSpeed") return { audioSpeed: value };
    if (key === "audioPitch") return { audioPitch: value };
    if (key === "audioVolume") return { audioVolume: value };
    if (key === "audioInstructions") return { audioInstructions: value };
    if (key === "audioLyrics") return { audioLyrics: value };
    return { audioDurationSeconds: value };
}

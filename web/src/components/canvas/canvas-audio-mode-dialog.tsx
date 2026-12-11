import { useMemo } from "react";
import { Button } from "antd";
import { AudioLines, Languages, Mic, Subtitles, WandSparkles } from "lucide-react";

import { AppModal } from "@/components/ui/product/app-modal/app-modal";
import { buildCanvasAudioModeBundle, type CanvasAudioModeId, type CanvasAudioModeOption } from "@/lib/audio-mode-bundle";
import { canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeData } from "@/types/canvas";

type CanvasAudioModeDialogProps = {
    node: CanvasNodeData;
    config: AiConfig;
    open: boolean;
    onClose: () => void;
    onSelectMode: (mode: CanvasAudioModeId, option: CanvasAudioModeOption) => void;
};

const MODE_ICONS = {
    voiceover: WandSparkles,
    stem_separation: AudioLines,
    video_dubbing: Mic,
    video_translation: Languages,
} as const;

export function CanvasAudioModeDialog({ node, config, open, onClose, onSelectMode }: CanvasAudioModeDialogProps) {
    const theme = canvasThemes[useActiveTheme()];
    const bundle = useMemo(() => buildCanvasAudioModeBundle(config, node), [config, node]);
    const enabledCount = bundle.options.filter((option) => option.available).length;

    return (
        <AppModal
            open={open}
            onCancel={onClose}
            title={<span className="inline-flex items-center gap-2"><Subtitles className="size-4" /><span>音频处理</span></span>}
            width={640}
            footer={<div className="flex items-center justify-end"><Button onClick={onClose}>取消</Button></div>}
        >
            <div className="space-y-4">
                <div className="space-y-1">
                    <p className="text-sm font-medium" style={{ color: theme.node.text }}>{node.title || "当前素材"}</p>
                    <p className="text-xs leading-relaxed" style={{ color: theme.node.muted }}>
                        先选择这次要完成的音频任务。系统会按当前节点素材和账号能力给出可用状态、模型和输出类型。当前可用 {enabledCount} 项。
                    </p>
                </div>

                <div className="grid gap-2" data-audio-mode-list>
                    {bundle.options.map((option) => {
                        const Icon = MODE_ICONS[option.id];
                        const unavailable = !option.available;
                        return (
                            <button
                                key={option.id}
                                type="button"
                                data-audio-mode-id={option.id}
                                aria-label={`${option.label}${unavailable ? `：${option.disabledReason}` : ""}`}
                                aria-disabled={unavailable}
                                disabled={unavailable}
                                className={`group flex w-full items-start gap-3 rounded-[var(--r-md)] border px-3 py-3 text-left transition ${unavailable ? "cursor-not-allowed opacity-45" : "cursor-pointer hover:opacity-85"}`}
                                style={{ borderColor: option.id === bundle.defaultMode ? theme.node.activeStroke : theme.node.edge, background: option.id === bundle.defaultMode ? theme.node.panel : "transparent", color: theme.node.text }}
                                onClick={() => onSelectMode(option.id, option)}
                            >
                                <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full" style={{ background: theme.toolbar.itemHover }}>
                                    <Icon className="size-4" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-center gap-2">
                                        <span className="text-sm font-semibold">{option.label}</span>
                                        {option.id === bundle.defaultMode ? <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ background: theme.node.activeStroke, color: theme.node.fill }}>推荐</span> : null}
                                        {option.outputCount ? <span className="text-[10px]" style={{ color: theme.node.muted }}>最多 {option.outputCount} 个输出</span> : null}
                                    </span>
                                    <span className="mt-1 block text-xs leading-5" style={{ color: theme.node.muted }}>{option.description}</span>
                                    <span className="mt-1 block text-[11px]" style={{ color: unavailable ? theme.accent.danger : theme.node.muted }}>
                                        {unavailable ? option.disabledReason || "当前不可用" : option.modelOption ? `使用 ${option.modelOption}` : "使用当前音频节点模型"}
                                    </span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>
        </AppModal>
    );
}

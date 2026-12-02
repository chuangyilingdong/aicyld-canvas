import { Button, Popover, Select } from "antd";
import { Captions, RefreshCw, Sparkles } from "lucide-react";

import type { CanvasTheme } from "@/lib/canvas-theme";
import type { TranscriptionModelOption } from "@/lib/timeline/transcription-model-selection";

type Props = {
    theme: CanvasTheme;
    models: TranscriptionModelOption[];
    model: string;
    onModelChange: (model: string) => void;
    loadingModels: boolean;
    onRefreshModels: () => void;
    running: boolean;
    status: string;
    targetsCount: number;
    fromSelection: boolean;
    onRun: () => void;
    onCancel: () => void;
    onOpen?: () => void;
};

export function CanvasTimelineAutoSubtitlePopover({
    theme,
    models,
    model,
    onModelChange,
    loadingModels,
    onRefreshModels,
    running,
    status,
    targetsCount,
    fromSelection,
    onRun,
    onCancel,
    onOpen,
}: Props) {
    const content = (
        <div data-canvas-no-zoom className="flex w-80 flex-col gap-3 text-xs" onPointerDown={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
                <span className="font-medium" style={{ color: theme.node.text }}>自动识别字幕</span>
                <span className="tabular-nums" style={{ color: theme.node.muted }}>
                    {targetsCount > 0 ? (fromSelection ? `已选 ${targetsCount} 段` : `全部 ${targetsCount} 段`) : "无可识别音视频"}
                </span>
            </div>
            <div className="flex items-center gap-2">
                <Select
                    aria-label="转写模型"
                    size="small"
                    className="min-w-0 flex-1"
                    value={model || undefined}
                    onChange={onModelChange}
                    disabled={running || loadingModels}
                    placeholder="请选择云端转写模型"
                    options={models}
                />
                <Button size="small" aria-label="刷新转写模型" title="刷新转写模型" loading={loadingModels} disabled={running} icon={<RefreshCw className="size-3.5" />} onClick={onRefreshModels} />
            </div>
            <p className="m-0 leading-[18px]" style={{ color: theme.node.muted }}>
                {model ? "音频会上传到云端并按所选模型计费；结果自动对齐当前片段和裁剪起点。" : "请先连接提供云端转写模型的渠道。"}
            </p>
            <div className="flex items-center gap-2">
                <Button size="small" type="primary" icon={<Sparkles className="size-3.5" />} loading={running} disabled={targetsCount === 0 || loadingModels || !model} onClick={onRun}>
                    {running ? "识别中…" : "开始识别字幕"}
                </Button>
                {running ? <Button size="small" onClick={onCancel}>取消</Button> : null}
            </div>
            {status ? <div role="status" className="text-[12px] leading-[18px]" style={{ color: theme.accent.primary }}>{status}</div> : null}
        </div>
    );

    return (
        <Popover trigger="click" placement="bottomLeft" content={content} onOpenChange={(nextOpen) => { if (nextOpen) onOpen?.(); }}>
            <Button size="small" icon={<Captions className="size-3.5" />} loading={running}>
                自动字幕
            </Button>
        </Popover>
    );
}

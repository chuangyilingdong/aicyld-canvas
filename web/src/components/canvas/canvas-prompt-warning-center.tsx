import { useState } from "react";
import { Popover } from "antd";
import { AlertTriangle, LoaderCircle, MapPin, WandSparkles, X } from "lucide-react";

import type { CanvasPromptWarningRecord } from "@/stores/canvas/use-canvas-page-ui-store";

export function CanvasPromptWarningCenter({
    warnings,
    canApply,
    onLocate,
    onApply,
    onDismiss,
    onClear,
}: {
    warnings: CanvasPromptWarningRecord[];
    canApply: (warning: CanvasPromptWarningRecord) => boolean;
    onLocate: (warning: CanvasPromptWarningRecord) => void;
    onApply: (warning: CanvasPromptWarningRecord) => boolean | Promise<boolean>;
    onDismiss: (key: string) => void;
    onClear: () => void;
}) {
    const [open, setOpen] = useState(false);
    const [busyKey, setBusyKey] = useState("");
    if (!warnings.length) return null;

    const apply = async (warning: CanvasPromptWarningRecord) => {
        if (busyKey) return;
        setBusyKey(warning.key);
        try {
            await onApply(warning);
        } finally {
            setBusyKey("");
        }
    };

    const content = (
        <div data-canvas-no-zoom role="dialog" aria-label="提交前提醒" className="w-[min(360px,calc(100vw-32px))] text-sm">
            <div className="flex items-center justify-between gap-3 border-b border-border/60 pb-2">
                <div>
                    <div className="font-medium text-foreground">提交前提醒</div>
                    <div className="mt-0.5 text-xs text-foreground/50">仅作建议，不阻止继续生成</div>
                </div>
                <button type="button" className="text-xs text-foreground/45 hover:text-foreground/75" onClick={onClear}>清除全部</button>
            </div>
            <ul className="m-0 max-h-[min(56vh,480px)] list-none space-y-2 overflow-auto p-0 pt-2">
                {warnings.map((warning) => (
                    <li key={warning.key} data-severity={warning.severity || "medium"} className="rounded-lg border border-amber-200/70 bg-amber-50/65 px-3 py-2.5 text-amber-950 dark:border-amber-300/20 dark:bg-amber-400/10 dark:text-amber-100">
                        <div className="flex items-start gap-2">
                            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                                <div className="leading-5">{warning.message}</div>
                                {warning.fixHint ? <div className="mt-0.5 text-xs leading-5 opacity-70">建议：{warning.fixHint}</div> : null}
                                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                                    {warning.nodeId ? (
                                        <button type="button" className="inline-flex items-center gap-1 text-xs font-medium opacity-80 hover:opacity-100" onClick={() => onLocate(warning)}>
                                            <MapPin className="size-3" aria-hidden="true" />定位节点
                                        </button>
                                    ) : null}
                                    {canApply(warning) ? (
                                        <button type="button" disabled={Boolean(busyKey)} className="inline-flex items-center gap-1 text-xs font-medium opacity-80 hover:opacity-100 disabled:opacity-45" onClick={() => void apply(warning)}>
                                            {busyKey === warning.key ? <LoaderCircle className="size-3 animate-spin" aria-hidden="true" /> : <WandSparkles className="size-3" aria-hidden="true" />}应用建议
                                        </button>
                                    ) : null}
                                    <button type="button" className="ml-auto inline-flex items-center gap-1 text-xs opacity-55 hover:opacity-90" onClick={() => onDismiss(warning.key)} aria-label="忽略这条提醒">
                                        <X className="size-3" aria-hidden="true" />忽略
                                    </button>
                                </div>
                            </div>
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );

    return (
        <div data-canvas-no-zoom className="absolute right-3 top-14 z-[var(--z-popover)] sm:right-4" onPointerDown={(event) => event.stopPropagation()}>
            <Popover content={content} trigger="click" placement="bottomRight" open={open} onOpenChange={setOpen}>
                <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-label={`提交前提醒 ${warnings.length} 条`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-background/92 px-2.5 py-1.5 text-xs font-medium text-amber-700 shadow-lg backdrop-blur-xl transition-colors hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-400/10"
                >
                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                    <span>提交前提醒</span>
                    <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 tabular-nums">{warnings.length}</span>
                </button>
            </Popover>
        </div>
    );
}

import { App } from "antd";
import type { ReactNode } from "react";

import type { CreateTaskInput } from "@/services/api/task-center";
import { quoteGenerationTask, type GenerationBillingQuote, type GenerationPromptWarning } from "@/services/api/task-billing";

export type CanvasPromptWarningActionAvailability = {
    locate?: boolean;
    apply?: boolean;
};

type CanvasBillingConfirmationOptions = {
    title?: string;
    description?: ReactNode;
    okText?: string;
    signal?: AbortSignal;
    warningActionAvailability?: (warning: GenerationPromptWarning) => CanvasPromptWarningActionAvailability;
    onLocateWarning?: (warning: GenerationPromptWarning) => void | Promise<void>;
    onApplyWarning?: (warning: GenerationPromptWarning) => void | boolean | Promise<void | boolean>;
};

type CanvasGenerationBillingOptions = CanvasBillingConfirmationOptions & { taskCount?: number };

export async function confirmCanvasGenerationTaskQuote(
    modal: ReturnType<typeof App.useApp>["modal"],
    request: CreateTaskInput,
    options: CanvasGenerationBillingOptions = {},
): Promise<boolean> {
    const { taskCount: rawTaskCount, ...confirmationOptions } = options;
    const taskCount = typeof rawTaskCount === "number" && Number.isFinite(rawTaskCount) ? Math.max(1, Math.floor(rawTaskCount)) : 1;
    const quote = await quoteGenerationTask(request);
    const aggregate = taskCount > 1
        ? {
              ...quote,
              points: quote.points * taskCount,
              breakdown: {
                  ...quote.breakdown,
                  taskCount,
                  aggregate: `${String(quote.breakdown?.billingMode || "fixed")}_x_tasks`,
              },
          }
        : quote;
    return confirmCanvasBillingQuote(modal, aggregate, confirmationOptions);
}

export function aggregateCanvasBillingQuotes(quotes: GenerationBillingQuote[]): GenerationBillingQuote {
    const billable = quotes.filter((quote) => quote.enabled && quote.points > 0);
    const balances = quotes.flatMap((quote) => typeof quote.balance === "number" ? [quote.balance] : []);
    const balance = balances.length ? Math.min(...balances) : undefined;
    const promptWarnings = mergeCanvasPromptWarnings(quotes.flatMap((quote) => quote.promptWarnings || []));
    if (!billable.length) {
        return {
            enabled: false,
            points: 0,
            modelKey: "assistant-batch",
            displayName: "助手整批方案",
            ...(balance !== undefined ? { balance } : {}),
            estimatedCostCny: 0,
            breakdown: { aggregate: "assistant_batch", taskCount: quotes.length, billableTaskCount: 0 },
            ...(promptWarnings.length ? { promptWarnings } : {}),
        };
    }
    return {
        enabled: true,
        points: billable.reduce((total, quote) => total + quote.points, 0),
        modelKey: "assistant-batch",
        displayName: `助手整批方案（${billable.length} 项）`,
        ...(balance !== undefined ? { balance } : {}),
        estimatedCostCny: billable.reduce((total, quote) => total + (quote.estimatedCostCny || 0), 0),
        breakdown: {
            aggregate: "assistant_batch",
            taskCount: quotes.length,
            billableTaskCount: billable.length,
            quotes: billable.map((quote) => ({ modelKey: quote.modelKey, displayName: quote.displayName, points: quote.points, breakdown: quote.breakdown })),
        },
        ...(promptWarnings.length ? { promptWarnings } : {}),
    };
}

function mergeCanvasPromptWarnings(warnings: GenerationPromptWarning[]): GenerationPromptWarning[] {
    const seen = new Set<string>();
    return warnings.filter((warning) => {
        const key = `${warning.nodeId || ""}|${warning.code || ""}|${warning.message || ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export function confirmCanvasBillingQuotes(
    modal: ReturnType<typeof App.useApp>["modal"],
    quotes: GenerationBillingQuote[],
    options: CanvasBillingConfirmationOptions = {},
) {
    return confirmCanvasBillingQuote(modal, aggregateCanvasBillingQuotes(quotes), options);
}

export function confirmCanvasBillingQuote(
    modal: ReturnType<typeof App.useApp>["modal"],
    quote: GenerationBillingQuote,
    options: CanvasBillingConfirmationOptions = {},
): Promise<boolean> {
    const billable = quote.enabled && quote.points > 0;
    const promptWarnings = mergeCanvasPromptWarnings(quote.promptWarnings || []);
    if (!billable && !promptWarnings.length) return Promise.resolve(true);
    if (options.signal?.aborted) return Promise.resolve(false);

    const balance = typeof quote.balance === "number" ? quote.balance : undefined;
    const insufficient = billable && balance !== undefined && balance < quote.points;
    const shortfall = insufficient ? quote.points - (balance || 0) : 0;
    const title = insufficient
        ? "积分不足"
        : options.title || (billable ? "确认生成并扣除积分" : "提交前提示");
    const okText = insufficient
        ? "积分不足"
        : options.okText || (billable ? "确认生成" : "仍然生成");

    return new Promise((resolve) => {
        let dialog: ReturnType<typeof modal.confirm>;
        const runWarningAction = async (kind: "locate" | "apply", warning: GenerationPromptWarning) => {
            const action = kind === "locate" ? options.onLocateWarning : options.onApplyWarning;
            if (!action) return;
            try {
                await action(warning);
            } catch {
                // The caller owns user-facing error feedback for its action.
            } finally {
                dialog?.destroy();
            }
        };
        dialog = modal.confirm({
            title,
            width: 460,
            centered: true,
            okText,
            cancelText: insufficient ? "知道了" : "取消",
            okButtonProps: { disabled: insufficient },
            content: (
                <div className="space-y-3 py-1 text-foreground">
                    {billable ? (
                        <>
                            <div className="flex items-end justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-300/25 dark:bg-amber-400/10">
                                <span className="text-sm text-amber-800 dark:text-amber-200">本次预计消耗</span>
                                <span className="text-2xl font-semibold tabular-nums text-amber-950 dark:text-amber-100">
                                    {quote.points}
                                    <span className="ml-1 text-sm font-normal">积分</span>
                                </span>
                            </div>
                            <div className="grid grid-cols-[72px_1fr] gap-y-2 text-sm">
                                <span className="text-foreground/50">模型</span>
                                <span className="text-right font-medium text-foreground/80">{quote.displayName || quote.modelKey || "当前模型"}</span>
                                <span className="text-foreground/50">当前余额</span>
                                <span className="text-right tabular-nums text-foreground/80">{balance ?? "—"} 积分</span>
                            </div>
                        </>
                    ) : null}
                    {options.description ? <div className="rounded-lg border border-border bg-muted/35 px-3 py-2 text-sm leading-6 text-foreground/70">{options.description}</div> : null}
                    {promptWarnings.length ? (
                        <div
                            role="alert"
                            aria-label="提交前提示"
                            className="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-sm text-amber-950 dark:border-amber-300/25 dark:bg-amber-400/10 dark:text-amber-100"
                        >
                            <div className="mb-1.5 font-medium">提交前提示（建议修正，不阻止继续生成）</div>
                            <ul className="m-0 space-y-1.5 pl-4">
                                {promptWarnings.map((warning, index) => {
                                    const availability = options.warningActionAvailability?.(warning);
                                    const canLocate = Boolean(warning.nodeId && options.onLocateWarning && (availability?.locate ?? true));
                                    const canApply = Boolean(options.onApplyWarning && (availability?.apply ?? true));
                                    return (
                                        <li key={`${warning.nodeId || "quote"}-${warning.code}-${index}`} className="leading-5">
                                            <span>{warning.message}</span>
                                            {warning.fixHint ? <span className="mt-0.5 block text-xs opacity-75">建议：{warning.fixHint}</span> : null}
                                            {canLocate || canApply ? (
                                                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                                                    {canLocate ? <button type="button" data-warning-action="locate" className="text-xs font-medium underline-offset-2 opacity-75 hover:underline hover:opacity-100" onClick={() => void runWarningAction("locate", warning)}>定位节点</button> : null}
                                                    {canApply ? <button type="button" data-warning-action="apply" className="text-xs font-medium underline-offset-2 opacity-75 hover:underline hover:opacity-100" onClick={() => void runWarningAction("apply", warning)}>应用建议</button> : null}
                                                </div>
                                            ) : null}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ) : null}
                    {insufficient ? (
                        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-300/20 dark:bg-rose-400/10 dark:text-rose-200">
                            还差 {shortfall} 积分，请先充值后再生成。
                        </div>
                    ) : null}
                    {billable ? (
                        <p className="m-0 text-xs leading-5 text-foreground/50">
                            提交后先预扣积分；失败或取消会按原积分批次退回，成功后完成结算。
                        </p>
                    ) : null}
                </div>
            ),
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
            afterClose: () => {
                options.signal?.removeEventListener("abort", cancel);
                resolve(false);
            },
        });
        const cancel = () => {
            dialog.destroy();
            resolve(false);
        };
        options.signal?.addEventListener("abort", cancel, { once: true });
    });
}

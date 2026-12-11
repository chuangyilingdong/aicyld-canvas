import { App, Button } from "antd";
import { useState } from "react";
import copy from "copy-to-clipboard";
import { Crosshair, Undo2 } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { ASSISTANT_PROPOSAL_INVALIDATED_TEXT, ASSISTANT_PROPOSAL_UNDONE_TEXT, agentAssistantFailureText, type AgentToolCall, type AssistantGenerationProposal, type AssistantScriptProposal, type AssistantTurn } from "@/services/api/agent-assistant";
import { ASSISTANT_UNDONE_INCOMPLETE_TEXT, assistantChangeSummary, assistantSkillLabel, assistantChangedNodeIds, assistantOrderTargetLines, assistantProductionProposalParts, assistantProposalText, assistantProposalProgress, assistantScriptProposalLines, assistantScriptResultStatusText, assistantTurnCanContinue, assistantUnresolvedFailures, assistantUndoFailureText, assistantVisibleReply, formatAssistantMentionText } from "./canvas-assistant-copy";
import type { CanvasNodeData } from "@/types/canvas";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import type { Asset } from "@/stores/use-asset-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { dismissedProposalKey, type AssistantTurnStatus } from "./use-canvas-assistant";
import { modelOptionName, resolveModelChannel, useEffectiveConfig } from "@/stores/use-config-store";
import { portraitPriceLines, seedancePortraitModel } from "@/lib/seedance-portrait";
import { portraitGenerationError } from "@/lib/model-selection";
import { CanvasAssistantAttachments } from "./canvas-assistant-attachments";
import { CanvasAssistantOutputs } from "./canvas-assistant-outputs";
import { CanvasAssistantMediaFacts } from "./canvas-assistant-media-facts";
import { AssistantReasoning } from "@/components/ai/message-reasoning";
import { formatAssistantDiagnostics } from "@/services/diagnostics/assistant-diagnostics";
import { resolveProposalLowResSampleAction, resolveProposalReproposeAction, type ProposalLowResSampleAction, type ProposalReproposeAction } from "./canvas-assistant-director-actions";
import { resolveTurnComparisonGroup, type AssistantCompareCandidate } from "./canvas-assistant-version-compare";
import { CanvasAssistantVersionCompareCard } from "./canvas-assistant-version-compare-card";

type Props = {
    canvasId?: string;
    sessionId?: string | null;
    turn: AssistantTurn;
    status?: AssistantTurnStatus;
    handledProposals: Set<string>;
    proposalFeedback?: Record<string, string>;
    /** Proposals whose 生成 click is still being checked or submitted. */
    runningProposalIds?: ReadonlySet<string>;
    generationDisabled?: boolean;
    onLocate: (nodeIds: string[]) => void;
    onUndo: (turnId: string) => void;
    onRunProposal: (proposal: AssistantGenerationProposal, turnId: string) => void;
    onReproposeProposal?: (action: ProposalReproposeAction) => void;
    onRequestLowResSample?: (action: ProposalLowResSampleAction) => void;
    onRunScriptProposal?: (proposal: AssistantScriptProposal, turnId: string, alwaysAllowSession: boolean) => void;
    runningScriptProposalIds?: ReadonlySet<string>;
    scriptProposalFeedback?: Record<string, string>;
    onDismissProposal: (proposalId: string) => void;
    onContinue?: () => void;
    onRepropose?: () => void;
    nodes?: CanvasNodeData[];
    references?: CanvasResourceReference[];
    onCheckResults?: (nodeIds: string[]) => void;
    onPickVersionCandidate?: (candidate: AssistantCompareCandidate, action: "upscale" | "proceed") => void;
    /** 思考区域是否展开；展开状态由调用方按回合持有，这里只负责显示。 */
    reasoningOpen?: boolean;
    onReasoningOpenChange?: (open: boolean) => void;
};

const replyMarkdownComponents: Components = {
    table: ({ children }) => <div className="canvas-assistant-table-scroll" role="region" aria-label="回复表格" tabIndex={0}>
        <table>{children}</table>
    </div>,
};

/** 助手回复用 Markdown 渲染，只走 react-markdown 的安全默认值，不放开原始 HTML。 */
export function CanvasAssistantReply({ text }: { text: string }) {
    const visible = assistantVisibleReply(text);
    if (!visible) return null;
    return (
        <div className="canvas-assistant-reply">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={replyMarkdownComponents}>{visible}</ReactMarkdown>
        </div>
    );
}

export function CanvasAssistantUserMessage({ text, selectedCount, continuationId, nodes, references, assets }: { text: string; selectedCount: number; continuationId?: string | null; nodes?: readonly CanvasNodeData[]; references?: readonly CanvasResourceReference[]; assets?: readonly Asset[] }) {
    const storeAssets = useAssetStore((state) => state.assets);
    const resolvedAssets = assets ?? (storeAssets.length ? storeAssets : useAssetStore.getState().assets);
    if (!text && !selectedCount) return null;
    const automatic = Boolean(continuationId);
    const visibleText = automatic ? "生成已结束，继续检查结果和制作。" : formatAssistantMentionText(text, { nodes, references, assets: resolvedAssets });
    return (
        <div className="canvas-assistant-user">
            {automatic ? <span className="canvas-assistant-chip">自动继续</span> : null}
            <span style={{ whiteSpace: "pre-wrap" }}>{visibleText}</span>
            {selectedCount > 0 ? <span className="canvas-assistant-meta">{automatic ? `关联了本次生成的 ${selectedCount} 个节点` : `带上了已选的 ${selectedCount} 个节点`}</span> : null}
        </div>
    );
}

export function CanvasAssistantTurnView({ turn, canvasId, sessionId, status, handledProposals, proposalFeedback, runningProposalIds, generationDisabled, onLocate, onUndo, onRunProposal, onReproposeProposal, onRequestLowResSample, onRunScriptProposal, runningScriptProposalIds, scriptProposalFeedback, onDismissProposal, onContinue, onRepropose, nodes, references, onCheckResults, onPickVersionCandidate, reasoningOpen, onReasoningOpenChange }: Props) {
    const { message } = App.useApp();
    const [pickedCandidateId, setPickedCandidateId] = useState<string | null>(null);
    const config = useEffectiveConfig();
    const summary = assistantChangeSummary(turn.change);
    const comparisonGroup = nodes?.length ? resolveTurnComparisonGroup(turn, nodes) : null;
    const changedNodeIds = assistantChangedNodeIds(turn.change);
    const changedCanvasCount = new Set(turn.change?.canvasChanges?.map(item => item.canvasId) || []).size;
    const failedActions = assistantUnresolvedFailures(turn.toolCalls, { nodes, attachments: turn.attachments });
    const undone = Boolean(status?.undone);
    const canContinue = Boolean(turn.error && assistantTurnCanContinue(turn.errorReason));
    // 停下前已经改了画布：保留改动，可在输入框确认后接着做；不自动重发。
    const stoppedWithChanges = Boolean(turn.cancelled && !turn.error && summary && !undone);
    const copyDiagnostics = async () => {
        try {
            const text = formatAssistantDiagnostics(turn, { canvasId, assistantSessionId: sessionId || undefined });
            if (await copy(text)) message.success("排查信息已复制"); else message.error("复制失败，请导出诊断包");
        } catch { message.error("复制失败，请导出诊断包"); }
    };

    return (
        <div className="canvas-assistant-turn">
            <CanvasAssistantUserMessage text={turn.userText} selectedCount={turn.selectedNodeIds?.length ?? 0} continuationId={turn.continuationId} nodes={nodes} references={references} />
            <CanvasAssistantAttachments attachments={turn.attachments || []} />
            {(turn.skills || []).map(skill => <span className="canvas-assistant-chip" key={skill.skillId}>{assistantSkillLabel(skill)}</span>)}
            {/* 思考过程默认折叠，与下面的正文分开；工具活动和改动卡片仍在正文之后。 */}
            <AssistantReasoning segments={turn.reasoning || []} open={Boolean(reasoningOpen)} onOpenChange={(open) => onReasoningOpenChange?.(open)} />
            {turn.reply ? <CanvasAssistantReply text={turn.reply} /> : null}
            {turn.supplementInputs?.length ? turn.supplementInputs.map((input, index) => <div key={`supplement:${index}`} className="canvas-assistant-supplement">
                <CanvasAssistantUserMessage text={input.message} selectedCount={0} nodes={nodes} references={references} /><CanvasAssistantAttachments attachments={input.attachments || []} />
                {(input.skills || []).map(skill => <span className="canvas-assistant-chip" key={skill.skillId}>{assistantSkillLabel(skill)}</span>)}
            </div>) : (turn.supplements || []).map((text, index) => <div key={`supplement:${index}`} className="canvas-assistant-supplement"><CanvasAssistantUserMessage text={text} selectedCount={0} nodes={nodes} references={references} /></div>)}
            <CanvasAssistantMediaFacts calls={turn.toolCalls || []} nodes={nodes} />
            {turn.outputs?.length ? <CanvasAssistantOutputs outputs={turn.outputs} /> : null}
            {comparisonGroup && !undone ? (
                <CanvasAssistantVersionCompareCard
                    group={comparisonGroup}
                    disabled={generationDisabled}
                    selectedCandidateId={pickedCandidateId}
                    onLocate={onLocate}
                    onPickCandidate={onPickVersionCandidate ? (candidate, action) => {
                        setPickedCandidateId(candidate.node.id);
                        onPickVersionCandidate(candidate, action);
                    } : undefined}
                />
            ) : null}
            {turn.cancelled && stoppedWithChanges ? (
                <div className="canvas-assistant-incomplete" role="status">
                    <strong>这一条已经停下了</strong>
                    <span>停下前的改动保留在画布上。</span>
                    {onContinue ? <>
                        <Button size="small" onClick={onContinue}>继续处理</Button>
                        <span className="canvas-assistant-meta">在输入框里确认或补充要求后发送。</span>
                    </> : null}
                </div>
            ) : turn.cancelled ? <p className="canvas-assistant-meta">这一条已经停下了。</p> : null}
            {turn.error ? (
                <div className={canContinue ? "canvas-assistant-incomplete" : "canvas-assistant-feedback"} role="status">
                    <strong>{canContinue ? "尚未完成" : "这一步没有完成"}</strong>
                    <span className={canContinue ? undefined : "canvas-assistant-failed"}>{undone ? ASSISTANT_UNDONE_INCOMPLETE_TEXT : agentAssistantFailureText(turn.errorReason ?? undefined, "这一轮没有全部完成，请核对已经落地的改动。")}</span>
                    {canContinue && onContinue && !undone ? <>
                        <Button size="small" onClick={onContinue}>继续处理</Button>
                        <span className="canvas-assistant-meta">在输入框里确认或补充要求后发送。</span>
                    </> : null}
                </div>
            ) : null}
            {turn.error || turn.cancelled ? <Button size="small" onClick={() => void copyDiagnostics()}>复制排查信息</Button> : null}

            {failedActions.length > 0 ? (
                <div className="canvas-assistant-feedback" role="status">
                    {failedActions.map((text) => (
                        <span key={text} className="canvas-assistant-failed">
                            {text}
                        </span>
                    ))}
                </div>
            ) : null}

            {summary ? (
                <div className="canvas-assistant-change">
                    <strong>{summary}</strong>
                    {undone ? (
                        <span className="canvas-assistant-meta">{changedCanvasCount > 1 ? "已撤销这一轮全部画布改动" : "已撤销"}</span>
                    ) : (
                        <>
                            {changedCanvasCount > 1 ? <span className="canvas-assistant-meta">撤销会恢复这 {changedCanvasCount} 个画布本轮的全部改动。</span> : null}
                            <div className="canvas-assistant-card-actions">
                                {changedNodeIds.length > 0 ? (
                                    <Button type="text" size="small" icon={<Crosshair className="size-3.5" />} onClick={() => onLocate(changedNodeIds)}>
                                        在画布上查看
                                    </Button>
                                ) : null}
                                <Button type="text" size="small" icon={<Undo2 className="size-3.5" />} loading={status?.undoing} onClick={() => onUndo(turn.turnId)}>
                                    撤销这一轮
                                </Button>
                            </div>
                            {status?.undoFailure ? <span className="canvas-assistant-meta">{changedCanvasCount > 1 && status.undoFailure === "canvas_changed" ? "其中一个画布后来又改过，这一轮未撤销。" : assistantUndoFailureText(status.undoFailure)}</span> : null}
                        </>
                    )}
                </div>
            ) : null}

            {(turn.proposals || []).map((proposal) => {
                const prefix = `proposal:${proposal.proposalId}:`;
                const admittedOnCanvas = Boolean(nodes?.some((node) => (node.metadata?.taskClientOperationId || "").startsWith(prefix)));
                const started = handledProposals.has(proposal.proposalId) || admittedOnCanvas;
                const skipped = handledProposals.has(dismissedProposalKey(proposal.proposalId));
                const selectedModel = proposal.modelKey || proposal.model;
                const videoModels = proposal.production
                    ? proposal.production.targets.filter((target) => target.kind === "video").map((target) => target.modelKey)
                    : [selectedModel];
                const profile = proposal.kind === "video" ? resolveModelChannel(config, selectedModel).modelProfiles?.find((item) => item.model === modelOptionName(selectedModel)) : undefined;
                const priceError = videoModels.filter((model) => seedancePortraitModel(model)).map((model) => portraitGenerationError(config, model)).find(Boolean) || "";
                const running = Boolean(runningProposalIds?.has(proposal.proposalId));
                const progress = started && nodes ? assistantProposalProgress(proposal, nodes) : null;
                const awaitingConfirmation = !started && !skipped && !undone && !turn.proposalsInvalidated;
                const productionParts = assistantProductionProposalParts(proposal, awaitingConfirmation, config);
                const orderTargetLines = assistantOrderTargetLines(proposal);
                const legacyProposalNote = !assistantVisibleReply(turn.reply || "") && proposal.note?.trim() ? proposal.note.trim() : "";
                const proposalFeedbackText = proposalFeedback?.[proposal.proposalId] || "";
                const needsReproposal = /(?:请让助手重新提出(?:生成)?方案|按当前结果继续)/.test(proposalFeedbackText);
                const progressPhase = started ? (progress?.phase ?? "pending") : null;
                const statusTone = progressPhase === "failed"
                    ? "error"
                    : progressPhase === "partial_failed" || progressPhase === "unverified"
                        ? "pending"
                        : progressPhase === "done"
                            ? "done"
                            : started
                                ? "active"
                                : awaitingConfirmation
                                    ? "pending"
                                    : "inactive";
                const statusHeading = progressPhase === "failed"
                    ? (proposal.regenerate ? "原地重做失败" : "生成失败")
                    : progressPhase === "partial_failed"
                        ? "部分失败"
                        : progressPhase === "unverified"
                            ? (proposal.regenerate ? "原地重做待确认" : "待确认")
                            : progressPhase === "done"
                                ? (proposal.regenerate ? "原地重做完成" : "已完成")
                                : started
                                    ? (proposal.regenerate ? "原地重做中" : "生成进行中")
                                    : awaitingConfirmation
                                        ? (proposal.regenerate ? "待确认 · 原地重做" : String(proposal.kind) === "mixed" ? "待确认 · 多模型方案" : "待确认 · 生成方案")
                                        : undone
                                            ? "已撤销"
                                            : skipped
                                                ? "已跳过"
                                                : "已失效";
                const lowResSampleAction = awaitingConfirmation && onRequestLowResSample
                    ? resolveProposalLowResSampleAction(proposal, config, nodes)
                    : null;
                const reproposeAction = awaitingConfirmation && !running && onReproposeProposal
                    ? resolveProposalReproposeAction(proposal, proposalFeedbackText, nodes)
                    : null;
                const demoteConfirmButton = Boolean(reproposeAction);
                return (
                    <div key={proposal.proposalId} className="canvas-assistant-card">
                        <div className="canvas-assistant-proposal-head">
                            <span className="canvas-assistant-proposal-status-row">
                                <span className="canvas-assistant-status-dot" data-tone={statusTone} aria-hidden="true" />
                                <span>{statusHeading}</span>
                            </span>
                        </div>
                        {legacyProposalNote ? <span className="canvas-assistant-proposal-note" style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{legacyProposalNote}</span> : null}
                        {productionParts ? (
                            <>
                                <span style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{productionParts.header}</span>
                                {productionParts.targetLines.length > 0 ? (
                                    <details className="canvas-assistant-proposal-details">
                                        <summary>查看 {productionParts.targetLines.length} 项镜头与提示词明细</summary>
                                        <div className="canvas-assistant-proposal-targets">
                                            {productionParts.targetLines.map((line, index) => (
                                                <div key={proposal.production?.targets[index]?.nodeId || index} className="canvas-assistant-proposal-target">
                                                    {line}
                                                </div>
                                            ))}
                                        </div>
                                    </details>
                                ) : null}
                                {productionParts.footer ? <span className="canvas-assistant-meta" style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{productionParts.footer}</span> : null}
                            </>
                        ) : (
                            <>
                                <span style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{assistantProposalText(proposal, portraitPriceLines(profile?.videoPricing), awaitingConfirmation, config)}</span>
                                {orderTargetLines.length > 0 ? (
                                    <details className="canvas-assistant-proposal-details">
                                        <summary>查看 {orderTargetLines.length} 项生成单明细</summary>
                                        <div className="canvas-assistant-proposal-targets">
                                            {orderTargetLines.map((line, index) => (
                                                <div key={proposal.targets?.[index]?.nodeId || index} className="canvas-assistant-proposal-target">
                                                    {line}
                                                </div>
                                            ))}
                                        </div>
                                    </details>
                                ) : null}
                            </>
                        )}
                        {priceError && awaitingConfirmation ? <span className="canvas-assistant-meta" role="status">{priceError}</span> : null}
                        {!skipped && !running && ((!undone && !turn.proposalsInvalidated) || started) && proposalFeedback?.[proposal.proposalId] ? <span className="canvas-assistant-meta" role="status" style={{ overflowWrap: "anywhere" }}>{proposalFeedback[proposal.proposalId]}</span> : null}
                        {started ? (
                            <>
                                <span className="canvas-assistant-meta" role="status">{progress?.text || "已开始生成"}</span>
                                {progress && onCheckResults && !undone && !proposal.production ? <div className="canvas-assistant-card-actions">
                                    <Button size="small" disabled={running || !progress.ready} onClick={() => onCheckResults(progress.nodeIds)}>检查结果</Button>
                                    <span className="canvas-assistant-meta">填入检查要求后，由你发送。</span>
                                </div> : null}
                            </>
                        ) : undone ? (
                            <span className="canvas-assistant-meta">{ASSISTANT_PROPOSAL_UNDONE_TEXT}</span>
                        ) : skipped ? (
                            <span className="canvas-assistant-meta">这次没有生成</span>
                        ) : turn.proposalsInvalidated ? (
                            <span className="canvas-assistant-meta" role="status">{ASSISTANT_PROPOSAL_INVALIDATED_TEXT}</span>
                        ) : (
                            <div className="canvas-assistant-card-actions">
                                {reproposeAction ? (
                                    <Button size="small" type="primary" autoInsertSpace={false} disabled={generationDisabled || running} onClick={() => onReproposeProposal?.(reproposeAction)}>
                                        {reproposeAction.label}
                                    </Button>
                                ) : needsReproposal ? (
                                    <Button size="small" type="primary" autoInsertSpace={false} disabled={!onRepropose || generationDisabled || running} onClick={onRepropose}>
                                        按当前结果继续
                                    </Button>
                                ) : (
                                    <Button size="small" type={demoteConfirmButton ? "default" : "primary"} autoInsertSpace={false} loading={running} disabled={generationDisabled || Boolean(priceError)} onClick={() => onRunProposal(proposal, turn.turnId)}>
                                        {proposal.production ? "确认并制作整片" : "生成"}
                                    </Button>
                                )}
                                {lowResSampleAction && onRequestLowResSample ? (
                                    <Button size="small" autoInsertSpace={false} disabled={generationDisabled || running} onClick={() => onRequestLowResSample(lowResSampleAction)}>
                                        {lowResSampleAction.label}
                                    </Button>
                                ) : null}
                                <Button size="small" disabled={running} onClick={() => onDismissProposal(proposal.proposalId)}>
                                    先不用
                                </Button>
                            </div>
                        )}
                    </div>
                );
            })}

            {(turn.scriptProposals || []).map((proposal) => {
                const running = Boolean(runningScriptProposalIds?.has(proposal.proposalId)) || proposal.status === "running";
                const finished = proposal.status === "completed" || proposal.status === "failed" || proposal.status === "cancelled" || Boolean(proposal.result);
                const skipped = handledProposals.has(dismissedProposalKey(proposal.proposalId)) || proposal.status === "skipped";
                const awaitingConfirmation = !finished && !running && !skipped && !undone && !turn.proposalsInvalidated;
                const lines = assistantScriptProposalLines(proposal, awaitingConfirmation);
                const feedback = scriptProposalFeedback?.[proposal.proposalId] || proposalFeedback?.[proposal.proposalId];
                const hasOutput = Boolean(proposal.result && (proposal.result.stdout || proposal.result.stderr));
                return (
                    <div key={proposal.proposalId} className="canvas-assistant-card">
                        <div className="canvas-assistant-proposal-lines">
                            {lines.map((line, index) => (
                                <div key={index} className={line.length > 80 ? "canvas-assistant-pretty-line" : undefined}>{line}</div>
                            ))}
                        </div>
                        {feedback ? <span className="canvas-assistant-meta" role="status" style={{ overflowWrap: "anywhere" }}>{feedback}</span> : null}
                        {finished ? (
                            <>
                                <span className="canvas-assistant-meta" role="status">{assistantScriptResultStatusText(proposal)}</span>
                                {hasOutput ? (
                                    <details className="canvas-assistant-proposal-details">
                                        <summary>查看脚本输出</summary>
                                        <div className="canvas-assistant-proposal-targets">
                                            {proposal.result?.stdout ? (
                                                <div className="canvas-assistant-proposal-target">
                                                    <div className="canvas-assistant-meta">标准输出：</div>
                                                    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{proposal.result.stdout}</pre>
                                                </div>
                                            ) : null}
                                            {proposal.result?.stderr ? (
                                                <div className="canvas-assistant-proposal-target">
                                                    <div className="canvas-assistant-meta">错误输出：</div>
                                                    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{proposal.result.stderr}</pre>
                                                </div>
                                            ) : null}
                                        </div>
                                    </details>
                                ) : null}
                            </>
                        ) : running ? (
                            <span className="canvas-assistant-meta" role="status">正在运行脚本…</span>
                        ) : undone ? (
                            <span className="canvas-assistant-meta">这一轮已撤销，不会运行脚本。</span>
                        ) : skipped ? (
                            <span className="canvas-assistant-meta">这次没有运行脚本</span>
                        ) : turn.proposalsInvalidated ? (
                            <span className="canvas-assistant-meta" role="status">已失效，请让助手重新提出脚本运行请求。</span>
                        ) : (
                            <div className="canvas-assistant-card-actions">
                                <Button size="small" type="primary" autoInsertSpace={false} loading={running} disabled={generationDisabled} onClick={() => onRunScriptProposal?.(proposal, turn.turnId, false)}>
                                    运行脚本
                                </Button>
                                <Button size="small" disabled={generationDisabled || running} onClick={() => onRunScriptProposal?.(proposal, turn.turnId, true)}>
                                    本对话始终允许
                                </Button>
                                <Button size="small" disabled={running} onClick={() => onDismissProposal(proposal.proposalId)}>
                                    先不用
                                </Button>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

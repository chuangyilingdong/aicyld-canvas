import { App, Button, InputNumber, Modal, Popover, Select } from "antd";
import { Tooltip } from "@/components/ui/base/tooltip";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AlertTriangle, ArrowLeftRight, ArrowUp, Boxes, Camera, ChevronDown, FileText, ImagePlus, Link2, LoaderCircle, Maximize2, Music2, SlidersHorizontal, Video, WandSparkles, X, Zap, Volume2, VolumeX } from "lucide-react";

import { ModelPicker } from "@/components/model-picker";
import { isDoubaoAudioVoiceOver } from "@/lib/audio-generation";
import { modelCapabilityConfigFor, videoReferencesForOperation } from "@/lib/model-capabilities";
import { modelOptionName, resolveModelChannel, selectableModelsByCapability, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { buildGenerationConfig as buildNodeConfig, buildCanvasGenerationRequirements } from "@/lib/canvas/canvas-generation-config";
import { PROMPT_EDITOR_VIEWPORT_MARGIN } from "@/lib/canvas/canvas-prompt-editor-size";
import { canvasThemes } from "@/lib/canvas-theme";
import {
    defaultImageParamsForModel,
    displayVideoOperation,
    displayVideoOperations,
    isVideoPromptRequired,
    modelRequestOptions,
    operationForModelSelection,
    resolveVideoOperation,
    videoModelFamilyOperations,
    videoOperationInputError,
    type ModelRequirements,
} from "@/lib/model-selection";
import { navigateToSettings } from "@/lib/settings-navigation";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { useCanvasBillingBalance } from "@/hooks/use-canvas-billing";
import { useCanvasGenerationQuote } from "@/hooks/use-canvas-generation-quote";
import { buildCanvasGenerationQuoteInput, quoteReferencesFromCanvasReferences } from "@/lib/canvas/canvas-generation-quote-input";
import { buildGenerationQuotePlan, totalGenerationQuotePoints } from "@/lib/canvas/canvas-generation-quote-plan";
import { CanvasCameraControlPopover } from "./canvas-camera-control-popover";
import { CanvasImageFormatPicker, CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasResourceMentionTextarea } from "./canvas-resource-mention-textarea";
import { CanvasPromptFontControl } from "./canvas-prompt-font-control";
import { DEFAULT_PROMPT_FONT_SIZE, useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { isNodeRegenerateBlocked } from "@/lib/task-outcome";
import { CanvasVideoSettingsPopover } from "./canvas-video-settings-popover";
import { resolveCanvasVideoSettingsConstraints } from "@/lib/video-settings-constraints";
import { CanvasVideoPromptTools } from "./canvas-video-prompt-tools";
import { CanvasH3Controls, CanvasH3UnsupportedFrames } from "./canvas-h3-controls";
import { CanvasH3ReferenceOrder } from "./canvas-h3-reference-order";
import { h3VideoOperation, isH3MaxModel, isH3Model, isH3ReferenceOrderModel, isH3Style } from "@/lib/h3-video";
import { CanvasPresetPicker, type CanvasPromptPreset } from "./canvas-preset-picker";
import { CanvasPortraitTexturePopover } from "./canvas-portrait-texture-popover";
import { CanvasPromptOptimizerDrawer } from "./canvas-prompt-optimizer-drawer";
import { CanvasNodeType, type CanvasConnection, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata, type CanvasVideoEditOperation, type CanvasWorkspaceMode } from "@/types/canvas";
import { canvasVideoGenerationOperations } from "@/lib/canvas/video-creative-tools";
import { autoMentionCanvasResourceReferences, canvasResourceMentionToken, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { getCanvasNodePromptSelection, insertCanvasResourceMentionAtSelection, setCanvasNodePromptSelection, useCanvasPickConnectStore } from "@/lib/canvas/canvas-text-mention";
import { resolveVideoReferenceModeState, stripPromptFirstFrameClauses, togglePromptFirstFrameMention, videoReferenceModeWarning } from "@/lib/canvas/video-reference-mode";
import { promptOptimizerPlugin, PROMPT_OPTIMIZER_PLUGIN_ID } from "@/lib/plugins/builtin/prompt-optimizer";
import { createPluginHostContext } from "@/services/plugin-host";
import { usePluginStore } from "@/stores/use-plugin-store";
import { useResolvedCanvasResourceReferences } from "./use-resolved-canvas-resource-references";
import { CanvasReferenceFeedback, useCanvasReferenceCheck } from "./canvas-reference-feedback";
import type { CanvasReferenceAction } from "@/lib/canvas/canvas-reference-issues";
import { ConnectedReferenceShelf, ReferenceToolsPopover, VideoReferenceModeSwitch, referenceShelfHeading } from "./canvas-node-reference-shelf";
import {
    PROMPT_EDITOR_MODAL_DEFAULT_HEIGHT,
    PROMPT_EDITOR_MODAL_DEFAULT_WIDTH,
    PROMPT_EDITOR_MODAL_WIDTH,
    PROMPT_REFERENCE_SHELF_HEIGHT,
    PromptModalResizeHandle,
    PromptResizeHandle,
    clampExpandedModalSize,
    clampPromptHeight,
    estimatePromptContentHeight,
    promptEditorBounds,
} from "./canvas-prompt-resize-handles";

const canvasVideoModeOptions: Array<{ label: string; value: CanvasVideoEditOperation }> = [
    { label: "文生视频", value: "text_to_video" },
    { label: "图生视频", value: "image_to_video" },
    { label: "首尾帧", value: "first_last_frame" },
    { label: "全能参考", value: "reference_to_video" },
    { label: "音频生视频", value: "audio_to_video" },
];

export type CanvasNodeGenerationMode = CanvasGenerationMode;

type CanvasNodePromptPanelProps = {
    projectId: string;
    node: CanvasNodeData;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeMetadata>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onOpenGenerationHistory?: () => void;
    onCreateGenerationReplacement?: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    onAddReference?: (nodeId: string, reference: CanvasResourceReference) => CanvasResourceReference | undefined;
    onRemoveReference?: (nodeId: string, reference: CanvasResourceReference) => void;
    onReorderReferences?: (nodeId: string, orderedNodeIds: string[]) => void;
    onReplaceReference?: (nodeId: string, oldReference: CanvasResourceReference, sourceNodeId: string) => void;
    onReplaceReferenceFiles?: (nodeId: string, oldReference: CanvasResourceReference, files: File[]) => void;
    referenceNodes?: CanvasNodeData[];
    referenceConnections?: CanvasConnection[];
    onLocateReferenceNode?: (nodeId: string) => void;
    onClose?: () => void;
    onNodeMouseDown?: (event: ReactPointerEvent, nodeId: string) => void;
    onImageSettingsOpenChange?: (open: boolean) => void;
    workspaceMode?: CanvasWorkspaceMode;
};

export function CanvasNodePromptPanel({ projectId, node, isRunning, onPromptChange, onConfigChange, onGenerate, onOpenGenerationHistory, onCreateGenerationReplacement, mentionReferences = [], onAddReference, onRemoveReference, onReorderReferences, onReplaceReference, onReplaceReferenceFiles, referenceNodes = [node], referenceConnections = [], onLocateReferenceNode, onClose, onNodeMouseDown, onImageSettingsOpenChange, workspaceMode = "professional" }: CanvasNodePromptPanelProps) {
    const { message } = App.useApp();
    const globalConfig = useEffectiveConfig();
    const themeName = useActiveTheme();
    const theme = canvasThemes[themeName];
    const preferredFontSize = useCreationPreferencesStore((state) => state.preferences.promptFontSize);
    const rememberImageSettings = useCreationPreferencesStore((state) => state.rememberImageSettings);
    const rememberVideoSettings = useCreationPreferencesStore((state) => state.rememberVideoSettings);
    const promptFontSize = preferredFontSize ?? DEFAULT_PROMPT_FONT_SIZE;
    const expandedFontSize = promptFontSize;
    const promptOptimizerInstallation = usePluginStore((state) => state.installations.find((item) => item.manifest.id === PROMPT_OPTIMIZER_PLUGIN_ID));
    const promptOptimizerEnabled = usePluginStore((state) => state.pluginStates[PROMPT_OPTIMIZER_PLUGIN_ID]?.effectiveEnabled ?? Boolean(state.installations.find((item) => item.manifest.id === PROMPT_OPTIMIZER_PLUGIN_ID)?.enabled));
    const simpleMode = workspaceMode === "simple";
    const mode = defaultMode(node.type);
    const autoLinkLabel = mode === "image" || mode === "video" || mode === "audio" ? "AutoLink" : "引用";
    const hasTextContent = node.type === CanvasNodeType.Text && Boolean(node.metadata?.content?.trim());
    const hasImageContent = node.type === CanvasNodeType.Image && Boolean(node.metadata?.content);
    const savedPrompt = node.metadata?.composerContent ?? node.metadata?.prompt ?? "";
    const [prompt, setPrompt] = useState(savedPrompt);
    const [presetOpen, setPresetOpen] = useState(false);
    const [expandedPresetOpen, setExpandedPresetOpen] = useState(false);
    const [expandedPromptOpen, setExpandedPromptOpen] = useState(false);
    const [expandedModalRendered, setExpandedModalRendered] = useState(false);
    const [expandedModalSize, setExpandedModalSize] = useState<{ width: number; height: number } | null>(null);
    const expandedModalRef = useRef<HTMLDivElement>(null);
    const [promptContentHeight, setPromptContentHeight] = useState(() => estimatePromptContentHeight(savedPrompt, false));
    const [expandedPromptContentHeight, setExpandedPromptContentHeight] = useState(() => estimatePromptContentHeight(savedPrompt, true));
    const [manualPromptHeight, setManualPromptHeight] = useState<number | null>(null);
    const [paramsExpanded, setParamsExpanded] = useState(false); // #98 决策2：B区参数区折叠状态（手风琴）
    const [promptOptimizerOpen, setPromptOptimizerOpen] = useState(false);
    const [submitAttempted, setSubmitAttempted] = useState(false);
    const [autoLinkEnabled, setAutoLinkEnabled] = useState(true);
    const pickConnectTargetNodeId = useCanvasPickConnectStore((state) => state.pickConnectTargetNodeId);
    const togglePickConnectTargetNodeId = useCanvasPickConnectStore((state) => state.togglePickConnectTargetNodeId);
    const pickConnectActive = pickConnectTargetNodeId === node.id;
    const resolvedMentionReferences = useResolvedCanvasResourceReferences(mentionReferences, { projectId });
    const referenceCheck = useCanvasReferenceCheck(node.id, prompt, resolvedMentionReferences, referenceNodes, referenceConnections);
    const [referenceAction, setReferenceAction] = useState<CanvasReferenceAction | null>(null);
    const [caretRequest, setCaretRequest] = useState<{ offset: number; key: number } | null>(null);
    const promptSelectionRef = useRef<{ start: number; end: number } | null>(null);
    const missingSubmissionIdentity = ["submitting", "unknown"].includes(node.metadata?.generationSubmissionState || "") && !node.metadata?.taskId && !node.metadata?.taskClientOperationId?.trim();
    const needsRecoverySection = missingSubmissionIdentity || (!isRunning && isNodeRegenerateBlocked(node.metadata));
    const activeReferences = useMemo(() => resolvedMentionReferences.filter((item) => item.active && item.kind !== "skill"), [resolvedMentionReferences]);
    const videoFrameOptions = useMemo(() => resolvedMentionReferences.filter((item) => item.active && item.kind === "image").map((item) => ({ nodeId: item.nodeId, label: item.label, title: item.title, previewUrl: item.previewUrl })), [resolvedMentionReferences]);
    const connectedImageNodeIds = useMemo(() => new Set(videoFrameOptions.map((item) => item.nodeId)), [videoFrameOptions]);
    const requirements = buildCanvasGenerationRequirements(globalConfig, node, mode, {
        textCount: (prompt.trim() ? 1 : 0) + activeReferences.filter((item) => item.kind === "text").length,
        imageCount: activeReferences.filter((item) => item.kind === "image").length,
        videoCount: activeReferences.filter((item) => item.kind === "video").length,
        audioCount: activeReferences.filter((item) => item.kind === "audio").length,
        characterCount: activeReferences.filter((item) => item.kind === "character").length,
    });
    const config = buildNodeConfig(globalConfig, node, mode, requirements);
    const availableModels = selectableModelsByCapability(config, mode);
    const resolvedRequirements: ModelRequirements = {
        ...requirements,
        options: modelRequestOptions(config, mode),
        videoSeconds: mode === "video" ? config.videoSeconds : undefined,
    };
    const billingQuoteReferences = useMemo(
        () => quoteReferencesFromCanvasReferences(activeReferences, referenceNodes),
        [activeReferences, referenceNodes],
    );
    const billingQuotePlan = useMemo(() => buildGenerationQuotePlan(mode, config), [config, mode]);
    const videoInputSummary = requirements.input || { textCount: 0, imageCount: 0, videoCount: 0, audioCount: 0, characterCount: 0 };
    const effectiveVideoOperation = mode === "video"
        ? operationForModelSelection(
              config,
              config.model,
              videoInputSummary,
              node.metadata?.videoEditOperation,
          )
        : undefined;
    const promptRequired = mode !== "video" || isVideoPromptRequired(config, config.model, effectiveVideoOperation || "");
    const activeReferenceCount = activeReferences.length;
    const h3Model = isH3Model(config.model);
    const h3Max = isH3MaxModel(config.model);
    const videoProfile = mode === "video" ? modelCapabilityConfigFor(config, config.model).video : undefined;
    const videoFamilyOperations = mode === "video" ? videoModelFamilyOperations(config, config.model) : [];
    const endFrameSupported = mode === "video"
        ? (!isH3Style(config.model) && (h3Model || videoFamilyOperations.includes("first_last_frame") || (videoProfile ? videoReferencesForOperation(videoProfile, "image_to_video").maxImages >= 2 : true)))
        : false;
    const referenceVideoSupported = mode === "video"
        ? (h3Model ? !isH3Style(config.model) : videoFamilyOperations.includes("reference_to_video"))
        : false;
    const referenceFramesSupported = mode === "video"
        ? (h3Model ? !isH3Style(config.model) : videoFamilyOperations.includes("image_to_video") || videoFamilyOperations.includes("first_last_frame"))
        : false;
    const videoModeState = useMemo(() => {
        if (mode !== "video" || simpleMode || !["image_to_video", "first_last_frame", "reference_to_video", "inpaint"].includes(effectiveVideoOperation || "")) return undefined;
        return resolveVideoReferenceModeState({
            metadata: node.metadata,
            references: resolvedMentionReferences,
            endFrameSupported,
            referenceVideoSupported,
            framesSupported: referenceFramesSupported,
            editSupported: videoFamilyOperations.includes("inpaint"),
            h3Model,
            h3Style: isH3Style(config.model),
            prompt,
        });
    }, [config.model, effectiveVideoOperation, endFrameSupported, h3Model, mode, node.metadata, prompt, referenceFramesSupported, referenceVideoSupported, resolvedMentionReferences, simpleMode]);
    const videoModeWarning = useMemo(() => {
        if (!videoModeState || !videoProfile) return "";
        const operation = videoModeState.mode === "all" ? "reference_to_video" : videoModeState.mode === "edit" ? "inpaint" : "image_to_video";
        const limits = videoReferencesForOperation(videoProfile, operation);
        return videoReferenceModeWarning(videoModeState.mode, resolvedMentionReferences, {
            minImages: limits.minImages,
            maxImages: limits.maxImages,
            maxVideos: limits.maxVideos,
            maxAudios: limits.maxAudios,
        });
    }, [resolvedMentionReferences, videoModeState, videoProfile]);
    const videoOperationError = effectiveVideoOperation ? videoOperationInputError(videoInputSummary, effectiveVideoOperation) : "";
    const videoSubmissionError = videoModeWarning || (videoModeState ? "" : videoOperationError);
    const videoConstraintsOperation = videoModeState?.mode === "all"
        ? "reference_to_video"
        : videoModeState?.mode === "edit"
            ? "inpaint"
            : videoModeState?.mode === "frames"
                ? "image_to_video"
                : effectiveVideoOperation;
    // 当前模式缺少必要素材时先做本地校验，不能把无效请求送去 RunningHub 报价；
    // 否则上游会返回 imageUrls/videoUrls/audioUrls 必填之类的模糊错误。
    const visibleVideoSubmissionError = submitAttempted || Boolean(videoSubmissionError) ? videoSubmissionError : "";

    const billingQuoteInput = useMemo(() => {
        if (mode === "text" || (mode === "video" && videoSubmissionError) || (!prompt.trim() && promptRequired)) return null;
        try {
            return buildCanvasGenerationQuoteInput({
                projectId,
                mode,
                prompt: prompt.trim(),
                config: billingQuotePlan.quoteConfig,
                metadata: {
                    sourceNodeId: node.id,
                    ...(node.metadata?.videoEditOperation ? { videoEditOperation: node.metadata.videoEditOperation } : {}),
                },
            }, billingQuoteReferences);
        } catch {
            return null;
        }
    }, [billingQuotePlan.quoteConfig, billingQuoteReferences, mode, node.id, node.metadata?.videoEditOperation, projectId, prompt, promptRequired, videoSubmissionError]);
    const billingQuoteQuery = useCanvasGenerationQuote(billingQuoteInput);
    const billingBalanceQuery = useCanvasBillingBalance({ enabled: mode !== "text" });
    const availableBillingBalance = billingBalanceQuery.data?.enabled ? billingBalanceQuery.data.balance : billingQuoteQuery.quote?.balance;
    const estimatedBillingPoints = billingQuoteQuery.quote?.enabled ? totalGenerationQuotePoints(billingQuoteQuery.quote.points, billingQuotePlan.taskCount) : 0;
    const billingPending = Boolean(billingQuoteInput) && (billingQuoteQuery.loading || (billingQuoteQuery.quote === undefined && !billingQuoteQuery.error));
    const insufficientBillingPoints = Boolean(mode !== "text" && billingQuoteQuery.quote?.enabled && estimatedBillingPoints > 0 && typeof availableBillingBalance === "number" && availableBillingBalance < estimatedBillingPoints);
    const billingQuoteUnavailable = Boolean(mode !== "text" && billingQuoteInput && billingQuoteQuery.error);
    const billingQuoteErrorMessage = billingQuoteUnavailable
        ? billingQuoteQuery.error instanceof Error && billingQuoteQuery.error.message.trim()
            ? billingQuoteQuery.error.message.trim()
            : "暂时无法读取价格，请稍后重试"
        : "";

    const promptOptimizerProvider = useMemo(() => {
        if (!promptOptimizerEnabled || !promptOptimizerInstallation || !promptOptimizerPlugin.createPromptOptimizer) return null;
        return promptOptimizerPlugin.createPromptOptimizer(createPluginHostContext(promptOptimizerPlugin, promptOptimizerInstallation, globalConfig));
    }, [globalConfig, promptOptimizerEnabled, promptOptimizerInstallation]);
    const priceChannel = resolveModelChannel(config, config.model);
    const videoReferenceInputs = useMemo(() => activeReferences.flatMap((reference) => reference.kind === "skill" ? [] : [{ nodeId: reference.nodeId, type: reference.kind, title: reference.title }]), [activeReferences]);
    const h3SelectedFrames = [node.metadata?.videoStartFrameNodeId, node.metadata?.videoEndFrameNodeId, node.metadata?.videoMiddleFrameNodeId];
    const hasH3ReferenceOrder = isH3ReferenceOrderModel(config.model) && videoReferenceInputs.some((input) => ["image", "character", "video", "audio"].includes(input.type) && !h3SelectedFrames.includes(input.nodeId));
    const hasVideoPromptTools = mode === "video" && !simpleMode && ((h3Max && videoFrameOptions.length > 0) || hasH3ReferenceOrder);
    const renderVideoPromptTools = () => (
        <>
            {h3Max && videoFrameOptions.length > 0 ? (
                <CanvasVideoPromptTools
                    metadata={node.metadata}
                    frameOptions={videoFrameOptions}
                    endFrameSupported
                    middleFrameSupported
                    referenceLabel="参考生成"
                    referenceMode="frames"
                    referenceSummary={requirements.input}
                    onMetadataChange={(patch) => onConfigChange(node.id, patch)}
                />
            ) : null}
            <CanvasH3ReferenceOrder model={config.model} inputs={videoReferenceInputs} metadata={node.metadata} onChange={(patch) => onConfigChange(node.id, patch)} />
        </>
    );
    const monochromeAccent = theme.node.activeStroke;
    const composerTokens = {
        "--canvas-composer-surface": theme.node.panel,
        "--canvas-composer-control-surface": theme.toolbar.itemHover,
        "--canvas-composer-control-hover": theme.toolbar.activeBg,
        "--canvas-composer-shadow": theme.node.shadow,
        "--cn-text": theme.node.text,
    } as CSSProperties;
    const composerSurfaceStyle = {
        ...composerTokens,
        background: theme.node.panel,
        color: theme.node.text,
        boxShadow: theme.node.shadow,
    } as CSSProperties;
    const controlSurface = "var(--canvas-composer-control-surface)";
    const promptBounds = promptEditorBounds(false, activeReferenceCount > 0, promptFontSize);
    const expandedPromptBounds = promptEditorBounds(true, activeReferenceCount > 0, expandedFontSize);
    const composerHeight = clampPromptHeight(manualPromptHeight ?? promptContentHeight + (activeReferenceCount ? PROMPT_REFERENCE_SHELF_HEIGHT : 0), promptBounds);
    const expandedComposerHeight = clampPromptHeight(expandedPromptContentHeight + (activeReferenceCount ? PROMPT_REFERENCE_SHELF_HEIGHT : 0), expandedPromptBounds);
    const measureExpandedModalSize = () => {
        const rect = expandedModalRef.current?.getBoundingClientRect();
        if (!rect?.width || !rect.height) return { width: PROMPT_EDITOR_MODAL_DEFAULT_WIDTH, height: PROMPT_EDITOR_MODAL_DEFAULT_HEIGHT };
        return { width: Math.round(rect.width), height: Math.round(rect.height) };
    };
    const isSubmitDisabled = !isRunning && promptRequired && !prompt.trim();
    const submitDisabled = isRunning || isSubmitDisabled || insufficientBillingPoints || billingQuoteUnavailable || Boolean(videoSubmissionError);
    const submitBlockedReason = promptRequired && !prompt.trim() ? "请先输入提示词" : isRunning ? "当前任务仍在生成中，请等待完成" : videoSubmissionError || (insufficientBillingPoints ? `积分不足：本次预计 ${estimatedBillingPoints} 积分，当前 ${availableBillingBalance ?? 0} 积分` : billingQuoteUnavailable ? billingQuoteErrorMessage : "");
    const canExpandPrompt = mode === "image" || mode === "video";
    const canOptimizePrompt = Boolean(promptOptimizerProvider) && canExpandPrompt;
    const isPortraitTexture = mode === "image" && Boolean(node.metadata?.portraitTexture);
    const autoMentionedPrompt = useMemo(() => autoMentionCanvasResourceReferences(prompt, resolvedMentionReferences), [prompt, resolvedMentionReferences]);
    const canAutoMention = autoMentionedPrompt !== prompt;

    useEffect(() => {
        setPrompt(savedPrompt);
    }, [node.id, savedPrompt]);

    useEffect(() => {
        if (mode !== "video" || !effectiveVideoOperation || effectiveVideoOperation === node.metadata?.videoEditOperation) return;
        onConfigChange(node.id, { videoEditOperation: effectiveVideoOperation as CanvasVideoEditOperation });
    }, [effectiveVideoOperation, mode, node.id, node.metadata?.videoEditOperation, onConfigChange]);

    useEffect(() => {
        setReferenceAction(null);
        setCaretRequest(null);
        setSubmitAttempted(false);
        promptSelectionRef.current = null;
        setCanvasNodePromptSelection(node.id, null);
        setExpandedPromptOpen(false);
        setExpandedPresetOpen(false);
        setExpandedModalSize(null);
        setPromptContentHeight(estimatePromptContentHeight(savedPrompt, false));
        setExpandedPromptContentHeight(estimatePromptContentHeight(savedPrompt, true));
        setManualPromptHeight(null);
        return () => {
            setCanvasNodePromptSelection(node.id, null);
            if (useCanvasPickConnectStore.getState().pickConnectTargetNodeId === node.id) {
                useCanvasPickConnectStore.getState().setPickConnectTargetNodeId(null);
            }
        };
    }, [node.id]);

    useEffect(() => {
        if (!expandedPromptOpen) return;
        const constrainSize = () => setExpandedModalSize((size) => {
            if (!size) return size;
            const next = clampExpandedModalSize(size);
            return next.width === size.width && next.height === size.height ? size : next;
        });
        constrainSize();
        window.addEventListener("resize", constrainSize);
        return () => window.removeEventListener("resize", constrainSize);
    }, [expandedPromptOpen]);

    const skillReferences = useMemo(() => resolvedMentionReferences.filter((item) => item.kind === "skill"), [resolvedMentionReferences]);

    const updatePrompt = (value: string) => {
        setPrompt(value);
        onPromptChange(node.id, value);
        if (node.metadata?.generationPreflightError) onConfigChange(node.id, { generationPreflightError: undefined });
        if (/(^|\s)\/[\p{L}\p{N}_-]*$/u.test(value)) {
            if (expandedPromptOpen) setExpandedPresetOpen(true);
            else setPresetOpen(true);
        }
    };

    const applyPreset = (preset: CanvasPromptPreset) => {
        const withoutSlash = prompt.replace(/(^|\s)\/[\p{L}\p{N}_-]*$/u, "$1").trimEnd();
        updatePrompt(withoutSlash ? `${withoutSlash}\n${preset.prompt}` : preset.prompt);
    };

    const insertPromptReference = (reference: CanvasResourceReference) => {
        const selection = promptSelectionRef.current ?? getCanvasNodePromptSelection(node.id);
        const inserted = insertCanvasResourceMentionAtSelection(prompt, reference, selection);
        const nextSelection = { start: inserted.cursor, end: inserted.cursor };
        promptSelectionRef.current = nextSelection;
        setCanvasNodePromptSelection(node.id, nextSelection);
        updatePrompt(inserted.prompt);
        setCaretRequest({ offset: inserted.cursor, key: Date.now() });
    };

    const submit = () => {
        setSubmitAttempted(true);
        const text = prompt.trim();
        if ((!text && promptRequired) || isRunning || insufficientBillingPoints || billingQuoteUnavailable || videoSubmissionError) {
            if (submitBlockedReason) message.warning(submitBlockedReason);
            return false;
        }
        if (referenceCheck.issues.length) {
            setReferenceAction({ type: "locate", token: referenceCheck.issues[0].token, key: Date.now() });
            return false;
        }
        onGenerate(node.id, mode, text);
        return true;
    };

    const submitExpandedPrompt = () => {
        if (submit()) {
            setExpandedPresetOpen(false);
            setExpandedPromptOpen(false);
        }
    };

    const handleSelectVideoReferenceMode = (nextMode: "frames" | "all" | "edit") => {
        if (nextMode === "frames" && videoModeState?.promptFirstFrameNodeId) {
            updatePrompt(stripPromptFirstFrameClauses(prompt));
        }
    };

    const renderComposerHeader = (expanded: boolean) => (
        <div
            className="canvas-node-composer-header cursor-grab select-none active:cursor-grabbing"
            data-canvas-node-drag-handle
            title="拖动节点"
            onPointerDown={(event) => {
                const target = event.target instanceof Element ? event.target : null;
                if (!target?.closest("button, input, textarea, select, a, [contenteditable=\"true\"], [data-canvas-no-drag]")) onNodeMouseDown?.(event, node.id);
            }}
        >
            {isPortraitTexture ? (
                <>
                    <CanvasPortraitTexturePopover value={node.metadata?.portraitTexture} placement={expanded ? "topRight" : "topLeft"} onChange={(portraitTexture) => onConfigChange(node.id, { portraitTexture })} />
                    {activeReferenceCount > 0 ? <span className="canvas-node-composer-reference-heading">{referenceShelfHeading(activeReferences)}</span> : null}
                </>
            ) : (
                <div className="canvas-node-composer-mode">
                    <span className="grid size-3.5 shrink-0 place-items-center" style={{ color: monochromeAccent }}>
                        <GenerationModeIcon mode={mode} />
                    </span>
                    <span className="truncate text-[var(--fs-tiny)] font-medium">{modeDisplayName(mode)}生成</span>
                    {activeReferenceCount > 0 ? <span className="canvas-node-composer-reference-heading">{referenceShelfHeading(activeReferences)}</span> : null}
                    {expanded && videoModeState ? <VideoReferenceModeSwitch state={videoModeState} theme={theme} onSelectMode={handleSelectVideoReferenceMode} onChange={(patch) => onConfigChange(node.id, patch)} /> : null}
                </div>
            )}
            <div className="ml-auto flex shrink-0 items-center justify-end gap-1">
                {expanded ? <CanvasPromptFontControl /> : null}
            {canOptimizePrompt ? (
                <Tooltip title="用 AI 润色提示词">
                    <button
                        type="button"
                        className="canvas-node-composer-header-action inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5"
                        onClick={() => setPromptOptimizerOpen(true)}
                        aria-label="润色提示词"
                    >
                        <WandSparkles className="size-3" />
                        <span className="text-[var(--fs-tiny)] font-medium">润色</span>
                    </button>
                </Tooltip>
            ) : null}
                {!expanded && canExpandPrompt ? (
                    <Tooltip title="放大编辑">
                        <button
                            type="button"
                            className="canvas-node-composer-header-action grid size-6 shrink-0 place-items-center rounded-md"
                            onClick={() => setExpandedPromptOpen(true)}
                            aria-label="放大编辑提示词"
                        >
                            <Maximize2 className="size-3" />
                        </button>
                    </Tooltip>
                ) : null}
                {!expanded && onClose ? (
                    <Tooltip title="关闭">
                        <button
                            type="button"
                            className="canvas-node-composer-header-action grid size-6 shrink-0 place-items-center rounded-md"
                            onClick={onClose}
                            aria-label="关闭创作面板"
                        >
                            <X className="size-3" />
                        </button>
                    </Tooltip>
                ) : null}
            </div>
        </div>
    );

    const renderSubmitButton = (expanded: boolean) => {
        const actionLabel = isRunning ? "生成中" : "生成";
        return (
            <Button
                type="text"
                className="canvas-node-composer-submit canvas-node-composer-submit-canvas"
                disabled={false}
                aria-disabled={isRunning}
                aria-describedby={visibleVideoSubmissionError ? "canvas-video-submit-error" : undefined}
                style={
                    {
                        color: submitDisabled ? theme.node.faint : theme.node.text,
                        "--canvas-composer-submit-action": submitDisabled ? theme.toolbar.itemHover : monochromeAccent,
                        "--canvas-composer-submit-action-fg": submitDisabled ? theme.node.faint : theme.canvas.background,
                    } as CSSProperties
                }
                onClick={() => (expanded ? submitExpandedPrompt() : submit())}
                aria-label={actionLabel}
                title={actionLabel}
            >
                <span className="canvas-node-composer-submit-action" aria-hidden>
                    {isRunning ? <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" /> : <ArrowUp className="size-3.5" strokeWidth={2.4} />}
                </span>
            </Button>
        );
    };

    const renderBillingCost = () => {
        if (mode === "text") return null;
        const hasPrompt = Boolean(prompt.trim()) || !promptRequired;
        const billingCostUnavailable = !hasPrompt || Boolean(mode === "video" && videoSubmissionError) || billingQuoteUnavailable || (billingQuoteQuery.quote !== undefined && !billingQuoteQuery.quote?.enabled);
        const label = billingPending ? "…" : billingCostUnavailable ? "—" : String(estimatedBillingPoints);
        const detail = videoSubmissionError
            ? videoSubmissionError
            : !hasPrompt
            ? "输入提示词后显示预计消耗"
            : billingQuoteUnavailable
                ? billingQuoteErrorMessage
                : insufficientBillingPoints
                    ? `积分不足：本次预计 ${estimatedBillingPoints} 积分，当前 ${availableBillingBalance ?? 0} 积分`
                    : billingQuoteQuery.quote?.enabled
                        ? `预计消耗 ${estimatedBillingPoints} 积分，当前余额 ${availableBillingBalance ?? billingQuoteQuery.quote.balance ?? "—"} 积分`
                        : "当前没有可用的计费报价";
        return (
            <Tooltip title={detail}>
                <span
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-1.5 text-[var(--fs-tiny)] font-medium tabular-nums"
                    style={{
                        color: insufficientBillingPoints ? theme.accent.danger : theme.node.muted,
                        borderColor: insufficientBillingPoints ? `${theme.accent.danger}55` : theme.toolbar.border,
                        background: insufficientBillingPoints ? `${theme.accent.danger}12` : theme.toolbar.itemHover,
                    }}
                    aria-label={!billingCostUnavailable && billingQuoteQuery.quote?.enabled ? `预计消耗 ${estimatedBillingPoints} 积分` : detail}
                >
                    <Zap className="size-3" strokeWidth={2.2} />
                    <span>{label}</span>
                </span>
            </Tooltip>
        );
    };
    const renderVideoModeWarning = () => visibleVideoSubmissionError ? (
        <div
            id="canvas-video-submit-error"
            role="alert"
            aria-live="polite"
            className="mx-2.5 mb-1 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[var(--fs-tiny)] leading-relaxed"
            style={{ color: theme.accent.danger, borderColor: `${theme.accent.danger}55`, background: `${theme.accent.danger}12` }}
        >
            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
            <span>{visibleVideoSubmissionError}</span>
        </div>
    ) : null;
    const renderBillingQuoteError = () => billingQuoteErrorMessage ? (
        <div
            role="alert"
            aria-live="polite"
            className="canvas-node-composer-quote-error mx-2.5 mb-1 rounded-md border px-2 py-1.5 text-[var(--fs-tiny)] leading-relaxed"
            style={{ color: theme.accent.danger, borderColor: `${theme.accent.danger}55`, background: `${theme.accent.danger}12` }}
        >
            {billingQuoteErrorMessage}
        </div>
    ) : null;
    const renderComposerControls = (expanded: boolean) =>
        simpleMode ? (
            <div className="canvas-node-composer-footer">
                <span className="min-w-0 truncate px-2 text-[var(--fs-tiny)]" style={{ color: theme.node.muted }}>
                    {activeReferenceCount ? `已连接 ${activeReferenceCount} 个素材` : "将使用默认模型与参数"}
                </span>
                <ReferenceToolsPopover
                    canAutoMention={canAutoMention}
                    autoLinkEnabled={autoLinkEnabled}
                    onAutoMention={() => updatePrompt(autoMentionedPrompt)}
                    onAutoLinkEnabledChange={setAutoLinkEnabled}
                    accent={monochromeAccent}
                    compact
                    label={autoLinkLabel}
                    pickConnectActive={pickConnectActive}
                    onTogglePickConnect={() => togglePickConnectTargetNodeId(node.id)}
                />
                {renderBillingCost()}
                {renderSubmitButton(expanded)}
            </div>
        ) : (
            <div className="canvas-node-composer-footer">
                <div className={expanded ? "canvas-node-composer-model min-w-0 flex-1" : "canvas-node-composer-model"}>
                    {availableModels.length ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1">
                            <div className="min-w-0 flex-1">
                                <ModelPicker
                                    className="!h-7 !w-full !min-w-0 !text-[var(--fs-tiny)] !font-normal [&_img]:!size-3 [&_.lucide]:!size-3"
                                    fullWidth
                                    config={config}
                                    value={config.model}
                                    onChange={(model) => {
                                        const nextVideoOperation = mode === "video"
                                            ? operationForModelSelection(
                                                  config,
                                                  model,
                                                  requirements.input || { textCount: 0, imageCount: 0, videoCount: 0, audioCount: 0, characterCount: 0 },
                                                  node.metadata?.videoEditOperation,
                                              )
                                            : undefined;
                                        const patch: Partial<CanvasNodeMetadata> = mode === "image"
                                            ? { model, ...defaultImageParamsForModel(config, model) }
                                            : nextVideoOperation
                                              ? { model, videoEditOperation: nextVideoOperation as CanvasVideoEditOperation }
                                              : { model };
                                        if (mode === "image" || mode === "video") {
                                            const nextConfig = buildNodeConfig(globalConfig, { ...node, metadata: { ...node.metadata, ...patch } }, mode, { ...requirements, options: undefined });
                                            if (mode === "image") rememberImageSettings({ model: nextConfig.model, ratio: nextConfig.size, quality: nextConfig.quality, count: nextConfig.count, transparentBackground: nextConfig.transparentBackground });
                                            else rememberVideoSettings({ model: nextConfig.model, ratio: nextConfig.size, seconds: nextConfig.videoSeconds, videoQuality: nextConfig.vquality, generateAudio: nextConfig.videoGenerateAudio, watermark: nextConfig.videoWatermark });
                                        }
                                        onConfigChange(node.id, patch);
                                    }}
                                    capability={mode}
                                    requirements={resolvedRequirements}
                                    onMissingConfig={() => navigateToSettings({ section: "channels", continueCreation: true })}
                                    variant="canvas"
                                    showConfiguredModelName
                                />
                            </div>
                            {mode === "video" ? (() => {
                                const declaredOperations = displayVideoOperations(videoModelFamilyOperations(config, config.model));
                                if (declaredOperations.length <= 1) return null;
                                return (
                                    <Select
                                        aria-label="视频生成模式"
                                        size="small"
                                        popupMatchSelectWidth={false}
                                        className="canvas-node-composer-mode-select !h-7 !w-[104px] shrink-0 [&_.ant-select-selector]:!h-7 [&_.ant-select-selection-item]:!text-[var(--fs-tiny)] [&_.ant-select-selection-item]:!leading-7"
                                        value={displayVideoOperation(effectiveVideoOperation || resolveVideoOperation(videoInputSummary, node.metadata?.videoEditOperation))}
                                        options={canvasVideoModeOptions
                                            .filter((option) => canvasVideoGenerationOperations.includes(option.value) && declaredOperations.includes(option.value))
                                            .map((option) => {
                                                return {
                                                    ...option,
                                                    label: option.label,
                                                };
                                            })}
                                        onChange={(value) => onConfigChange(node.id, { videoEditOperation: value as CanvasVideoEditOperation })}
                                    />
                                );
                            })() : null}
                        </div>
                    ) : (
                        <button
                            type="button"
                            className="canvas-composer-model-picker flex !h-7 w-full min-w-0 items-center px-2 text-left !text-[var(--fs-tiny)] !font-normal"
                            aria-label="暂无模型可用，连接内置算力"
                            title="暂无模型可用，连接内置算力"
                            onClick={() => navigateToSettings({ section: "channels", continueCreation: true })}
                        >
                            <span className="truncate">暂无模型可用，连接内置算力</span>
                        </button>
                    )}
                </div>
                <div className="canvas-node-composer-actions ml-auto flex min-w-0 items-center gap-1">
                    {mode === "video" && modelCapabilityConfigFor(config, config.model).video?.generateAudio.supported ? (
                        <Tooltip title={config.videoGenerateAudio === "true" ? "当前生成有声视频（点击切换为静音）" : "当前生成静音视频（点击开启生成声音）"}>
                            <button
                                type="button"
                                className={`canvas-node-composer-audio-toggle inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[var(--fs-tiny)] font-normal transition-colors${config.videoGenerateAudio === "true" ? " is-active" : ""}`}
                                style={{ backgroundColor: config.videoGenerateAudio === "true" ? theme.toolbar.activeBg : "transparent", color: config.videoGenerateAudio === "true" ? theme.toolbar.activeText : theme.node.muted }}
                                aria-pressed={config.videoGenerateAudio === "true"}
                                aria-label={config.videoGenerateAudio === "true" ? "生成声音：已开启，点击关闭" : "生成声音：已关闭，点击开启"}
                                onMouseDown={(event) => event.stopPropagation()}
                                onClick={() => {
                                    const next = config.videoGenerateAudio === "true" ? "false" : "true";
                                    onConfigChange(node.id, { generateAudio: next });
                                    if (config.model) rememberVideoSettings({ model: config.model, ratio: node.metadata?.size ?? config.size, seconds: node.metadata?.seconds ?? config.videoSeconds, videoQuality: node.metadata?.vquality ?? config.vquality, generateAudio: next, watermark: node.metadata?.watermark ?? config.videoWatermark });
                                }}
                            >
                                {config.videoGenerateAudio === "true" ? <Volume2 className="size-3.5 shrink-0" aria-hidden="true" /> : <VolumeX className="size-3.5 shrink-0" aria-hidden="true" />}
                                <span>{config.videoGenerateAudio === "true" ? "有声" : "静音"}</span>
                            </button>
                        </Tooltip>
                    ) : null}
                    <ReferenceToolsPopover
                        canAutoMention={canAutoMention}
                        autoLinkEnabled={autoLinkEnabled}
                        onAutoMention={() => updatePrompt(autoMentionedPrompt)}
                        onAutoLinkEnabledChange={setAutoLinkEnabled}
                        accent={monochromeAccent}
                        compact={!expanded}
                        label={autoLinkLabel}
                        pickConnectActive={pickConnectActive}
                        onTogglePickConnect={() => togglePickConnectTargetNodeId(node.id)}
                    />
                    {mode === "text" ? (
                        <Tooltip title={`文本生成份数（默认 1，可在生成配置中调整）`}>
                            <InputNumber
                                size="small"
                                min={1}
                                max={15}
                                value={Math.max(1, Math.min(15, Math.floor(Math.abs(Number(node.metadata?.textCount) || 1))))}
                                onChange={(value) => onConfigChange(node.id, { textCount: Math.max(1, Math.min(15, Math.floor(Math.abs(Number(value)) || 1))) })}
                                aria-label="文本生成份数"
                                className="!w-14 !h-7 [&_.ant-input-number-input]:!text-[var(--fs-tiny)]"
                            />
                        </Tooltip>
                    ) : mode === "image" ? (
                        // 图片模式下，显示相机配置与镜头配置
                        <>
                            <CanvasCameraControlPopover
                                cameraControl={node.metadata?.cameraControl}
                                onCameraControlChange={(options) => onConfigChange(node.id, { cameraControl: options })}
                                theme={theme}
                                compact={!expanded}
                            />
                            <CanvasImageFormatPicker
                                config={config}
                                buttonClassName="[&_.lucide]:!size-3"
                                onConfigChange={(key, value) => {
                                    rememberImageSettings(imagePreferencePatch(key, value));
                                    onConfigChange(node.id, { [key]: value });
                                }}
                            />
                            <CanvasImageSettingsPopover
                                config={config}
                                placement={expanded ? "topRight" : "topLeft"}
                                buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                                onConfigChange={(key, value) => {
                                    rememberImageSettings(imagePreferencePatch(key, value));
                                    onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value });
                                }}
                                onMissingConfig={() => navigateToSettings({ continueCreation: true })}
                                onOpenChange={expanded ? undefined : onImageSettingsOpenChange}
                            />
                        </>
                    ) : mode === "video" ? (
                        <>
                            <CanvasCameraControlPopover
                                cameraControl={node.metadata?.cameraControl}
                                onCameraControlChange={(cameraControl) => onConfigChange(node.id, { cameraControl })}
                                theme={theme}
                                compact={!expanded}
                                label="运镜"
                            />
                            <CanvasVideoSettingsPopover
                                config={config}
                                taskConstraints={resolveCanvasVideoSettingsConstraints({
                                    config,
                                    node,
                                    input: requirements.input,
                                    preferredOperation: videoConstraintsOperation,
                                    connectedImageNodeIds,
                                })}
                                buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                                onConfigChange={(key, value) => {
                                    rememberVideoSettings(videoPreferencePatch(key, value));
                                    onConfigChange(node.id, videoConfigPatch(key, value));
                                }}
                            >
                                {h3Model ? <><CanvasH3Controls model={config.model} value={node.metadata?.videoH3Options} onChange={(videoH3Options) => onConfigChange(node.id, { videoH3Options })} /><CanvasH3UnsupportedFrames model={config.model} metadata={node.metadata} onChange={(patch) => onConfigChange(node.id, patch)} /></> : null}
                            </CanvasVideoSettingsPopover>
                        </>
                    ) : mode === "audio" ? (
                        <CanvasAudioSettingsPopover
                            config={config}
                            buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                            onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))}
                        />
                    ) : null}
                    {renderBillingCost()}
                    {renderSubmitButton(expanded)}
                </div>
            </div>
        );

    const renderPromptEditor = (expanded: boolean, fill = false) => {
        const bounds = expanded ? expandedPromptBounds : promptBounds;
        const height = expanded ? expandedComposerHeight : composerHeight;
        const fontSize = expanded ? expandedFontSize : promptFontSize;
        return (
            <>
                <div className={fill ? "canvas-node-composer-editor flex-1" : "canvas-node-composer-editor"} style={fill ? { minHeight: bounds.min } : { height, ...(expanded ? { flexShrink: 0 } : null) }}>
                    <ConnectedReferenceShelf
                        targetNodeId={node.id}
                        references={resolvedMentionReferences}
                        theme={theme}
                        videoModeState={videoModeState}
                        onInsert={insertPromptReference}
                        onRemove={(reference) => onRemoveReference?.(node.id, reference)}
                        onReorder={onReorderReferences ? (orderedNodeIds) => onReorderReferences(node.id, orderedNodeIds) : undefined}
                        onReplaceReference={onReplaceReference ? (oldReference, sourceNodeId) => onReplaceReference(node.id, oldReference, sourceNodeId) : undefined}
                        onReplaceReferenceFiles={onReplaceReferenceFiles ? (oldReference, files) => onReplaceReferenceFiles(node.id, oldReference, files) : undefined}
                        onVideoMetadataChange={(patch) => onConfigChange(node.id, patch)}
                        onTogglePromptFirstFrame={h3Max ? undefined : (reference) => updatePrompt(togglePromptFirstFrameMention(prompt, { nodeId: reference.nodeId, token: canvasResourceMentionToken(reference) }, resolvedMentionReferences))}
                    />
                    <CanvasResourceMentionTextarea
                        value={prompt}
                        references={resolvedMentionReferences}
                        selectedAssetReferences={referenceCheck.selectedReferences}
                        referenceIssues={referenceCheck.issues}
                        referenceAction={expanded === expandedPromptOpen ? referenceAction : null}
                        onReferenceActionHandled={() => setReferenceAction(null)}
                        caretRequest={expanded === expandedPromptOpen ? caretRequest : null}
                        onSelectionRangeChange={(range) => {
                            promptSelectionRef.current = range;
                            setCanvasNodePromptSelection(node.id, range);
                        }}
                        onSelectReference={onAddReference ? (reference) => onAddReference(node.id, reference) : undefined}
                        includeAssetLibrary
                        onChange={updatePrompt}
                        autoLinkEnabled={autoLinkEnabled}
                        onReferenceFilesDrop={onReplaceReferenceFiles ? (reference, files) => onReplaceReferenceFiles(node.id, reference, files) : undefined}
                        onContentSizeChange={expanded ? setExpandedPromptContentHeight : setPromptContentHeight}
                        containerClassName="min-h-0 flex-1"
                        className={expanded
                            ? "thin-scrollbar h-full w-full resize-none overflow-y-auto border-none bg-transparent px-3 py-2.5 text-[var(--fs-body-lg)] leading-6 !outline-none !ring-0 !shadow-none focus:!outline-none focus:!ring-0 focus:!shadow-none placeholder:text-current placeholder:opacity-35"
                            : "thin-scrollbar h-full w-full resize-none overflow-y-auto border-none bg-transparent px-2.5 py-1.5 text-[var(--fs-body)] leading-5 !outline-none !ring-0 !shadow-none focus:!outline-none focus:!ring-0 focus:!shadow-none placeholder:text-current placeholder:opacity-35"}
                        style={{ color: theme.node.text, outline: "none", boxShadow: "none", fontSize, lineHeight: `${Math.round(fontSize * 1.5)}px` }}
                        placeholder={promptPlaceholder(mode, hasImageContent, hasTextContent, config.model)}
                        aria-label={`${modeDisplayName(mode)}提示词`}
                    />
                </div>
                {!expanded && <PromptResizeHandle
                    height={height}
                    min={bounds.min}
                    max={bounds.max}
                    onResize={setManualPromptHeight}
                />}
                <CanvasReferenceFeedback
                    {...referenceCheck}
                    onRetry={referenceCheck.retry}
                    onLocate={(issue) => setReferenceAction({ type: "locate", token: issue.token, key: Date.now() })}
                    onReplace={(issue) => setReferenceAction({ type: "replace", token: issue.token, key: Date.now() })}
                    onLocateNode={onLocateReferenceNode}
                />
                {node.metadata?.generationPreflightError ? (
                    <p role="alert" className="mx-2.5 my-2 whitespace-pre-wrap break-words text-[var(--fs-tiny)]" style={{ color: theme.accent.danger }}>
                        未开始生成：{node.metadata.generationPreflightError}
                    </p>
                ) : null}
                {needsRecoverySection && (onOpenGenerationHistory || onCreateGenerationReplacement) ? (
                    <section aria-label="生成恢复" className="mx-2.5 my-2 text-[var(--fs-tiny)]">
                        <p style={{ color: theme.node.muted }}>可以取回已有结果，或保留原节点、新建节点继续。</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                            {onOpenGenerationHistory ? <Button className="min-h-10" onClick={onOpenGenerationHistory}>查看生成历史</Button> : null}
                            {onCreateGenerationReplacement ? <Button className="min-h-10" onClick={() => onCreateGenerationReplacement(node.id)}>新建节点继续</Button> : null}
                        </div>
                    </section>
                ) : null}
            </>
        );
    };

    const renderVideoToolStrip = () => {
        if (mode === "audio") {
            return (
                <div className="canvas-node-video-tool-strip" data-canvas-audio-tool-strip>
                    <ReferenceToolsPopover
                        canAutoMention={canAutoMention}
                        autoLinkEnabled={autoLinkEnabled}
                        onAutoMention={() => updatePrompt(autoMentionedPrompt)}
                        onAutoLinkEnabledChange={setAutoLinkEnabled}
                        accent={monochromeAccent}
                        compact={false}
                        label="参考"
                        pickConnectActive={pickConnectActive}
                        onTogglePickConnect={() => togglePickConnectTargetNodeId(node.id)}
                    />
                </div>
            );
        }
        if (mode !== "video") return null;
        return null;
    };

    return (
        <CanvasPromptOptimizerDrawer
            open={promptOptimizerOpen}
            prompt={prompt}
            generationMode={mode === "image" || mode === "video" ? mode : "image"}
            targetModel={modelOptionName(config.model) || config.model}
            targetProtocol={priceChannel.modelProfiles?.find((item) => item.model === modelOptionName(config.model))?.protocol || priceChannel.interfaceType}
            config={globalConfig}
            optimizerModel={globalConfig.textModel}
            references={activeReferences}
            provider={promptOptimizerProvider}
            onClose={() => setPromptOptimizerOpen(false)}
            onApply={(nextPrompt) => updatePrompt(nextPrompt)}
        >
            <div
                className="canvas-node-composer canvas-node-composer--libtv"
                style={composerSurfaceStyle}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                onWheel={(event) => event.stopPropagation()}
            >
            {renderComposerHeader(false)}

            {renderVideoToolStrip()}

            <div className="canvas-node-composer-prompt-tools">
                {videoModeState ? (
                    <div className="mr-auto flex min-w-0 items-center">
                        <VideoReferenceModeSwitch state={videoModeState} theme={theme} onSelectMode={handleSelectVideoReferenceMode} onChange={(patch) => onConfigChange(node.id, patch)} />
                    </div>
                ) : null}
                <CanvasPresetPicker mode={mode} skillReferences={skillReferences} open={presetOpen} onOpenChange={setPresetOpen} onSelect={applyPreset} currentPrompt={prompt} appearance="quiet" dense />
                <Tooltip title={pickConnectActive ? "正在点选连线引用（点击画布节点自动连线并插入 @引用，按 Esc 退出）" : "点选连线引用（或按住 Option/Alt 点击画布节点）"}>
                    <button
                        type="button"
                        aria-pressed={pickConnectActive}
                        aria-label="点选连线引用"
                        className="canvas-node-composer-header-action inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5"
                        style={pickConnectActive ? { background: monochromeAccent, color: theme.canvas.background } : undefined}
                        onClick={() => togglePickConnectTargetNodeId(node.id)}
                    >
                        <Link2 className="size-3" />
                        <span className="text-[var(--fs-tiny)] font-medium">点选连线</span>
                    </button>
                </Tooltip>
                <CanvasPromptFontControl />
                {canExpandPrompt ? <button type="button" className="canvas-node-composer-header-action grid size-6 place-items-center rounded-md" onClick={() => setExpandedPromptOpen(true)} aria-label="放大编辑提示词" title="放大编辑提示词"><Maximize2 className="size-3" /></button> : null}
            </div>

            {renderVideoModeWarning()}
            {renderPromptEditor(false)}

            {/* B区 参数区（对应 #98 决策2：默认折叠，手风琴展开）*/}
            {hasVideoPromptTools ? (
                <div className="canvas-node-composer-parameters overflow-hidden">
                    <button
                        type="button"
                        className="canvas-node-composer-parameters-toggle flex w-full items-center gap-1.5 rounded-[var(--r-md)] px-2 py-1 text-[var(--fs-micro)] font-medium transition-colors"
                        style={{ color: theme.node.muted }}
                        onClick={() => setParamsExpanded(!paramsExpanded)}
                        aria-expanded={paramsExpanded}
                        aria-label={paramsExpanded ? "收起参数" : "展开参数"}
                    >
                        <SlidersHorizontal className="size-3" strokeWidth={1.8} />
                        <span className="flex-1 text-left">参数</span>
                        <ChevronDown className={`size-3 transition-transform duration-200 ${paramsExpanded ? "rotate-180" : ""}`} strokeWidth={1.8} />
                    </button>
                    {paramsExpanded ? (
                        <div className="pt-1">
                            {renderVideoPromptTools()}
                        </div>
                    ) : null}
                </div>
            ) : null}

            {renderBillingQuoteError()}
            {renderComposerControls(false)}

            <Modal
                className="canvas-prompt-editor-modal"
                open={expandedPromptOpen}
                afterOpenChange={setExpandedModalRendered}
                title={null}
                footer={null}
                centered
                width={expandedModalSize ? expandedModalSize.width : PROMPT_EDITOR_MODAL_WIDTH}
                style={{ maxWidth: `calc(100vw - ${PROMPT_EDITOR_VIEWPORT_MARGIN}px)` }}
                destroyOnHidden
                onCancel={() => {
                    setExpandedPresetOpen(false);
                    setExpandedPromptOpen(false);
                }}
                styles={{
                    container: { border: 0, borderRadius: "var(--canvas-composer-radius)", padding: 0, overflow: "hidden", background: theme.node.panel, boxShadow: theme.node.shadow },
                    body: { minHeight: 0, padding: 0 },
                }}
            >
                {expandedPromptOpen || expandedModalRendered ? (
                    <div ref={expandedModalRef} className="relative flex min-h-0 flex-col" style={{ ...composerTokens, color: theme.node.text, maxHeight: `calc(100dvh - ${PROMPT_EDITOR_VIEWPORT_MARGIN}px)`, ...(expandedModalSize ? { height: expandedModalSize.height } : null) }}>
                        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
                            <div className="shrink-0 pr-8">{renderComposerHeader(true)}</div>
                            {renderPromptEditor(true, Boolean(expandedModalSize))}
                            {hasVideoPromptTools ? (
                                <div className="canvas-node-composer-parameters shrink-0">
                                    {renderVideoPromptTools()}
                                </div>
                            ) : null}
                            {renderVideoModeWarning()}
                            {renderBillingQuoteError()}
                            <div className="shrink-0">{renderComposerControls(true)}</div>
                        </div>
                        <PromptModalResizeHandle size={expandedModalSize} measure={measureExpandedModalSize} onResize={setExpandedModalSize} accent={theme.node.muted} />
                    </div>
                ) : null}
            </Modal>

            </div>
        </CanvasPromptOptimizerDrawer>
    );
}

function GenerationModeIcon({ mode }: { mode: CanvasNodeGenerationMode }) {
    if (mode === "image") return <ImagePlus className="size-3" />;
    if (mode === "video") return <Video className="size-3" />;
    if (mode === "audio") return <Music2 className="size-3" />;
    return <FileText className="size-3" />;
}

function modeDisplayName(mode: CanvasNodeGenerationMode) {
    if (mode === "image") return "图片";
    if (mode === "video") return "视频";
    if (mode === "audio") return "音频";
    return "文本";
}

function defaultMode(type: CanvasNodeData["type"]): CanvasNodeGenerationMode {
    return type === CanvasNodeType.Text || type === CanvasNodeType.Skill ? "text" : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : "image";
}

export { buildNodeConfig };

function promptPlaceholder(mode: CanvasNodeGenerationMode, hasImageContent: boolean, hasTextContent: boolean, model = "") {
    if (mode === "video") return "描述你想要生成的画面内容，可用 @ 引用图片、视频、音频或角色";
    if (mode === "audio" && isDoubaoAudioVoiceOver(model)) return "填写完整朗读台词（例如：完整台词：“……”），并说明目标时长与氛围";
    if (mode === "audio") return "描述你想要的音频效果，可用 @ 引用音频";
    if (mode === "image") return hasImageContent ? "输入新提示词，重新生成当前图片" : "描述要生成的图片内容";
    return hasTextContent ? "请输入你想要将本段文本修改成什么" : "请输入你想要生成的文本内容";
}

function imagePreferencePatch(key: keyof AiConfig, value: string) {
    if (key === "size") return { ratio: value };
    if (key === "quality") return { quality: value };
    if (key === "count") return { count: String(Number(value) || 1) };
    if (key === "transparentBackground") return { transparentBackground: value };
    return {};
}

function videoPreferencePatch(key: keyof AiConfig, value: string) {
    if (key === "size") return { ratio: value };
    if (key === "videoSeconds") return { seconds: value };
    if (key === "vquality") return { videoQuality: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "videoDraft") return { draft: value };
    return {};
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "videoDraft") return { draft: value };
    if (key === "videoReturnLastFrame") return { returnLastFrame: value };
    if (key === "videoArkPrivateAssetUpload") return { arkPrivateAssetUpload: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    if (key === "audioVoice") return { audioVoice: value };
    if (key === "audioFormat") return { audioFormat: value };
    if (key === "audioSpeed") return { audioSpeed: value };
    if (key === "audioPitch") return { audioPitch: value };
    if (key === "audioVolume") return { audioVolume: value };
    if (key === "audioInstructions") return { audioInstructions: value };
    if (key === "audioLyrics") return { audioLyrics: value };
    return { audioDurationSeconds: value };
}

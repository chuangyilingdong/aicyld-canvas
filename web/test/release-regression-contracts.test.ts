import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildPointsLedgerQuery, dateRangeForPreset, ledgerModelLabel, ledgerSourceLabel, taskTypeLabel } from "../src/pages/points/points-history";
import { normalizeCanvasQuoteInput } from "../src/hooks/use-canvas-generation-quote";
import { parseAssetRecord } from "../src/lib/asset-record";

function source(path: string) {
    return readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
}

function scriptSource(path: string) {
    return readFileSync(new URL(`../scripts/${path}`, import.meta.url), "utf8");
}

function rootScriptSource(path: string) {
    return readFileSync(new URL(`../../scripts/${path}`, import.meta.url), "utf8");
}

function rootSource(path: string) {
    return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

describe("release regression source contracts", () => {
    test("keeps canvas video trim, split, crop, merge and audio separation on native FFmpeg", () => {
        const resources = source("services/api/resources.ts");
        const derive = source("services/video-resource-derive.ts");
        const tools = source("pages/canvas/use-canvas-video-tools.ts");
        const project = source("pages/canvas/project.tsx");
        const trim = source("lib/canvas/canvas-video-inline-trim.ts");
        const handler = rootSource("backend/internal/handler/resource_derive.go");

        expect(resources).toContain("/resources/${encodeURIComponent(id)}/crop");
        expect(resources).toContain("/resources/${encodeURIComponent(id)}/trim");
        expect(resources).toContain('"/resources/merge"');
        expect(derive).toContain("deriveNodeTrimmedVideosViaBackend");
        expect(derive).toContain("deriveNodeSeparatedAudioViaBackend");
        expect(tools).toContain("deriveNodeTrimmedVideosViaBackend");
        expect(tools).toContain("deriveNodeSeparatedAudioViaBackend");
        expect(tools).toContain("deriveMergedVideosViaBackend");
        expect(tools).toContain("deriveNodeCroppedVideoViaBackend");
        expect(tools).not.toContain("trimVideoSegment(");
        expect(tools).not.toContain("extractVideoAudio(");
        expect(tools).not.toContain("removeAudioFromVideo(");
        expect(tools).not.toContain("warmFFmpeg");
        expect(project).toContain("onSplitConfirm={(ranges, durationMs) => void confirmInlineVideoSplit");
        expect(trim).toContain("inlineVideoSplitRanges");
        expect(handler).toContain('r.POST("/resources/:id/crop"');
        expect(handler).toContain('r.POST("/resources/:id/trim"');
        expect(handler).toContain('r.POST("/resources/merge"');
    });

    test("keeps video ratio constraints aligned with the visible reference mode", () => {
        const referenceMode = source("lib/canvas/video-reference-mode.ts");
        const settings = source("lib/video-settings-constraints.ts");
        const panel = source("components/canvas/canvas-node-prompt-panel.tsx");
        expect(referenceMode).toContain("resolveConnectedExplicitVideoFrames");
        expect(settings).toContain("resolveCanvasVideoSettingsConstraints");
        expect(settings).toContain("resolveVideoOperation(counts");
        expect(panel).toContain("connectedImageNodeIds");
        expect(panel).toContain("resolveCanvasVideoSettingsConstraints({");
        expect(panel).toContain("preferredOperation: videoConstraintsOperation");
    });

    test("keeps free local automatic shot splitting wired end to end", () => {
        const media = rootSource("backend/internal/mediatools/video_shots.go");
        const asset = rootSource("backend/internal/asset/video_shots.go");
        const operation = rootSource("backend/internal/operations/canvas_video_shots.go");
        const api = source("services/api/operations.ts");
        const runner = source("pages/canvas/canvas-video-split-shots.ts");
        const tools = source("pages/canvas/use-canvas-video-tools.ts");
        const project = source("pages/canvas/project.tsx");
        const registry = source("lib/canvas/tool-registry/definitions/node-hover-tools.tsx");
        const contextMenu = source("pages/canvas/canvas-project-context-menu.tsx");
        expect(media).toContain("func SplitVideoShots");
        expect(media).toContain("func DetectVideoSceneCuts");
        expect(asset).toContain("func (s *Service) SplitVideoShots");
        expect(operation).toContain('ID:              "canvas.video.split_shots"');
        expect(operation).toContain("canvas.BuildStoryboardNode");
        expect(api).toContain('"canvas.video.split_shots"');
        expect(runner).toContain("refreshLocalCanvasProjectIfChanged");
        expect(tools).toContain("splitVideoShotsFromNode");
        expect(project).toContain("onSplitVideoShots");
        expect(registry).toContain('id: "splitVideoShots"');
        expect(contextMenu).toContain("props.onSplitVideoShots");
    });

    test("keeps unified subject cards compatible without reopening project-character writes", () => {
        const parsed = parseAssetRecord({
            id: "entity-release", kind: "entity", category: "character", title: "林晚", coverUrl: "", tags: [],
            createdAt: "2026-12-08T00:00:00.000Z", updatedAt: "2026-12-08T00:00:00.000Z",
            data: {
                definition: { role: "女主" },
                version: 2,
                locked: true,
                representations: [{ id: "rep-1", role: "primary", resourceId: "res-1" }],
                voice: { voiceProfileId: "voice-1", voiceKey: "nova" },
            },
        });
        expect(parsed.kind).toBe("entity");
        if (parsed.kind === "entity") {
            expect(parsed.data.representations?.[0]?.resourceId).toBe("res-1");
            expect(parsed.data.voice?.profileId).toBe("voice-1");
        }
        const contract = rootSource("backend/internal/asset/entity_card.go");
        const writes = rootSource("backend/internal/asset/library_write.go");
        const handler = rootSource("backend/internal/handler/user_data.go");
        const repository = rootSource("backend/internal/repository/asset_library.go");
        const migration = rootSource("backend/internal/database/local_schema_asset_folders.go");
        expect(contract).toContain("const MaxEntityRepresentations = 8");
        expect(contract).toContain("func validateEntityVersionMonotonic");
        expect(writes).toContain("func (l *Library) validateEntityAssetWrite");
        expect(writes).toContain("项目版本化角色请通过项目角色工作台编辑");
        expect(handler).toContain('queryFlag(c, "includeEntities")');
        expect(repository).toContain("IncludeEntities");
        expect(repository).toContain("COALESCE(primary_version_id, '')");
        expect(migration).toContain("idx_asset_folders_user_parent_name");
    });

    test("keeps the points history page queryable across one year and task dimensions", () => {
        const range = dateRangeForPreset("365d", new Date(2026, 11, 1));
        expect(range.from).toBe("2025-12-02");
        expect(range.to).toBe("2026-12-01");
        const query = buildPointsLedgerQuery({
            filter: "spend",
            page: 3,
            pageSize: 50,
            from: " 2026-01-01 ",
            to: "2026-12-01",
            category: "video",
            modelKey: "rh-wan-3-t2v",
            projectId: "canvas-1",
            taskId: " task-9 ",
        });
        expect(query).toMatchObject({
            filter: "spend",
            limit: 50,
            offset: 100,
            from: "2026-01-01",
            to: "2026-12-01",
            category: "video",
            modelKey: "rh-wan-3-t2v",
            projectId: "canvas-1",
            taskId: "task-9",
        });
        expect(taskTypeLabel({ taskType: "canvas_video", operation: "generate.video" })).toBe("视频生成");
        expect(taskTypeLabel({ taskType: "media_upscale", operation: "upscale" })).toBe("高清放大");
        expect(ledgerModelLabel({ modelDisplayName: "万相 3.0", modelKey: "rh-wan-3-t2v" })).toBe("万相 3.0");
        expect(ledgerSourceLabel("canvas_generate")).toBe("画布生成");
    });

    test("recovers stale assistant UI sessions without reloading the page", () => {
        const api = source("services/api/agent-assistant.ts");
        const operations = source("services/api/operations.ts");
        const preferences = source("stores/use-workspace-preferences-store.ts");
        const retry = source("services/api/agent-ui-session-retry.ts");
        expect(retry).toContain("error.status !== 403");
        expect(api).toContain("withAgentUiSessionRetry");
        expect(api).toContain("fetchWithAgentUiSessionRetry");
        expect(operations).toContain("return withAgentUiSessionRetry");
        expect(preferences).toContain("withAgentUiSessionRetry");
    });

    test("keeps prompt text out of non-text generation quote requests", () => {
        const input = { type: "canvas_video", operation: "reference_to_video", prompt: "长提示词 A", model: "rh-magi-2", input: { prompt: "长提示词 A", referenceImages: [{ id: "img-1" }] } };
        const normalized = normalizeCanvasQuoteInput(input as any);
        expect(normalized?.prompt).toBe("生成");
        expect((normalized?.input as any)?.prompt).toBe("生成");
        expect((normalized?.input as any)?.referenceImages).toEqual([{ id: "img-1" }]);
        expect(normalizeCanvasQuoteInput({ ...input, type: "canvas_text" } as any)?.prompt).toBe("长提示词 A");
    });

    test("keeps assistant model diagnostics queryable by turn without losing first-byte evidence", () => {
        const handler = rootSource("backend/internal/handler/internal_channels.go");
        const aggregator = rootSource("backend/internal/assistantdiagnostics/model_diagnostics.go");
        const proxy = rootSource("agent-host/model-fetch-proxy.mjs");
        expect(handler).toContain('group.GET("/assistant-model-diagnostics"');
        expect(handler).toContain("assistantDiagnosticsWindow");
        expect(handler).toContain("includeAcceptance");
        expect(aggregator).toContain("builtInAcceptanceUserIDs");
        expect(aggregator).toContain("acceptanceChannelPrefix");
        expect(aggregator).toContain("provider_5xx_streak");
        expect(aggregator).toContain("provider_rate_limit_ratio");
        expect(aggregator).toContain("first_byte_latency_streak");
        expect(proxy).toContain("onFirstProgress: markFirstByte");
        expect(proxy).toContain("firstByteMs");
    });

    test("keeps host skill-context mutations bound to the active turn", () => {
        const server = rootSource("agent-host/server.mjs");
        expect(server).toContain("readContext:async (entry,turnId) => ops.opsRequest('GET'");
        expect(server).toContain("undefined,undefined,turnId)");
        expect(server).toContain("changeContext:async (entry,change,turnId) => ops.opsRequest('POST'");
        expect(server).toContain("},undefined,turnId)");
    });

    test("keeps invalid video modes out of live RunningHub price previews", () => {
        const panel = source("components/canvas/canvas-node-prompt-panel.tsx");
        expect(panel).toContain('mode === "video" && videoSubmissionError');
        expect(panel).toContain('if (mode === "text" || (mode === "video" && videoSubmissionError)');
        expect(panel).toContain("submitAttempted || Boolean(videoSubmissionError)");
        expect(panel).toContain('Boolean(mode === "video" && videoSubmissionError)');
    });

    test("keeps audio generation references wired into the backend task", () => {
        const executors = source("pages/canvas/canvas-media-generation-executors.ts");
        const audio = executors.slice(executors.indexOf("export async function executeAudioGeneration"));
        expect(audio).toContain("resolveReferenceLinks,");
        expect(audio).toContain("referenceImages: generationContext.referenceImages");
        expect(audio).toContain("referenceVideos: generationContext.referenceVideos");
        expect(audio).toContain("referenceAudios: generationContext.referenceAudios");
    });

    test("keeps video batches, per-item cancellation and local compliance labels aligned with BeefTV", () => {
        const videoOptions = source("lib/video-generation-options.ts");
        const videoSettings = source("components/video-settings-panel.tsx");
        const executor = source("pages/canvas/canvas-media-generation-executors.ts");
        const batchHook = source("pages/canvas/use-canvas-generation-batches.ts");
        const nodeOutline = source("pages/canvas/project.tsx");
        const editorDialogs = source("pages/canvas/canvas-project-editor-dialogs.tsx");
        const operation = rootSource("backend/internal/operations/canvas_video_derive.go");
        expect(videoOptions).toContain("VIDEO_GENERATION_COUNTS = [1, 2, 3] as const");
        expect(videoOptions).toContain("MAX_VIDEO_GENERATION_COUNT = 15");
        expect(videoSettings).toContain('aria-label="生成条数"');
        expect(videoSettings).toContain("<VideoCountControl");
        expect(executor).toContain("batchControllers");
        expect(executor).toContain("Promise.allSettled");
        expect(executor).toContain("targetCount > 1");
        expect(batchHook).toContain("partitionRetryableBatchItems");
        expect(nodeOutline).toContain("generation.cancelNodeGeneration");
        expect(editorDialogs).toContain("<CanvasAudioStemSeparationDialog");
        expect(editorDialogs).toContain("<CanvasVideoDubbingDialog");
        expect(editorDialogs).toContain("<CanvasVideoTranslationDialog");
        expect(operation).toContain('ID:              "canvas.video.add_label"');
        expect(operation).toContain('Summary:         "给画布视频节点免费添加本地合规标识角标');
        const projectPage = source("pages/canvas/project.tsx");
        expect(projectPage).toContain("if (node.metadata?.seedAudioToolOperation)");
        expect(projectPage).toContain("mediaTools.openAudioStemSeparation(source)");
        expect(projectPage).toContain("mediaTools.openVideoDubbing(source)");
        expect(projectPage).toContain("mediaTools.openVideoTranslation(source)");
        const composer = source("pages/canvas/canvas-assistant-composer.tsx");
        const sidebar = source("pages/canvas/canvas-assistant-sidebar.tsx");
        const mentionInput = source("components/canvas/canvas-resource-mention-textarea.tsx");
        expect(composer).toContain("useAssistantSlashSkill({");
        expect(composer).toContain("<CanvasAssistantSlashMenu");
        expect(composer).toContain("onBeforeKeyDown={slash.handleBeforeKeyDown}");
        expect(sidebar).toContain("onSelectSlashSkill={(skill) => setSelectedSkills");
        expect(mentionInput).toContain("if (onBeforeKeyDown?.(event)) return;");
        const turnView = source("pages/canvas/canvas-assistant-turn.tsx");
        expect(turnView).toContain("resolveTurnComparisonGroup(turn, nodes)");
        expect(turnView).toContain("<CanvasAssistantVersionCompareCard");
        expect(sidebar).toContain("buildCandidatePickPrompt(candidate, action)");
        expect(sidebar).toContain("props.onSetPrimaryVersion?.(candidate.node.id)");
        const assistantSoundSettings = source("pages/settings/assistant-settings-pane.tsx");
        expect(assistantSoundSettings).toContain("TASK_COMPLETION_SOUND_PRESETS.map");
        expect(assistantSoundSettings).toContain('aria-label="任务完成提示音样式"');
        expect(assistantSoundSettings).toContain('aria-label="试听提示音"');
        expect(assistantSoundSettings).toContain("playTaskCompletionChime({ force: true, preset: soundPreset })");
        const promptPanel = source("components/canvas/canvas-node-prompt-panel.tsx");
        expect(promptPanel).toContain("canvas-node-composer-audio-toggle");
        expect(promptPanel).toContain('aria-label={config.videoGenerateAudio === "true" ? "生成声音：已开启，点击关闭" : "生成声音：已关闭，点击开启"}');
        expect(promptPanel).toContain("generateAudio: next");
        const store = rootSource("backend/internal/operations/store.go");
        expect(store).toContain("runsOutsideOperationTx(req.Op)");
        expect(store).toContain('"canvas.video.extract_frames", "canvas.video.separate_audio", "canvas.video.add_label"');
        expect(store).toContain('"canvas.media.upscale", "canvas.video.smart_erase"');
        expect(store).toContain("time.Since(existing.CreatedAt) >= runningReceiptLease(req.Op)");
        expect(store).toContain('Conflict("operation_superseded"');
    });

    test("keeps global styles independent of removed production packages", () => {
        expect(source("styles/globals.css")).not.toContain('@import "shadcn/tailwind.css"');
    });

    test("keeps the canvas UI aligned with BeefTV's compact interaction model", () => {
        const toolbar = source("components/canvas/canvas-node-toolbar.tsx");
        const toolbarSections = source("components/canvas/canvas-video-toolbar-tools.ts");
        const videoSettings = source("components/video-settings-panel.tsx");
        const videoSettingsPopover = source("components/canvas/canvas-video-settings-popover.tsx");
        const createMenu = source("components/canvas/canvas-create-menu.tsx");
        const addNodeDefinitions = source("lib/canvas/tool-registry/definitions/add-node-menu-tools.tsx");

        expect(toolbar).toContain("resolveVideoToolbarSections");
        expect(toolbar).toContain('label: "画质提升"');
        expect(toolbar).toContain('label="视频后期"');
        expect(toolbar).toContain('label="视频设置"');
        expect(toolbar).not.toContain("videoAudioTool");
        expect(toolbarSections).toContain('"extractAudio"');
        expect(toolbarSections).toContain('VIDEO_POST_PRODUCTION_IDS = ["subtitles", "timeline"]');
        expect(videoSettingsPopover).toContain("showTitle={false}");
        expect(videoSettings).not.toContain("DimensionValue");
        expect(videoSettings).toContain("视频时长");
        expect(videoSettings).toContain("grid-cols-3");
        expect(createMenu).toContain("showSearch = false");
        expect(addNodeDefinitions.indexOf("CanvasNodeType.Image")).toBeLessThan(addNodeDefinitions.indexOf("CanvasNodeType.Video"));
        expect(addNodeDefinitions.indexOf("CanvasNodeType.Video")).toBeLessThan(addNodeDefinitions.indexOf("CanvasNodeType.Text"));
        expect(addNodeDefinitions.indexOf("CanvasNodeType.Text")).toBeLessThan(addNodeDefinitions.indexOf("CanvasNodeType.Audio"));
        expect(addNodeDefinitions.indexOf("CanvasNodeType.Audio")).toBeLessThan(addNodeDefinitions.indexOf('id: "director"'));
        expect(addNodeDefinitions.indexOf('id: "director"')).toBeLessThan(addNodeDefinitions.indexOf("CanvasNodeType.Script"));
        expect(addNodeDefinitions).not.toContain('label: "智能剪辑"');
    });

    test("keeps approval shortcuts and command palette focus semantics", () => {
        const inbox = source("components/layout/workspace-approval-inbox.tsx");
        const triage = source("components/layout/workspace-approval-triage.tsx");
        const keyboard = source("lib/approval-keyboard.ts");
        const palette = source("components/layout/workspace-command-palette.tsx");
        expect(keyboard).toContain("isEditableKeyboardTarget");
        expect(keyboard).toContain('key === "arrowdown" || key === "j"');
        expect(keyboard).toContain('key === "a"');
        expect(inbox).toContain("approvalKeyboardCommand");
        expect(inbox).toContain("Shift+A");
        expect(triage).toContain("approvalKeyboardCommand");
        expect(palette).toContain("previousFocusRef");
        expect(palette).toContain('event.key === "Tab"');
        expect(palette).toContain("aria-activedescendant");
        expect(palette).toContain('role="combobox"');
        expect(palette).toContain('role="listbox"');
        expect(palette).toContain('role="option"');
    });

    test("keeps agent follow, takeover and stage telemetry wired end to end", () => {
        const follow = source("pages/canvas/use-canvas-agent-follow.ts");
        const project = source("pages/canvas/project.tsx");
        const world = source("pages/canvas/canvas-project-world-layers.tsx");
        const stream = source("services/canvas-external-writes.ts");
        const controller = source("pages/canvas/use-canvas-viewport-controller.ts");
        const backend = rootSource("backend/internal/operations/canvas_ui_control.go");
        const sse = rootSource("backend/internal/handler/canvas_events_sse.go");
        const preferences = rootSource("backend/internal/workspacesettings/store.go");
        expect(stream).toContain("canvas.agent_activity");
        expect(stream).toContain("subscribeCanvasAgentActivity");
        expect(follow).toContain("subscribeCanvasAgentActivity");
        expect(follow).toContain('addEventListener("pointerdown"');
        expect(follow).toContain('addEventListener("wheel"');
        expect(follow).toContain("jumpToActive");
        expect(follow).toContain("toggleFollow");
        expect(controller).toContain("followCanvasNodes");
        expect(project).toContain("useCanvasAgentFollow(");
        expect(project).toContain("<CanvasAgentFollowHud");
        expect(project).toContain("agentSpotlight={agentFollow.stageSpotlight}");
        expect(world).toContain("<CanvasAgentStageOverlay");
        expect(backend).toContain("PublishActivity");
        expect(backend).toContain("CanvasAgentActivity");
        expect(sse).toContain("canvas.agent_activity");
        expect(preferences).toContain("canvasAgentFollow");
    });

    test("keeps direct-channel model configuration out of ordinary product navigation", () => {
        const sidebar = source("components/layout/workspace-sidebar-nav.tsx");
        const topBar = source("components/layout/workspace-top-bar.tsx");
        const accountCard = source("components/layout/workspace-account-card.tsx");
        const accountBlock = source("components/layout/workspace-account-block.tsx");
        const commandPalette = source("components/layout/workspace-command-palette.tsx");

        expect(sidebar).not.toContain('title: "模型配置"');
        expect(topBar).not.toContain("模型配置");
        expect(accountCard).toContain('to="/settings?section=assistant"');
        expect(accountBlock).toContain('to="/settings?section=assistant"');
        expect(commandPalette).toContain("设置 · 助手设置");
        expect(commandPalette).toContain("设置 · 存储与缓存");
    });

    test("keeps video model-first selection and automatic mode routing", () => {
        const picker = source("components/model-picker.tsx");
        const selection = source("lib/model-selection.ts");
        expect(picker).toContain('input: requirements.capability === "video" || requirements.capability === "audio" ? undefined : requirements.input');
        expect(selection).toContain("operationForModelSelection");
        expect(selection).toContain("first_last_frame");
    });

    test("hides unfinished video retake controls and hard-coded pricing", () => {
        const content = source("components/canvas/canvas-node-content.tsx");
        const retakeStart = content.indexOf("function VideoRetakeNodeContent");
        const retakeEnd = content.indexOf("function ToggleLine", retakeStart);
        expect(retakeStart).toBeGreaterThan(-1);
        expect(retakeEnd).toBeGreaterThan(retakeStart);
        const retake = content.slice(retakeStart, retakeEnd);
        expect(retake).toContain("videoRetakeSegments");
        expect(retake).toContain("videoRetakeReferenceMode");
        expect(retake).toContain("完成前不展示伪控件");
        expect(retake).not.toContain("onClick={() => undefined}");
        expect(retake).not.toContain(">2.5<");
        expect(retake).not.toContain("720P · 1个");
        expect(retake).not.toContain(">高级设置<");
        expect(retake).not.toContain(">1380<");
    });

    test("keeps prompt warnings actionable and retained after confirmation closes", () => {
        const confirmation = source("components/canvas/canvas-billing-confirmation.tsx");
        const executor = source("pages/canvas/use-canvas-generation-executor.ts");
        const orchestration = source("pages/canvas/use-canvas-generation-orchestration.ts");
        const project = source("pages/canvas/project.tsx");
        const store = source("stores/canvas/use-canvas-page-ui-store.ts");
        const actions = source("lib/canvas/canvas-prompt-warning-actions.ts");
        expect(confirmation).toContain("warningActionAvailability");
        expect(confirmation).toContain("定位节点");
        expect(confirmation).toContain("应用建议");
        expect(executor).toContain("recordPromptWarnings");
        expect(executor).toContain("onLocateWarning");
        expect(executor).toContain("onApplyWarning");
        expect(orchestration).toContain("applyPromptWarningSuggestion");
        expect(orchestration).toContain("canvasPromptWarningSuggestion");
        expect(project).toContain("<CanvasPromptWarningCenter");
        expect(store).toContain("recordPromptWarnings");
        expect(actions).toContain("video_duration_exceeded");
        expect(actions).toContain("wan3_missing_no_bgm");
    });

    test("keeps the long-duration slider and direct image format picker", () => {
        expect(source("components/video-settings-panel.tsx")).toContain("contiguousDurationRange");
        expect(source("components/canvas/canvas-image-settings-popover.tsx")).toContain("CanvasImageFormatPicker");
        expect(source("components/canvas/canvas-node-prompt-panel.tsx")).toContain("<CanvasImageFormatPicker");
    });

    test("keeps model names free of channel subtitles", () => {
        expect(source("pages/settings/model-default-grid.tsx")).not.toContain("model-default-select-channel");
        const picker = source("components/model-picker.tsx");
        expect(picker).not.toContain("<ModelProviderMenu");
        expect(picker).not.toContain("默认供应商");
    });

    test("keeps media preview images fully contained in the available stage", () => {
        const viewer = source("components/canvas/canvas-node-media-viewer.tsx");
        expect(viewer).toContain('data-testid="canvas-media-stage"');
        expect(viewer).toContain('className="absolute inset-0 block h-full w-full object-contain"');
    });

    test("whole-film exposes model selection and submits image references in reference mode", () => {
        const board = source("pages/projects/detail/smart-film-production-board.tsx");
        const hook = source("pages/projects/detail/use-smart-film-whole-film.ts");
        expect(board).toContain('<ModelPicker config={config} capability="video"');
        expect(board).toContain("!modelError");
        expect(hook).toContain("modelCompatibilityError");
        expect(hook).toContain("resolveCompatibleModel(effectiveConfig, model, modelRequirements)");
        expect(hook).toContain('videoEditOperation: "reference_to_video"');
        expect(source("pages/projects/detail/smart-film-whole-film-prompt.ts")).toContain("taskPrompt");
        expect(source("pages/projects/detail/smart-film-whole-film-prompt.ts")).not.toContain("smartFilmSkillStagePrompt");
        expect(board).toContain("整片视频提示词 · 可编辑");
        expect(board).toContain("技能规范会在提交时自动附加");
    });

    test("keeps per-shot video prompt saving independent from storyboard readiness", () => {
        const board = source("pages/projects/detail/smart-film-production-board.tsx");
        expect(board).toContain('disabled={busy || !dirty}');
        expect(board).not.toContain('disabled={busy || !dirty || !ready}');
        expect(board).toContain('const storyboardReady = shots.length > 0 && readyCount === shots.length');
        expect(board).toContain('disabled={!canGenerate}');
    });

    test("keeps workspace video default audio complete and source-backed", () => {
        const config = source("lib/canvas/canvas-generation-config.ts");
        const store = source("stores/use-workspace-preferences-store.ts");
        const preferenceApi = source("services/api/workspace-preferences.ts");
        const settings = source("pages/settings/assistant-settings-pane.tsx");
        expect(config).toContain("resolveCanvasVideoAudio");
        expect(config).toContain("requestedVideoAudio ?? generationDefaults.videoGenerateAudio");
        expect(config).toContain("resolveWorkspaceVideoAudioOverride");
        expect(preferenceApi).toContain('normalized === "on" || normalized === "off" || normalized === "model"');
        expect(store).toContain('"/assistant/workspace-preferences"');
        expect(settings).toContain('aria-label="视频默认声音"');
        expect(settings).toContain("节点上手动切换仍然优先");
        const handler = readFileSync(new URL("../../backend/internal/handler/assistant_settings.go", import.meta.url), "utf8");
        expect(handler).toContain("workspacePreferences.Update(userID, req)");
        expect(handler).toContain("DisallowUnknownFields");
        const backendStore = readFileSync(new URL("../../backend/internal/workspacesettings/store.go", import.meta.url), "utf8");
        expect(backendStore).toContain('case "model", "on", "off"');
        expect(backendStore).toContain('"users", userKey(userID), preferencesFileName');
    });

    test("does not require a production budget before using the assistant", () => {
        const sidebar = source("pages/canvas/canvas-assistant-sidebar.tsx");
        expect(sidebar).not.toContain("CanvasAssistantMandateCard");
        expect(sidebar).not.toContain("设置预算");
        expect(sidebar).not.toContain("正在读取制作预算");
    });
    test("keeps external agent spend guardrails fail-closed and wired", () => {
        const api = source("services/api/agent-guardrails.ts");
        expect(api).toContain('"/agent-clients/guardrails"');
        expect(api).toContain("updateExternalAgentGuardrails");
        const ui = source("pages/agents/external-guardrail-section.tsx");
        expect(ui).toContain('"propose_only"');
        expect(ui).toContain("今日预估消耗");
        const guard = readFileSync(new URL("../../backend/internal/operations/external_guardrail.go", import.meta.url), "utf8");
        expect(guard).toContain("ExternalGuardrailModePropose");
        expect(guard).toContain("external_budget_price_unknown");
        expect(guard).toContain("ReserveExternalEstimatedSpend");
        const app = readFileSync(new URL("../../backend/internal/app/external_generation.go", import.meta.url), "utf8");
        expect(app).toContain("quoteExternalGeneration");
        expect(app).toContain("ReserveExternalEstimatedSpend");
    });

    test("keeps quote reference counts in the task contract", () => {
        const generation = source("services/api/generation-task.ts");
        expect(generation).toContain("quoteReferenceCounts");
        expect(generation).toContain("quote-image-");
    });

    test("keeps video modes selectable before media and validates on submit", () => {
        const promptPanel = source("components/canvas/canvas-node-prompt-panel.tsx");
        const configPanel = source("components/canvas/canvas-config-node-panel.tsx");
        const css = source("styles/globals.css");
        expect(promptPanel).toContain("videoSubmissionError");
        expect(promptPanel).toContain("visibleVideoSubmissionError");
        expect(promptPanel).toContain("videoModelFamilyOperations");
        expect(promptPanel).not.toContain("videoOperationRequirementHint");
        expect(promptPanel).not.toContain("需参考素材");
        expect(configPanel).not.toContain("videoOperationRequirementHint");
        expect(promptPanel).toContain("canvas-node-composer-actions");
        expect(promptPanel).not.toContain("disabled: Boolean(reason)");
        expect(configPanel).not.toContain("disabled: Boolean(reason)");
        expect(css).toContain(".canvas-node-composer-model");
        expect(css).toMatch(/\.canvas-node-composer-model\s*\{[\s\S]*?min-width:\s*220px/);
        expect(css).toMatch(/\.canvas-node-composer-mode-select\s*\{[\s\S]*?min-width:\s*104px/);
        expect(css).toMatch(/\.canvas-node-composer-actions\s*\{[\s\S]*?flex-wrap:\s*wrap/);
    });

    test("keeps video generation modes separate from post-generation creative tools", () => {
        const promptPanel = source("components/canvas/canvas-node-prompt-panel.tsx");
        const configPanel = source("components/canvas/canvas-config-node-panel.tsx");
        const toolbar = source("components/canvas/canvas-node-toolbar.tsx");
        const creativeTools = source("lib/canvas/video-creative-tools.ts");
        const modelSelection = source("lib/model-selection.ts");
        for (const mode of ["文生视频", "图生视频", "首尾帧", "全能参考", "音频生视频"]) {
            expect(promptPanel).toContain(`{ label: "${mode}"`);
            expect(configPanel).toContain(`{ label: "${mode}"`);
        }
        for (const duplicate of ["视频续写", "局部修改", "元素替换", "运镜调整", "风格迁移"]) {
            expect(promptPanel).not.toContain(`{ label: "${duplicate}"`);
            expect(configPanel).not.toContain(`{ label: "${duplicate}"`);
        }
        expect(promptPanel).not.toContain("参考视频模式");
        expect(promptPanel).not.toContain('{ value: "extend", label: "视频续写" }');
        expect(toolbar).toContain('label="视频二创"');
        expect(toolbar).toContain("canvasVideoCreativeToolOptions.map");
        expect(toolbar).toContain("onReversePrompt(node)");
        expect(creativeTools).toContain('value: "extend"');
        expect(creativeTools).toContain('value: "inpaint"');
        expect(creativeTools).toContain('value: "replace_element"');
        expect(creativeTools).toContain('label: "视频局部修改"');
        expect(creativeTools).toContain("input: { imageCount: 1, videoCount: 1, audioCount: 0, characterCount: 0 }");
        expect(modelSelection).toContain("元素替换至少需要 1 张替换素材图");
    });

    test("keeps image settings controls free of explanatory helper paragraphs", () => {
        expect(source("components/image-settings-panel.tsx")).not.toContain("按实际批次计费");
        expect(source("components/image-settings-panel.tsx")).not.toContain("悠船质量对应");
        expect(source("components/image-size-picker.tsx")).not.toContain("画面尺寸由比例和版本决定");
        expect(source("components/seedream-settings.tsx")).not.toContain("按实际出图收费");
    });

    test("does not show a one-option adaptive ratio selector", () => {
        const settings = source("components/video-settings-panel.tsx");
        expect(settings).toContain("videoRatioLabel(value)");
        expect(settings).toContain("profile.ratios.length > 1");
    });

    test("keeps every image ratio selected and groups automatic sizing with the ratio choices", () => {
        const picker = source("components/image-size-picker.tsx");
        const pickerCss = source("components/image-size-picker.css");
        const formatPicker = source("components/canvas/canvas-image-settings-popover.tsx");
        const globals = source("styles/globals.css");
        expect(picker).toContain("active?.ratio === preset.ratio");
        expect(picker).toContain("image-size-auto-option");
        expect(picker).not.toContain('className="image-size-auto"');
        expect(pickerCss).toContain("button.is-selected");
        expect(pickerCss).toContain("box-shadow: inset 0 0 0 1px var(--library-selected-stroke) !important");
        expect(formatPicker).toContain("canvas-image-format-option");
        expect(formatPicker).toContain("setOpen(false)");
        expect(globals).toContain('.canvas-image-format-option:hover:not([aria-selected="true"])');
        expect(source("components/image-settings-panel.tsx")).toContain("高级参数");
    });

    test("keeps one newest-first project library instead of split project groups", () => {
        const library = source("pages/canvas/index.tsx");
        const order = source("lib/canvas/canvas-project-library-order.ts");
        expect(library).toContain("mergeCanvasProjectLibraryEntries");
        expect(library).not.toContain(">成片项目<");
        expect(library).not.toContain(">项目画布<");
        expect(order).toContain('kind: "studio"');
        expect(order).toContain('kind: "canvas"');
        expect(order).toContain("new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()");
    });

    test("keeps smart-film asset pagination and server-side cost previews wired", () => {
        const picker = source("components/assets/asset-library-picker-modal.tsx");
        const cachedImage = source("components/cached-resource-image.tsx");
        const resourceCache = source("services/resource-blob-cache.ts");
        const createPage = source("pages/smart-film/batch-new.tsx");
        const detailPage = source("pages/smart-film/batch-detail.tsx");
        const scriptGeneration = source("pages/smart-film/smart-film-script-generation.ts");
        const referenceLimits = source("pages/smart-film/smart-film-reference-limits.ts");
        expect(picker).toContain("placeholderData: (previousData) => previousData");
        expect(picker).toContain("if (!remoteEnabled || !remoteQuery.data) return;");
        expect(picker).toContain("if (useRemoteItems) return activeSourceItems;");
        expect(picker).toContain("setRemotePage(1);");
        expect(picker).toContain("remoteQuery.isPlaceholderData");
        expect(picker).toContain("thumbnailWidth={480}");
        expect(cachedImage).toContain("cacheResourceThumbnailObjectUrl");
        expect(resourceCache).toContain("getResourceThumbnailBlob");
        expect(createPage).toContain("previewSmartFilmBatchCost(request)");
        expect(createPage).not.toContain("budgetPoints");
        expect(createPage).toContain("smart-film-batch-quote");
        expect(createPage).toContain("referenceImages: scriptBundle.referenceImages");
        expect(createPage).toContain("smartFilmScriptReferenceLimit");
        expect(createPage).toContain("按实际 Token 差额退还或补扣");
        expect(createPage).toContain("本次未创建剧本项目");
        expect(detailPage).not.toContain("previewSmartFilmBatchProductionConfig(batch.id");
        expect(detailPage).not.toContain("budgetPoints");
        expect(detailPage).toContain("getSmartFilmBatchCosts(batchId)");
        expect(detailPage).toContain("quoteSmartFilmScripts");
        expect(detailPage).toContain("approveScriptGeneration");
        expect(detailPage).toContain("smart-film-script-generation-error");
        expect(scriptGeneration).toContain("referenceImages: plan.referenceImages");
        expect(scriptGeneration).toContain("quoteGenerationTask(");
        expect(scriptGeneration).toContain("buildBackendGenerationTaskQuoteInput({");
        expect(scriptGeneration).toContain("smartFilmScriptReferenceLimit(input.config, input.config.model)");
        expect(referenceLimits).toContain("SMART_FILM_PLATFORM_REFERENCE_LIMIT = 12");
    });

    test("keeps the unified timeline shell inside one bounded editor surface", () => {
        const timeline = source("components/canvas/canvas-timeline-dialog.tsx");
        expect(timeline).toContain('height: "min(820px, calc(100dvh - 24px))"');
        expect(timeline).toContain('body: { minHeight: 0, flex: "1 1 0px"');
        expect(timeline).toContain("timeline-editor-body flex min-h-0 flex-1 flex-col overflow-hidden");
    });

    test("keeps the paid smart-film E2E guarded and end-to-end", () => {
        const paidE2E = scriptSource("smart-film-script-paid-e2e.ts");
        expect(paidE2E).toContain('process.env.AICYLD_E2E_PAID !== "1"');
        expect(paidE2E).toContain('process.env.AICYLD_E2E_ALLOW_PRODUCTION !== "1"');
        expect(paidE2E).toContain("/api/smart-film-batches/cost-preview");
        expect(paidE2E).toContain("/api/tasks/quote");
        expect(paidE2E).toContain("api.post(`${baseURL}/api/tasks`");
        expect(paidE2E).toContain("settledBillingStatus");
        expect(paidE2E).toContain("parseGeneratedSmartFilmScripts");
    });

    test("keeps the Mureka lyrics field wired from settings through the backend request", () => {
        expect(source("components/audio-settings-panel.tsx")).toContain("歌词（必填）");
        expect(source("lib/audio-generation.ts")).toContain("requiresAudioLyrics");
        expect(source("lib/canvas/canvas-generation-config.ts")).toContain("audioLyrics:");
        expect(source("services/api/generation-task.ts")).toContain("当前歌曲模型需要填写歌词后再提交");
        expect(source("services/api/generation-task.ts")).toContain("audioLyrics: config.audioLyrics");
    });

    test("keeps historical submission repair evidence-gated and dry-run by default", () => {
        const repair = rootScriptSource("repair-historical-submission-unknown.py");
        expect(repair).toContain('parser.add_argument("--apply", action="store_true")');
        expect(repair).toContain("if args.apply and not args.backup");
        expect(repair).toContain("insufficient evidence; left unchanged");
        expect(repair).toContain("WHERE stage = 'submission_unknown'");
        expect(repair).toContain('"regenerate": "allowed"');
    });

    test("keeps storyboard retry noise deduplicated and Seedream reference delivery bounded", () => {
        const board = source("pages/projects/detail/smart-film-production-board.tsx");
        expect(board).toContain("latestFailures");
        expect(board).toContain("仅显示最新一次");
        const protocol = readFileSync(new URL("../../backend/internal/generation/media_policy.go", import.meta.url), "utf8");
        expect(protocol).toContain("seedream-v5-pro/image-to-image");
        expect(protocol).toContain("return 2560");
        expect(protocol).toContain("rhart-video/sparkvideo-2.0-fast/multimodal-video");
        expect(protocol).toContain("return 2048");
        const media = readFileSync(new URL("../../backend/internal/generation/media.go", import.meta.url), "utf8");
        expect(media).toContain("referenceMediaURL(httpsURL, resource, media, policy.ImageMaxEdge)");
        expect(media).toContain("referenceMediaURL(signedURL, resource, media, policy.ImageMaxEdge)");
        const resourceRoute = readFileSync(new URL("../../backend/internal/handler/user_data.go", import.meta.url), "utf8");
        expect(resourceRoute).toContain("serveReferencePreview");
        expect(resourceRoute).toContain('r.GET("/public/resources/:id/file/:filename"');
        expect(resourceRoute.match(/serveReferencePreview\(c, stream\.Body/g)?.length).toBeGreaterThanOrEqual(2);
    });

    test("keeps RunningHub local references on the official binary upload contract", () => {
        const upload = readFileSync(new URL("../../backend/internal/generation/runninghub_media.go", import.meta.url), "utf8");
        const media = readFileSync(new URL("../../backend/internal/generation/media.go", import.meta.url), "utf8");
        const policy = readFileSync(new URL("../../backend/internal/generation/media_policy.go", import.meta.url), "utf8");
        expect(upload).toContain('runningHubMediaUploadPath = "/openapi/v2/media/upload/binary"');
        expect(upload).toContain('DownloadURL string `json:"download_url"`');
        expect(upload).toContain("sha256.Sum256");
        expect(upload).toContain("runningHubMediaCacheTTL = 12 * time.Hour");
        expect(upload).toContain('"Authorization", "Bearer "');
        expect(media).toContain("policy.RunningHubUpload != nil && !resource.UsesObjectStorage()");
        expect(media).toContain("runningHubUploadReferenceURL");
        expect(policy).toContain("policy.RunningHubUpload = runningHubUploadPolicy(input.Config)");
    });

    test("keeps paid media approvals host-scoped and single-use", () => {
        const approvalRoute = rootSource("backend/internal/handler/assistant_tool_approval.go");
        const precheck = rootSource("backend/internal/operations/tool_precheck.go");
        const media = rootSource("backend/internal/operations/canvas_media_process.go");
        const schema = rootSource("backend/internal/database/local_schema.go");
        expect(approvalRoute).toContain("仅内置助手宿主可以执行工具预检");
        expect(approvalRoute).toContain("agent_token_cannot_approve");
        expect(approvalRoute).toContain("dispatchToolApprovalSignal");
        expect(precheck).not.toContain('case "canvas.generation.submit"');
        expect(precheck).toContain("not_paid_tool");
        expect(media).toContain("ConsumeApprovedToolApprovalForCallInTx");
        expect(media).toContain("single-call approval is itself the paid authorization");
        expect(schema).toContain('name: "assistant-tool-approvals"');
        expect(schema).toContain("CurrentSchemaVersion int64 = 57");
        expect(schema).toContain('name: "project-production-policy"');
        expect(schema).toContain('name: "asset-folder-hierarchy"');
    });

    test("keeps hosted assistant model selection user-scoped, pinned per turn, and routed through the Go gateway", () => {
        const preferencesStore = source("stores/use-workspace-preferences-store.ts");
        const configRepository = source("services/model-config-repository.ts");
        const picker = source("pages/canvas/canvas-assistant-model-picker.tsx");
        const pickerContract = source("lib/assistant-model.ts");
        const gateway = rootSource("backend/internal/handler/assistant_model_gateway.go");
        const proxy = rootSource("backend/internal/handler/agent_proxy.go");
        const turnProxy = rootSource("backend/internal/handler/assistant_turn_proxy.go");
        const schema = rootSource("backend/internal/database/local_schema.go");
        const runtimeEnv = rootSource("backend/internal/assistantruntime/env.go");
        const hostProxy = rootSource("agent-host/model-fetch-proxy.mjs");
        expect(preferencesStore).toContain("updateAssistantModel");
        expect(preferencesStore).toContain("withoutModelConfigAutosave");
        expect(configRepository).toContain("export function withoutModelConfigAutosave");
        expect(configRepository).toContain("hostedAssistantModelBaseline");
        expect(configRepository).toContain("configForModelConfigWrite");
        expect(picker).toContain("updateAssistantModel(value)");
        expect(picker).toContain("下一回合生效");
        expect(pickerContract).toContain("locked: false");
        expect(pickerContract).toContain("HOSTED_ASSISTANT_MODEL_PROTOCOLS");
        expect(gateway).toContain('r.POST("/assistant/model-gateway/*path"');
        expect(gateway).toContain('payload["model"] = modelJSON');
        expect(gateway).toContain("assistant_session_mismatch");
        expect(proxy).toContain('r.POST("/assistant/turns", turnProxy.Submit)');
        expect(proxy).toContain('r.GET("/assistant/turns/:turnId/stream", turnProxy.Stream)');
        expect(turnProxy).toContain("resolveAssistantModelRoute");
        expect(turnProxy).toContain("modelRoutes.Ensure");
        expect(turnProxy).toContain('"/turns/stream?canvasId="');
        expect(schema).toContain('name: "assistant-model-routes"');
        expect(runtimeEnv).toContain("BEEFTV_AGENT_MODEL_GATEWAY");
        expect(runtimeEnv).toContain("aicyld-model-gateway");
        expect(hostProxy).toContain("X-Beeftv-Agent-Token");
        expect(hostProxy).toContain("X-Beeftv-Agent-Session");
        expect(turnProxy).toContain('c.JSON(status, gin.H{"code": status, "reason": gatewayErr.Reason, "msg": gatewayErr.Message})');
        const assistantApi = source("services/api/agent-assistant.ts");
        expect(assistantApi).toContain('case "model_not_configured":');
        expect(assistantApi).toContain("所选助手模型已下线或不可用");
    });

    test("keeps reference-capable image models from silently switching families", () => {
        const featureModels = source("lib/canvas/feature-models.ts");
        const executor = source("pages/canvas/canvas-image-generation-executor.ts");
        const generationExecutor = source("pages/canvas/use-canvas-generation-executor.ts");
        const imageTools = source("pages/canvas/use-canvas-image-tools.ts");
        expect(featureModels).toContain("references?: { maxImages?: unknown }");
        expect(featureModels).toContain("maxReferenceImages <= 0");
        expect(featureModels).toContain("models.push(`${channel.id}::${name}`)");
        expect(featureModels).toContain("planImageReferenceModelRoute");
        expect(featureModels).toContain("未提交任务，也未扣费");
        expect(executor).toContain("planImageReferenceModelRoute");
        expect(executor).toContain("capabilityDeclared");
        expect(executor).not.toContain("withPlatformImageEditModel");
        expect(executor).toContain("generationPreflightError");
        expect(generationExecutor).toContain("generation_model_switch_waiting");
        expect(generationExecutor).toContain("切换并重新报价");
        expect(generationExecutor).toContain("hasDeclaredModelCapability");
        expect(imageTools).toContain("configuredModelDisplayName(effectiveConfig, model)");
        expect(imageTools).toContain("本次将使用");
        expect(imageTools).not.toContain("withPlatformImageEditModel");
        expect(imageTools).not.toContain("resolveImageEditModel");
        expect(imageTools).toContain("requestedImageSize");
    });

    test("keeps active summaries and the workspace capsule wired to in-place approvals", () => {
        const summary = rootSource("backend/internal/handler/assistant_active_summary.go");
        const store = source("stores/use-workspace-multi-project-store.ts");
        const capsule = source("components/layout/workspace-running-capsule.tsx");
        const activeProjects = source("components/layout/workspace-active-projects.tsx");
        const topBar = source("pages/canvas/canvas-project-top-bar.tsx");
        const sidebar = source("components/layout/workspace-sidebar-nav.tsx");
        const activeTasks = rootSource("backend/internal/operations/active_canvas_tasks.go");
        const approvalInbox = source("components/layout/workspace-approval-inbox.tsx");
        const approvalTriage = source("components/layout/workspace-approval-triage.tsx");
        const approvalApi = source("services/api/agent-assistant.ts");
        const approvalOperations = rootSource("backend/internal/operations/tool_approval.go");
        const approvalRoutes = rootSource("backend/internal/handler/assistant_tool_approval.go");
        expect(summary).toContain("ListPendingToolApprovalsInTx");
        expect(summary).toContain("ListActiveCanvasTaskCountsInTx");
        expect(summary).toContain('"activeTasks": activeTasks');
        expect(summary).toContain("hostReachable");
        expect(activeTasks).toContain("RunningCount");
        expect(activeTasks).toContain("QueuedCount");
        expect(store).toContain("hostReachable");
        expect(store).toContain("activeTasksByCanvas");
        expect(store).toContain("A temporary host outage must not erase running sessions, task counts or approvals");
        expect(store).toContain("summarizeWorkspaceProjectActivity");
        expect(store).toContain("markCanvasVisited");
        expect(capsule).toContain("待确认 ${approvalCount}");
        expect(capsule).toContain("打开收件箱");
        expect(capsule).toContain("countWorkspaceLiveProjects");
        expect(capsule).toContain("确认放行");
        expect(capsule).toContain("拒绝");
        expect(activeProjects).toContain("buildProjectBuckets");
        expect(activeProjects).toContain("summarizeWorkspaceProjectActivity");
        expect(activeProjects).toContain("仅看进行中");
        expect(activeProjects).toContain("workspace-project-status-dot");
        expect(topBar).toContain("WorkspaceRunningCapsule");
        expect(sidebar).toContain("WorkspaceActiveProjects");
        expect(approvalInbox).toContain("审批收件箱");
        expect(approvalInbox).toContain("批量拒绝");
        expect(approvalInbox).toContain("批量放行");
        expect(approvalInbox).toContain("approvalBatchApproveBlocker");
        expect(approvalInbox).not.toContain("¥");
        expect(approvalInbox).not.toContain("人民币");
        expect(approvalTriage).toContain("WorkspaceApprovalTriageContent");
        expect(approvalTriage).toContain("workspace-approval-stack-wrap");
        expect(approvalTriage).toContain("全部处理");
        expect(approvalTriage).toContain("积分");
        expect(approvalTriage).not.toContain("¥");
        expect(approvalApi).toContain("decideAssistantApprovalsBatch");
        expect(approvalOperations).toContain("DecideToolApprovalsBatchInTx");
        expect(approvalOperations).toContain("ToolApprovalBatchApproveEligibility");
        expect(approvalOperations).toContain("缺少模型信息");
        expect(approvalRoutes).toContain("/assistant/approvals/batch-decide");
        expect(approvalRoutes).toContain("agent_token_cannot_approve");
    });    test("keeps paid generation behind advisory prompt and model prechecks", () => {
        const precheck = rootSource("backend/internal/operations/generation_prompt_precheck.go");
        const configure = rootSource("backend/internal/operations/canvas_node_configure.go");
        const batch = rootSource("backend/internal/operations/canvas_nodes_batch.go");
        const propose = rootSource("backend/internal/operations/ops.go");
        const taskContract = rootSource("backend/internal/task/contracts.go");
        const taskCreation = rootSource("backend/internal/app/task_creation.go");
        const routes = rootSource("backend/internal/handler/routes.go");
        const projectModel = rootSource("backend/internal/model/models_project.go");
        const projectService = rootSource("backend/internal/project/service.go");
        const projectApi = source("services/api/projects.ts");
        const projectSettings = source("pages/projects/detail/settings.tsx");
        const skill = rootSource("backend/internal/agentguide/skilldata/beeftv-canvas/SKILL.md");
        const quoteInput = source("services/api/generation-task.ts");
        const quoteHook = source("hooks/use-canvas-generation-quote.ts");
        const confirmation = source("components/canvas/canvas-billing-confirmation.tsx");
        expect(precheck).toContain("PromptPrecheckWarning");
        expect(precheck).toContain("promptWarnings");
        expect(precheck).toContain("EvaluateGenerationQuotePromptWarnings");
        expect(precheck).toContain("video_ref_images_exceeded");
        expect(precheck).toContain("video_duration_exceeded");
        expect(precheck).toContain("seedance20_timestamp_unstable");
        expect(precheck).toContain("dialogue_pace_too_fast");
        expect(precheck).toContain("bible_video_model_drift");
        expect(precheck).toContain("bible_chained_video_ref");
        expect(configure).toContain("attachSingleNodePromptWarnings");
        expect(batch).toContain("evaluateConfiguredNodesPromptWarnings");
        expect(propose).toContain("attachProposePromptWarnings");
        expect(taskContract).toContain('json:"precheckPrompt,omitempty"');
        expect(taskContract).toContain('json:"precheckParameters,omitempty"');
        expect(taskCreation).toContain("QuoteLocalTaskWithPromptWarnings");
        expect(taskCreation).toContain("promptWarningsForTaskQuote");
        expect(routes).toContain("taskQuoteResponse");
        expect(routes).toContain("PromptWarnings: promptWarnings");
        expect(quoteInput).toContain("precheckPrompt");
        expect(quoteInput).toContain("precheckParameters");
        expect(quoteHook).toContain("delete pricingInput.precheckPrompt");
        expect(confirmation).toContain("提交前提示（建议修正，不阻止继续生成）");
        expect(confirmation).toContain("promptWarnings");
        expect(projectModel).toContain("ProductionPolicy");
        expect(projectModel).toContain("PrimaryVideoModel");
        expect(projectModel).toContain("DraftVideoModel");
        expect(projectModel).toContain("FirstHandAnchorsOnly");
        expect(projectService).toContain("ProductionPolicyForCanvas");
        expect(projectService).toContain("normalizeProjectProductionPolicy");
        expect(projectApi).toContain("ProjectProductionPolicy");
        expect(projectSettings).toContain("整剧制作策略");
        expect(projectSettings).toContain("主力视频模型");
        expect(projectSettings).toContain("试片视频模型");
        expect(projectSettings).toContain("仅使用一手角色/场景母图");
        expect(skill).toContain("promptWarnings");
        expect(skill).toContain("不得把提醒当成已通过");
        expect(skill).toContain("productionPolicy");
        expect(skill).toContain("bible_video_model_drift");
    });
    test("keeps HappyWan Standard and Prime executable end to end", () => {
        const channels = JSON.parse(rootSource("backend/internal/platformchannels/runninghub-default-channels.json")) as Array<{
            id: string;
            models: string[];
            modelProfiles: Array<{ model: string; providerModelKey?: string; capabilityConfig?: { video?: { duration?: { values?: number[] }; references?: { maxImages?: number; maxVideos?: number; maxAudios?: number; maxVideoDurationSeconds?: number }; returnLastFrame?: { supported?: boolean }; operations?: string[] } } }>;
        }>;
        const channel = channels.find((item) => item.id === "aicyld-runninghub");
        const expected = [
            ["rh-happywan-standard-t2v", "alibaba/happywan-standard/text-to-video"],
            ["rh-happywan-standard-i2v", "alibaba/happywan-standard/image-to-video"],
            ["rh-happywan-standard-ref", "alibaba/happywan-standard/reference-to-video"],
            ["rh-happywan-prime-t2v", "alibaba/happywan-prime/text-to-video"],
            ["rh-happywan-prime-i2v", "alibaba/happywan-prime/image-to-video"],
            ["rh-happywan-prime-ref", "alibaba/happywan-prime/reference-to-video"],
        ];
        expect(channel?.models).toEqual(expect.arrayContaining(expected.map(([model]) => model)));
        for (const [model, endpoint] of expected) {
            const item = channel?.modelProfiles.find((profile) => profile.model === model);
            expect(item?.providerModelKey).toBe(endpoint);
            expect(item?.capabilityConfig?.video?.duration?.values).toContain(-1);
            expect(item?.capabilityConfig?.video?.duration?.values).toContain(45);
            expect(item?.capabilityConfig?.video?.returnLastFrame?.supported).toBe(true);
        }
        const reference = channel?.modelProfiles.find((profile) => profile.model === "rh-happywan-prime-ref")?.capabilityConfig?.video;
        expect(reference?.references).toMatchObject({ maxImages: 50, maxVideos: 10, maxAudios: 10, maxVideoDurationSeconds: 45 });
        expect(reference?.operations).toEqual(expect.arrayContaining(["reference_to_video", "inpaint", "extend"]));

        const protocol = rootSource("backend/internal/protocol/builtin.go");
        expect(protocol).toContain('strings.Contains(endpoint, "alibaba/happywan-")');
        expect(protocol).toContain('body["audio"] = request.GenerateAudio');
        expect(protocol).toContain('body["returnLastFrame"]');
        expect(protocol).toContain('body["referenceTaskType"]');
        expect(protocol).toContain('body["duration"] = "auto"');
        const facts = rootSource("backend/internal/billing/client.go");
        expect(facts).toContain("mediaDurationSecondsFromCollections");
        expect(facts).toContain('strings.Contains(normalized, "happywan-")');
    });
    test("canvas LOD memory policy and failure node error UX contracts remain wired", () => {
        const lodThumbnails = source("lib/canvas/canvas-lod-thumbnails.ts");
        expect(lodThumbnails).toContain("MAX_MEMORY_BYTES = 32 * 1024 * 1024");
        expect(lodThumbnails).toContain("clearCanvasLodThumbnails");
        expect(lodThumbnails).toContain("source.close()");

        const lodLayer = source("components/canvas/canvas-lod-layer.tsx");
        expect(lodLayer).toContain("clearCanvasLodThumbnails()");

        const memoryPolicy = source("lib/canvas/canvas-memory-policy.ts");
        expect(memoryPolicy).toContain("normalizeCanvasPreviewTier");
        expect(memoryPolicy).toContain("isVideoHoverPreviewAllowed");

        const errorContent = source("components/canvas/canvas-node-error-content.tsx");
        expect(errorContent).toContain("matchFailureReferenceTargets");
        expect(errorContent).toContain("修改提示词");
        expect(errorContent).toContain("复制分支");
        expect(errorContent).toContain("CanvasHistoryRestoreAction");

        const nodeContent = source("components/canvas/canvas-node-content.tsx");
        expect(nodeContent).toContain("CanvasNodeErrorContent");
        expect(nodeContent).toContain("useCanvasMemoryMode");
    });

    test("canvas inline color grade panel and live preview contracts remain wired", () => {
        const colorGrade = source("lib/canvas/canvas-color-grade.ts");
        expect(colorGrade).toContain("useLiveColorGradeFilter");
        expect(colorGrade).toContain("renderColorGradedBlob");
        expect(colorGrade).toContain("resolveReadableGradeSourceUrl");

        const toolbarTools = source("components/canvas/canvas-image-toolbar-tools.tsx");
        expect(toolbarTools).toContain("colorGrade");
        expect(toolbarTools).toContain("onColorGrade");

        const projectPage = source("pages/canvas/project.tsx");
        expect(projectPage).toContain("CanvasNodeColorGradePanel");
        expect(projectPage).toContain("saveColorGradedImageNode");
        expect(projectPage).toContain("createColorGradeNodeFromImage");
    });

    test("assistant experience keeps video samples, stale proposal recovery, subject-card references and truthful status", () => {
        const compareCard = source("pages/canvas/canvas-assistant-version-compare-card.tsx");
        expect(compareCard).toContain("AssetMediaPreview");
        expect(compareCard).toContain("assistant-compare-inline-player");
        expect(compareCard).toContain("收起");
        const compareModel = source("pages/canvas/canvas-assistant-version-compare.ts");
        expect(compareModel).toContain("videoStorageKey");

        const snapshot = source("pages/canvas/canvas-assistant-proposal-snapshot.ts");
        expect(snapshot).toContain("assistantModel: _assistantModel");
        expect(snapshot).toContain("mediaReviewModel: _mediaReviewModel");
        expect(snapshot).toContain("systemPrompt: _systemPrompt");
        const proposalHook = source("pages/canvas/use-canvas-assistant-proposal.ts");
        expect(proposalHook).toContain("prepareProposalSnapshotWithCanvasCatchup");
        expect(proposalHook).toContain("hydrateLocalModelConfig");

        const directorActions = source("pages/canvas/canvas-assistant-director-actions.ts");
        expect(directorActions).toContain("resolveProposalReproposeAction");
        expect(directorActions).toContain("重新提出方案");
        const turnView = source("pages/canvas/canvas-assistant-turn.tsx");
        expect(turnView).toContain("onReproposeProposal");
        expect(turnView).toContain("statusHeading");
        expect(turnView).toContain('data-tone={statusTone}');
        expect(source("pages/canvas/canvas-assistant-copy.ts")).toContain('"partial_failed"');

        const mentionTextarea = source("components/canvas/canvas-resource-mention-textarea.tsx");
        expect(mentionTextarea).toContain('asset.kind === "entity"');
        expect(mentionTextarea).toContain('"主体卡"');
        expect(source("pages/canvas/canvas-assistant-copy.ts")).toContain("formatAssistantMentionText");

        expect(rootSource("backend/internal/agentops/scope.go")).toContain("ResourceIDs");
        expect(rootSource("backend/internal/handler/assistant_scope.go")).toContain("assistantTurnInputWithAttachments");
        expect(rootSource("backend/internal/operations/media.go")).toContain("已附带 resourceId");
        expect(rootSource("backend/internal/assistantturns/service.go")).toContain("sessionResourceIDs");
        expect(rootSource("backend/internal/operations/generation_proposal_guard.go")).toContain("validateProposedProductionNodesInTx");
        expect(rootSource("backend/internal/database/local_schema.go")).toContain('"assistant-resource-scope"');
    });

    test("assistant history bootstrap is single-flight per canvas session", () => {
        const assistant = source("pages/canvas/use-canvas-assistant.ts");
        expect(assistant).toContain("historyInFlight");
        expect(assistant).toContain("if (run.historyInFlight?.key === key) return run.historyInFlight.promise;");
        expect(assistant).toContain("invalidateHistoryLoad(run)");
        expect(rootSource("agent-host/server.mjs")).toContain("url.pathname === '/active-summary'");
    });
});

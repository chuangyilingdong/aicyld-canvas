package smartfilm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync/atomic"
	"time"

	"infinite-canvas/backend/internal/model"
	localproject "infinite-canvas/backend/internal/project"
	"infinite-canvas/backend/internal/prompts"
	"infinite-canvas/backend/internal/repository"
	localtask "infinite-canvas/backend/internal/task"
)

const (
	defaultInterval          = 3 * time.Second
	defaultLease             = 5 * time.Minute
	workerID                 = "smart-film-worker"
	assetExtractionOperation = "chapter_character_breakdown"
)

// Worker advances durable smart-film production stages. The same queue/lease
// model owns asset extraction and storyboard generation so closing the browser
// cannot interrupt a confirmed batch.
type Worker struct {
	Projects   *localproject.Service
	Repo       *repository.Repository
	SubmitTask func(userID string, req localtask.CreateRequest) (*model.Task, error)
	Log        func(userID, taskID, level, message, payload string) error
	Interval   time.Duration
	Lease      time.Duration
	active     atomic.Bool
}

func New(projects *localproject.Service, repo *repository.Repository, submit func(string, localtask.CreateRequest) (*model.Task, error), log func(string, string, string, string, string) error) *Worker {
	return &Worker{Projects: projects, Repo: repo, SubmitTask: submit, Log: log, Interval: defaultInterval, Lease: defaultLease}
}

func (w *Worker) Start(ctx context.Context) {
	if w == nil || w.Projects == nil || w.Repo == nil || w.SubmitTask == nil {
		return
	}
	if !w.active.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer w.active.Store(false)
		run := func() {
			if err := w.ProcessOnce(ctx); err != nil && w.Log != nil {
				_ = w.Log("system", "", "warn", "多剧本成片 Worker 处理失败", err.Error())
			}
		}
		run()
		interval := w.Interval
		if interval <= 0 {
			interval = defaultInterval
		}
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				run()
			}
		}
	}()
}

func (w *Worker) ProcessOnce(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	items, err := w.Projects.SmartFilmAssetExtractionWorkItems(10)
	if err != nil {
		return err
	}
	for _, item := range items {
		if err := ctx.Err(); err != nil {
			return err
		}
		if item.ConfigurationError != "" {
			_ = w.checkpoint(item, localproject.SmartFilmProductionStageCheckpointRequest{
				Stage: localproject.SmartFilmProductionStepAssets, Status: localproject.SmartFilmProductionStageStatusAttention, Error: item.ConfigurationError,
			})
			continue
		}
		if item.AssetTaskID != "" {
			if err := w.pollAssetExtraction(item); err != nil {
				_ = w.checkpoint(item, localproject.SmartFilmProductionStageCheckpointRequest{
					Stage: localproject.SmartFilmProductionStepAssets, Status: localproject.SmartFilmProductionStageStatusAttention,
					TaskID: item.AssetTaskID, Error: err.Error(),
				})
			}
			continue
		}
		claimed, claimErr := w.Repo.ClaimSmartFilmAssetProductionRun(item.RunID, workerID, w.lease())
		if claimErr != nil || !claimed {
			continue
		}
		task, submitErr := w.submitAssetExtraction(item)
		if submitErr != nil {
			_ = w.checkpoint(item, localproject.SmartFilmProductionStageCheckpointRequest{
				Stage: localproject.SmartFilmProductionStepAssets, Status: localproject.SmartFilmProductionStageStatusAttention, Error: submitErr.Error(),
			})
			continue
		}
		_, _ = w.Projects.CheckpointSmartFilmProductionRun(item.UserID, item.BatchID, item.RunID, localproject.SmartFilmProductionStageCheckpointRequest{
			Stage: localproject.SmartFilmProductionStepAssets, Status: localproject.SmartFilmProductionStageStatusRunning, TaskID: task.ID,
		})
	}
	storyboards, err := w.Projects.SmartFilmStoryboardWorkItems(10)
	if err != nil {
		return err
	}
	for _, item := range storyboards {
		if err := ctx.Err(); err != nil {
			return err
		}
		if item.ConfigurationError != "" {
			_ = w.checkpointStoryboard(item, localproject.SmartFilmProductionStageCheckpointRequest{
				Stage: localproject.SmartFilmProductionStepStoryboard, Status: localproject.SmartFilmProductionStageStatusAttention, Error: item.ConfigurationError,
			})
			continue
		}
		if item.StoryboardTaskID != "" {
			if err := w.pollStoryboard(item); err != nil {
				_ = w.checkpointStoryboard(item, localproject.SmartFilmProductionStageCheckpointRequest{
					Stage: localproject.SmartFilmProductionStepStoryboard, Status: localproject.SmartFilmProductionStageStatusAttention,
					TaskID: item.StoryboardTaskID, Error: err.Error(),
				})
			}
			continue
		}
		claimed, claimErr := w.Repo.ClaimSmartFilmStoryboardProductionRun(item.RunID, workerID, w.lease())
		if claimErr != nil || !claimed {
			continue
		}
		task, submitErr := w.submitStoryboard(item)
		if submitErr != nil {
			_ = w.checkpointStoryboard(item, localproject.SmartFilmProductionStageCheckpointRequest{
				Stage: localproject.SmartFilmProductionStepStoryboard, Status: localproject.SmartFilmProductionStageStatusAttention, Error: submitErr.Error(),
			})
			continue
		}
		_, _ = w.Projects.CheckpointSmartFilmProductionRun(item.UserID, item.BatchID, item.RunID, localproject.SmartFilmProductionStageCheckpointRequest{
			Stage: localproject.SmartFilmProductionStepStoryboard, Status: localproject.SmartFilmProductionStageStatusRunning, TaskID: task.ID,
		})
	}
	return nil
}

func (w *Worker) submitAssetExtraction(item localproject.SmartFilmAssetExtractionWorkItem) (*model.Task, error) {
	channelID, modelName := SplitModelOption(item.TextModel)
	if strings.TrimSpace(modelName) == "" {
		return nil, errors.New("批次没有可用的文本模型")
	}
	config := make(map[string]any, len(item.TextConfig)+2)
	for key, value := range item.TextConfig {
		config[key] = value
	}
	config["model"] = modelName
	if channelID != "" {
		config["channelId"] = channelID
	}
	existingAssetsJSON, _ := json.Marshal(item.ExistingAssets)
	metadata := map[string]any{
		"domainProjectId":         item.ProjectID,
		"chapterId":               item.UnitID,
		"source":                  "smart-film-batch-worker",
		"operation":               assetExtractionOperation,
		"clientOperationId":       smartFilmStageOperationID("assets", item.RunID, item.Attempts),
		"promptTemplateOperation": prompts.OperationChapterAssetsExtract,
		"promptTemplateVariables": map[string]string{
			"项目名称": item.ProjectName,
			"章节名称": item.ScriptTitle,
			"项目画风": DefaultString(item.ProjectStyle, "项目尚未指定画风，保持视觉描述中性、可执行。"),
			"已有资产": string(existingAssetsJSON),
			"章节正文": item.ScriptContent,
		},
	}
	addSmartFilmSkillMetadata(metadata, item.SkillID, item.SkillVersionID, item.SkillContentHash, item.SkillContext)
	input := map[string]any{
		"mode": "text", "prompt": "章节资产提取", "config": config,
		"metadata": metadata,
	}
	return w.SubmitTask(item.UserID, localtask.CreateRequest{
		ProjectID: item.ProjectID, Type: "canvas_text", Operation: "chapter_character_breakdown",
		Prompt: "章节资产提取", Model: modelName, LogicalModelID: item.LogicalModelID, Input: input,
	})
}

func (w *Worker) pollAssetExtraction(item localproject.SmartFilmAssetExtractionWorkItem) error {
	task, err := w.Repo.TaskForUser(item.UserID, item.AssetTaskID)
	if err != nil {
		return fmt.Errorf("读取资产提取任务失败：%w", err)
	}
	switch task.Status {
	case model.TaskStatusQueued, model.TaskStatusRunning:
		_ = w.Repo.RenewSmartFilmAssetProductionLease(item.RunID, workerID, w.lease())
		return nil
	case model.TaskStatusFailed, model.TaskStatusCancelled:
		return errors.New(DefaultString(task.Error, "资产提取任务失败"))
	case model.TaskStatusSucceeded:
		created, createErr := w.applyAssetExtraction(item, task)
		if createErr != nil {
			return createErr
		}
		if markErr := w.markAssetsExtracted(item); markErr != nil {
			return markErr
		}
		status := localproject.SmartFilmProductionStageStatusReady
		pending, pendingErr := w.Repo.PendingProjectAssetCandidateCount(item.ProjectID, item.UnitID)
		if pendingErr != nil {
			return pendingErr
		}
		if pending == 0 {
			status = localproject.SmartFilmProductionStageStatusConfirmed
		}
		_, _ = w.Projects.CheckpointSmartFilmProductionRun(item.UserID, item.BatchID, item.RunID, localproject.SmartFilmProductionStageCheckpointRequest{
			Stage: localproject.SmartFilmProductionStepAssets, Status: status,
			TaskID: task.ID, ResourceCount: len(created),
		})
		return nil
	default:
		return fmt.Errorf("资产提取任务状态不可处理：%s", task.Status)
	}
}

func (w *Worker) markAssetsExtracted(item localproject.SmartFilmAssetExtractionWorkItem) error {
	batch, err := w.Projects.SmartFilmBatch(item.UserID, item.BatchID)
	if err != nil {
		return err
	}
	_, err = w.Projects.UpdateSmartFilmBatchScript(item.UserID, item.BatchID, item.ScriptID, localproject.UpdateSmartFilmBatchScriptRequest{
		Title: item.ScriptTitle, Content: item.ScriptContent, Status: localproject.SmartFilmScriptStatusAssetsExtracted,
		ExpectedRevision: batch.Revision,
	})
	return err
}

func (w *Worker) applyAssetExtraction(item localproject.SmartFilmAssetExtractionWorkItem, task *model.Task) ([]model.ProjectAssetCandidate, error) {
	var result struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal([]byte(task.ResultJSON), &result); err != nil {
		return nil, fmt.Errorf("资产提取结果无法读取：%w", err)
	}
	payload, err := DecodeJSONObject(result.Text)
	if err != nil {
		return nil, err
	}
	candidates := assetExtractionCandidateInputs(item, payload)
	if len(candidates) == 0 {
		return nil, nil
	}
	created, err := w.Projects.CreateProjectAssetCandidates(item.UserID, item.ProjectID, localproject.CreateAssetCandidatesRequest{
		Candidates: candidates, Source: localproject.AssetCandidateSourceChapterCharacter, SourceTaskID: task.ID,
	})
	if err != nil {
		return nil, err
	}
	if err := w.bindInputProductCandidate(item, created); err != nil {
		return nil, err
	}
	return created, nil
}

func assetExtractionCandidateInputs(item localproject.SmartFilmAssetExtractionWorkItem, payload map[string]any) []localproject.AssetCandidateInput {
	candidates := make([]localproject.AssetCandidateInput, 0)
	known := make(map[string]struct{}, len(item.ExistingAssets))
	for _, asset := range item.ExistingAssets {
		known[smartFilmCandidateIdentity(asset.Title, asset.Category)] = struct{}{}
	}
	characterCount := len(JSONArray(payload["characters"]))
	skipExtractedCharacters := item.FixedCharacterCount > 0 && item.FixedCharacterCount >= characterCount
	for _, raw := range JSONArray(payload["characters"]) {
		if skipExtractedCharacters {
			break
		}
		details := JSONMap(raw)
		name := strings.TrimSpace(JSONString(details["name"]))
		if name == "" {
			continue
		}
		if _, exists := known[smartFilmCandidateIdentity(name, "character")]; exists {
			continue
		}
		candidates = append(candidates, localproject.AssetCandidateInput{UnitID: item.UnitID, Name: name, Category: "character", Details: details})
	}
	for _, group := range []struct {
		key      string
		category string
	}{{"scenes", "environment"}, {"props", "prop"}} {
		for _, raw := range JSONArray(payload[group.key]) {
			details := JSONMap(raw)
			name := strings.TrimSpace(JSONString(details["name"]))
			if name == "" {
				continue
			}
			if _, exists := known[smartFilmCandidateIdentity(name, group.category)]; exists {
				continue
			}
			candidates = append(candidates, localproject.AssetCandidateInput{UnitID: item.UnitID, Name: name, Category: group.category, Details: details})
		}
	}
	return candidates
}

func (w *Worker) bindInputProductCandidate(item localproject.SmartFilmAssetExtractionWorkItem, candidates []model.ProjectAssetCandidate) error {
	productAssets := make([]localproject.SmartFilmStoryboardAsset, 0)
	for _, asset := range item.ExistingAssets {
		if asset.InputRole == "product" && asset.VisualReference {
			productAssets = append(productAssets, asset)
		}
	}
	if len(candidates) == 0 || len(productAssets) == 0 {
		return nil
	}
	alias := smartFilmProductAliasForWorker(item, candidates)
	if alias == "" {
		return nil
	}
	for _, candidate := range candidates {
		if candidate.Category != model.AssetCategoryProp || !strings.EqualFold(strings.TrimSpace(candidate.Name), alias) {
			continue
		}
		if candidate.Status != "pending_confirmation" {
			return nil
		}
		_, err := w.Projects.ConfirmProjectAssetCandidate(item.UserID, item.ProjectID, candidate.ID, localproject.ConfirmProjectAssetCandidateRequest{AssetID: productAssets[0].ID})
		return err
	}
	return nil
}

func smartFilmProductAliasForWorker(item localproject.SmartFilmAssetExtractionWorkItem, candidates []model.ProjectAssetCandidate) string {
	names := make(map[string]struct{})
	for assetID, role := range item.InputAssetRoles {
		if strings.TrimSpace(role) != "product" {
			continue
		}
		name := smartFilmMeaningfulInputNameForWorker(item.InputAssetNames[assetID])
		if name != "" {
			names[name] = struct{}{}
		}
	}
	if len(names) == 1 {
		for name := range names {
			return name
		}
	}
	if len(names) > 0 || strings.TrimSpace(item.ProjectName) == "" {
		return ""
	}
	projectKey := strings.ToLower(strings.TrimSpace(item.ProjectName))
	best := ""
	for _, candidate := range candidates {
		if candidate.Category != model.AssetCategoryProp {
			continue
		}
		name := strings.TrimSpace(candidate.Name)
		if name != "" && strings.Contains(projectKey, strings.ToLower(name)) && len(name) > len(best) {
			best = name
		}
	}
	return best
}

func smartFilmMeaningfulInputNameForWorker(value string) string {
	name := strings.TrimSpace(value)
	switch model.AssetCandidateNameKey(name) {
	case "", "生成图片", "图片", "未命名", "未命名图片", "image", "untitled", "产品", "道具", "场景", "资产", "人物", "角色":
		return ""
	default:
		return name
	}
}

func smartFilmCandidateIdentity(title, category string) string {
	return strings.ToLower(strings.TrimSpace(category)) + "\x00" + model.AssetCandidateNameKey(title)
}

func (w *Worker) submitStoryboard(item localproject.SmartFilmStoryboardWorkItem) (*model.Task, error) {
	channelID, modelName := SplitModelOption(item.TextModel)
	if modelName == "" {
		return nil, errors.New("批次没有可用的文本模型")
	}
	config := make(map[string]any, len(item.TextConfig)+2)
	for key, value := range item.TextConfig {
		config[key] = value
	}
	config["model"] = modelName
	if channelID != "" {
		config["channelId"] = channelID
	}
	assetsJSON, _ := json.Marshal(item.Assets)
	prompt := storyboardPrompt(item, assetsJSON)
	metadata := map[string]any{
		"domainProjectId": item.ProjectID, "chapterId": item.UnitID,
		"source": "smart-film-batch-worker", "clientOperationId": smartFilmStageOperationID("storyboard", item.RunID, item.Attempts),
	}
	addSmartFilmSkillMetadata(metadata, item.SkillID, item.SkillVersionID, item.SkillContentHash, item.SkillContext)
	input := map[string]any{
		"mode": "text", "prompt": prompt, "config": config,
		"canvasAssets": item.Assets,
		"requirements": "可使用当前项目已确认资产和未生成资产图的文字设定；每个镜头只绑定实际出现在画面中的角色、场景和道具。",
		"shotCount":    item.ShotCount, "shotDurationSeconds": item.ShotDurationSeconds,
		"shotDurationsSeconds":  item.ShotDurationsSeconds,
		"targetDurationSeconds": item.TargetDurationSeconds,
		"metadata":              metadata,
	}
	return w.SubmitTask(item.UserID, localtask.CreateRequest{
		ProjectID: item.ProjectID, Type: "canvas_text", Operation: "storyboard",
		Prompt: prompt, Model: modelName, LogicalModelID: item.LogicalModelID, Input: input,
	})
}

func (w *Worker) pollStoryboard(item localproject.SmartFilmStoryboardWorkItem) error {
	task, err := w.Repo.TaskForUser(item.UserID, item.StoryboardTaskID)
	if err != nil {
		return fmt.Errorf("读取分镜任务失败：%w", err)
	}
	switch task.Status {
	case model.TaskStatusQueued, model.TaskStatusRunning:
		_ = w.Repo.RenewSmartFilmStoryboardProductionLease(item.RunID, workerID, w.lease())
		return nil
	case model.TaskStatusFailed, model.TaskStatusCancelled:
		return errors.New(DefaultString(task.Error, "分镜任务失败"))
	case model.TaskStatusSucceeded:
		shots, err := w.applyStoryboard(item, task)
		if err != nil {
			return err
		}
		if err := w.markStoryboardReady(item); err != nil {
			return err
		}
		_, _ = w.Projects.CheckpointSmartFilmProductionRun(item.UserID, item.BatchID, item.RunID, localproject.SmartFilmProductionStageCheckpointRequest{
			Stage: localproject.SmartFilmProductionStepStoryboard, Status: localproject.SmartFilmProductionStageStatusReady,
			TaskID: task.ID, ResourceCount: len(shots),
		})
		return nil
	default:
		return fmt.Errorf("分镜任务状态不可处理：%s", task.Status)
	}
}

func (w *Worker) markStoryboardReady(item localproject.SmartFilmStoryboardWorkItem) error {
	batch, err := w.Projects.SmartFilmBatch(item.UserID, item.BatchID)
	if err != nil {
		return err
	}
	_, err = w.Projects.UpdateSmartFilmBatchScript(item.UserID, item.BatchID, item.ScriptID, localproject.UpdateSmartFilmBatchScriptRequest{
		Title: item.ScriptTitle, Content: item.ScriptContent, Status: localproject.SmartFilmScriptStatusStoryboardReady,
		ExpectedRevision: batch.Revision,
	})
	return err
}

func (w *Worker) applyStoryboard(item localproject.SmartFilmStoryboardWorkItem, task *model.Task) ([]model.Shot, error) {
	payload, err := storyboardTaskPayload(task)
	if err != nil {
		return nil, err
	}
	rows := JSONArray(payload["rows"])
	if len(rows) == 0 {
		rows = JSONArray(payload["shots"])
	}
	if len(rows) == 0 {
		return nil, errors.New("分镜任务没有返回镜头行")
	}
	project, err := w.Projects.Owned(item.UserID, item.ProjectID)
	if err != nil {
		return nil, err
	}
	shots := make([]localproject.ReplaceProjectUnitShotInput, 0, len(rows))
	for index, raw := range rows {
		row := JSONMap(raw)
		if err := validateStoryboardCharacterBindings(row, item.Assets); err != nil {
			return nil, fmt.Errorf("第 %d 镜人物引用无效：%w", index+1, err)
		}
		durationSeconds := rowFloat(row["durationSeconds"])
		// Batch configuration is the execution contract. Model output may round or
		// ignore durations, but it must not override the user-confirmed per-shot plan.
		if len(item.ShotDurationsSeconds) > index {
			durationSeconds = item.ShotDurationsSeconds[index]
		}
		if durationSeconds <= 0 {
			durationSeconds = item.ShotDurationSeconds
		}
		if durationSeconds <= 0 {
			durationSeconds = 5
		}
		durationMs := int64(durationSeconds * 1000)
		plot := DefaultString(rowString(row["plotDescription"]), rowString(row["description"]))
		if strings.TrimSpace(plot) == "" {
			plot = fmt.Sprintf("镜头 %d", index+1)
		}
		description := DefaultString(rowString(row["visualPrompt"]), plot)
		assetIDs, assetVersions, assetRoles := storyboardRowAssets(row, item.Assets)
		imagePrompt := withAssetMentions(sanitizeAssetMentions(rowString(row["imageGenerationPrompt"]), assetIDs), assetIDs, item.Assets)
		videoPrompt := withAssetMentions(sanitizeAssetMentions(rowString(row["videoMotionPrompt"]), assetIDs), assetIDs, item.Assets)
		shots = append(shots, localproject.ReplaceProjectUnitShotInput{
			CreateProjectShotRequest: localproject.CreateProjectShotRequest{
				UnitID: item.UnitID, Title: fmt.Sprintf("镜头 %d", index+1), Description: description,
				Position: index, DurationMs: durationMs,
				Revision: localproject.ShotRevisionInput{
					PlotDescription: plot, Action: storyboardAction(row), Dialogue: rowString(row["dialogue"]),
					ShotSize: rowString(row["shotSize"]), CameraAngle: rowString(row["camera"]),
					CameraMovement: rowString(row["motion"]), DurationMs: durationMs, ImagePrompt: imagePrompt,
					VideoPrompt: videoPrompt, NegativePrompt: rowString(row["negativePrompt"]),
					ContinuityNotes: rowString(row["continuityOut"]),
					ActionBeats:     actionBeats(row), AssetRoles: assetRoles,
				},
			},
			AssetVersionIDs: assetVersions,
		})
	}
	existing, err := w.Repo.ProjectUnitShots(item.ProjectID, item.UnitID)
	if err != nil {
		return nil, err
	}
	expected := make([]string, 0, len(existing))
	for _, shot := range existing {
		expected = append(expected, shot.ID)
	}
	return w.Projects.ReplaceProjectUnitShots(item.UserID, item.ProjectID, item.UnitID, localproject.ReplaceProjectUnitShotsRequest{
		Shots: shots, ExpectedShotIDs: expected, ExpectedRevision: project.Revision, SourceTaskID: task.ID,
	})
}

func (w *Worker) checkpointStoryboard(item localproject.SmartFilmStoryboardWorkItem, req localproject.SmartFilmProductionStageCheckpointRequest) error {
	_, err := w.Projects.CheckpointSmartFilmProductionRun(item.UserID, item.BatchID, item.RunID, req)
	return err
}

func (w *Worker) checkpoint(item localproject.SmartFilmAssetExtractionWorkItem, req localproject.SmartFilmProductionStageCheckpointRequest) error {
	_, err := w.Projects.CheckpointSmartFilmProductionRun(item.UserID, item.BatchID, item.RunID, req)
	return err
}

func (w *Worker) lease() time.Duration {
	if w == nil || w.Lease <= 0 {
		return defaultLease
	}
	return w.Lease
}

func storyboardTaskPayload(task *model.Task) (map[string]any, error) {
	if task == nil {
		return nil, errors.New("分镜任务不存在")
	}
	var result struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal([]byte(task.ResultJSON), &result); err != nil {
		return nil, fmt.Errorf("分镜结果无法读取：%w", err)
	}
	if strings.TrimSpace(result.Text) == "" {
		return DecodeJSONObject(task.ResultJSON)
	}
	return DecodeJSONObject(result.Text)
}

func storyboardPrompt(item localproject.SmartFilmStoryboardWorkItem, assetsJSON []byte) string {
	durationRule := fmt.Sprintf("单镜时长约 %.1f 秒", item.ShotDurationSeconds)
	if len(item.ShotDurationsSeconds) > 0 {
		durationRule = fmt.Sprintf("逐镜时长按顺序为 %v 秒", item.ShotDurationsSeconds)
	}
	countRule := fmt.Sprintf("严格输出 %d 个镜头", item.ShotCount)
	if item.ShotCount <= 0 {
		countRule = "根据剧情节奏和整片目标时长智能决定镜头数量"
	}
	if item.TargetDurationSeconds > 0 && item.ShotCount <= 0 {
		durationRule = fmt.Sprintf("整片目标总时长约 %.1f 秒；请合理拆分镜头，单镜头时长不得超过视频模型能力上限", item.TargetDurationSeconds)
	}
	return strings.Join([]string{
		"你是影视分镜导演和 AI 视频提示词专家。只基于本条独立剧本创作，不要引用其他批次或项目内容。",
		"【剧情】\n" + item.ScriptContent,
		"【项目画风】\n" + DefaultString(item.ProjectStyle, "保持视觉描述中性、可执行。"),
		"【当前可用资产】\n" + string(assetsJSON),
		"【执行约束】\n- " + durationRule + "\n- " + countRule + "\n- visualReference=true 表示有资产图，可作为视觉参考；visualReference=false 是仅文字设定，必须使用其 prompt/definition 理解角色、场景和道具。\n- characters 必须原样填写当前可用人物资产的 title，不得改写人物名称或使用泛称。\n- 每个镜头只绑定实际出现的角色、场景和道具；禁止把全部资产无差别塞入每个镜头。\n- assetRefs 只能使用 visualReference=true 的资产 ID；没有相关视觉资产时返回空数组。\n- 禁止把 visualReference=false 的资产写入 assetRefs，也禁止在提示词里生成对应的 @[asset:*]。\n- 如果画面点名了某个 visualReference=true 的资产，assetRefs 必须包含它，不能只写文字描述。\n- 角色与产品必须沿用资产 title 或 aliases 的语义名称；多张参考图属于同一产品时使用同一名称，不得把产品当普通场景道具忽略。\n- 人物和产品的位置、身份一一对应，不得互换；图片提示词明确写“图片N=资产名称”。\n- @[asset:*] 必须嵌入具体动作或构图句子，例如“@[asset:id] 的手抽出动作带动画面轻微晃动”，不得把多个资产 token 单独堆在提示词末尾，也不得只写资产名而不说明它在哪里、做什么。\n- 用户未明确指定写实或真人风格时，必须保持输入参考图中的人物年龄、比例、服装、造型和产品结构；禁止擅自成年化、换脸、换装、改写产品外形或改成写实真人。\n- 单镜头最多 2 名主要角色、1 个主运镜、一条主要动作链、3 个 timeBeats 和 3 个 mustHave。\n- dialogue 只写本镜头实际念出的台词或简短旁白。\n- 只返回一个 JSON 对象，不要 Markdown、代码块或解释。",
		"【输出结构】\n" + `{"title":"string","rows":[{"shotNumber":1,"durationSeconds":5,"plotDescription":"","dialogue":"","characters":[],"narrativeIntent":"","viewerPOV":"","performanceBlocking":"","shotSize":"","emotion":"","lightingAndAtmosphere":"","audioEffects":"","camera":"","motion":"","timeBeats":"","imageGenerationPrompt":"","videoMotionPrompt":"","continuityOut":"","negativePrompt":"","mustHave":[],"optionalDetails":[],"assetRefs":[{"nodeId":"asset-id","role":"character","priority":100}]}]}`,
	}, "\n\n")
}

func addSmartFilmSkillMetadata(metadata map[string]any, skillID, versionID, contentHash, context string) {
	skillID = strings.TrimSpace(skillID)
	if skillID == "" {
		return
	}
	metadata["skillId"] = skillID
	metadata["skillVersionId"] = strings.TrimSpace(versionID)
	metadata["skillContentHash"] = strings.TrimSpace(contentHash)
	if context = strings.TrimSpace(context); context != "" {
		metadata["skillContext"] = context
	}
}

func validateStoryboardCharacterBindings(row map[string]any, assets []localproject.SmartFilmStoryboardAsset) error {
	characters := make(map[string][]localproject.SmartFilmStoryboardAsset)
	for _, asset := range assets {
		if asset.Category != "character" {
			continue
		}
		name := strings.ToLower(strings.TrimSpace(asset.Title))
		if name != "" {
			characters[name] = append(characters[name], asset)
		}
	}
	if len(characters) == 0 {
		return nil
	}
	for _, raw := range JSONArray(row["characters"]) {
		name := storyboardCharacterName(raw)
		if name == "" {
			continue
		}
		_, ok := characters[strings.ToLower(name)]
		if !ok {
			return fmt.Errorf("人物「%s」没有对应的可用人物资产，请使用资产名称", name)
		}
	}
	return nil
}

func rowString(value any) string {
	switch typed := value.(type) {
	case string:
		return strings.TrimSpace(typed)
	case []any:
		items := make([]string, 0, len(typed))
		for _, item := range typed {
			if text := rowString(item); text != "" {
				items = append(items, text)
			}
		}
		return strings.Join(items, "\n")
	case map[string]any:
		encoded, _ := json.Marshal(typed)
		return string(encoded)
	default:
		if value == nil {
			return ""
		}
		return strings.TrimSpace(fmt.Sprint(value))
	}
}

func rowFloat(value any) float64 {
	switch typed := value.(type) {
	case float64:
		return typed
	case float32:
		return float64(typed)
	case int:
		return float64(typed)
	case int64:
		return float64(typed)
	case json.Number:
		number, _ := typed.Float64()
		return number
	default:
		var number float64
		_, _ = fmt.Sscan(fmt.Sprint(value), &number)
		return number
	}
}

func storyboardAction(row map[string]any) string {
	labels := []struct{ label, key string }{{"叙事意图", "narrativeIntent"}, {"表演调度", "performanceBlocking"}, {"时间节拍", "timeBeats"}, {"情绪", "emotion"}, {"光线与氛围", "lightingAndAtmosphere"}, {"声音", "audioEffects"}}
	parts := make([]string, 0, len(labels))
	for _, item := range labels {
		if text := rowString(row[item.key]); text != "" {
			parts = append(parts, item.label+"："+text)
		}
	}
	return strings.Join(parts, "\n")
}

func actionBeats(row map[string]any) []map[string]any {
	text := rowString(row["timeBeats"])
	if text == "" {
		return nil
	}
	return []map[string]any{{"description": text}}
}

func stripStandaloneAssetMentionLines(prompt string) string {
	lines := strings.Split(prompt, "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed != "" && assetMentionPattern.MatchString(trimmed) && strings.TrimSpace(assetMentionPattern.ReplaceAllString(trimmed, "")) == "" {
			continue
		}
		kept = append(kept, line)
	}
	return strings.TrimSpace(strings.Join(kept, "\n"))
}
func withAssetMentions(prompt string, assetIDs []string, assets []localproject.SmartFilmStoryboardAsset) string {
	prompt = stripStandaloneAssetMentionLines(prompt)
	if len(assetIDs) == 0 {
		return prompt
	}
	byID := make(map[string]localproject.SmartFilmStoryboardAsset, len(assets))
	for _, asset := range assets {
		byID[strings.TrimSpace(asset.ID)] = asset
	}
	mentioned := make(map[string]bool, len(assetIDs))
	for _, match := range assetMentionPattern.FindAllStringSubmatch(prompt, -1) {
		if len(match) == 2 {
			mentioned[strings.TrimSpace(match[1])] = true
		}
	}
	type mentionGroup struct {
		title    string
		category string
		assetIDs []string
	}
	groups := make(map[string]*mentionGroup)
	order := make([]string, 0, len(assetIDs))
	for _, assetID := range assetIDs {
		assetID = strings.TrimSpace(assetID)
		if assetID == "" || mentioned[assetID] {
			continue
		}
		asset := byID[assetID]
		title := strings.TrimSpace(asset.Title)
		if title == "" {
			title = "资产"
		}
		key := strings.ToLower(asset.Category + "\x00" + title)
		group := groups[key]
		if group == nil {
			group = &mentionGroup{title: title, category: strings.TrimSpace(asset.Category)}
			groups[key] = group
			order = append(order, key)
		}
		group.assetIDs = append(group.assetIDs, assetID)
	}
	if len(order) == 0 {
		return prompt
	}
	contextLines := make([]string, 0, len(order))
	for _, key := range order {
		group := groups[key]
		tokens := make([]string, 0, len(group.assetIDs))
		for _, assetID := range group.assetIDs {
			tokens = append(tokens, "@[asset:"+assetID+"]")
		}
		tokenText := strings.Join(tokens, " ")
		switch group.category {
		case "character":
			contextLines = append(contextLines, "人物 "+tokenText+"（"+group.title+"）作为画面主体参与指定动作，保持人物身份、服装与造型一致。")
		case "environment":
			contextLines = append(contextLines, "场景 "+tokenText+"（"+group.title+"）作为画面空间环境，保持空间结构、材质、光线和色彩一致。")
		default:
			contextLines = append(contextLines, "画面中的 "+tokenText+"（"+group.title+"）作为关键道具参与指定动作，保持结构、颜色、材质和标志一致。")
		}
	}
	if strings.TrimSpace(prompt) == "" {
		return strings.Join(contextLines, "\n")
	}
	return strings.Join(contextLines, "\n") + "\n" + prompt
}

var assetMentionPattern = regexp.MustCompile(`@\[asset:([^\]]+)\]`)

func sanitizeAssetMentions(prompt string, assetIDs []string) string {
	allowed := make(map[string]bool, len(assetIDs))
	for _, assetID := range assetIDs {
		allowed[strings.TrimSpace(assetID)] = true
	}
	return strings.TrimSpace(assetMentionPattern.ReplaceAllStringFunc(prompt, func(token string) string {
		match := assetMentionPattern.FindStringSubmatch(token)
		if len(match) == 2 && allowed[strings.TrimSpace(match[1])] {
			return token
		}
		return ""
	}))
}

func storyboardRowAssets(row map[string]any, assets []localproject.SmartFilmStoryboardAsset) ([]string, []string, []localproject.ShotAssetRole) {
	byID := make(map[string]localproject.SmartFilmStoryboardAsset, len(assets))
	for _, asset := range assets {
		byID[asset.ID] = asset
	}
	selected := make([]localproject.SmartFilmStoryboardAsset, 0, 6)
	seen := make(map[string]bool)
	add := func(id string) {
		id = strings.TrimSpace(id)
		asset, ok := byID[id]
		if !ok || !asset.VisualReference || seen[id] || len(selected) >= 6 {
			return
		}
		seen[id] = true
		selected = append(selected, asset)
	}
	for _, key := range []string{"assetRefs", "assetBindings", "assets"} {
		for _, raw := range JSONArray(row[key]) {
			ref := JSONMap(raw)
			add(DefaultString(JSONString(ref["nodeId"]), DefaultString(JSONString(ref["assetId"]), JSONString(ref["id"]))))
		}
	}
	for _, raw := range JSONArray(row["characters"]) {
		if character := strings.ToLower(storyboardCharacterName(raw)); character != "" {
			for _, asset := range assets {
				if storyboardAssetMatchesName(asset, character) {
					add(asset.ID)
				}
			}
		}
	}
	haystack := strings.ToLower(strings.Join([]string{
		rowString(row["plotDescription"]), rowString(row["description"]), rowString(row["dialogue"]),
		rowString(row["imageGenerationPrompt"]), rowString(row["videoMotionPrompt"]),
	}, "\n"))
	for _, asset := range assets {
		if storyboardAssetMatchesText(asset, haystack) {
			add(asset.ID)
		}
	}
	ids := make([]string, 0, len(selected))
	versions := make([]string, 0, len(selected))
	roles := make([]localproject.ShotAssetRole, 0, len(selected))
	for _, asset := range selected {
		ids = append(ids, asset.ID)
		if asset.PrimaryVersionID != "" {
			versions = append(versions, asset.PrimaryVersionID)
		}
		role := asset.Category
		if role == "" {
			role = "reference"
		}
		roles = append(roles, localproject.ShotAssetRole{AssetID: asset.ID, VersionID: asset.PrimaryVersionID, Title: asset.Title, Role: role})
	}
	return ids, versions, roles
}

func storyboardAssetMatchesName(asset localproject.SmartFilmStoryboardAsset, name string) bool {
	key := strings.ToLower(strings.TrimSpace(name))
	if key == "" {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(asset.Title), key) {
		return true
	}
	for _, alias := range asset.Aliases {
		if strings.EqualFold(strings.TrimSpace(alias), key) {
			return true
		}
	}
	return false
}

func storyboardAssetMatchesText(asset localproject.SmartFilmStoryboardAsset, text string) bool {
	if title := strings.ToLower(strings.TrimSpace(asset.Title)); title != "" && strings.Contains(text, title) {
		return true
	}
	for _, alias := range asset.Aliases {
		if value := strings.ToLower(strings.TrimSpace(alias)); value != "" && strings.Contains(text, value) {
			return true
		}
	}
	return false
}

func storyboardCharacterName(raw any) string {
	if details, ok := raw.(map[string]any); ok {
		return strings.TrimSpace(DefaultString(JSONString(details["name"]), DefaultString(JSONString(details["title"]), JSONString(details["assetId"]))))
	}
	return strings.TrimSpace(rowString(raw))
}

func SplitModelOption(value string) (string, string) {
	value = strings.TrimSpace(value)
	if parts := strings.SplitN(value, "::", 2); len(parts) == 2 {
		return strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1])
	}
	return "", value
}

func smartFilmStageOperationID(stage, runID string, attempt int) string {
	if attempt <= 1 {
		return fmt.Sprintf("smart-film:%s:%s", stage, runID)
	}
	return fmt.Sprintf("smart-film:%s:%s:%d", stage, runID, attempt)
}

func DecodeJSONObject(value string) (map[string]any, error) {
	trimmed := strings.TrimSpace(value)
	trimmed = strings.TrimPrefix(trimmed, "```json")
	trimmed = strings.TrimPrefix(trimmed, "```")
	trimmed = strings.TrimSuffix(trimmed, "```")
	trimmed = strings.TrimSpace(trimmed)
	if start, end := strings.Index(trimmed, "{"), strings.LastIndex(trimmed, "}"); start >= 0 && end > start {
		trimmed = trimmed[start : end+1]
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(trimmed), &payload); err != nil {
		return nil, fmt.Errorf("生成结果 JSON 无效：%w", err)
	}
	return payload, nil
}

func JSONArray(value any) []any {
	items, _ := value.([]any)
	return items
}

func JSONMap(value any) map[string]any {
	item, _ := value.(map[string]any)
	if item == nil {
		return map[string]any{}
	}
	return item
}

func JSONString(value any) string {
	text, _ := value.(string)
	return text
}

func DefaultString(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

package database

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

const CurrentSchemaVersion int64 = 57

type localSchemaMigration struct {
	Version   int64 `gorm:"primaryKey;autoIncrement:false"`
	Name      string
	AppliedAt time.Time
}

func (localSchemaMigration) TableName() string { return "local_schema_migrations" }

type localMigration struct {
	version     int64
	name        string
	destructive bool
	apply       func(*gorm.DB) error
}

type SchemaStatus struct {
	Current  int64 `json:"current"`
	Expected int64 `json:"expected"`
	Ready    bool  `json:"ready"`
}

// LocalModels is the complete native-app persistence surface. SaaS identity,
// billing, payments, object-storage settings, announcements, public shares,
// and managed model catalogs are deliberately absent.
func LocalModels() []any {
	return []any{
		&model.Workspace{}, &model.IDSequence{}, &model.SystemSetting{}, &model.UserDailyActivity{}, &model.ExternalAgentDailyUsage{},
		&model.ModelChannel{}, &model.ChannelModel{}, &model.ChannelModelVariant{}, &model.ApiCallLog{},
		&model.LogicalModel{}, &model.LogicalModelRevision{}, &model.LogicalModelRoute{}, &model.RouteAttempt{},
		&model.ImageSubmission{},
		&model.CloudAgentExecution{}, &model.CloudAgentCanvasMutation{}, &model.AgentProfile{}, &model.AgentLesson{}, &model.AgentMemorySetting{},
		&model.PluginPlatformState{}, &model.UserPluginState{},
		&model.Skill{}, &model.SkillVersion{}, &model.SkillFile{}, &model.UserSkillState{}, &model.SkillSubmission{},
		&model.Resource{}, &model.ResourceDeletionJob{}, &model.UserDailyUploadUsage{}, &model.UserUploadReservation{}, &model.ArkPrivateAssetBinding{},
		&model.Asset{}, &model.AssetFolder{}, &model.AssetVersion{}, &model.AssetRepresentation{},
		&model.ProjectAssetLink{}, &model.ProjectAssetFolder{}, &model.ProjectAssetCandidate{}, &model.ProjectAssetCandidatePreview{},
		&model.VoiceProfile{}, &model.CharacterVoiceBinding{},
		&model.Project{}, &model.SmartFilmBatch{}, &model.SmartFilmProductionRun{}, &model.ProjectFolder{}, &model.StyleProfile{}, &model.ProjectUnit{}, &model.CanvasUnitLink{},
		&model.Shot{}, &model.ShotRevision{}, &model.ShotArtifact{}, &model.ShotAssetReference{}, &model.ProjectUnitArtifact{},
		&model.WorkflowTemplateVersion{}, &model.WorkflowInstance{}, &model.WorkflowStepInstance{}, &model.WorkflowStepTask{}, &model.ProductionTaskLink{},
		&model.CanvasProject{}, &model.CanvasSnapshot{}, &model.CanvasSnapshotResource{}, &model.AgentOpRecord{}, &model.CanvasOnboardingEvent{},
		&model.AssistantTurn{}, &model.AssistantModelRoute{},
		&model.AssistantContinuation{},
		&model.AssistantSkillContext{}, &model.AssistantSkillContextMutation{},
		&model.CreationConversation{},
		&model.CanvasLibraryFolder{}, &model.CanvasDrawing{},
		&model.CanvasWorkflow{}, &model.CanvasWorkflowRun{}, &model.CanvasWorkflowResource{}, &model.CanvasWorkflowRevision{},
		&model.PromptTemplate{}, &model.UserPromptCustomization{},
		&model.Task{}, &model.CreationRun{}, &model.CreationSubmission{}, &model.TaskTextDelta{}, &model.TaskLog{}, &model.Result{},
	}
}

func MigrateLocalSchema(db *gorm.DB) error {
	return migrateLocalSchema(db, nil)
}

// canonicalLocalMigrations is the unified catalog. Fresh databases record these
// names. Occupied historical version numbers are never re-applied, even when a
// preview branch stored a different name for the same number.
func canonicalLocalMigrations() []localMigration {
	return []localMigration{
		{version: 1, name: "local-core-schema", apply: migrateLocalCoreSchema},
		{version: 2, name: "retire-hosted-schema", destructive: true, apply: migrateRetiredHostedSchema},
		{version: 3, name: "task-failure-diagnostics", apply: ensureTaskFailureDiagnostics},
		{version: 4, name: "task-client-operation", apply: ensureTaskClientOperation},
		{version: 5, name: "task-client-operation-hash", apply: ensureTaskClientOperationHash},
		{version: 6, name: "agent-operation-turn-attribution", apply: ensureAgentOperationTurnAttribution},
		{version: 8, name: "reconcile-product-agent-schema", apply: migrateProductAgentSchema},
		{version: 9, name: "repair-product-agent-contracts", apply: repairProductAgentContracts},
		{version: 10, name: "assistant-business-turns", apply: migrateAssistantBusinessTurns},
		{version: 11, name: "creation-conversations", apply: migrateCreationConversations},
		{version: 12, name: "canvas-library-drawings", apply: migrateCanvasLibrarySchema},
		{version: 13, name: "upload-reservation-witness", apply: migrateUploadReservationWitness},
		{version: 14, name: "assistant-skill-version-pins", apply: migrateAssistantSkillPins},
		{version: 15, name: "assistant-permission-and-canvas-snapshots", apply: migrateAssistantPermissions},
		{version: 16, name: "assistant-durable-session-binding", apply: migrateAssistantSessions},
		{version: 17, name: "assistant-active-skill-context", apply: migrateAssistantSkillContexts},
		{version: 18, name: "assistant-generation-continuations", apply: migrateAssistantContinuations},
		{version: 19, name: "assistant-continuation-intent-fence", apply: migrateAssistantContinuationIntentFence},
		{version: 20, name: "assistant-production-authorization", apply: migrateAssistantProductionAuthorization},
		{version: 21, name: "skill-market-release-metadata", apply: migrateSkillMarketReleaseMetadata},
		{version: 22, name: "canvas-reusable-workflows", apply: func(tx *gorm.DB) error {
			return tx.AutoMigrate(&model.CanvasWorkflow{}, &model.CanvasWorkflowRun{}, &model.CanvasWorkflowResource{})
		}},
		{version: 23, name: "canvas-workflow-source-snapshots", apply: func(tx *gorm.DB) error { return ensureSQLiteColumn(tx, "tasks", "workflow_source_cipher", "TEXT") }},
		{version: 24, name: "canvas-workflow-immutable-revisions", apply: func(tx *gorm.DB) error {
			if err := tx.AutoMigrate(&model.CanvasWorkflow{}, &model.CanvasWorkflowRun{}, &model.CanvasWorkflowRevision{}); err != nil {
				return err
			}
			return tx.Exec("INSERT OR IGNORE INTO canvas_workflow_revisions (template_id, revision, user_id, name, description, definition_json, recipe_cipher) SELECT id, 1, user_id, name, description, definition_json, recipe_cipher FROM canvas_workflows").Error
		}},
		// Preview builds assigned v17-v19 to workflow migrations before main
		// used those versions for assistant context and continuation schema. Keep
		// the historical ledger intact and reconcile the idempotent assistant
		// structures under a new version so upgraded preview databases become
		// compatible with current main.
		{version: 25, name: "reconcile-preview-assistant-schema", apply: func(tx *gorm.DB) error {
			if err := migrateAssistantSkillContexts(tx); err != nil {
				return err
			}
			if err := migrateAssistantContinuations(tx); err != nil {
				return err
			}
			return migrateAssistantContinuationIntentFence(tx)
		}},
		{version: 26, name: "task-recovery-outcome", apply: func(tx *gorm.DB) error {
			return ensureSQLiteColumn(tx, "tasks", "recovery_outcome", "TEXT")
		}},
		// v26 已随 v2.0.5 发布，已升级的库不会再执行它；结算原值列必须放在新版本里。
		{version: 27, name: "task-beefapi-settlement", apply: func(tx *gorm.DB) error {
			for _, col := range []struct{ name, def string }{
				{"beef_usage_state", "TEXT"},
				{"beef_billing_state", "TEXT"},
				{"beef_reconcile_deadline", "TEXT"},
				{"image_job_id", "TEXT NOT NULL DEFAULT ''"},
			} {
				if err := ensureSQLiteColumn(tx, "tasks", col.name, col.def); err != nil {
					return err
				}
			}
			return nil
		}},
		{version: 28, name: "managed-media-query-identity", apply: func(tx *gorm.DB) error {
			return ensureSQLiteColumn(tx, "image_submissions", "query_cipher", "TEXT")
		}},
		{version: 29, name: "skill-market-review-submissions", apply: migrateSkillMarketSubmissions},
		{version: 30, name: "canvas-onboarding-events", apply: func(tx *gorm.DB) error { return tx.AutoMigrate(&model.CanvasOnboardingEvent{}) }},
		{version: 31, name: "agent-operation-query-index", apply: ensureAgentOpUserOpStatusIndex},
		{version: 32, name: "agent-operation-result-compression", apply: ensureAgentOpResultEncoding},
		{version: 33, name: "canvas-media-asset-identity", apply: migrateCanvasMediaAssetIdentity},
		{version: 34, name: "smart-film-batches", apply: func(tx *gorm.DB) error { return tx.AutoMigrate(&model.SmartFilmBatch{}) }},
		{version: 35, name: "asset-candidate-previews", apply: func(tx *gorm.DB) error { return tx.AutoMigrate(&model.ProjectAssetCandidate{}) }},
		{version: 36, name: "smart-film-production-runs", apply: func(tx *gorm.DB) error { return tx.AutoMigrate(&model.SmartFilmProductionRun{}) }},
		{version: 37, name: "smart-film-production-stages", apply: func(tx *gorm.DB) error {
			if err := tx.AutoMigrate(&model.SmartFilmProductionRun{}); err != nil {
				return err
			}
			return tx.Model(&model.SmartFilmProductionRun{}).
				Where("asset_status = '' OR asset_status IS NULL OR asset_status = ?", "pending").
				Updates(map[string]any{
					"asset_status": "waiting", "storyboard_status": gorm.Expr("CASE WHEN storyboard_status = '' OR storyboard_status IS NULL THEN 'waiting' ELSE storyboard_status END"),
					"revision": gorm.Expr("CASE WHEN revision < 1 THEN 1 ELSE revision END"),
				}).Error
		}},
		{version: 38, name: "smart-film-orchestration-controls", apply: func(tx *gorm.DB) error {
			if err := tx.AutoMigrate(&model.SmartFilmBatch{}, &model.SmartFilmProductionRun{}, &model.ShotRevision{}); err != nil {
				return err
			}
			return tx.Model(&model.SmartFilmProductionRun{}).
				Where("control_status = '' OR control_status IS NULL").
				Update("control_status", "active").Error
		}},
		{version: 39, name: "smart-film-project-source", apply: func(tx *gorm.DB) error {
			if err := tx.AutoMigrate(&model.Project{}); err != nil {
				return err
			}
			return tx.Exec(`UPDATE projects SET
				batch_id = COALESCE((SELECT r.batch_id FROM smart_film_production_runs r WHERE r.project_id = projects.id ORDER BY r.created_at ASC LIMIT 1), batch_id),
				source_run_id = COALESCE((SELECT r.id FROM smart_film_production_runs r WHERE r.project_id = projects.id ORDER BY r.created_at ASC LIMIT 1), source_run_id),
				source_script_id = COALESCE((SELECT r.script_id FROM smart_film_production_runs r WHERE r.project_id = projects.id ORDER BY r.created_at ASC LIMIT 1), source_script_id)
				WHERE batch_id = '' OR batch_id IS NULL OR source_run_id = '' OR source_run_id IS NULL OR source_script_id = '' OR source_script_id IS NULL`).Error
		}},
		{version: 40, name: "smart-film-batch-budget", apply: func(tx *gorm.DB) error { return tx.AutoMigrate(&model.SmartFilmBatch{}) }},
		{version: 41, name: "asset-candidate-preview-history", apply: migrateAssetCandidatePreviewHistory},
		{version: 42, name: "project-unit-artifacts", apply: func(tx *gorm.DB) error { return tx.AutoMigrate(&model.ProjectUnitArtifact{}) }},
		{version: 43, name: "smart-film-production-run-archive", apply: func(tx *gorm.DB) error {
			if err := tx.AutoMigrate(&model.SmartFilmProductionRun{}, &model.SmartFilmScriptRecord{}, &model.SmartFilmScriptRevision{}); err != nil {
				return err
			}
			return backfillSmartFilmScripts(tx)
		}},
		{version: 44, name: "shot-review", apply: func(tx *gorm.DB) error { return tx.AutoMigrate(&model.Shot{}) }},
		{version: 45, name: "repair-video-only-stale-storyboards", apply: migrateRepairVideoOnlyStaleStoryboards},
		{version: 46, name: "repair-gpt-image-26-reference-capability", apply: migrateRepairGPTImage26ReferenceCapability},
		{version: 47, name: "project-video-resolution", apply: func(tx *gorm.DB) error {
			return ensureSQLiteColumn(tx, "projects", "default_video_resolution", "TEXT")
		}},
		{version: 48, name: "smart-film-atomic-budget-ledger", apply: migrateSmartFilmAtomicBudgetLedger},
		{version: 49, name: "external-agent-daily-usage", apply: func(tx *gorm.DB) error {
			return tx.AutoMigrate(&model.ExternalAgentDailyUsage{})
		}},
		{version: 50, name: "unify-image-provider-request-id", apply: migrateUnifyImageProviderRequestID},
		{version: 51, name: "recovery-scan-indexes", apply: ensureRecoveryScanIndexes},
		{version: 52, name: "assistant-production-mandates", apply: func(tx *gorm.DB) error {
			return tx.AutoMigrate(&model.AssistantProductionMandate{}, &model.AssistantMandateReservation{})
		}},
		{version: 53, name: "assistant-tool-approvals", apply: func(tx *gorm.DB) error {
			return tx.AutoMigrate(&model.AssistantToolApproval{})
		}},
		{version: 54, name: "assistant-model-routes", apply: func(tx *gorm.DB) error {
			return tx.AutoMigrate(&model.AssistantModelRoute{})
		}},
		{version: 55, name: "project-production-policy", apply: func(tx *gorm.DB) error {
			return tx.AutoMigrate(&model.Project{})
		}},
		{version: 56, name: "asset-folder-hierarchy", apply: migrateAssetFolderHierarchy},
		{version: 57, name: "assistant-resource-scope", apply: migrateAssistantResourceScope},
	}
}

// RunningHub image jobs used to persist the upstream job only in image_job_id.
// Older code could then see an accepted task as missing while recovery and
// cancellation read provider_request_id. Backfill the canonical identity and
// the current route attempt atomically.
func migrateUnifyImageProviderRequestID(tx *gorm.DB) error {
	if !tx.Migrator().HasTable(&model.Task{}) {
		return nil
	}
	if err := tx.Exec(`UPDATE tasks SET provider_request_id = TRIM(image_job_id), updated_at = ? WHERE TRIM(COALESCE(image_job_id, '')) <> '' AND TRIM(COALESCE(provider_request_id, '')) = ''`, time.Now()).Error; err != nil {
		return err
	}
	if !tx.Migrator().HasTable(&model.RouteAttempt{}) {
		return nil
	}
	return tx.Exec(`UPDATE route_attempts SET provider_request_id = (
		SELECT TRIM(tasks.image_job_id) FROM tasks
		WHERE tasks.id = route_attempts.task_id AND TRIM(COALESCE(tasks.image_job_id, '')) <> ''
	) WHERE route_attempts.route_run = (
		SELECT tasks.route_run FROM tasks WHERE tasks.id = route_attempts.task_id
	) AND TRIM(COALESCE(route_attempts.provider_request_id, '')) = '' AND EXISTS (
		SELECT 1 FROM tasks WHERE tasks.id = route_attempts.task_id AND TRIM(COALESCE(tasks.image_job_id, '')) <> ''
	)`).Error
}

func migrateRepairGPTImage26ReferenceCapability(tx *gorm.DB) error {
	if !tx.Migrator().HasTable(&model.ChannelModel{}) {
		return nil
	}
	var models []model.ChannelModel
	if err := tx.Where("model_key = ?", "zhenzhen-image-g-v2.6-lowprice").Find(&models).Error; err != nil {
		return err
	}
	for _, channelModel := range models {
		var config map[string]any
		if err := json.Unmarshal([]byte(channelModel.CapabilityConfigJSON), &config); err != nil {
			return fmt.Errorf("解析 GPT Image 2.6 能力配置失败: %w", err)
		}
		image, _ := config["image"].(map[string]any)
		references, _ := image["references"].(map[string]any)
		if references == nil {
			continue
		}
		changed := false
		if references["maxImages"] != float64(16) {
			references["maxImages"] = 16
			changed = true
		}
		if references["promptMaxChars"] != float64(32000) {
			references["promptMaxChars"] = 32000
			changed = true
		}
		if !changed {
			continue
		}
		encoded, err := json.Marshal(config)
		if err != nil {
			return err
		}
		if err := tx.Model(&model.ChannelModel{}).
			Where("id = ?", channelModel.ID).
			Updates(map[string]any{
				"capability_config_json": string(encoded),
				"capability_version":     channelModel.CapabilityVersion + 1,
				"updated_at":             time.Now(),
			}).Error; err != nil {
			return err
		}
	}
	return nil
}

func migrateRepairVideoOnlyStaleStoryboards(tx *gorm.DB) error {
	if !tx.Migrator().HasTable(&model.ShotArtifact{}) {
		return nil
	}
	var artifacts []model.ShotArtifact
	if err := tx.Where("type = ? AND status = ? AND resource_id <> ''", "storyboard", "stale").
		Order("shot_id, version DESC").Find(&artifacts).Error; err != nil {
		return err
	}
	processedShots := map[string]bool{}
	for _, artifact := range artifacts {
		if processedShots[artifact.ShotID] {
			continue
		}
		processedShots[artifact.ShotID] = true
		var shot model.Shot
		if err := tx.First(&shot, "id = ?", artifact.ShotID).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				continue
			}
			return err
		}
		if strings.TrimSpace(shot.CurrentRevisionID) == "" {
			continue
		}
		var currentRevision, artifactRevision model.ShotRevision
		if err := tx.First(&currentRevision, "id = ?", shot.CurrentRevisionID).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				continue
			}
			return err
		}
		if err := tx.First(&artifactRevision, "id = ?", artifact.RevisionID).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				continue
			}
			return err
		}
		if !artifactRevision.StoryboardInputsEqual(currentRevision) {
			continue
		}
		var activeCount int64
		if err := tx.Model(&model.ShotArtifact{}).
			Where("shot_id = ? AND type = ? AND status = ? AND selected = ?", artifact.ShotID, "storyboard", "ready", true).
			Count(&activeCount).Error; err != nil {
			return err
		}
		if activeCount > 0 {
			continue
		}
		if err := tx.Model(&model.ShotArtifact{}).
			Where("shot_id = ? AND type = ?", artifact.ShotID, "storyboard").
			Update("selected", false).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.ShotArtifact{}).Where("id = ?", artifact.ID).
			Updates(map[string]any{"status": "ready", "selected": true, "updated_at": time.Now()}).Error; err != nil {
			return err
		}
	}
	return nil
}

func backfillSmartFilmScripts(tx *gorm.DB) error {
	type legacyScript struct {
		ID        string    `json:"id"`
		Title     string    `json:"title"`
		Content   string    `json:"content"`
		Status    string    `json:"status"`
		ProjectID string    `json:"projectId"`
		UnitID    string    `json:"unitId"`
		TaskID    string    `json:"taskId"`
		Error     string    `json:"error"`
		CreatedAt time.Time `json:"createdAt"`
		UpdatedAt time.Time `json:"updatedAt"`
	}
	var batches []model.SmartFilmBatch
	if err := tx.Where("scripts_json <> '' AND scripts_json <> '[]'").Find(&batches).Error; err != nil {
		return err
	}
	for _, batch := range batches {
		var scripts []legacyScript
		if err := json.Unmarshal([]byte(batch.ScriptsJSON), &scripts); err != nil {
			return fmt.Errorf("批次 %s 的剧本 JSON 无法迁移: %w", batch.ID, err)
		}
		for index, script := range scripts {
			if strings.TrimSpace(script.ID) == "" {
				continue
			}
			createdAt := script.CreatedAt
			if createdAt.IsZero() {
				createdAt = batch.CreatedAt
			}
			updatedAt := script.UpdatedAt
			if updatedAt.IsZero() {
				updatedAt = createdAt
			}
			record := model.SmartFilmScriptRecord{
				ID: script.ID, UserID: batch.UserID, BatchID: batch.ID, Position: index,
				Title: script.Title, Content: script.Content, Status: script.Status,
				ProjectID: script.ProjectID, UnitID: script.UnitID, TaskID: script.TaskID,
				Error: script.Error, Revision: 1, CreatedAt: createdAt, UpdatedAt: updatedAt,
			}
			if err := tx.Create(&record).Error; err != nil {
				return err
			}
			revision := model.SmartFilmScriptRevision{
				ID: kernel.NewID(), ScriptID: record.ID, UserID: record.UserID, BatchID: record.BatchID,
				Version: 1, Title: record.Title, Content: record.Content, Status: record.Status,
				ProjectID: record.ProjectID, UnitID: record.UnitID, TaskID: record.TaskID,
				Error: record.Error, CreatedAt: createdAt,
			}
			if err := tx.Create(&revision).Error; err != nil {
				return err
			}
		}
		if err := tx.Model(&model.SmartFilmBatch{}).Where("id = ?", batch.ID).Update("scripts_json", "[]").Error; err != nil {
			return err
		}
	}
	return nil
}

func migrateAssetCandidatePreviewHistory(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&model.ProjectAssetCandidate{}, &model.ProjectAssetCandidatePreview{}); err != nil {
		return err
	}
	var candidates []model.ProjectAssetCandidate
	if err := tx.Where("preview_resource_id <> '' OR preview_task_id <> '' OR preview_status <> ''").Find(&candidates).Error; err != nil {
		return err
	}
	now := time.Now().UTC()
	for _, candidate := range candidates {
		var count int64
		if err := tx.Model(&model.ProjectAssetCandidatePreview{}).
			Where("candidate_id = ? AND resource_id = ? AND task_id = ?", candidate.ID, candidate.PreviewResourceID, candidate.PreviewTaskID).
			Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			continue
		}
		status := strings.TrimSpace(candidate.PreviewStatus)
		if status == "" {
			status = "ready"
		}
		preview := model.ProjectAssetCandidatePreview{
			ID: kernel.NewID(), UserID: "", ProjectID: candidate.ProjectID, CandidateID: candidate.ID,
			ResourceID: candidate.PreviewResourceID, TaskID: candidate.PreviewTaskID,
			Status: status, Selected: candidate.PreviewResourceID != "", CreatedAt: candidate.UpdatedAt, UpdatedAt: candidate.UpdatedAt,
		}
		var project model.Project
		if err := tx.Select("user_id").First(&project, "id = ?", candidate.ProjectID).Error; err == nil {
			preview.UserID = project.UserID
		}
		if preview.CreatedAt.IsZero() {
			preview.CreatedAt = now
		}
		if preview.UpdatedAt.IsZero() {
			preview.UpdatedAt = now
		}
		if err := tx.Create(&preview).Error; err != nil {
			return err
		}
	}
	return nil
}

// migrateSkillMarketSubmissions adds the explicit review gate for publishable
// skills. Existing public rows are grandfathered as published so deployment
// does not remove already-authorized marketplace entries.
func migrateSkillMarketSubmissions(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&model.Skill{}, &model.SkillSubmission{}); err != nil {
		return fmt.Errorf("迁移技能市场投稿表: %w", err)
	}
	return tx.Model(&model.Skill{}).Where("review_status = '' OR review_status IS NULL").Update("review_status", gorm.Expr("CASE WHEN is_private THEN ? ELSE ? END", "draft", "published")).Error
}

func migrateLocalSchema(db *gorm.DB, beforeApply func(int64) error) error {
	current, err := currentSchemaVersion(db)
	if err != nil {
		return err
	}
	if current > CurrentSchemaVersion {
		return fmt.Errorf("数据库版本 %d 高于当前程序支持的 %d，拒绝降级迁移", current, CurrentSchemaVersion)
	}
	if err := db.AutoMigrate(&localSchemaMigration{}); err != nil {
		return fmt.Errorf("初始化本地结构版本表: %w", err)
	}
	frozen, err := listSchemaMigrations(db)
	if err != nil {
		return err
	}
	occupied := make(map[int64]localSchemaMigration, len(frozen))
	for _, row := range frozen {
		occupied[row.Version] = row
	}
	current, err = currentSchemaVersion(db)
	if err != nil {
		return err
	}
	for _, migration := range canonicalLocalMigrations() {
		if _, exists := occupied[migration.version]; exists {
			continue
		}
		if migration.version <= current {
			continue
		}
		if migration.destructive {
			if err := backupBeforeDestructiveMigration(db, migration.version); err != nil {
				return err
			}
		}
		if beforeApply != nil {
			if err := beforeApply(migration.version); err != nil {
				return fmt.Errorf("迁移 v%d %s 前置检查: %w", migration.version, migration.name, err)
			}
		}
		if err := db.Transaction(func(tx *gorm.DB) error {
			if err := migration.apply(tx); err != nil {
				return err
			}
			if err := tx.Create(&localSchemaMigration{Version: migration.version, Name: migration.name, AppliedAt: time.Now().UTC()}).Error; err != nil {
				return err
			}
			return assertLedgerImmutable(tx, frozen)
		}); err != nil {
			return fmt.Errorf("执行本地数据库迁移 v%d %s: %w", migration.version, migration.name, err)
		}
		frozen, err = listSchemaMigrations(db)
		if err != nil {
			return err
		}
		current = migration.version
	}
	if err := assertLedgerImmutable(db, frozen); err != nil {
		return err
	}
	if current >= 6 && db.Migrator().HasColumn("agent_op_records", "payload_hash") {
		if err := ensureAgentOpRecordsTable(db); err != nil {
			return fmt.Errorf("补齐 Agent 操作记录字段: %w", err)
		}
	}
	if current >= 11 {
		if err := ensureCreationConversationsIndexes(db); err != nil {
			return fmt.Errorf("补齐创作对话索引: %w", err)
		}
	}
	return requireReconciledSchema(db)
}

// migrateProductAgentSchema adds the unified product/Agent contract without
// rebuilding existing tables or rewriting ledger identities.
func migrateProductAgentSchema(tx *gorm.DB) error {
	if err := ensureTaskFailureDiagnostics(tx); err != nil {
		return err
	}
	if err := ensureImageSubmissionsTable(tx); err != nil {
		return err
	}
	if err := ensureAgentOpRecordsTable(tx); err != nil {
		return err
	}
	if err := ensureTaskClientOperation(tx); err != nil {
		return err
	}
	if err := ensureTaskClientOperationHash(tx); err != nil {
		return err
	}
	return ensureTaskUserClientOpIndex(tx)
}

func migrateUploadReservationWitness(tx *gorm.DB) error {
	if err := tx.AutoMigrate(&model.UserUploadReservation{}); err != nil {
		return fmt.Errorf("迁移上传预留恢复索引: %w", err)
	}
	return backfillUnattributedLegacyUploads(tx)
}

func migrateLocalCoreSchema(tx *gorm.DB) error {
	if err := tx.AutoMigrate(LocalModels()...); err != nil {
		return fmt.Errorf("迁移本地工作区结构: %w", err)
	}
	if err := ensureLocalWorkspace(tx); err != nil {
		return err
	}
	return backfillProjectUnitWordCounts(tx)
}

func migrateRetiredHostedSchema(tx *gorm.DB) error {
	if tx.Migrator().HasTable("creation_submissions") && tx.Migrator().HasColumn("creation_submissions", "quote_json") {
		if err := migrateLegacyCreationSubmissions(tx); err != nil {
			return err
		}
	}
	if tx.Migrator().HasTable("channel_model_price_tiers") {
		if err := migrateLegacyChannelModelVariants(tx); err != nil {
			return err
		}
	}
	return dropHostedTables(tx)
}

func currentSchemaVersion(db *gorm.DB) (int64, error) {
	if !hasSchemaLedger(db) {
		return 0, nil
	}
	var version int64
	if err := db.Model(&localSchemaMigration{}).Select("COALESCE(MAX(version), 0)").Scan(&version).Error; err != nil {
		return 0, fmt.Errorf("读取本地结构版本: %w", err)
	}
	return version, nil
}

func hasSchemaLedger(db *gorm.DB) bool {
	var count int
	if err := db.Raw("SELECT COUNT(*) FROM sqlite_master WHERE type = ? AND name = ?", "table", "local_schema_migrations").Scan(&count).Error; err != nil {
		return false
	}
	return count > 0
}

func listSchemaMigrations(db *gorm.DB) ([]localSchemaMigration, error) {
	if !hasSchemaLedger(db) {
		return nil, nil
	}
	var rows []localSchemaMigration
	if err := db.Order("version").Find(&rows).Error; err != nil {
		return nil, fmt.Errorf("读取本地结构迁移记录: %w", err)
	}
	return rows, nil
}

func assertLedgerImmutable(db *gorm.DB, frozen []localSchemaMigration) error {
	for _, old := range frozen {
		var actual localSchemaMigration
		if err := db.First(&actual, "version = ?", old.Version).Error; err != nil {
			return fmt.Errorf("历史迁移身份丢失: v%d %s: %w", old.Version, old.Name, err)
		}
		if actual.Name != old.Name || !actual.AppliedAt.Equal(old.AppliedAt) {
			return fmt.Errorf("历史迁移身份被改写: v%d 原 %s %s 现 %s %s", old.Version, old.Name, old.AppliedAt.UTC().Format(time.RFC3339Nano), actual.Name, actual.AppliedAt.UTC().Format(time.RFC3339Nano))
		}
	}
	return nil
}

func backupBeforeDestructiveMigration(db *gorm.DB, version int64) error {
	needsBackup := false
	for _, table := range hostedTables() {
		if db.Migrator().HasTable(table) {
			needsBackup = true
			break
		}
	}
	if !needsBackup && db.Migrator().HasTable("creation_submissions") {
		needsBackup = db.Migrator().HasColumn("creation_submissions", "quote_json")
	}
	if !needsBackup {
		return nil
	}
	var databases []struct {
		Seq  int
		Name string
		File string
	}
	if err := db.Raw("PRAGMA database_list").Scan(&databases).Error; err != nil {
		return fmt.Errorf("读取 SQLite 数据库路径: %w", err)
	}
	databasePath := ""
	for _, item := range databases {
		if item.Name == "main" {
			databasePath = strings.TrimSpace(item.File)
			break
		}
	}
	// In-memory test and ephemeral databases have no recoverable file to copy.
	if databasePath == "" || databasePath == ":memory:" {
		return nil
	}
	backupDir := filepath.Join(filepath.Dir(databasePath), "backups")
	if err := os.MkdirAll(backupDir, 0o700); err != nil {
		return fmt.Errorf("创建数据库备份目录: %w", err)
	}
	backupPath := filepath.Join(backupDir, fmt.Sprintf("before-schema-v%d-%s.db", version, time.Now().UTC().Format("20060102T150405.000000000Z")))
	quotedPath := strings.ReplaceAll(backupPath, "'", "''")
	if err := db.Exec("VACUUM INTO '" + quotedPath + "'").Error; err != nil {
		return fmt.Errorf("创建破坏性迁移前备份: %w", err)
	}
	return nil
}

func migrateLegacyChannelModelVariants(db *gorm.DB) error {
	type legacyVariant struct {
		ID               string
		ChannelModelID   string
		SelectorKey      string
		SelectorJSON     string
		Resolution       string
		VideoSeconds     int
		ProviderModelKey string
		Enabled          bool
		CreatedAt        time.Time
		UpdatedAt        time.Time
		DeletedAt        gorm.DeletedAt
	}
	var items []legacyVariant
	if err := db.Table("channel_model_price_tiers").Select(
		"id, channel_model_id, selector_key, selector_json, resolution, video_seconds, provider_model_key, enabled, created_at, updated_at, deleted_at",
	).Find(&items).Error; err != nil {
		return fmt.Errorf("读取旧模型规格: %w", err)
	}
	for _, item := range items {
		selectorJSON := strings.TrimSpace(item.SelectorJSON)
		if selectorJSON == "" {
			selectorJSON = "{}"
		}
		selectorKey := strings.TrimSpace(item.SelectorKey)
		if selectorKey == "" {
			selectorKey = selectorJSON
		}
		variant := model.ChannelModelVariant{
			ID: item.ID, ChannelModelID: item.ChannelModelID,
			SelectorKey: selectorKey, SelectorJSON: selectorJSON,
			Resolution: item.Resolution, VideoSeconds: item.VideoSeconds,
			ProviderModelKey: item.ProviderModelKey, Enabled: item.Enabled,
			CreatedAt: item.CreatedAt, UpdatedAt: item.UpdatedAt, DeletedAt: item.DeletedAt,
		}
		if err := db.Where("id = ?", variant.ID).FirstOrCreate(&variant).Error; err != nil {
			return fmt.Errorf("迁移模型规格 %s: %w", item.ID, err)
		}
	}
	return nil
}

func migrateLegacyCreationSubmissions(db *gorm.DB) error {
	type legacySubmission struct {
		ID             string
		QuoteJSON      string
		PriceSignature string
	}
	var items []legacySubmission
	if err := db.Table("creation_submissions").Select("id, quote_json, price_signature").Find(&items).Error; err != nil {
		return fmt.Errorf("读取旧创作执行项: %w", err)
	}
	for _, item := range items {
		legacy := struct {
			Model     string         `json:"model"`
			QuoteHash string         `json:"quoteHash"`
			Options   map[string]any `json:"options"`
		}{}
		_ = json.Unmarshal([]byte(item.QuoteJSON), &legacy)
		execution, _ := json.Marshal(map[string]any{
			"model": legacy.Model, "configHash": legacy.QuoteHash, "options": legacy.Options,
		})
		if err := db.Table("creation_submissions").Where("id = ?", item.ID).Updates(map[string]any{
			"execution_json": string(execution), "config_signature": item.PriceSignature,
		}).Error; err != nil {
			return fmt.Errorf("迁移创作执行项 %s: %w", item.ID, err)
		}
	}
	for _, column := range []string{"quote_json", "price_signature", "expires_at"} {
		if db.Migrator().HasColumn("creation_submissions", column) {
			// The desktop runtime is SQLite-only. Using the native statement here
			// avoids GORM's SQLite table-rebuild path dereferencing a nil schema
			// when the retired column is intentionally absent from the Go model.
			if err := db.Exec("ALTER TABLE creation_submissions DROP COLUMN " + column).Error; err != nil {
				return fmt.Errorf("删除创作执行项旧字段 %s: %w", column, err)
			}
		}
	}
	return nil
}

func RequireLocalSchema(db *gorm.DB) error {
	if !db.Migrator().HasTable(&model.AssistantContinuation{}) {
		return fmt.Errorf("本地工作区数据库结构缺失，请启用自动迁移")
	}
	for _, table := range []any{&model.Workspace{}, &model.Resource{}, &model.Project{}, &model.CanvasProject{}, &model.Task{}, &model.AgentOpRecord{}, &model.ImageSubmission{}, &model.AssistantTurn{}, &model.CreationConversation{}, &model.CanvasLibraryFolder{}, &model.CanvasDrawing{}, &model.AssistantSkillContext{}, &model.AssistantSkillContextMutation{}} {
		if !db.Migrator().HasTable(table) {
			return fmt.Errorf("本地工作区数据库结构缺失，请启用自动迁移")
		}
	}
	version, err := currentSchemaVersion(db)
	if err != nil {
		return err
	}
	if version >= 13 && !db.Migrator().HasTable(&model.UserUploadReservation{}) {
		return fmt.Errorf("本地工作区数据库结构缺失，请启用自动迁移")
	}
	if version != CurrentSchemaVersion {
		return fmt.Errorf("本地工作区数据库版本为 %d，期望 %d，请启用自动迁移", version, CurrentSchemaVersion)
	}
	for _, col := range []string{"recovery_outcome", "beef_usage_state", "beef_billing_state", "beef_reconcile_deadline", "image_job_id"} {
		if has, err := sqliteHasColumn(db, "tasks", col); err != nil {
			return err
		} else if !has {
			return fmt.Errorf("本地任务结构缺失列 %s", col)
		}
	}
	if has, err := sqliteHasColumn(db, "projects", "default_video_resolution"); err != nil {
		return err
	} else if !has {
		return fmt.Errorf("本地项目结构缺失列 default_video_resolution")
	}
	if err := requireAssistantContinuations(db); err != nil {
		return err
	}
	if err := requireAssistantContinuationIntentFence(db); err != nil {
		return err
	}
	return requireReconciledSchema(db)
}

func requireReconciledSchema(db *gorm.DB) error {
	if err := requireSQLitePrimaryKey(db, "tasks", []string{"id"}); err != nil {
		return err
	}
	if !db.Migrator().HasTable("image_submissions") || !db.Migrator().HasTable("agent_op_records") {
		return fmt.Errorf("本地图片恢复或 Agent 操作表缺失，请从备份恢复或使用修复迁移")
	}
	for _, column := range []string{"failure_diagnostics", "client_operation_id", "client_operation_hash"} {
		has, err := sqliteHasColumn(db, "tasks", column)
		if err != nil {
			return err
		}
		if !has {
			return fmt.Errorf("本地任务结构缺失列 %s", column)
		}
	}
	hasTurnID, err := sqliteHasColumn(db, "agent_op_records", "turn_id")
	if err != nil {
		return err
	}
	if !hasTurnID {
		return fmt.Errorf("本地 Agent 幂等或回合归属结构缺失")
	}
	for _, value := range []any{&model.ImageSubmission{}, &model.AgentOpRecord{}} {
		stmt := &gorm.Statement{DB: db}
		if err := stmt.Parse(value); err != nil {
			return err
		}
		for _, column := range stmt.Schema.DBNames {
			has, err := sqliteHasColumn(db, stmt.Schema.Table, column)
			if err != nil {
				return err
			}
			if !has {
				return fmt.Errorf("本地数据库表 %s 缺失列 %s", stmt.Schema.Table, column)
			}
		}
		if err := requireSQLitePrimaryKey(db, stmt.Schema.Table, stmt.Schema.PrimaryFieldDBNames); err != nil {
			return err
		}
	}
	for _, index := range reconciledIndexes {
		valid, err := matchesSQLiteIndex(db, index)
		if err != nil {
			return err
		}
		if !valid {
			return fmt.Errorf("本地数据库索引 %s 定义不完整", index.name)
		}
	}
	version, err := currentSchemaVersion(db)
	if err != nil {
		return err
	}
	if version >= 10 {
		if err := requireAssistantTurnsSchema(db); err != nil {
			return err
		}
	}
	if version >= 11 {
		if err := requireCreationConversationsSchema(db); err != nil {
			return err
		}
	}
	if version >= 12 {
		if err := requireCanvasLibrarySchema(db); err != nil {
			return err
		}
	}
	if version >= 14 {
		if err := requireAssistantSkillPins(db); err != nil {
			return err
		}
	}
	if version >= 15 {
		if err := requireAssistantPermissions(db); err != nil {
			return err
		}
	}
	if version >= 16 {
		if err := requireAssistantSessions(db); err != nil {
			return err
		}
	}
	if version >= 20 {
		if err := requireAssistantProductionAuthorization(db); err != nil {
			return err
		}
	}
	if version >= 21 {
		if err := requireSkillMarketReleaseMetadata(db); err != nil {
			return err
		}
	}
	if version >= 22 {
		for _, table := range []any{&model.CanvasWorkflow{}, &model.CanvasWorkflowRun{}, &model.CanvasWorkflowResource{}} {
			if !db.Migrator().HasTable(table) {
				return fmt.Errorf("本地可复用工作流表缺失，请启用自动迁移")
			}
		}
	}
	if version >= 23 {
		exists, err := sqliteHasColumn(db, "tasks", "workflow_source_cipher")
		if err != nil {
			return err
		}
		if !exists {
			return fmt.Errorf("本地任务工作流来源快照列缺失，请启用自动迁移")
		}
	}
	if version >= 56 {
		if err := requireAssetFolderHierarchy(db); err != nil {
			return err
		}
	}
	if version >= 24 {
		if !db.Migrator().HasTable(&model.CanvasWorkflowRevision{}) || !db.Migrator().HasColumn(&model.CanvasWorkflow{}, "revision") || !db.Migrator().HasColumn(&model.CanvasWorkflowRun{}, "template_revision") {
			return fmt.Errorf("本地工作流版本结构缺失，请启用自动迁移")
		}
	}
	if version >= 52 && (!db.Migrator().HasTable(&model.AssistantProductionMandate{}) || !db.Migrator().HasTable(&model.AssistantMandateReservation{})) {
		return fmt.Errorf("本地助手制作预算结构缺失，请启用自动迁移")
	}
	if version >= 53 && !db.Migrator().HasTable(&model.AssistantToolApproval{}) {
		return fmt.Errorf("本地助手工具审批结构缺失，请启用自动迁移")
	}
	return nil
}

func ReadSchemaStatus(db *gorm.DB) (SchemaStatus, error) {
	status := SchemaStatus{Expected: CurrentSchemaVersion}
	var err error
	status.Current, err = currentSchemaVersion(db)
	if err != nil {
		return status, err
	}
	if err := RequireLocalSchema(db); err != nil {
		return status, nil
	}
	status.Ready = status.Current == CurrentSchemaVersion
	return status, nil
}

func backfillProjectUnitWordCounts(db *gorm.DB) error {
	var units []model.ProjectUnit
	if err := db.Select("id", "source_text").Where("word_count = 0 AND source_text <> ''").Find(&units).Error; err != nil {
		return fmt.Errorf("读取待回填章节字数：%w", err)
	}
	for _, unit := range units {
		wordCount := model.ProjectUnitWordCount(unit.SourceText)
		if err := db.Model(&model.ProjectUnit{}).Where("id = ?", unit.ID).Update("word_count", wordCount).Error; err != nil {
			return fmt.Errorf("回填章节 %s 字数：%w", unit.ID, err)
		}
	}
	return nil
}

func ensureLocalWorkspace(db *gorm.DB) error {
	var existing model.Workspace
	if err := db.Order("created_at ASC").First(&existing).Error; err == nil {
		return nil
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return fmt.Errorf("读取本地工作区: %w", err)
	}

	id := legacyWorkspaceOwnerID(db)
	if id == "" {
		id = kernel.NewID()
	}
	now := time.Now().UTC()
	if err := db.Create(&model.Workspace{ID: id, Name: "本地工作区", CreatedAt: now, UpdatedAt: now}).Error; err != nil {
		return fmt.Errorf("创建本地工作区: %w", err)
	}
	return nil
}

func legacyWorkspaceOwnerID(db *gorm.DB) string {
	if db.Migrator().HasTable("users") {
		var id string
		if err := db.Table("users").Select("id").Where("username = ?", "local").Limit(1).Scan(&id).Error; err == nil && id != "" {
			return id
		}
	}
	for _, table := range []string{"projects", "resources", "tasks", "canvas_projects", "assets"} {
		if !db.Migrator().HasTable(table) {
			continue
		}
		var id string
		if err := db.Table(table).Select("user_id").Where("user_id <> ''").Limit(1).Scan(&id).Error; err == nil && id != "" {
			return id
		}
	}
	return ""
}

func dropHostedTables(db *gorm.DB) error {
	for _, table := range hostedTables() {
		if db.Migrator().HasTable(table) {
			if err := db.Migrator().DropTable(table); err != nil {
				return fmt.Errorf("删除托管版遗留表 %s: %w", table, err)
			}
		}
	}
	return nil
}

func hostedTables() []string {
	return []string{
		// Hosted identity and authentication.
		"auth_sessions", "user_identities", "oauth_states", "email_verification_codes", "users",
		// Hosted content distribution and object-storage control planes.
		"announcements", "announcement_image_drafts", "user_announcement_reads", "banner_announcements", "canvas_shares",
		"user_oss_settings", "storage_locations",
		// Commerce, wallet, payment, redemption, and reconciliation.
		"model_pricings", "credit_accounts", "credit_ledger_entries", "billing_orders", "billing_reviews",
		"topup_products", "payment_provider_configs", "payment_orders", "payment_notifications",
		"payment_reconciliation_runs", "payment_reconciliation_items", "redeem_batches", "redeem_codes",
		"channel_model_price_tiers", "logical_model_price_skus",
	}
}

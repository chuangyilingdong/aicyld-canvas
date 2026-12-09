package app

import (
	"reflect"
	"strings"

	"infinite-canvas/backend/internal/billing"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/operations"
	localtask "infinite-canvas/backend/internal/task"
)

const retiredAgentBoundaryMessage = localtask.RetiredAgentBoundaryMessage

// CreateTask 把应用层请求交给任务域。模型目录、密钥和配额仍通过 typed ports 留在 app。
func (s *Service) CreateTask(userID string, req CreateTaskRequest) (*model.Task, error) {
	return s.taskDomain().CreateTask(userID, toTaskCreateRequest(req))
}

// QuoteTask 返回主站积分报价，不创建任务、不提交上游、不预扣。
func (s *Service) QuoteTask(userID string, req CreateTaskRequest) (*billing.BillingQuote, error) {
	return s.taskDomain().QuoteTask(userID, toTaskCreateRequest(req))
}

// QuoteLocalTask 接受上游任务域的 CreateRequest，供 HTTP 路由直接报价。
func (s *Service) QuoteLocalTask(userID string, req localtask.CreateRequest) (*billing.BillingQuote, error) {
	return s.taskDomain().QuoteTask(userID, req)
}

// QuoteLocalTaskWithPromptWarnings preserves the quote and admission contract,
// then adds advisory precheck warnings for the manual confirmation UI. A
// catalog failure never turns a valid price quote into a failed submission.
func (s *Service) QuoteLocalTaskWithPromptWarnings(userID string, req localtask.CreateRequest) (*billing.BillingQuote, []operations.PromptPrecheckWarning, error) {
	quote, err := s.QuoteLocalTask(userID, req)
	if err != nil {
		return nil, nil, err
	}
	return quote, s.promptWarningsForTaskQuote(userID, req), nil
}

func (s *Service) promptWarningsForTaskQuote(userID string, req localtask.CreateRequest) []operations.PromptPrecheckWarning {
	kind := quotePrecheckKind(req.Type)
	prompt := strings.TrimSpace(req.PrecheckPrompt)
	parameters := req.PrecheckParameters
	if kind == "" || (prompt == "" && len(parameters) == 0) {
		return nil
	}
	catalog, err := (&operationSession{service: s}).AgentModelCatalog()
	if err != nil || catalog == nil {
		return nil
	}
	modelKey := strings.TrimSpace(req.Model)
	if modelKey == "" {
		modelKey = strings.TrimSpace(req.LogicalModelID)
	}
	var productionPolicy *model.ProjectProductionPolicy
	if s.projects != nil && strings.TrimSpace(req.ProjectID) != "" {
		productionPolicy, _ = s.projects.ProductionPolicyForCanvas(userID, req.ProjectID)
	}
	return operations.EvaluateGenerationQuotePromptWarnings(operations.GenerationQuotePromptPrecheckInput{
		NodeID:           quoteInputNodeID(req.Input),
		Kind:             kind,
		ModelKey:         modelKey,
		Prompt:           prompt,
		Parameters:       parameters,
		ReferenceImages:  quoteInputReferenceCount(req.Input, "referenceImages"),
		ReferenceVideos:  quoteInputReferenceCount(req.Input, "referenceVideos"),
		ReferenceAudios:  quoteInputReferenceCount(req.Input, "referenceAudios"),
		ProductionPolicy: productionPolicy,
	}, catalog)
}

func quotePrecheckKind(taskType string) string {
	normalized := strings.ToLower(strings.TrimSpace(taskType))
	switch {
	case normalized == "canvas_image" || normalized == "image" || strings.HasPrefix(normalized, "image_"):
		return "image"
	case normalized == "canvas_video" || normalized == "video" || strings.HasPrefix(normalized, "video_"):
		return "video"
	case normalized == "canvas_audio" || normalized == "audio" || strings.HasPrefix(normalized, "audio_"):
		return "audio"
	default:
		return ""
	}
}

func quoteInputNodeID(input map[string]any) string {
	metadata, _ := input["metadata"].(map[string]any)
	for _, key := range []string{"sourceNodeId", "nodeId"} {
		if value, _ := metadata[key].(string); strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func quoteInputReferenceCount(input map[string]any, key string) int {
	value := input[key]
	if value == nil {
		return 0
	}
	rv := reflect.ValueOf(value)
	if rv.Kind() != reflect.Slice && rv.Kind() != reflect.Array {
		return 0
	}
	return rv.Len()
}

func (s *Service) requireCustomChannelsForTaskInput(input map[string]any) error {
	if !taskInputUsesCustomChannel(input) {
		return nil
	}
	return s.RequireFeature(FeatureCustomChannels)
}

func (s *Service) taskSelectLookup() modelcatalog.TaskSelectLookup {
	lookup := modelcatalog.TaskSelectLookup{}
	if s == nil {
		return lookup
	}
	if s.repo != nil {
		lookup.SystemChannel = s.repo.SystemChannel
		lookup.ChannelModelByKey = s.repo.ChannelModelByKey
	}
	lookup.ResolveLogical = s.ResolveLogicalModel
	return lookup
}

func (s *Service) resolveTaskModelSelection(input map[string]any, logicalModelID string, taskType string, operation string, frontendEnabled bool) (*RoutedModel, map[string]any, error) {
	result, err := modelcatalog.SelectTaskModel(modelcatalog.TaskSelectRequest{
		Input:           input,
		LogicalModelID:  logicalModelID,
		Type:            taskType,
		Operation:       operation,
		FrontendEnabled: frontendEnabled,
	}, s.taskSelectLookup())
	if err != nil {
		return nil, input, err
	}
	return result.Routed, result.Input, nil
}

func (s *Service) resolveSystemChannelModelSelection(input map[string]any, taskType string, operation string) (map[string]any, error) {
	return modelcatalog.ResolveSystemChannelModelSelection(input, taskType, operation, s.taskSelectLookup())
}

func taskInputUsesCustomChannel(input map[string]any) bool {
	return modelcatalog.TaskInputUsesCustomChannel(input)
}

func taskInputUsesSystemChannel(input map[string]any) bool {
	return modelcatalog.TaskInputUsesSystemChannel(input)
}

func taskInputUsesWorkflowProvider(input map[string]any) bool {
	return modelcatalog.TaskInputUsesWorkflowProvider(input)
}

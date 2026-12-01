package pointshistory

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"infinite-canvas/backend/internal/model"
)

const taskDetailLimit = 1000

type LedgerSource interface {
	PointsLedger(context.Context, string, string) (json.RawMessage, error)
}

type Store interface {
	TasksByBillingHoldIDs(string, []string) ([]model.Task, error)
	CanvasProjectTitlesByIDs(string, []string) ([]model.CanvasProject, error)
	ProjectNamesByIDs(string, []string) ([]model.Project, error)
}

// Service projects the main-site points ledger into the richer canvas history
// view. The ledger remains the billing source of truth; local task/project
// fields are read-only context joined by the user-scoped hold identity.
type Service struct {
	ledger LedgerSource
	store  Store
}

type page struct {
	Items []map[string]any `json:"items"`
	Total int              `json:"total"`
}

func New(ledger LedgerSource, store Store) *Service {
	return &Service{ledger: ledger, store: store}
}

func (s *Service) Ledger(ctx context.Context, userID, rawQuery string) (json.RawMessage, error) {
	if s == nil || s.ledger == nil {
		return nil, errors.New("积分流水服务未配置")
	}
	if s.store == nil {
		return nil, errors.New("任务明细服务未配置")
	}
	raw, err := s.ledger.PointsLedger(ctx, userID, rawQuery)
	if err != nil {
		return nil, err
	}
	var result page
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	if len(result.Items) == 0 {
		return json.Marshal(result)
	}

	holdIDs := make([]string, 0, len(result.Items))
	seenHolds := map[string]struct{}{}
	for _, item := range result.Items {
		if holdID := mapString(item, "refId"); holdID != "" {
			if _, exists := seenHolds[holdID]; !exists {
				seenHolds[holdID] = struct{}{}
				holdIDs = append(holdIDs, holdID)
			}
		}
	}
	tasks, err := s.store.TasksByBillingHoldIDs(userID, holdIDs)
	if err != nil {
		return nil, err
	}
	taskByHold := make(map[string]model.Task, len(tasks))
	taskByID := make(map[string]model.Task, len(tasks))
	projectIDs := make([]string, 0, len(tasks))
	seenProjects := map[string]struct{}{}
	for _, task := range tasks {
		taskByHold[task.BillingHoldID] = task
		taskByID[task.ID] = task
		if task.ProjectID != "" {
			if _, exists := seenProjects[task.ProjectID]; !exists {
				seenProjects[task.ProjectID] = struct{}{}
				projectIDs = append(projectIDs, task.ProjectID)
			}
		}
	}
	for _, item := range result.Items {
		if projectID := mapString(item, "projectId"); projectID != "" {
			if _, exists := seenProjects[projectID]; !exists {
				seenProjects[projectID] = struct{}{}
				projectIDs = append(projectIDs, projectID)
			}
		}
	}
	canvasProjects, err := s.store.CanvasProjectTitlesByIDs(userID, projectIDs)
	if err != nil {
		return nil, err
	}
	projects, err := s.store.ProjectNamesByIDs(userID, projectIDs)
	if err != nil {
		return nil, err
	}
	projectNames := make(map[string]string, len(canvasProjects)+len(projects))
	for _, project := range canvasProjects {
		projectNames[project.ID] = project.Title
	}
	for _, project := range projects {
		projectNames[project.ID] = project.Name
	}

	for _, item := range result.Items {
		holdID := mapString(item, "refId")
		task, ok := taskByHold[holdID]
		if !ok {
			task, ok = taskByID[mapString(item, "taskId")]
		}
		if ok {
			item["taskId"] = task.ID
			item["taskType"] = task.Type
			item["taskStatus"] = string(task.Status)
			item["taskOperation"] = task.Operation
			item["taskModel"] = task.Model
			item["taskDetail"] = compactText(task.Prompt, taskDetailLimit)
			if mapString(item, "projectId") == "" {
				item["projectId"] = task.ProjectID
			}
			if mapString(item, "modelKey") == "" {
				item["modelKey"] = task.Model
			}
		}
		projectID := mapString(item, "projectId")
		if projectID != "" && projectNames[projectID] != "" {
			item["projectName"] = projectNames[projectID]
		}
		if mapString(item, "taskDetail") == "" {
			item["taskDetail"] = compactText(mapString(item, "note"), taskDetailLimit)
		}
	}
	return json.Marshal(result)
}

func mapString(item map[string]any, key string) string {
	value, _ := item[key].(string)
	return strings.TrimSpace(value)
}

func compactText(value string, limit int) string {
	value = strings.Join(strings.Fields(value), " ")
	if limit <= 0 || len([]rune(value)) <= limit {
		return value
	}
	runes := []rune(value)
	return string(runes[:limit]) + "…"
}

package task

import (
	"errors"
	"strings"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

func (s *Service) Get(userID, id string) (*model.Task, error) {
	if s.store == nil {
		return nil, kernel.WrapAppError(kernel.CodeInternal, "任务服务不可用", errStoreRequired)
	}
	if s.deps.Present == nil {
		return nil, unavailable()
	}
	task, err := s.store.TaskForUser(userID, id)
	if err != nil {
		return nil, err
	}
	s.hydrateProviderRequestID(task)
	return presentTask(s.deps.Present, *task)
}

// FindOperation recovers an admission receipt without reconstructing its inputs.
func (s *Service) FindOperation(userID, projectID, operationID string) (*model.Task, error) {
	projectID = strings.TrimSpace(projectID)
	key, err := ClientOperationID(map[string]any{"metadata": map[string]any{"clientOperationId": operationID}})
	if err != nil {
		return nil, err
	}
	if projectID == "" || key == "" {
		return nil, kernel.BadAuthRequest("查询生成任务需要画布和提交标识")
	}
	if s.store == nil {
		return nil, unavailable()
	}
	task, err := s.store.TaskByClientOperation(userID, key)
	if err != nil {
		return nil, err
	}
	if task == nil || task.ProjectID != projectID {
		return nil, kernel.NotFound("尚未找到这次提交的任务")
	}
	s.hydrateProviderRequestID(task)
	return presentTask(s.deps.Present, *task)
}

func (s *Service) Logs(userID, id string) ([]model.TaskLog, error) {
	if s.store == nil {
		return nil, kernel.WrapAppError(kernel.CodeInternal, "任务服务不可用", errStoreRequired)
	}
	if s.deps.Present == nil {
		return nil, unavailable()
	}
	logs, err := s.store.Logs(userID, id)
	if err != nil {
		return nil, err
	}
	return presentLogs(s.deps.Present, logs)
}

type byIDsStore interface {
	ListByIDs(userID string, ids []string) ([]model.Task, error)
}

func normalizeTaskIDBatch(ids []string) []string {
	cleaned := make([]string, 0, len(ids))
	seen := make(map[string]struct{}, len(ids))
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		cleaned = append(cleaned, id)
	}
	return cleaned
}

func (s *Service) list(userID string, options ListOptions) ([]Summary, error) {
	if s.store == nil {
		return nil, kernel.WrapAppError(kernel.CodeInternal, "任务服务不可用", errStoreRequired)
	}
	if s.deps.Present == nil {
		return nil, unavailable()
	}
	if len(options.IDs) > 0 {
		ids := normalizeTaskIDBatch(options.IDs)
		if len(ids) == 0 {
			return []Summary{}, nil
		}
		if len(ids) > MaxBatchTaskIDs {
			return nil, kernel.BadAuthRequest("单次最多查询 100 个任务")
		}
		var tasks []model.Task
		if fetcher, ok := s.store.(byIDsStore); ok {
			rows, err := fetcher.ListByIDs(userID, ids)
			if err != nil {
				return nil, err
			}
			tasks = rows
		} else {
			tasks = make([]model.Task, 0, len(ids))
			for _, id := range ids {
				row, err := s.store.TaskForUser(userID, id)
				if errors.Is(err, gorm.ErrRecordNotFound) {
					continue
				}
				if err != nil {
					return nil, err
				}
				if row != nil {
					tasks = append(tasks, *row)
				}
			}
		}
		if projectID := strings.TrimSpace(options.ProjectID); projectID != "" {
			filtered := tasks[:0]
			for _, row := range tasks {
				if row.ProjectID == projectID {
					filtered = append(filtered, row)
				}
			}
			tasks = filtered
		}
		summaries, err := presentSummaries(s.deps.Present, tasks)
		if err != nil {
			return nil, err
		}
		if options.ActiveOnly {
			filtered := summaries[:0]
			for _, summary := range summaries {
				if summary.Status == model.TaskStatusQueued || summary.Status == model.TaskStatusRunning {
					filtered = append(filtered, summary)
				}
			}
			summaries = filtered
		}
		return summaries, nil
	}
	tasks, err := s.store.List(userID, options.Limit, options.ProjectID, options.ActiveOnly)
	if err != nil {
		return nil, err
	}
	return presentSummaries(s.deps.Present, tasks)
}

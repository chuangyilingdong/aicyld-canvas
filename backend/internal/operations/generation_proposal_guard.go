package operations

import (
	"errors"
	"fmt"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

type generationNodeReleaseState struct {
	Releasable       bool
	AlreadyCompleted bool
	HasTaskState     bool
	Details          map[string]any
}

// validateProposedProductionNodesInTx prevents a multi-wave production plan
// from overquoting completed nodes or silently replacing active tasks.
func validateProposedProductionNodesInTx(tx *gorm.DB, userID string, owned map[string]map[string]any, wave1 map[string]bool, targets []GenerationTarget, regenerate bool) error {
	if tx == nil || len(targets) == 0 {
		return nil
	}
	repo := repository.New(tx)
	for _, target := range targets {
		node := owned[target.NodeID]
		if node == nil {
			continue
		}
		state, err := inspectGenerationNodeReleaseInTx(repo, tx, userID, node, regenerate)
		if err != nil {
			return AsError(err)
		}
		details := state.Details
		if details == nil {
			details = map[string]any{"nodeId": target.NodeID}
		}
		if !state.Releasable {
			if !regenerate && state.AlreadyCompleted {
				return PreconditionFailed(
					"generation_task_exists",
					fmt.Sprintf("节点 %s 已有已完成的生成结果，请勿放进普通整片制作提议（已完成的上游参考节点无需加入 productionNodeIds）；如需原地重做请将 regenerate 设为 true，或新建节点", target.NodeID),
					details,
				)
			}
			return PreconditionFailed(
				"generation_task_exists",
				fmt.Sprintf("节点 %s 已关联进行中、待结算或状态未确认的生成任务，请先等待、查询原任务或新建节点，勿重复提交", target.NodeID),
				details,
			)
		}
		if !regenerate && !wave1[target.NodeID] && state.HasTaskState {
			return PreconditionFailed(
				"generation_task_exists",
				fmt.Sprintf("节点 %s 已有历史生成状态，不能作为普通整片计划的后续波次自动推进；如需原地重做请将 regenerate 设为 true，或将其放入首批 nodeIds / 新建节点", target.NodeID),
				details,
			)
		}
	}
	return nil
}

func inspectGenerationNodeReleaseInTx(repo *repository.Repository, tx *gorm.DB, userID string, node map[string]any, regenerate bool) (generationNodeReleaseState, error) {
	if node == nil {
		return generationNodeReleaseState{}, nil
	}
	meta := dependencyMetadata(node)
	taskID := dependencyString(meta, "taskId")
	operationKey := dependencyString(meta, "taskClientOperationId")
	if taskID == "" && operationKey == "" && dependencyString(meta, "generationSubmissionState") == "" && meta["status"] != "loading" && meta["taskStatus"] != "queued" && meta["taskStatus"] != "running" {
		return generationNodeReleaseState{Releasable: true}, nil
	}
	var (
		task *model.Task
		err  error
	)
	if operationKey != "" {
		task, err = repo.TaskByClientOperation(userID, operationKey)
	} else if taskID != "" {
		task, err = repo.TaskForUser(userID, taskID)
	}
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return generationNodeReleaseState{}, err
	}
	details := map[string]any{"nodeId": node["id"], "taskId": meta["taskId"]}
	if task == nil || dependencyString(meta, "generationSubmissionState") == "submitting" {
		return generationNodeReleaseState{HasTaskState: true, Details: details}, nil
	}
	projection, _, _, err := assistantturns.ProjectTaskInTx(tx, userID, *task)
	if err != nil {
		return generationNodeReleaseState{}, err
	}
	details["taskOutcome"] = projection.Outcome
	replaceable := projection.Outcome.Phase == "ready" ||
		(projection.Outcome.Phase == "failed" && projection.Outcome.Regenerate != "blocked")
	return generationNodeReleaseState{
		Releasable:       replaceable,
		AlreadyCompleted: projection.Outcome.Phase == "ready",
		HasTaskState:     true,
		Details:          details,
	}, nil
}

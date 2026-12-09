package operations

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"reflect"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"infinite-canvas/backend/internal/model"
)

const toolApprovalTTL = 24 * time.Hour

type ToolApprovalRecord struct {
	ProposalID           string         `json:"proposalId"`
	CanvasID             string         `json:"canvasId,omitempty"`
	SessionID            string         `json:"sessionId,omitempty"`
	TurnID               string         `json:"turnId,omitempty"`
	DurableTaskID        int64          `json:"durableTaskId,omitempty"`
	ToolName             string         `json:"toolName,omitempty"`
	OpName               string         `json:"opName,omitempty"`
	CallID               string         `json:"callId,omitempty"`
	NodeIDs              []string       `json:"nodeIds,omitempty"`
	Kinds                []string       `json:"kinds,omitempty"`
	TargetDigest         string         `json:"targetDigest,omitempty"`
	Summary              string         `json:"summary,omitempty"`
	Reason               string         `json:"reason,omitempty"`
	EstimatedPoints      int            `json:"estimatedPoints,omitempty"`
	EstimatedCNY         *float64       `json:"estimatedCny,omitempty"`
	UnquotedCount        int            `json:"unquotedCount,omitempty"`
	Status               string         `json:"status"`
	Decision             string         `json:"decision,omitempty"`
	ApprovedBy           string         `json:"approvedBy,omitempty"`
	MandateID            string         `json:"mandateId,omitempty"`
	RejectReason         string         `json:"rejectReason,omitempty"`
	Details              map[string]any `json:"details,omitempty"`
	BatchApproveEligible bool           `json:"batchApproveEligible"`
	BatchApproveBlocker  string         `json:"batchApproveBlocker,omitempty"`
	CreatedAt            string         `json:"createdAt"`
	UpdatedAt            string         `json:"updatedAt"`
}

type ToolPrecheckRequest struct {
	CanvasID      string          `json:"canvasId"`
	SessionID     string          `json:"sessionId"`
	TurnID        string          `json:"turnId"`
	DurableTaskID int64           `json:"durableTaskId"`
	ToolName      string          `json:"toolName"`
	OpName        string          `json:"opName"`
	CallID        string          `json:"callId"`
	Params        json.RawMessage `json:"params"`
}

type ToolPrecheckResult struct {
	Decision        string              `json:"decision"`
	Reason          string              `json:"reason,omitempty"`
	Message         string              `json:"message,omitempty"`
	ProposalID      string              `json:"proposalId,omitempty"`
	EstimatedPoints int                 `json:"estimatedPoints,omitempty"`
	EstimatedCNY    *float64            `json:"estimatedCny,omitempty"`
	UnquotedCount   int                 `json:"unquotedCount,omitempty"`
	Kinds           []string            `json:"kinds,omitempty"`
	Summary         string              `json:"summary,omitempty"`
	Approval        *ToolApprovalRecord `json:"approval,omitempty"`
}

func DeterministicApprovalProposalID(turnID, callID string) string {
	key := strings.TrimSpace(turnID) + "\x00" + strings.TrimSpace(callID)
	return "ap-" + payloadDigest(key)[:16]
}

func ComputeApprovalTargetDigest(opName, canvasID string, nodeIDs []string, normalizedParams map[string]any) string {
	payload := map[string]any{
		"op":      strings.TrimSpace(opName),
		"canvas":  strings.TrimSpace(canvasID),
		"nodeIds": sortedUniqueStrings(nodeIDs),
	}
	if len(normalizedParams) > 0 {
		payload["params"] = normalizedParams
	}
	encoded, _ := json.Marshal(payload)
	return payloadDigest(string(encoded))[:32]
}

func payloadDigest(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

func sortedUniqueStrings(items []string) []string {
	if len(items) == 0 {
		return nil
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(items))
	for _, raw := range items {
		value := strings.TrimSpace(raw)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	sort.Strings(out)
	return out
}

func approvalRecordFromModel(row model.AssistantToolApproval) ToolApprovalRecord {
	rec := ToolApprovalRecord{
		ProposalID: row.ProposalID, CanvasID: row.CanvasID, SessionID: row.SessionID, TurnID: row.TurnID,
		DurableTaskID: row.DurableTaskID, ToolName: row.ToolName, OpName: row.OpName, CallID: row.CallID,
		TargetDigest: row.TargetDigest, Summary: row.Summary, Reason: row.Reason,
		EstimatedPoints: row.EstimatedPoints, EstimatedCNY: row.EstimatedCNY, UnquotedCount: row.UnquotedCount,
		Status: row.Status, Decision: row.Decision, ApprovedBy: row.ApprovedBy, MandateID: row.MandateID,
		RejectReason: row.RejectReason, CreatedAt: row.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt: row.UpdatedAt.UTC().Format(time.RFC3339),
	}
	_ = json.Unmarshal([]byte(row.NodeIDsJSON), &rec.NodeIDs)
	_ = json.Unmarshal([]byte(row.KindsJSON), &rec.Kinds)
	if strings.TrimSpace(row.DetailsJSON) != "" {
		_ = json.Unmarshal([]byte(row.DetailsJSON), &rec.Details)
	}
	rec.BatchApproveEligible, rec.BatchApproveBlocker = ToolApprovalBatchApproveEligibility(rec)
	return rec
}

// ToolApprovalBatchApproveEligibility is deliberately stricter than a single
// approval. Batch approval must have enough frozen information for the user to
// understand every target and cost before any item is released.
func ToolApprovalBatchApproveEligibility(rec ToolApprovalRecord) (bool, string) {
	if rec.Status != "" && rec.Status != model.ToolApprovalStatusPending {
		return false, "审批已处理或失效"
	}
	if strings.TrimSpace(rec.CanvasID) == "" {
		return false, "缺少画布信息"
	}
	if len(sortedUniqueStrings(rec.NodeIDs)) == 0 {
		return false, "缺少目标节点"
	}
	if strings.TrimSpace(rec.TargetDigest) == "" {
		return false, "缺少目标指纹"
	}
	if strings.TrimSpace(rec.Summary) == "" {
		return false, "缺少操作摘要"
	}
	if rec.UnquotedCount > 0 {
		return false, "仍有未报价任务"
	}
	if rec.EstimatedPoints <= 0 && (rec.EstimatedCNY == nil || *rec.EstimatedCNY <= 0) {
		return false, "缺少可靠报价"
	}
	if strings.TrimSpace(toolApprovalModelSummary(rec.Details)) == "" {
		return false, "缺少模型信息"
	}
	return true, ""
}

func toolApprovalModelSummary(details map[string]any) string {
	if details == nil {
		return ""
	}
	if summary, _ := details["modelSummary"].(string); strings.TrimSpace(summary) != "" {
		return strings.TrimSpace(summary)
	}
	if model, _ := details["model"].(string); strings.TrimSpace(model) != "" {
		return strings.TrimSpace(model)
	}
	switch models := details["models"].(type) {
	case []string:
		return strings.Join(sortedUniqueStrings(models), " / ")
	case []any:
		values := make([]string, 0, len(models))
		for _, raw := range models {
			if value, _ := raw.(string); strings.TrimSpace(value) != "" {
				values = append(values, value)
			}
		}
		return strings.Join(sortedUniqueStrings(values), " / ")
	}
	return ""
}

func approvalRecordToModel(userID string, rec ToolApprovalRecord, now time.Time) model.AssistantToolApproval {
	nodeIDs, _ := json.Marshal(sortedUniqueStrings(rec.NodeIDs))
	kinds, _ := json.Marshal(sortedUniqueStrings(rec.Kinds))
	details := ""
	if len(rec.Details) > 0 {
		encoded, _ := json.Marshal(rec.Details)
		details = string(encoded)
	}
	createdAt := now
	if parsed, err := time.Parse(time.RFC3339, strings.TrimSpace(rec.CreatedAt)); err == nil {
		createdAt = parsed
	}
	return model.AssistantToolApproval{
		ProposalID: strings.TrimSpace(rec.ProposalID), UserID: userID,
		CanvasID: strings.TrimSpace(rec.CanvasID), SessionID: strings.TrimSpace(rec.SessionID), TurnID: strings.TrimSpace(rec.TurnID),
		DurableTaskID: rec.DurableTaskID, ToolName: strings.TrimSpace(rec.ToolName), OpName: strings.TrimSpace(rec.OpName), CallID: strings.TrimSpace(rec.CallID),
		NodeIDsJSON: string(nodeIDs), KindsJSON: string(kinds), TargetDigest: strings.TrimSpace(rec.TargetDigest), Summary: rec.Summary,
		Reason: strings.TrimSpace(rec.Reason), EstimatedPoints: rec.EstimatedPoints, EstimatedCNY: rec.EstimatedCNY, UnquotedCount: rec.UnquotedCount,
		Status: strings.TrimSpace(rec.Status), Decision: strings.TrimSpace(rec.Decision), ApprovedBy: strings.TrimSpace(rec.ApprovedBy),
		MandateID: strings.TrimSpace(rec.MandateID), RejectReason: rec.RejectReason, DetailsJSON: details,
		CreatedAt: createdAt, UpdatedAt: now,
	}
}

func UpsertToolApprovalInTx(tx *gorm.DB, userID string, rec ToolApprovalRecord) error {
	if tx == nil || strings.TrimSpace(rec.ProposalID) == "" {
		return nil
	}
	now := time.Now().UTC()
	row := approvalRecordToModel(userID, rec, now)
	if row.Status == "" {
		row.Status = model.ToolApprovalStatusPending
	}
	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "proposal_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"canvas_id", "session_id", "turn_id", "durable_task_id", "tool_name", "op_name", "call_id", "node_ids_json", "kinds_json", "target_digest", "summary", "reason", "estimated_points", "estimated_cny", "unquoted_count", "status", "decision", "approved_by", "mandate_id", "reject_reason", "details_json", "updated_at"}),
	}).Create(&row).Error
}

func LookupToolApprovalInTx(tx *gorm.DB, userID, proposalID string) (*ToolApprovalRecord, error) {
	if tx == nil || strings.TrimSpace(proposalID) == "" {
		return nil, nil
	}
	var row model.AssistantToolApproval
	err := tx.Where("user_id = ? AND proposal_id = ?", userID, strings.TrimSpace(proposalID)).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, AsError(err)
	}
	rec := approvalRecordFromModel(row)
	return &rec, nil
}

func ListPendingToolApprovalsInTx(tx *gorm.DB, userID, canvasID, sessionID string) ([]ToolApprovalRecord, error) {
	if tx == nil || strings.TrimSpace(userID) == "" {
		return []ToolApprovalRecord{}, nil
	}
	q := tx.Where("user_id = ? AND status = ?", userID, model.ToolApprovalStatusPending)
	if value := strings.TrimSpace(canvasID); value != "" {
		q = q.Where("canvas_id = ?", value)
	}
	if value := strings.TrimSpace(sessionID); value != "" {
		q = q.Where("(session_id = '' OR session_id = ?)", value)
	}
	var rows []model.AssistantToolApproval
	if err := q.Order("created_at DESC").Find(&rows).Error; err != nil {
		return nil, AsError(err)
	}
	now := time.Now().UTC()
	out := make([]ToolApprovalRecord, 0, len(rows))
	for _, row := range rows {
		if now.Sub(row.CreatedAt) > toolApprovalTTL || !isApprovalTurnLiveInTx(tx, userID, row.TurnID) {
			continue
		}
		out = append(out, approvalRecordFromModel(row))
	}
	return out, nil
}

func isApprovalTurnLiveInTx(tx *gorm.DB, userID, turnID string) bool {
	if strings.TrimSpace(turnID) == "" {
		return true
	}
	var turn model.AssistantTurn
	if err := tx.Select("turn_id", "user_id", "state", "undone", "continuation_invalidated").Where("turn_id = ? AND user_id = ?", strings.TrimSpace(turnID), strings.TrimSpace(userID)).First(&turn).Error; err != nil {
		return false
	}
	return strings.TrimSpace(turn.State) == "open" && !turn.Undone && !turn.ContinuationInvalidated
}

func LookupApprovedToolApprovalForCallInTx(tx *gorm.DB, userID, canvasID, turnID, callID, opName string, nodeIDs []string, targetDigest string) (*ToolApprovalRecord, error) {
	if tx == nil {
		return nil, nil
	}
	if strings.TrimSpace(turnID) == "" || strings.TrimSpace(callID) == "" {
		return nil, nil
	}
	rec, err := LookupToolApprovalInTx(tx, userID, DeterministicApprovalProposalID(turnID, callID))
	if err != nil || rec == nil {
		return nil, err
	}
	if rec.Status != model.ToolApprovalStatusApproved || rec.CanvasID != strings.TrimSpace(canvasID) || rec.OpName != strings.TrimSpace(opName) {
		return nil, nil
	}
	if len(nodeIDs) > 0 && !reflect.DeepEqual(sortedUniqueStrings(rec.NodeIDs), sortedUniqueStrings(nodeIDs)) {
		return nil, nil
	}
	if targetDigest != "" && rec.TargetDigest != targetDigest {
		return nil, nil
	}
	return rec, nil
}

// ConsumeApprovedToolApprovalForCallInTx is the execution-side half of the
// single-call approval protocol. It is intentionally limited to assistant turns:
// owner/manual and external callers keep their existing authorization paths.
func ConsumeApprovedToolApprovalForCallInTx(
	tx *gorm.DB,
	userID, canvasID, turnID, callID, opName string,
	nodeIDs []string,
	targetDigest string,
) (*ToolApprovalRecord, error) {
	if tx == nil || strings.TrimSpace(turnID) == "" || strings.TrimSpace(callID) == "" {
		return nil, nil
	}
	rec, err := LookupApprovedToolApprovalForCallInTx(tx, userID, canvasID, turnID, callID, opName, nodeIDs, targetDigest)
	if err != nil || rec == nil {
		return nil, err
	}
	if err := ConsumeToolApprovalAtomicInTx(tx, userID, rec); err != nil {
		return nil, err
	}
	return rec, nil
}

func ConsumeToolApprovalAtomicInTx(tx *gorm.DB, userID string, rec *ToolApprovalRecord) error {
	if tx == nil || rec == nil {
		return nil
	}
	result := tx.Model(&model.AssistantToolApproval{}).
		Where("user_id = ? AND proposal_id = ? AND status = ?", strings.TrimSpace(userID), strings.TrimSpace(rec.ProposalID), model.ToolApprovalStatusApproved).
		Updates(map[string]any{"status": model.ToolApprovalStatusConsumed, "updated_at": time.Now().UTC()})
	if result.Error != nil {
		return AsError(result.Error)
	}
	if result.RowsAffected != 1 {
		return Conflict("approval_already_consumed", "该次审批已被使用或已失效，请重新确认", nil)
	}
	rec.Status = model.ToolApprovalStatusConsumed
	return nil
}

func DecideToolApprovalInTx(tx *gorm.DB, userID, proposalID, decision, approvedBy, rejectReason string) (*ToolApprovalRecord, error) {
	rec, err := LookupToolApprovalInTx(tx, userID, proposalID)
	if err != nil {
		return nil, err
	}
	if rec == nil {
		return nil, NotFound("approval_not_found", "待审批记录不存在")
	}
	decision = strings.ToLower(strings.TrimSpace(decision))
	if decision != "approve" && decision != "reject" {
		return nil, InvalidArg("invalid_decision", "decision 必须是 approve 或 reject")
	}
	if rec.Status == model.ToolApprovalStatusClosed || rec.Status == model.ToolApprovalStatusConsumed {
		return nil, Conflict("approval_stale", "该审批记录已结束或已失效，请让助手重新发起", nil)
	}
	if !isApprovalTurnLiveInTx(tx, userID, rec.TurnID) || time.Since(mustParseRFC3339(rec.CreatedAt)) > toolApprovalTTL {
		_ = tx.Model(&model.AssistantToolApproval{}).Where("user_id = ? AND proposal_id = ? AND status = ?", userID, proposalID, model.ToolApprovalStatusPending).Update("status", model.ToolApprovalStatusClosed).Error
		return nil, Conflict("approval_stale", "该审批所属回合已结束、已撤销或已过期，请让助手重新发起", nil)
	}
	status := model.ToolApprovalStatusRejected
	if decision == "approve" {
		status = model.ToolApprovalStatusApproved
	}
	result := tx.Model(&model.AssistantToolApproval{}).
		Where("user_id = ? AND proposal_id = ? AND status = ?", userID, strings.TrimSpace(proposalID), model.ToolApprovalStatusPending).
		Updates(map[string]any{"status": status, "decision": decision, "approved_by": strings.TrimSpace(approvedBy), "reject_reason": strings.TrimSpace(rejectReason), "updated_at": time.Now().UTC()})
	if result.Error != nil {
		return nil, AsError(result.Error)
	}
	if result.RowsAffected != 1 {
		return nil, Conflict("approval_stale", "该审批记录已处理，请刷新状态", nil)
	}
	rec.Status, rec.Decision, rec.ApprovedBy, rec.RejectReason = status, decision, strings.TrimSpace(approvedBy), strings.TrimSpace(rejectReason)
	return rec, nil
}

// DecideToolApprovalsBatchInTx applies one decision to 1..50 approvals in a
// single transaction. Batch approval is all-or-nothing: every item must have a
// complete frozen target, model summary, quote and no unquoted tasks.
func DecideToolApprovalsBatchInTx(tx *gorm.DB, userID string, proposalIDs []string, decision, approvedBy, reason string) ([]*ToolApprovalRecord, error) {
	if tx == nil {
		return nil, kernelUnavailableApproval()
	}
	decision = strings.ToLower(strings.TrimSpace(decision))
	if decision != "approve" && decision != "reject" {
		return nil, InvalidArg("invalid_decision", "decision 必须是 approve 或 reject")
	}
	ids := sortedUniqueStrings(proposalIDs)
	if len(ids) == 0 || len(ids) > 50 {
		return nil, InvalidArg("invalid_batch", "批量审批必须包含 1..50 项")
	}
	if decision == "approve" {
		for _, proposalID := range ids {
			rec, err := LookupToolApprovalInTx(tx, userID, proposalID)
			if err != nil {
				return nil, err
			}
			if rec == nil {
				return nil, NotFound("approval_not_found", "待审批记录不存在")
			}
			if eligible, blocker := ToolApprovalBatchApproveEligibility(*rec); !eligible {
				return nil, Conflict("batch_approval_incomplete", rec.ProposalID+" 不能批量放行："+blocker, nil)
			}
		}
	}
	decided := make([]*ToolApprovalRecord, 0, len(ids))
	for _, proposalID := range ids {
		rec, err := DecideToolApprovalInTx(tx, userID, proposalID, decision, approvedBy, reason)
		if err != nil {
			return nil, err
		}
		decided = append(decided, rec)
	}
	return decided, nil
}

func kernelUnavailableApproval() error {
	return Conflict("approval_store_unavailable", "审批存储暂不可用", nil)
}

func mustParseRFC3339(value string) time.Time {
	parsed, _ := time.Parse(time.RFC3339, strings.TrimSpace(value))
	return parsed
}

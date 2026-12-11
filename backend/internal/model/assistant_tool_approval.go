package model

import "time"

const (
	ToolApprovalStatusPending  = "pending"
	ToolApprovalStatusApproved = "approved"
	ToolApprovalStatusRejected = "rejected"
	ToolApprovalStatusConsumed = "consumed"
	ToolApprovalStatusClosed   = "closed"
)

// AssistantToolApproval is the durable owner decision for one paid tool call.
// It is not a task receipt: approval may exist before any provider task does.
type AssistantToolApproval struct {
	ProposalID      string    `json:"proposalId" gorm:"primaryKey;size:80"`
	UserID          string    `json:"-" gorm:"size:36;not null;index:idx_assistant_tool_approvals_scope,priority:1"`
	CanvasID        string    `json:"canvasId,omitempty" gorm:"size:80;not null;default:'';index:idx_assistant_tool_approvals_scope,priority:2"`
	SessionID       string    `json:"sessionId,omitempty" gorm:"size:128;not null;default:'';index"`
	TurnID          string    `json:"turnId,omitempty" gorm:"size:64;not null;default:'';index"`
	DurableTaskID   int64     `json:"durableTaskId,omitempty"`
	ToolName        string    `json:"toolName,omitempty" gorm:"size:128;not null;default:''"`
	OpName          string    `json:"opName,omitempty" gorm:"size:128;not null;default:''"`
	CallID          string    `json:"callId,omitempty" gorm:"size:160;not null;default:''"`
	NodeIDsJSON     string    `json:"-" gorm:"type:text"`
	KindsJSON       string    `json:"-" gorm:"type:text"`
	TargetDigest    string    `json:"targetDigest,omitempty" gorm:"size:64;not null;default:''"`
	Summary         string    `json:"summary,omitempty" gorm:"type:text"`
	Reason          string    `json:"reason,omitempty" gorm:"size:120"`
	EstimatedPoints int       `json:"estimatedPoints,omitempty"`
	EstimatedCNY    *float64  `json:"estimatedCny,omitempty"`
	UnquotedCount   int       `json:"unquotedCount,omitempty"`
	Status          string    `json:"status" gorm:"size:24;not null;index:idx_assistant_tool_approvals_scope,priority:3"`
	Decision        string    `json:"decision,omitempty" gorm:"size:24"`
	ApprovedBy      string    `json:"approvedBy,omitempty" gorm:"size:80"`
	MandateID       string    `json:"mandateId,omitempty" gorm:"size:80"`
	RejectReason    string    `json:"rejectReason,omitempty" gorm:"type:text"`
	DetailsJSON     string    `json:"-" gorm:"type:text"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

func (AssistantToolApproval) TableName() string { return "assistant_tool_approvals" }

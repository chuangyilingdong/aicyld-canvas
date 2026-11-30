package model

import "time"

const (
	MandateStatusActive    = "active"
	MandateStatusExhausted = "exhausted"
	MandateStatusRevoked   = "revoked"
	MandateStatusExpired   = "expired"

	MandateReservationReserved = "reserved"
	MandateReservationSpent    = "spent"
	MandateReservationReleased = "released"

	MandateKindImage           = "image"
	MandateKindVideo           = "video"
	MandateKindAudio           = "audio"
	MandateKindMediaReview     = "media_review"
	MandateKindMediaTranscribe = "media_transcribe"
	MandateKindMediaUpscale    = "media_upscale"
	MandateKindMediaErase      = "media_erase"
)

// AssistantProductionMandate is an owner-approved points budget pack for one
// canvas/session. Amounts use the same points unit as the main-site billing
// ledger, avoiding a parallel CNY account.
type AssistantProductionMandate struct {
	ID               string     `json:"id" gorm:"primaryKey;size:64"`
	UserID           string     `json:"userId" gorm:"size:64;not null;index:idx_assistant_mandate_scope,priority:1"`
	CanvasID         string     `json:"canvasId" gorm:"size:80;not null;index:idx_assistant_mandate_scope,priority:2"`
	SessionID        string     `json:"sessionId" gorm:"size:128;not null;default:'';index:idx_assistant_mandate_scope,priority:3"`
	BudgetPoints     int        `json:"budgetPoints" gorm:"not null;default:0"`
	ReservedPoints   int        `json:"reservedPoints" gorm:"not null;default:0"`
	SpentPoints      int        `json:"spentPoints" gorm:"not null;default:0"`
	AllowedKindsJSON string     `json:"-" gorm:"type:text;not null;default:'[]'"`
	Status           string     `json:"status" gorm:"size:24;not null;default:'active';index"`
	ApprovedBy       string     `json:"approvedBy" gorm:"size:64;not null;default:''"`
	ExpiresAt        *time.Time `json:"expiresAt,omitempty"`
	CreatedAt        time.Time  `json:"createdAt"`
	UpdatedAt        time.Time  `json:"updatedAt"`
}

func (AssistantProductionMandate) TableName() string { return "assistant_production_mandates" }

type AssistantMandateReservation struct {
	ID        string    `json:"id" gorm:"primaryKey;size:64"`
	MandateID string    `json:"mandateId" gorm:"size:64;not null;uniqueIndex:idx_assistant_mandate_reservation_call,priority:1;index"`
	UserID    string    `json:"userId" gorm:"size:64;not null;index"`
	TaskID    string    `json:"taskId" gorm:"size:64;not null;default:'';index"`
	CallID    string    `json:"callId" gorm:"size:160;not null;uniqueIndex:idx_assistant_mandate_reservation_call,priority:2"`
	Kind      string    `json:"kind" gorm:"size:32;not null"`
	Points    int       `json:"points" gorm:"not null;default:0"`
	Status    string    `json:"status" gorm:"size:24;not null;default:'reserved';index"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (AssistantMandateReservation) TableName() string { return "assistant_mandate_reservations" }

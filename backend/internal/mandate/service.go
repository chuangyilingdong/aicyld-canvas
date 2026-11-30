package mandate

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/model"
)

var (
	ErrNotFound        = errors.New("mandate_not_found")
	ErrInactive        = errors.New("mandate_inactive")
	ErrExhausted       = errors.New("mandate_exhausted")
	ErrKindDenied      = errors.New("mandate_kind_denied")
	ErrInvalidArgument = errors.New("mandate_invalid_argument")
)

type Service struct {
	db *gorm.DB
}

type CreateInput struct {
	CanvasID     string     `json:"canvasId"`
	SessionID    string     `json:"sessionId,omitempty"`
	BudgetPoints int        `json:"budgetPoints"`
	AllowedKinds []string   `json:"allowedKinds"`
	ExpiresAt    *time.Time `json:"expiresAt,omitempty"`
}

type View struct {
	ID              string     `json:"id"`
	CanvasID        string     `json:"canvasId"`
	SessionID       string     `json:"sessionId"`
	BudgetPoints    int        `json:"budgetPoints"`
	ReservedPoints  int        `json:"reservedPoints"`
	SpentPoints     int        `json:"spentPoints"`
	RemainingPoints int        `json:"remainingPoints"`
	AllowedKinds    []string   `json:"allowedKinds"`
	Status          string     `json:"status"`
	ApprovedBy      string     `json:"approvedBy"`
	ExpiresAt       *time.Time `json:"expiresAt,omitempty"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

type Reservation struct {
	ID        string `json:"id"`
	MandateID string `json:"mandateId"`
	TaskID    string `json:"taskId,omitempty"`
	Kind      string `json:"kind"`
	Points    int    `json:"points"`
}

func New(db *gorm.DB) *Service { return &Service{db: db} }

func (s *Service) Create(ctx context.Context, userID string, input CreateInput) (View, error) {
	if s == nil || s.db == nil {
		return View{}, fmt.Errorf("%w: mandate database unavailable", ErrInvalidArgument)
	}
	canvasID := strings.TrimSpace(input.CanvasID)
	if canvasID == "" || input.BudgetPoints <= 0 || input.BudgetPoints > 1_000_000 {
		return View{}, fmt.Errorf("%w: canvasId and positive budgetPoints are required", ErrInvalidArgument)
	}
	if input.ExpiresAt != nil && !input.ExpiresAt.After(time.Now()) {
		return View{}, fmt.Errorf("%w: expiresAt must be in the future", ErrInvalidArgument)
	}
	kinds := normalizeKinds(input.AllowedKinds)
	if len(kinds) == 0 {
		return View{}, fmt.Errorf("%w: at least one allowed kind is required", ErrInvalidArgument)
	}
	encodedKinds, _ := json.Marshal(kinds)
	now := time.Now().UTC()
	item := model.AssistantProductionMandate{
		ID: newID("mandate"), UserID: strings.TrimSpace(userID), CanvasID: canvasID,
		SessionID: strings.TrimSpace(input.SessionID), BudgetPoints: input.BudgetPoints,
		AllowedKindsJSON: string(encodedKinds), Status: model.MandateStatusActive,
		ApprovedBy: strings.TrimSpace(userID), ExpiresAt: input.ExpiresAt, CreatedAt: now, UpdatedAt: now,
	}
	if err := s.db.WithContext(ctx).Create(&item).Error; err != nil {
		return View{}, err
	}
	return project(item), nil
}

func (s *Service) Active(ctx context.Context, userID, canvasID, sessionID string) (*View, error) {
	if s == nil || s.db == nil {
		return nil, ErrNotFound
	}
	var item model.AssistantProductionMandate
	query := s.db.WithContext(ctx).Where("user_id = ? AND canvas_id = ? AND status = ?", userID, canvasID, model.MandateStatusActive)
	if trimmed := strings.TrimSpace(sessionID); trimmed != "" {
		query = query.Where("(session_id = '' OR session_id = ?)", trimmed)
	} else {
		query = query.Where("session_id = ''")
	}
	err := query.Order("CASE WHEN session_id = '' THEN 1 ELSE 0 END, created_at DESC").First(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if item.ExpiresAt != nil && !item.ExpiresAt.After(time.Now()) {
		_ = s.db.WithContext(ctx).Model(&item).Updates(map[string]any{"status": model.MandateStatusExpired, "updated_at": time.Now().UTC()}).Error
		return nil, ErrInactive
	}
	view := project(item)
	return &view, nil
}

func (s *Service) Revoke(ctx context.Context, userID, id string) (View, error) {
	if s == nil || s.db == nil {
		return View{}, ErrNotFound
	}
	result := s.db.WithContext(ctx).Model(&model.AssistantProductionMandate{}).
		Where("id = ? AND user_id = ? AND status = ?", strings.TrimSpace(id), userID, model.MandateStatusActive).
		Updates(map[string]any{"status": model.MandateStatusRevoked, "updated_at": time.Now().UTC()})
	if result.Error != nil {
		return View{}, result.Error
	}
	if result.RowsAffected != 1 {
		return View{}, ErrNotFound
	}
	var item model.AssistantProductionMandate
	if err := s.db.WithContext(ctx).First(&item, "id = ? AND user_id = ?", id, userID).Error; err != nil {
		return View{}, err
	}
	return project(item), nil
}

func (s *Service) Reserve(ctx context.Context, userID, canvasID, sessionID, kind string, points int, callID string) (*Reservation, error) {
	kind = strings.TrimSpace(kind)
	callID = strings.TrimSpace(callID)
	if points < 0 || kind == "" || callID == "" {
		return nil, ErrInvalidArgument
	}
	active, err := s.Active(ctx, userID, canvasID, sessionID)
	if err != nil {
		return nil, err
	}
	if !containsKind(active.AllowedKinds, kind) {
		return nil, ErrKindDenied
	}
	if points == 0 {
		return &Reservation{MandateID: active.ID, Kind: kind, Points: 0}, nil
	}
	now := time.Now().UTC()
	reservation := model.AssistantMandateReservation{
		ID: newID("mandate-res"), MandateID: active.ID, UserID: userID, CallID: callID,
		Kind: kind, Points: points, Status: model.MandateReservationReserved, CreatedAt: now, UpdatedAt: now,
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing model.AssistantMandateReservation
		if findErr := tx.First(&existing, "mandate_id = ? AND call_id = ?", active.ID, callID).Error; findErr == nil {
			reservation = existing
			return nil
		} else if !errors.Is(findErr, gorm.ErrRecordNotFound) {
			return findErr
		}
		result := tx.Model(&model.AssistantProductionMandate{}).
			Where("id = ? AND status = ? AND spent_points + reserved_points + ? <= budget_points", active.ID, model.MandateStatusActive, points).
			Updates(map[string]any{"reserved_points": gorm.Expr("reserved_points + ?", points), "updated_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrExhausted
		}
		return tx.Create(&reservation).Error
	})
	if err != nil {
		return nil, err
	}
	return &Reservation{ID: reservation.ID, MandateID: reservation.MandateID, TaskID: reservation.TaskID, Kind: reservation.Kind, Points: reservation.Points}, nil
}

func (s *Service) Settle(ctx context.Context, reservationID, taskID string) error {
	return s.finishReservation(ctx, reservationID, taskID, model.MandateReservationSpent)
}

func (s *Service) Release(ctx context.Context, reservationID string) error {
	return s.finishReservation(ctx, reservationID, "", model.MandateReservationReleased)
}

func (s *Service) finishReservation(ctx context.Context, reservationID, taskID, status string) error {
	if s == nil || s.db == nil || strings.TrimSpace(reservationID) == "" {
		return ErrNotFound
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var reservation model.AssistantMandateReservation
		if err := tx.First(&reservation, "id = ?", reservationID).Error; err != nil {
			return err
		}
		if reservation.Status != model.MandateReservationReserved {
			return nil
		}
		updates := map[string]any{"status": status, "task_id": strings.TrimSpace(taskID), "updated_at": time.Now().UTC()}
		if err := tx.Model(&reservation).Updates(updates).Error; err != nil {
			return err
		}
		mandateUpdates := map[string]any{"reserved_points": gorm.Expr("MAX(0, reserved_points - ?)", reservation.Points), "updated_at": time.Now().UTC()}
		if status == model.MandateReservationSpent {
			mandateUpdates["spent_points"] = gorm.Expr("spent_points + ?", reservation.Points)
		}
		if err := tx.Model(&model.AssistantProductionMandate{}).Where("id = ?", reservation.MandateID).Updates(mandateUpdates).Error; err != nil {
			return err
		}
		var mandate model.AssistantProductionMandate
		if err := tx.First(&mandate, "id = ?", reservation.MandateID).Error; err == nil && mandate.SpentPoints+mandate.ReservedPoints >= mandate.BudgetPoints {
			return tx.Model(&mandate).Update("status", model.MandateStatusExhausted).Error
		}
		return nil
	})
}

func project(item model.AssistantProductionMandate) View {
	kinds := []string{}
	_ = json.Unmarshal([]byte(item.AllowedKindsJSON), &kinds)
	remaining := item.BudgetPoints - item.ReservedPoints - item.SpentPoints
	if remaining < 0 {
		remaining = 0
	}
	return View{ID: item.ID, CanvasID: item.CanvasID, SessionID: item.SessionID, BudgetPoints: item.BudgetPoints,
		ReservedPoints: item.ReservedPoints, SpentPoints: item.SpentPoints, RemainingPoints: remaining,
		AllowedKinds: kinds, Status: item.Status, ApprovedBy: item.ApprovedBy, ExpiresAt: item.ExpiresAt,
		CreatedAt: item.CreatedAt, UpdatedAt: item.UpdatedAt}
}

func normalizeKinds(values []string) []string {
	allowed := map[string]bool{
		model.MandateKindImage: true, model.MandateKindVideo: true, model.MandateKindAudio: true,
		model.MandateKindMediaReview: true, model.MandateKindMediaTranscribe: true,
		model.MandateKindMediaUpscale: true, model.MandateKindMediaErase: true,
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(values))
	for _, value := range values {
		kind := strings.ToLower(strings.TrimSpace(value))
		if allowed[kind] && !seen[kind] {
			seen[kind] = true
			out = append(out, kind)
		}
	}
	return out
}

func containsKind(values []string, kind string) bool {
	for _, value := range values {
		if value == kind {
			return true
		}
	}
	return false
}

func newID(prefix string) string {
	var raw [12]byte
	_, _ = rand.Read(raw[:])
	return prefix + "-" + hex.EncodeToString(raw[:])
}

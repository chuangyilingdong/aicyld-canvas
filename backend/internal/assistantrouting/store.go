package assistantrouting

import (
	"errors"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"infinite-canvas/backend/internal/model"
)

const retention = 30 * 24 * time.Hour

type Route struct {
	TurnID           string
	UserID           string
	RequestedModel   string
	ResolvedModelKey string
	ResolvedModel    string
	ChannelID        string
	ChannelName      string
	Protocol         string
}

type Store struct {
	db          *gorm.DB
	cleanupOnce sync.Once
}

func NewStore(db *gorm.DB) *Store {
	return &Store{db: db}
}

func (s *Store) ready() error {
	if s == nil || s.db == nil {
		return errors.New("助手模型路由存储未初始化")
	}
	return nil
}

func (s *Store) cleanup() {
	if s == nil || s.db == nil {
		return
	}
	s.cleanupOnce.Do(func() {
		_ = s.db.Where("created_at < ?", time.Now().UTC().Add(-retention)).Delete(&model.AssistantModelRoute{}).Error
	})
}

func routeFromModel(row model.AssistantModelRoute) Route {
	return Route{
		TurnID: row.TurnID, UserID: row.UserID,
		RequestedModel: row.RequestedModel, ResolvedModelKey: row.ResolvedModelKey,
		ResolvedModel: row.ResolvedModel, ChannelID: row.ChannelID,
		ChannelName: row.ChannelName, Protocol: row.Protocol,
	}
}

func normalize(route Route) Route {
	route.TurnID = strings.TrimSpace(route.TurnID)
	route.UserID = strings.TrimSpace(route.UserID)
	route.RequestedModel = strings.TrimSpace(route.RequestedModel)
	route.ResolvedModelKey = strings.TrimSpace(route.ResolvedModelKey)
	route.ResolvedModel = strings.TrimSpace(route.ResolvedModel)
	route.ChannelID = strings.TrimSpace(route.ChannelID)
	route.ChannelName = strings.TrimSpace(route.ChannelName)
	route.Protocol = strings.TrimSpace(route.Protocol)
	return route
}

func (s *Store) Get(turnID, userID string) (Route, bool, error) {
	if err := s.ready(); err != nil {
		return Route{}, false, err
	}
	turnID = strings.TrimSpace(turnID)
	userID = strings.TrimSpace(userID)
	if turnID == "" || userID == "" {
		return Route{}, false, nil
	}
	var row model.AssistantModelRoute
	err := s.db.Where("turn_id = ?", turnID).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return Route{}, false, nil
	}
	if err != nil {
		return Route{}, false, err
	}
	if row.UserID != userID {
		return Route{}, false, errors.New("助手模型路由不属于当前工作区")
	}
	return routeFromModel(row), true, nil
}

// Ensure is idempotent. Concurrent first model calls for one turn converge on
// the row inserted by the winner instead of updating the turn's model.
func (s *Store) Ensure(route Route) (Route, error) {
	if err := s.ready(); err != nil {
		return Route{}, err
	}
	route = normalize(route)
	if route.TurnID == "" || route.UserID == "" || route.ResolvedModelKey == "" || route.ResolvedModel == "" || route.ChannelID == "" || route.Protocol == "" {
		return Route{}, errors.New("助手模型路由缺少必填字段")
	}
	s.cleanup()
	row := model.AssistantModelRoute{
		TurnID: route.TurnID, UserID: route.UserID,
		RequestedModel: route.RequestedModel, ResolvedModelKey: route.ResolvedModelKey,
		ResolvedModel: route.ResolvedModel, ChannelID: route.ChannelID,
		ChannelName: route.ChannelName, Protocol: route.Protocol,
		CreatedAt: time.Now().UTC(),
	}
	if err := s.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
		return Route{}, err
	}
	stored, found, err := s.Get(route.TurnID, route.UserID)
	if err != nil {
		return Route{}, err
	}
	if !found {
		return Route{}, errors.New("助手模型路由保存后无法读取")
	}
	return stored, nil
}

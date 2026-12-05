package model

import "time"

// AssistantModelRoute pins the assistant model for one business turn. A user's
// workspace preference may change while a turn is running; the route row makes
// every model call in that turn use the same resolved provider.
type AssistantModelRoute struct {
	TurnID           string    `gorm:"primaryKey;size:80" json:"turnId"`
	UserID           string    `gorm:"size:64;not null;index" json:"userId"`
	RequestedModel   string    `gorm:"size:256;not null;default:''" json:"requestedModel"`
	ResolvedModelKey string    `gorm:"size:256;not null" json:"resolvedModelKey"`
	ResolvedModel    string    `gorm:"size:256;not null" json:"resolvedModel"`
	ChannelID        string    `gorm:"size:128;not null" json:"channelId"`
	ChannelName      string    `gorm:"size:128;not null;default:''" json:"channelName"`
	Protocol         string    `gorm:"size:64;not null" json:"protocol"`
	CreatedAt        time.Time `gorm:"index" json:"createdAt"`
}

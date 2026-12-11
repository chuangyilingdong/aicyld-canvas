package app

import (
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/modelcatalog"
)

type ModelCatalogSource = modelcatalog.CatalogSource
type ModelCatalogResponse = modelcatalog.CatalogResponse

const (
	ModelCatalogSourceFrontend = modelcatalog.CatalogSourceFrontend
	ModelCatalogSourceSystem   = modelcatalog.CatalogSourceSystem
)

func (s *Service) ModelCatalog(intent *ModelRequestIntent) (*ModelCatalogResponse, error) {
	return modelcatalog.BuildModelCatalogResponseWithRepo(s.repo, s.IsLocalMode(), s.PublicLogicalModels, intent)
}

func (s *Service) sanitizeChannelModel(cm *model.ChannelModel) (PublicChannelModel, error) {
	return modelcatalog.SanitizeChannelModel(cm)
}

func (s *Service) channelModelMatchesIntent(cm *model.ChannelModel, intent *ModelRequestIntent) (bool, error) {
	return modelcatalog.ChannelModelMatchesIntent(cm, intent)
}

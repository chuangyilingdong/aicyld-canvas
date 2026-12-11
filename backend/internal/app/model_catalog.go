package app

import (
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/platform"
	"infinite-canvas/backend/internal/repository"
)

type ModelCatalogSource = modelcatalog.CatalogSource
type ModelCatalogResponse = modelcatalog.CatalogResponse

const (
	ModelCatalogSourceFrontend = modelcatalog.CatalogSourceFrontend
	ModelCatalogSourceSystem   = modelcatalog.CatalogSourceSystem
)

func (s *Service) ModelCatalog(intent *ModelRequestIntent) (*ModelCatalogResponse, error) {
	return s.modelCatalogWithRepo(s.repo, intent)
}

func (s *Service) modelCatalogWithRepo(repo *repository.Repository, intent *ModelRequestIntent) (*ModelCatalogResponse, error) {
	frontendEnabled, err := platform.FeatureEnabledWithRepo(repo, s.IsLocalMode(), FeatureFrontendModels)
	if err != nil {
		return nil, err
	}
	return modelcatalog.BuildModelCatalogResponse(frontendEnabled, s.PublicLogicalModels, func(inner *ModelRequestIntent) ([]PublicChannelCatalog, error) {
		return modelcatalog.PublicSystemChannelCatalogFromRepo(repo, inner)
	}, intent)
}

func (s *Service) publicSystemChannelCatalog(intent *ModelRequestIntent) ([]PublicChannelCatalog, error) {
	return modelcatalog.PublicSystemChannelCatalogFromRepo(s.repo, intent)
}

func (s *Service) sanitizeChannelModel(cm *model.ChannelModel) (PublicChannelModel, error) {
	return modelcatalog.SanitizeChannelModel(cm)
}

func (s *Service) channelModelMatchesIntent(cm *model.ChannelModel, intent *ModelRequestIntent) (bool, error) {
	return modelcatalog.ChannelModelMatchesIntent(cm, intent)
}

package app

import "infinite-canvas/backend/internal/model"

// ProductionPolicyForCanvas is consumed by the operations prompt precheck as
// an optional reader, keeping existing Domain test doubles source-compatible.
func (s *operationSession) ProductionPolicyForCanvas(userID, canvasID string) (*model.ProjectProductionPolicy, error) {
	if s == nil || s.service == nil || s.service.projects == nil {
		return nil, nil
	}
	return s.service.projects.ProductionPolicyForCanvasWithRepo(s.repo, userID, canvasID)
}

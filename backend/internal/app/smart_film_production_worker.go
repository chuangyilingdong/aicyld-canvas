package app

import (
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/smartfilm"
	localtask "infinite-canvas/backend/internal/task"
)

// prepareSmartFilmProductionWorker constructs the durable worker. Its scan is
// scheduled by the shared recovery loop so it does not contend with image,
// video and delivery scans during startup or every tick.
func (s *Service) prepareSmartFilmProductionWorker() {
	if s == nil || s.repo == nil || s.projectDomain() == nil {
		return
	}
	s.smartFilmWorkerOnce.Do(func() {
		s.smartFilmWorker = smartfilm.New(s.projectDomain(), s.repo, func(userID string, req localtask.CreateRequest) (*model.Task, error) {
			return s.taskDomain().CreateTask(userID, req)
		}, s.log)
	})
}

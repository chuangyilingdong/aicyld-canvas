package app

import (
	"context"
	"time"

	"infinite-canvas/backend/internal/observability"
)

// Recovery work is serialized and offset inside one worker. This avoids the
// boot-time burst where image recovery, video recovery, delivery and smart-film
// scans all hit SQLite in the same tick.
const recoveryScanMinimumGap = 500 * time.Millisecond

type recoveryScan struct {
	name     string
	interval time.Duration
	timeout  time.Duration
	next     time.Time
	run      func(context.Context) error
}

func (s *Service) startGenerationDeliveryRecovery(ctx context.Context) {
	s.runWorkerLoop(func(ctx context.Context) {
		scans := s.generationRecoveryScans(time.Now())
		lastFinished := time.Time{}
		for {
			if ctx.Err() != nil || s.IsDraining() {
				return
			}
			scan, wait := nextRecoveryScan(scans, time.Now())
			if scan == nil {
				return
			}
			if wait <= 0 && !lastFinished.IsZero() {
				if elapsed := time.Since(lastFinished); elapsed < recoveryScanMinimumGap {
					wait = recoveryScanMinimumGap - elapsed
				}
			}
			if wait > 0 {
				timer := time.NewTimer(wait)
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
			}
			if ctx.Err() != nil || s.IsDraining() {
				return
			}
			bounded, cancel := context.WithTimeout(ctx, scan.timeout)
			started := time.Now()
			err := scan.run(bounded)
			cancel()
			observability.ObserveScan(scan.name, time.Since(started), err)
			lastFinished = time.Now()
			scan.next = lastFinished.Add(scan.interval)
		}
	})
}
func (s *Service) generationRecoveryScans(now time.Time) []*recoveryScan {
	base := generationDeliveryRecoveryInterval
	return []*recoveryScan{
		{
			name: "image", interval: base, timeout: 20 * time.Second, next: now,
			run: func(ctx context.Context) error { return s.mediaAttempts().RecoverFailedImages(ctx, 0) },
		},
		{
			name: "video", interval: base, timeout: 35 * time.Second, next: now.Add(base / 4),
			run: func(ctx context.Context) error { return s.recoverFailedVideos(ctx, 0) },
		},
		{
			name: "delivery", interval: base, timeout: 25 * time.Second, next: now.Add(base / 2),
			run: func(context.Context) error { return s.RecoverIncompleteGenerationDeliveries(0) },
		},
		{
			name: "smart_film", interval: base, timeout: 30 * time.Second, next: now.Add(3 * base / 4),
			run: func(ctx context.Context) error {
				if s.smartFilmWorker == nil {
					return nil
				}
				return s.smartFilmWorker.ProcessOnce(ctx)
			},
		},
		{
			name: "assistant_continuation", interval: 15 * time.Second, timeout: 20 * time.Second, next: now.Add(base - time.Second),
			run: func(ctx context.Context) error {
				s.recoverAssistantContinuations(ctx)
				return nil
			},
		},
	}
}

func nextRecoveryScan(scans []*recoveryScan, now time.Time) (*recoveryScan, time.Duration) {
	var next *recoveryScan
	for _, scan := range scans {
		if scan == nil {
			continue
		}
		if next == nil || scan.next.Before(next.next) {
			next = scan
		}
	}
	if next == nil {
		return nil, 0
	}
	wait := next.next.Sub(now)
	if wait < 0 {
		wait = 0
	}
	return next, wait
}

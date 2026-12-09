package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"infinite-canvas/backend/internal/canvas"
	"infinite-canvas/backend/internal/operations"

	"github.com/gin-gonic/gin"
)

func canvasEventsSSEHandler(owners workspaceOwners, canvasData *canvas.Service, uiBridge *operations.CanvasUIBridge) gin.HandlerFunc {
	return func(c *gin.Context) {
		user, err := currentUser(c, owners)
		if err != nil {
			failService(c, err)
			return
		}
		canvasID := c.Param("id")
		revision, err := canvasData.UserCanvasProjectRevision(user.ID, canvasID)
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Content-Type", "text/event-stream")
		c.Header("Cache-Control", "no-cache")
		c.Header("Connection", "keep-alive")
		c.Header("X-Accel-Buffering", "no")
		flusher, ok := c.Writer.(http.Flusher)
		if !ok {
			return
		}
		clientID := strings.TrimSpace(c.GetHeader("X-Canvas-Stream-Client"))
		if clientID == "" {
			clientID = strings.TrimSpace(c.Query("streamClient"))
		}
		var (
			uiCh         <-chan operations.CanvasUICommand
			activityCh   <-chan operations.CanvasAgentActivity
			revCh        <-chan struct{}
			supersededCh <-chan struct{}
			latestRev    func() int64
		)
		if uiBridge != nil {
			sub := uiBridge.SubscribeStream(user.ID, canvasID, clientID)
			defer sub.Cancel()
			uiCh = sub.Commands
			activityCh = sub.Activities
			revCh = sub.Revisions
			supersededCh = sub.Superseded
			latestRev = sub.LatestRev
			// Recheck after subscribing so a commit between authorization and
			// subscription cannot be lost.
			if latest, readErr := canvasData.UserCanvasProjectRevision(user.ID, canvasID); readErr == nil && latest > revision {
				revision = latest
			}
		}
		_, _ = fmt.Fprintf(c.Writer, "event: ready\ndata: {\"revision\":%d}\n\n", revision)
		flusher.Flush()
		last := revision
		// The ticker is a safety net for writes outside the repository callback
		// seam. Normal updates and UI commands are pushed immediately.
		safetyTicker := time.NewTicker(5 * time.Second)
		defer safetyTicker.Stop()
		heartbeat := time.NewTicker(15 * time.Second)
		defer heartbeat.Stop()
		for {
			select {
			case <-c.Request.Context().Done():
				return
			case <-supersededCh:
				return
			case <-revCh:
				if latestRev == nil {
					continue
				}
				latest := latestRev()
				if latest <= last {
					continue
				}
				last = latest
				_, _ = fmt.Fprintf(c.Writer, "event: canvas.updated\ndata: {\"revision\":%d}\n\n", last)
				flusher.Flush()
			case command, open := <-uiCh:
				if !open {
					uiCh = nil
					continue
				}
				if encoded, encodeErr := json.Marshal(command); encodeErr == nil {
					_, _ = fmt.Fprintf(c.Writer, "event: canvas.ui_command\ndata: %s\n\n", encoded)
					flusher.Flush()
				}
			case activity, open := <-activityCh:
				if !open {
					activityCh = nil
					continue
				}
				if encoded, encodeErr := json.Marshal(activity); encodeErr == nil {
					_, _ = fmt.Fprintf(c.Writer, "event: canvas.agent_activity\ndata: %s\n\n", encoded)
					flusher.Flush()
				}
			case <-heartbeat.C:
				_, _ = fmt.Fprint(c.Writer, ": keepalive\n\n")
				flusher.Flush()
			case <-safetyTicker.C:
				latest, readErr := canvasData.UserCanvasProjectRevision(user.ID, canvasID)
				if readErr != nil {
					return
				}
				if latest <= last {
					continue
				}
				last = latest
				_, _ = fmt.Fprintf(c.Writer, "event: canvas.updated\ndata: {\"revision\":%d}\n\n", last)
				flusher.Flush()
			}
		}
	}
}

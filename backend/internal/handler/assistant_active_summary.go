package handler

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantruntime"
	"infinite-canvas/backend/internal/operations"
)

type activeSessionSummary struct {
	CanvasID             string `json:"canvasId"`
	SessionID            string `json:"sessionId,omitempty"`
	TurnID               string `json:"turnId,omitempty"`
	Busy                 bool   `json:"busy"`
	Phase                string `json:"phase,omitempty"`
	Lifecycle            any    `json:"lifecycle,omitempty"`
	ParkedCount          int    `json:"parkedCount,omitempty"`
	PendingApprovalCount int    `json:"pendingApprovalCount,omitempty"`
}

func registerAssistantActiveSummaryRoute(r gin.IRouter, svc *app.Service, host *assistantruntime.Host, guard func(*gin.Context, bool) bool) {
	r.GET("/assistant/active-summary", func(c *gin.Context) {
		if !guard(c, false) {
			return
		}
		userID := c.GetString("agentUserId")
		ownedCache := map[string]bool{}
		isOwned := func(canvasID string) bool {
			if allowed, ok := ownedCache[canvasID]; ok {
				return allowed
			}
			_, err := svc.CanvasService().UserCanvasProject(userID, canvasID)
			allowed := err == nil
			ownedCache[canvasID] = allowed
			return allowed
		}
		sessions := []activeSessionSummary{}
		activeTasks := make([]operations.ActiveCanvasTaskCount, 0)
		byCanvas := map[string]int{}
		hostReachable := true
		if host != nil && host.State().Running {
			hostReachable = false
			if upstream, err := host.NewChildRequest(c.Request.Context(), http.MethodGet, "/active-summary", nil); err == nil {
				if response, err := agentHostClient(2 * time.Second).Do(upstream); err == nil {
					defer response.Body.Close()
					if response.StatusCode/100 == 2 {
						var decoded struct {
							Sessions []activeSessionSummary `json:"sessions"`
						}
						if payload, readErr := io.ReadAll(io.LimitReader(response.Body, 1<<20)); readErr == nil && json.Unmarshal(payload, &decoded) == nil {
							hostReachable = true
							for _, item := range decoded.Sessions {
								canvasID := strings.TrimSpace(item.CanvasID)
								if canvasID == "" || !item.Busy || !isOwned(canvasID) {
									continue
								}
								byCanvas[canvasID] = len(sessions)
								sessions = append(sessions, item)
							}
						}
					}
				}
			}
		}
		approvals, err := operations.ListPendingToolApprovalsInTx(svc.Database(), userID, "", "")
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		counts := map[string]int{}
		visibleApprovals := make([]operations.ToolApprovalRecord, 0, len(approvals))
		for _, approval := range approvals {
			canvasID := strings.TrimSpace(approval.CanvasID)
			if canvasID != "" && !isOwned(canvasID) {
				continue
			}
			visibleApprovals = append(visibleApprovals, approval)
			if canvasID == "" {
				continue
			}
			counts[canvasID]++
			if idx, ok := byCanvas[canvasID]; ok {
				sessions[idx].Phase = "approval"
				sessions[idx].Busy = true
				sessions[idx].PendingApprovalCount = counts[canvasID]
			} else {
				byCanvas[canvasID] = len(sessions)
				sessions = append(sessions, activeSessionSummary{
					CanvasID: canvasID, SessionID: approval.SessionID, TurnID: approval.TurnID,
					Busy: true, Phase: "approval", PendingApprovalCount: 1,
				})
			}
		}
		if taskCounts, taskErr := operations.ListActiveCanvasTaskCountsInTx(svc.Database(), userID); taskErr == nil {
			for _, entry := range taskCounts {
				canvasID := strings.TrimSpace(entry.CanvasID)
				if canvasID == "" || entry.TotalCount <= 0 || !isOwned(canvasID) {
					continue
				}
				entry.CanvasID = canvasID
				activeTasks = append(activeTasks, entry)
			}
		}
		ok(c, gin.H{"sessions": sessions, "pendingApprovals": visibleApprovals, "activeTasks": activeTasks, "hostReachable": hostReachable})
	})
}

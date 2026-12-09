package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantruntime"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/canvas"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/operations"
)

type assistantToolApprovalService interface {
	ownerCredentialDirs
	Database() *gorm.DB
	workspaceOwners
	AssistantTurns() *assistantturns.Service
	CanvasService() *canvas.Service
	operations.DomainBinder
	operations.MediaProcessor
}

func registerAssistantToolApprovalRoutes(
	r gin.IRouter,
	svc assistantToolApprovalService,
	host *assistantruntime.Host,
	guard func(*gin.Context, bool) bool,
) {
	r.POST("/assistant/runtime/tool-precheck", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !isAssistantHostRequest(c, svc) {
			fail(c, http.StatusForbidden, app.Forbidden("仅内置助手宿主可以执行工具预检"))
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req operations.ToolPrecheckRequest
		decoder := json.NewDecoder(io.LimitReader(c.Request.Body, 64<<10))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&req) != nil || strings.TrimSpace(req.OpName) == "" || len(req.Params) == 0 {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("工具预检参数无效"))
			return
		}
		if strings.TrimSpace(req.TurnID) == "" {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("工具预检缺少回合标识"))
			return
		}
		state, stateErr := svc.AssistantTurns().RuntimeState(user.ID, req.TurnID)
		if stateErr != nil || !state.Open || strings.TrimSpace(state.CanvasID) != strings.TrimSpace(req.CanvasID) {
			fail(c, http.StatusConflict, kernel.BadAuthRequest("工具所属回合已结束或不属于当前画布"))
			return
		}
		var result operations.ToolPrecheckResult
		err = svc.Database().Transaction(func(tx *gorm.DB) error {
			var evalErr error
			result, evalErr = operations.EvaluatePaidToolPrecheckInTx(tx, svc.BindDomain(tx), svc, user.ID, req)
			return evalErr
		})
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		ok(c, result)
	})

	r.GET("/assistant/approvals", func(c *gin.Context) {
		if !guard(c, false) {
			return
		}
		approvals, err := operations.ListPendingToolApprovalsInTx(
			svc.Database(), c.GetString("agentUserId"),
			strings.TrimSpace(c.Query("canvasId")), strings.TrimSpace(c.Query("sessionId")),
		)
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		ok(c, gin.H{"approvals": approvals})
	})

	r.POST("/assistant/approvals/batch-decide", func(c *gin.Context) {
		if strings.TrimSpace(c.GetHeader("X-Beeftv-Client")) != "" || isAssistantHostRequest(c, svc) {
			c.JSON(http.StatusForbidden, gin.H{"code": http.StatusForbidden, "reason": "agent_token_cannot_approve", "msg": "Agent 或宿主凭据不能自批工具审批"})
			return
		}
		if !guard(c, true) {
			return
		}
		_, payload, valid := readAssistantBody(c, struct {
			ProposalIDs []string `json:"proposalIds"`
			Decision    string   `json:"decision"`
			Reason      string   `json:"reason"`
		}{})
		if !valid {
			return
		}
		userID := c.GetString("agentUserId")
		proposalIDs := make([]string, 0, len(payload.ProposalIDs))
		seen := map[string]bool{}
		for _, raw := range payload.ProposalIDs {
			proposalID := strings.TrimSpace(raw)
			if !assistantProposalIDPattern.MatchString(proposalID) {
				fail(c, http.StatusBadRequest, kernel.BadAuthRequest("审批标识无效"))
				return
			}
			if !seen[proposalID] {
				seen[proposalID] = true
				proposalIDs = append(proposalIDs, proposalID)
			}
		}
		if len(proposalIDs) == 0 || len(proposalIDs) > 50 {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("批量审批必须包含 1..50 项"))
			return
		}
		for _, proposalID := range proposalIDs {
			existing, err := operations.LookupToolApprovalInTx(svc.Database(), userID, proposalID)
			if err != nil {
				failAssistantProposal(c, err)
				return
			}
			if existing == nil {
				failAssistantProposal(c, operations.NotFound("approval_not_found", "待审批记录不存在"))
				return
			}
			if canvasID := strings.TrimSpace(existing.CanvasID); canvasID != "" {
				if _, canvasErr := svc.CanvasService().UserCanvasProject(userID, canvasID); canvasErr != nil {
					fail(c, http.StatusNotFound, kernel.BadAuthRequest("画布不存在或不属于当前工作区"))
					return
				}
			}
		}
		approvedBy := "ui"
		if identity := strings.TrimSpace(c.GetString("agentIdentity")); identity == "owner-cli" {
			approvedBy = "owner-cli"
		}
		var decided []*operations.ToolApprovalRecord
		err := svc.Database().Transaction(func(tx *gorm.DB) error {
			var decideErr error
			decided, decideErr = operations.DecideToolApprovalsBatchInTx(tx, userID, proposalIDs, payload.Decision, approvedBy, payload.Reason)
			return decideErr
		})
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		signaledCount := 0
		for _, rec := range decided {
			if dispatchToolApprovalSignal(c.Request.Context(), host, rec, rec.Decision, rec.RejectReason) {
				signaledCount++
			}
		}
		ok(c, gin.H{"approvals": decided, "signaledCount": signaledCount, "unsignaledCount": len(decided) - signaledCount})
	})

	r.POST("/assistant/approvals/:proposalId/decide", func(c *gin.Context) {
		if strings.TrimSpace(c.GetHeader("X-Beeftv-Client")) != "" || isAssistantHostRequest(c, svc) {
			c.JSON(http.StatusForbidden, gin.H{"code": http.StatusForbidden, "reason": "agent_token_cannot_approve", "msg": "Agent 或宿主凭据不能自批工具审批"})
			return
		}
		if !guard(c, true) {
			return
		}
		proposalID := strings.TrimSpace(c.Param("proposalId"))
		if !assistantProposalIDPattern.MatchString(proposalID) {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("审批标识无效"))
			return
		}
		_, payload, valid := readAssistantBody(c, struct {
			CanvasID string `json:"canvasId"`
			Decision string `json:"decision"`
			Reason   string `json:"reason"`
		}{})
		if !valid {
			return
		}
		userID := c.GetString("agentUserId")
		existing, err := operations.LookupToolApprovalInTx(svc.Database(), userID, proposalID)
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		if existing == nil {
			failAssistantProposal(c, operations.NotFound("approval_not_found", "待审批记录不存在"))
			return
		}
		canvasID := strings.TrimSpace(existing.CanvasID)
		if requested := strings.TrimSpace(payload.CanvasID); requested != "" && requested != canvasID {
			fail(c, http.StatusConflict, kernel.BadAuthRequest("审批所属画布不一致"))
			return
		}
		if canvasID != "" {
			if _, canvasErr := svc.CanvasService().UserCanvasProject(userID, canvasID); canvasErr != nil {
				fail(c, http.StatusNotFound, kernel.BadAuthRequest("画布不存在或不属于当前工作区"))
				return
			}
		}
		approvedBy := "ui"
		if identity := strings.TrimSpace(c.GetString("agentIdentity")); identity == "owner-cli" {
			approvedBy = "owner-cli"
		}
		var decided *operations.ToolApprovalRecord
		err = svc.Database().Transaction(func(tx *gorm.DB) error {
			var decideErr error
			decided, decideErr = operations.DecideToolApprovalInTx(tx, userID, proposalID, payload.Decision, approvedBy, payload.Reason)
			return decideErr
		})
		if err != nil {
			failAssistantProposal(c, err)
			return
		}
		signaled := dispatchToolApprovalSignal(c.Request.Context(), host, decided, decided.Decision, decided.RejectReason)
		ok(c, gin.H{"approval": decided, "signaled": signaled})
	})
}

func dispatchToolApprovalSignal(ctx context.Context, host *assistantruntime.Host, rec *operations.ToolApprovalRecord, decision, reason string) bool {
	if host == nil || rec == nil || rec.DurableTaskID <= 0 || rec.CanvasID == "" || rec.SessionID == "" || !host.HasSignalEndpoint() {
		return false
	}
	payload, err := json.Marshal(map[string]any{
		"canvasId": rec.CanvasID, "sessionId": rec.SessionID, "durableTaskId": rec.DurableTaskID,
		"signal": "approval_decision", "key": rec.ProposalID,
		"value": map[string]any{"decision": decision, "proposalId": rec.ProposalID, "reason": reason},
	})
	if err != nil {
		return false
	}
	reqCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := host.NewChildRequest(reqCtx, http.MethodPost, "/signals", bytes.NewReader(payload))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := host.HTTPClient(10 * time.Second).Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	return resp.StatusCode >= 200 && resp.StatusCode < 300
}

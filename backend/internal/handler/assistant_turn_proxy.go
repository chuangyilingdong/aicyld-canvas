package handler

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantrouting"
	"infinite-canvas/backend/internal/assistantruntime"
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/skills"
	"infinite-canvas/backend/internal/workspacesettings"
)

// assistantTurnProxy separates a durable command from its observation stream.
// POST /assistant/turns admits and submits the command, then returns the
// backend-owned turn/session identities without holding the browser connection
// open. GET /assistant/turns/:turnId/stream is read-only observation and may be
// reconnected after navigation or timeout.
type assistantTurnProxy struct {
	service              *app.Service
	host                 *assistantruntime.Host
	guard                func(*gin.Context, bool) bool
	ownedCanvas          func(*gin.Context, string) (json.RawMessage, bool)
	workspacePreferences *workspacesettings.Store
	modelRoutes          *assistantrouting.Store
	client               *http.Client
}

type assistantTurnAdmission struct {
	TurnID    string
	CanvasID  string
	UserID    string
	Forwarded []byte
}

type assistantTurnSubmission struct {
	Admitted  bool           `json:"admitted"`
	SessionID string         `json:"sessionId"`
	TurnID    string         `json:"turnId"`
	RequestID string         `json:"requestId"`
	Status    string         `json:"status"`
	Record    map[string]any `json:"record"`
}

func (p *assistantTurnProxy) admit(c *gin.Context) (*assistantTurnAdmission, bool) {
	// Only failures before BeginAssistantTurn prove no business turn was
	// admitted. The header is tightened again as the request crosses that edge.
	c.Header("X-Beeftv-Turn-Admission", "rejected")
	if !p.guard(c, true) {
		return nil, false
	}
	if p.host == nil || p.host.Endpoint() == "" {
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": http.StatusServiceUnavailable, "reason": "host_unreachable",
			"msg": "内置创作助手宿主未运行"})
		return nil, false
	}
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, agentProxyMaxBody+1))
	if err != nil {
		fail(c, http.StatusBadRequest, app.BadAuthRequest("请求体读取失败"))
		return nil, false
	}
	if int64(len(body)) > agentProxyMaxBody {
		fail(c, http.StatusRequestEntityTooLarge, app.BadAuthRequest("请求体超过限制"))
		return nil, false
	}
	var payload struct {
		PermissionMode  string                    `json:"permissionMode"`
		CanvasID        string                    `json:"canvasId"`
		Message         string                    `json:"message"`
		SelectedNodeIDs []string                  `json:"selectedNodeIds"`
		SessionID       string                    `json:"sessionId"`
		RequestID       *string                   `json:"requestId"`
		References      []assistantReference      `json:"references"`
		Attachments     []app.AssistantAttachment `json:"attachments"`
		Skills          []skills.Pin              `json:"skills"`
	}
	if err := json.Unmarshal(body, &payload); err != nil || strings.TrimSpace(payload.CanvasID) == "" || (strings.TrimSpace(payload.Message) == "" && len(payload.Attachments) == 0) {
		fail(c, http.StatusBadRequest, app.BadAuthRequest("canvasId 与 message 必填"))
		return nil, false
	}
	// requestId is the stop/retry key for this send. Turn identity and
	// authorization still come only from the backend-owned turn below.
	if payload.RequestID != nil && !assistantRequestIDPattern.MatchString(*payload.RequestID) {
		fail(c, http.StatusBadRequest, app.BadAuthRequest("requestId 无效"))
		return nil, false
	}
	canvasRaw, allowed := p.ownedCanvas(c, payload.CanvasID)
	if !allowed {
		return nil, false
	}
	// Automatic continuation turns are started only by the backend worker.
	if !stopAssistantContinuationsForIntent(c, p.service, p.host, payload.CanvasID, payload.SessionID) {
		return nil, false
	}
	if !assistantturns.ValidMode(payload.PermissionMode) {
		fail(c, http.StatusBadRequest, app.BadAuthRequest("助手权限无效"))
		return nil, false
	}
	if err := p.service.ValidateAssistantAttachments(c.GetString("agentUserId"), payload.CanvasID, payload.Attachments); err != nil {
		fail(c, http.StatusBadRequest, app.BadAuthRequest(err.Error()))
		return nil, false
	}
	for _, attachment := range payload.Attachments {
		if attachment.AssetID != "" {
			payload.References = append(payload.References, assistantReference{Kind: "asset", ID: attachment.AssetID})
		}
	}
	references, refErr := normalizeAssistantReferences(p.service, c.GetString("agentUserId"), payload.References)
	if refErr != nil {
		fail(c, http.StatusBadRequest, app.BadAuthRequest(refErr.Error()))
		return nil, false
	}
	if len(payload.SelectedNodeIDs) > 0 {
		var canvasDoc struct {
			Nodes []struct {
				ID string `json:"id"`
			} `json:"nodes"`
		}
		if err := json.Unmarshal(canvasRaw, &canvasDoc); err != nil {
			fail(c, http.StatusInternalServerError, app.BadAuthRequest("画布内容无法解析"))
			return nil, false
		}
		owned := make(map[string]bool, len(canvasDoc.Nodes))
		for _, node := range canvasDoc.Nodes {
			owned[node.ID] = true
		}
		for _, id := range payload.SelectedNodeIDs {
			if !owned[id] {
				fail(c, http.StatusBadRequest, app.BadAuthRequest("选中的对象不属于当前画布: "+id))
				return nil, false
			}
		}
	}
	turnID := newTurnID()
	pins, pinErr := p.service.ValidateAgentSkills(c.GetString("agentUserId"), payload.Skills)
	if pinErr != nil {
		failService(c, pinErr)
		return nil, false
	}
	input := assistantTurnInputWithAttachments(payload.SelectedNodeIDs, references, payload.Attachments)
	input.PermissionMode = assistantturns.Mode(payload.PermissionMode)
	input.SkillPins = pins
	userID := c.GetString("agentUserId")
	var pinnedModel *assistantrouting.Route
	if !p.service.IsLocalMode() {
		route, modelErr := resolveAssistantModelRoute(p.service, p.workspacePreferences, userID)
		if modelErr != nil {
			c.Header("X-Beeftv-Turn-Admission", "rejected")
			var gatewayErr *assistantModelGatewayError
			if errors.As(modelErr, &gatewayErr) {
				status := gatewayErr.Status
				if status <= 0 {
					status = http.StatusConflict
				}
				c.JSON(status, gin.H{"code": status, "reason": gatewayErr.Reason, "msg": gatewayErr.Message})
				return nil, false
			}
			fail(c, http.StatusBadRequest, app.BadAuthRequest(modelErr.Error()))
			return nil, false
		}
		route.UserID = userID
		route.TurnID = turnID
		pinnedModel = &route
	}
	c.Header("X-Beeftv-Turn-Admission", "unknown")
	revisionBefore, snapshotErr := p.service.BeginAssistantTurn(userID, payload.CanvasID, turnID, input)
	if snapshotErr != nil {
		c.Header("X-Beeftv-Turn-Admission", "rejected")
		failService(c, snapshotErr)
		return nil, false
	}
	c.Header("X-Beeftv-Turn-Admission", "admitted")
	if pinnedModel != nil {
		if _, routeErr := p.modelRoutes.Ensure(*pinnedModel); routeErr != nil {
			settleAssistantTurn(turnID, p.service)
			failService(c, app.BadAuthRequest("无法固定本轮助手模型，请重试"))
			return nil, false
		}
	}
	forwarded, err := withTurnEnvelope(body, turnID, revisionBefore, references)
	if err == nil {
		var trusted map[string]any
		_ = json.Unmarshal(forwarded, &trusted)
		trusted["permissionMode"] = input.PermissionMode
		// Display identity comes only from the backend worker's claimed receipt.
		delete(trusted, "continuationId")
		forwarded, err = json.Marshal(trusted)
	}
	if err != nil {
		settleAssistantTurn(turnID, p.service)
		fail(c, http.StatusBadRequest, app.BadAuthRequest("请求体不是合法 JSON"))
		return nil, false
	}
	return &assistantTurnAdmission{TurnID: turnID, CanvasID: payload.CanvasID, UserID: userID, Forwarded: forwarded}, true
}

func (p *assistantTurnProxy) Submit(c *gin.Context) {
	admission, admitted := p.admit(c)
	if !admitted {
		return
	}
	settle := false
	defer func() {
		if settle {
			settleAssistantTurn(admission.TurnID, p.service)
		}
	}()
	upstream, err := p.host.NewChildRequest(context.WithoutCancel(c.Request.Context()), http.MethodPost, "/turns",
		strings.NewReader(string(admission.Forwarded)))
	if err != nil {
		settle = true
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": http.StatusServiceUnavailable, "reason": "host_unreachable",
			"msg": "内置创作助手宿主未运行"})
		return
	}
	upstream.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(upstream)
	if err != nil {
		// The request may have reached the host. Leave the turn open so the
		// authoritative history/complete path can settle or reject it later.
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": http.StatusServiceUnavailable, "reason": "host_unreachable",
			"msg": "无法确认助手是否已接收这条消息，请读取对话回执后重试"})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		payload, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<10))
		reason := assistantHostReason(payload)
		if resp.Header.Get("X-Beeftv-Turn-Admission") == "rejected" {
			c.Header("X-Beeftv-Turn-Admission", "rejected")
			settle = true
		}
		if reason == "" {
			reason = "host_unreachable"
		}
		c.JSON(resp.StatusCode, gin.H{"code": resp.StatusCode, "reason": reason, "msg": "内置创作助手宿主拒绝了这次对话"})
		return
	}
	var submitted assistantTurnSubmission
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&submitted); err != nil {
		settle = true
		c.JSON(http.StatusBadGateway, gin.H{"code": http.StatusBadGateway, "reason": "host_invalid_response", "msg": "内置创作助手返回了无效的提交回执"})
		return
	}
	if !submitted.Admitted || submitted.TurnID != admission.TurnID {
		settle = true
		c.JSON(http.StatusBadGateway, gin.H{"code": http.StatusBadGateway, "reason": "turn_identity_mismatch", "msg": "内置创作助手返回了不匹配的回合"})
		return
	}
	if submitted.Status != "running" && submitted.Status != "settled" {
		settle = true
		c.JSON(http.StatusBadGateway, gin.H{"code": http.StatusBadGateway, "reason": "host_invalid_response", "msg": "内置创作助手返回了未知的回合状态"})
		return
	}
	if submitted.SessionID == "" || !assistantSessionIDPattern.MatchString(submitted.SessionID) {
		settle = true
		c.JSON(http.StatusBadGateway, gin.H{"code": http.StatusBadGateway, "reason": "host_invalid_response", "msg": "内置创作助手没有返回有效会话"})
		return
	}
	if submitted.RequestID == "" {
		submitted.RequestID = admission.TurnID
	}
	if submitted.Status == "settled" {
		settle = true
	}
	ok(c, gin.H{
		"admitted":  true,
		"turnId":    submitted.TurnID,
		"sessionId": submitted.SessionID,
		"requestId": submitted.RequestID,
		"status":    submitted.Status,
		"record":    submitted.Record,
	})
}

func (p *assistantTurnProxy) Stream(c *gin.Context) {
	if !p.guard(c, false) {
		return
	}
	canvasID := strings.TrimSpace(c.Query("canvasId"))
	if _, allowed := p.ownedCanvas(c, canvasID); !allowed {
		return
	}
	turnID := strings.TrimSpace(c.Param("turnId"))
	if !app.ValidAssistantTurnID(turnID) {
		fail(c, http.StatusNotFound, app.BadAuthRequest("轮次不存在"))
		return
	}
	record, err := p.service.AssistantTurns().Load(turnID)
	if err != nil {
		var turnErr *assistantturns.Error
		if errors.As(err, &turnErr) && turnErr.Reason == assistantturns.ReasonNotFound {
			fail(c, http.StatusNotFound, app.BadAuthRequest("轮次不存在"))
			return
		}
		failService(c, err)
		return
	}
	if record.UserID != c.GetString("agentUserId") || record.CanvasID != canvasID {
		fail(c, http.StatusNotFound, app.BadAuthRequest("轮次不存在"))
		return
	}
	sessionID := strings.TrimSpace(record.DurableSessionID)
	if sessionID == "" {
		c.JSON(http.StatusConflict, gin.H{"code": http.StatusConflict, "reason": "turn_session_pending", "msg": "回合已提交，正在等待会话绑定"})
		return
	}
	if !assistantSessionIDPattern.MatchString(sessionID) {
		fail(c, http.StatusBadGateway, app.BadAuthRequest("会话标识无效"))
		return
	}
	query := "/turns/stream?canvasId=" + url.QueryEscape(canvasID) +
		"&sessionId=" + url.QueryEscape(sessionID) +
		"&turnId=" + url.QueryEscape(turnID)
	upstream, err := p.host.NewChildRequest(context.WithoutCancel(c.Request.Context()), http.MethodGet, query, nil)
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": http.StatusServiceUnavailable, "reason": "host_unreachable", "msg": "内置创作助手宿主未运行"})
		return
	}
	resp, err := p.client.Do(upstream)
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": http.StatusServiceUnavailable, "reason": "host_unreachable", "msg": "内置创作助手宿主未运行"})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		payload, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<10))
		reason := assistantHostReason(payload)
		if reason == "" {
			reason = "host_unreachable"
		}
		c.JSON(resp.StatusCode, gin.H{"code": resp.StatusCode, "reason": reason, "msg": "无法读取这一回合的进度"})
		return
	}
	settled := p.forwardTurnStream(c, resp, turnID, canvasID, c.GetString("agentUserId"))
	if settled {
		settleAssistantTurn(turnID, p.service)
	}
}

func (p *assistantTurnProxy) Chat(c *gin.Context) {
	admission, admitted := p.admit(c)
	if !admitted {
		return
	}
	settle := false
	defer func() {
		if settle {
			settleAssistantTurn(admission.TurnID, p.service)
		}
	}()
	upstream, err := p.host.NewChildRequest(context.WithoutCancel(c.Request.Context()), http.MethodPost, "/chat",
		strings.NewReader(string(admission.Forwarded)))
	if err != nil {
		settle = true
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": http.StatusServiceUnavailable, "reason": "host_unreachable",
			"msg": "内置创作助手宿主未运行"})
		return
	}
	upstream.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(upstream)
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"code": http.StatusServiceUnavailable, "reason": "host_unreachable",
			"msg": "内置创作助手宿主未运行"})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		settle = true
		payload, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<10))
		reason := assistantHostReason(payload)
		if resp.StatusCode == http.StatusRequestEntityTooLarge && reason == "body_too_large" {
			c.Header("X-Beeftv-Turn-Admission", "rejected")
		}
		if reason == "" {
			reason = "host_unreachable"
		}
		c.JSON(resp.StatusCode, gin.H{"code": resp.StatusCode, "reason": reason, "msg": "内置创作助手宿主拒绝了这次对话"})
		return
	}
	settle = p.forwardTurnStream(c, resp, admission.TurnID, admission.CanvasID, admission.UserID)
}

func (p *assistantTurnProxy) forwardTurnStream(c *gin.Context, resp *http.Response, turnID, canvasID, userID string) bool {
	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/x-ndjson"
	}
	c.Header("Content-Type", contentType)
	c.Status(resp.StatusCode)
	c.Writer.WriteHeaderNow()
	reader := bufio.NewReaderSize(resp.Body, 32<<10)
	clientGone := false
	settled := false
	for {
		line, readErr := reader.ReadBytes('\n')
		if assistantTerminalLine(line, turnID) {
			settled = true
		}
		line = assistantOutputsLine(line, p.service, userID, canvasID, turnID)
		if len(line) > 0 && !clientGone {
			if _, writeErr := c.Writer.Write(line); writeErr != nil {
				clientGone = true
			} else {
				c.Writer.Flush()
			}
		}
		if readErr != nil {
			return settled
		}
	}
}

func assistantHostReason(payload []byte) string {
	var rejection struct {
		Reason string `json:"reason"`
	}
	if json.Unmarshal(payload, &rejection) != nil {
		return ""
	}
	return strings.TrimSpace(rejection.Reason)
}

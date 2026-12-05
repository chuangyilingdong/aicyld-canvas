package handler

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/agentops"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistant"
	"infinite-canvas/backend/internal/assistantrouting"
	"infinite-canvas/backend/internal/channelurl"
	"infinite-canvas/backend/internal/workspacesettings"
)

const (
	assistantModelGatewayMaxBody = 64 << 20
	assistantSessionHeader       = "X-Beeftv-Agent-Session"
)

var assistantModelGatewayClient = func() *http.Client {
	client := app.CustomRelayHTTPClient(0)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return client
}()

type assistantModelGatewayError struct {
	Status  int
	Reason  string
	Message string
}

func (e *assistantModelGatewayError) Error() string {
	if e == nil {
		return ""
	}
	return e.Message
}

func assistantModelError(status int, reason, message string) *assistantModelGatewayError {
	return &assistantModelGatewayError{Status: status, Reason: reason, Message: message}
}

func assistantProviderGatewayError(err error) *assistantModelGatewayError {
	var unavailable *assistant.UnavailableError
	if !errors.As(err, &unavailable) {
		return assistantModelError(http.StatusServiceUnavailable, "assistant_model_unavailable", "助手模型暂时不可用，请稍后重试")
	}
	switch unavailable.Reason {
	case assistant.ReasonModelNotConfigured:
		return assistantModelError(http.StatusConflict, unavailable.Reason, "所选助手模型已下线或不可用，请重新选择")
	case assistant.ReasonCredentialMissing:
		return assistantModelError(http.StatusServiceUnavailable, unavailable.Reason, "所选助手模型的渠道尚未配置可用凭据")
	case assistant.ReasonProtocolUnsupported:
		return assistantModelError(http.StatusBadRequest, unavailable.Reason, "所选助手模型协议暂不支持托管模型网关")
	default:
		return assistantModelError(http.StatusServiceUnavailable, unavailable.Reason, "助手模型暂时不可用，请稍后重试")
	}
}

func resolveAssistantModelProvider(svc *app.Service, modelKey string) (app.AssistantProvider, error) {
	modelKey = strings.TrimSpace(modelKey)
	if modelKey == "" {
		return svc.ResolveAssistantProvider()
	}
	return svc.ResolveAssistantProviderForModel(modelKey)
}

// resolveAssistantModelRoute reads the user's current preference and resolves
// it before a new turn is admitted. The returned route is later persisted with
// the backend-issued turn id so the running turn cannot change models.
func resolveAssistantModelRoute(svc *app.Service, preferences *workspacesettings.Store, userID string) (assistantrouting.Route, error) {
	if preferences == nil {
		return assistantrouting.Route{}, assistantModelError(http.StatusServiceUnavailable, "workspace_preferences_unavailable", "工作区偏好服务未初始化")
	}
	snapshot, err := preferences.Get(userID)
	if err != nil {
		return assistantrouting.Route{}, assistantModelError(http.StatusServiceUnavailable, "workspace_preferences_unavailable", "无法读取助手模型设置")
	}
	requested := strings.TrimSpace(snapshot.Preferences.AssistantModel)
	provider, err := resolveAssistantModelProvider(svc, requested)
	if err != nil {
		return assistantrouting.Route{}, assistantProviderGatewayError(err)
	}
	if provider.Protocol != "chat-completion" {
		return assistantrouting.Route{}, assistantModelError(http.StatusBadRequest, assistant.ReasonProtocolUnsupported, "所选助手模型协议暂不支持托管模型网关")
	}
	return assistantrouting.Route{
		UserID: userID, RequestedModel: requested, ResolvedModelKey: provider.ModelKey,
		ResolvedModel: provider.Model, ChannelID: provider.ChannelID,
		ChannelName: provider.ChannelName, Protocol: provider.Protocol,
	}, nil
}

func writeAssistantModelGatewayError(c *gin.Context, err error) {
	var gatewayErr *assistantModelGatewayError
	if !errors.As(err, &gatewayErr) {
		gatewayErr = assistantModelError(http.StatusServiceUnavailable, "assistant_model_gateway_failed", "助手模型网关暂时不可用")
	}
	if gatewayErr.Status <= 0 {
		gatewayErr.Status = http.StatusServiceUnavailable
	}
	c.Header("X-Aicyld-Model-Reason", gatewayErr.Reason)
	c.JSON(gatewayErr.Status, gin.H{"error": gin.H{
		"message": gatewayErr.Message,
		"type":    "invalid_request_error",
		"code":    gatewayErr.Reason,
	}})
}

func validAssistantModelGatewayPath(path string) bool {
	switch strings.TrimSuffix(path, "/") {
	case "/v1/chat/completions":
		return true
	default:
		return false
	}
}

func appendGatewayQuery(target string, rawQuery string) string {
	if strings.TrimSpace(rawQuery) == "" {
		return target
	}
	parsed, err := url.Parse(target)
	if err != nil {
		return target
	}
	parsed.RawQuery = rawQuery
	return parsed.String()
}

func copyAssistantModelHeaders(c *gin.Context, header http.Header) {
	for _, key := range []string{"Content-Type", "Cache-Control", "Retry-After", "X-Request-Id", "OpenAI-Request-ID", "OpenAI-Processing-Ms"} {
		if value := header.Get(key); value != "" {
			c.Header(key, value)
		}
	}
	if c.Writer.Header().Get("Content-Type") == "" {
		c.Header("Content-Type", "application/json; charset=utf-8")
	}
	if strings.Contains(strings.ToLower(header.Get("Content-Type")), "text/event-stream") {
		c.Header("Cache-Control", "no-cache")
		c.Header("X-Accel-Buffering", "no")
	}
}

// RegisterAssistantModelGatewayRoutes exposes only the authenticated loopback
// model endpoint used by the Agent Host. It never accepts a target URL, key,
// model override, or credential from the request body.
func RegisterAssistantModelGatewayRoutes(r gin.IRouter, svc *app.Service, preferences *workspacesettings.Store, routes *assistantrouting.Store) {
	r.POST("/assistant/model-gateway/*path", func(c *gin.Context) {
		if !isLoopbackRequest(c.Request) || !agentops.HostTokenMatches(svc.DataDir(), strings.TrimSpace(c.GetHeader(assistantHostTokenHeader))) {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusForbidden, "host_unauthenticated", "模型网关只接受本机内置助手宿主请求"))
			return
		}
		if !validAssistantModelGatewayPath(c.Param("path")) {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusNotFound, "model_gateway_route_not_found", "模型网关不支持该请求路径"))
			return
		}
		turnID := strings.TrimSpace(c.GetHeader(assistantTurnHeader))
		sessionID := strings.TrimSpace(c.GetHeader(assistantSessionHeader))
		if turnID == "" || !app.ValidAssistantTurnID(turnID) || sessionID == "" {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusUnauthorized, "assistant_turn_unauthenticated", "模型网关缺少有效的回合或会话身份"))
			return
		}
		owner, ok := svc.AssistantTurnOwnerForHost(turnID)
		if !ok || strings.TrimSpace(owner) == "" {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusForbidden, "assistant_turn_not_open", "这一轮对话不存在、不属于当前工作区或已经结束"))
			return
		}
		boundSession, ok, err := svc.AssistantTurns().SessionForHost(owner, turnID)
		if err != nil {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusServiceUnavailable, "assistant_turn_lookup_failed", "无法校验助手回合归属"))
			return
		}
		if !ok || boundSession != sessionID {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusForbidden, "assistant_session_mismatch", "助手会话与当前回合不匹配"))
			return
		}

		route, found, err := routes.Get(turnID, owner)
		if err != nil {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusConflict, "assistant_model_route_conflict", err.Error()))
			return
		}
		if !found {
			pending, resolveErr := resolveAssistantModelRoute(svc, preferences, owner)
			if resolveErr != nil {
				writeAssistantModelGatewayError(c, resolveErr)
				return
			}
			pending.TurnID = turnID
			route, err = routes.Ensure(pending)
			if err != nil {
				writeAssistantModelGatewayError(c, assistantModelError(http.StatusServiceUnavailable, "assistant_model_route_failed", "无法固定本轮助手模型"))
				return
			}
		}
		provider, err := svc.ResolveAssistantProviderForModel(route.ResolvedModelKey)
		if err != nil {
			writeAssistantModelGatewayError(c, assistantProviderGatewayError(err))
			return
		}
		if provider.Protocol != "chat-completion" {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadRequest, assistant.ReasonProtocolUnsupported, "所选助手模型协议暂不支持托管模型网关"))
			return
		}
		if provider.ChannelID != route.ChannelID || provider.Model != route.ResolvedModel || strings.TrimSpace(provider.ModelKey) != route.ResolvedModelKey {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusConflict, "assistant_model_changed", "本轮固定的助手模型配置已变化，请在新回合重新选择"))
			return
		}

		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, assistantModelGatewayMaxBody)
		body, err := io.ReadAll(c.Request.Body)
		if err != nil {
			var maxBytesError *http.MaxBytesError
			if errors.As(err, &maxBytesError) {
				writeAssistantModelGatewayError(c, assistantModelError(http.StatusRequestEntityTooLarge, "assistant_request_too_large", "助手模型请求体过大"))
				return
			}
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadRequest, "assistant_request_unreadable", "无法读取助手模型请求"))
			return
		}
		var payload map[string]json.RawMessage
		if err := json.Unmarshal(body, &payload); err != nil || payload == nil {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadRequest, "assistant_request_invalid", "助手模型请求不是合法 JSON"))
			return
		}
		modelJSON, modelErr := json.Marshal(provider.Model)
		if modelErr != nil {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadRequest, "assistant_request_invalid", "助手模型名称无法编码"))
			return
		}
		payload["model"] = modelJSON
		body, err = json.Marshal(payload)
		if err != nil {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadRequest, "assistant_request_invalid", "助手模型请求无法重新编码"))
			return
		}

		target := channelurl.Join(provider.BaseURL, "/chat/completions", "/v1")
		target = appendGatewayQuery(target, c.Request.URL.RawQuery)
		if _, err := app.ValidateCustomRelayURL(target); err != nil {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadGateway, "assistant_model_upstream_invalid", "助手模型上游地址无效"))
			return
		}
		upstream, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, target, strings.NewReader(string(body)))
		if err != nil {
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadGateway, "assistant_model_upstream_invalid", "无法构造助手模型请求"))
			return
		}
		upstream.Header.Set("Content-Type", "application/json")
		if strings.Contains(strings.ToLower(c.GetHeader("Accept")), "text/event-stream") {
			upstream.Header.Set("Accept", "text/event-stream")
		} else {
			upstream.Header.Set("Accept", "application/json")
		}
		upstream.Header.Set("Authorization", "Bearer "+provider.APIKey)
		app.ApplyOutboundHeaders(upstream, provider.Headers)
		app.ApplyDefaultOutboundHeaders(upstream)

		startedAt := time.Now()
		resp, err := assistantModelGatewayClient.Do(upstream)
		if err != nil {
			if c.Request.Context().Err() == nil {
				log.Printf("[assistant-model-gateway] user=%s turn=%s requested=%q resolved=%q channel=%s status=upstream_error duration=%s", owner, turnID, route.RequestedModel, route.ResolvedModelKey, route.ChannelID, time.Since(startedAt).Round(time.Millisecond))
			}
			writeAssistantModelGatewayError(c, assistantModelError(http.StatusBadGateway, "assistant_model_upstream_unavailable", "助手模型上游暂时不可达，请稍后重试"))
			return
		}
		defer resp.Body.Close()
		copyAssistantModelHeaders(c, resp.Header)
		c.Status(resp.StatusCode)
		c.Writer.WriteHeaderNow()
		copyAssistantModelGatewayStream(c.Writer, resp.Body)
		log.Printf("[assistant-model-gateway] user=%s turn=%s requested=%q resolved=%q channel=%s status=%d duration=%s", owner, turnID, route.RequestedModel, route.ResolvedModelKey, route.ChannelID, resp.StatusCode, time.Since(startedAt).Round(time.Millisecond))
	})
}

func copyAssistantModelGatewayStream(writer gin.ResponseWriter, source io.Reader) {
	buffer := make([]byte, 32<<10)
	for {
		read, err := source.Read(buffer)
		if read > 0 {
			if _, writeErr := writer.Write(buffer[:read]); writeErr != nil {
				return
			}
			writer.Flush()
		}
		if err != nil {
			return
		}
	}
}

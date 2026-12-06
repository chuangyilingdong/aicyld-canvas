package handler

import (
	"crypto/subtle"
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/assistantdiagnostics"
	"infinite-canvas/backend/internal/platformchannels"

	"github.com/gin-gonic/gin"
)

// 内部管理接口：供 admin.aicyld.com.cn 后台写画布模型渠道。
//
// 鉴权用共享密钥（AICYLD_CANVAS_INTERNAL_TOKEN），不依赖主站会话：
// 后台服务端持有密钥，浏览器永远拿不到；未配置密钥时整组接口 503。
const internalChannelTokenHeader = "X-Aicyld-Internal-Token"

func internalChannelToken() string {
	return strings.TrimSpace(os.Getenv("AICYLD_CANVAS_INTERNAL_TOKEN"))
}

func internalChannelAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		want := internalChannelToken()
		if want == "" {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"code": http.StatusServiceUnavailable, "data": nil, "msg": "画布内部接口未启用",
			})
			return
		}
		got := strings.TrimSpace(c.GetHeader(internalChannelTokenHeader))
		if got == "" {
			got = strings.TrimSpace(strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer "))
		}
		if len(got) != len(want) || subtle.ConstantTimeCompare([]byte(got), []byte(want)) != 1 {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code": http.StatusUnauthorized, "data": nil, "msg": "内部接口鉴权失败",
			})
			return
		}
		c.Next()
	}
}

// RegisterInternalChannelRoutes 注册平台模型渠道的内部管理接口。
func RegisterInternalChannelRoutes(r *gin.RouterGroup, svc *app.Service) {
	group := r.Group("/internal", internalChannelAuth())

	group.GET("/channels", func(c *gin.Context) {
		store, err := platformchannels.New(svc.DataDir())
		if err != nil {
			failService(c, err)
			return
		}
		channels, assistantModel, err := store.Config()
		if err != nil {
			failService(c, err)
			return
		}
		featureModels, err := store.FeatureModels()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"channels": platformchannels.Redact(channels), "assistantModel": assistantModel,
			"featureModels": featureModels, "featureKeys": platformchannels.FeatureKeys})
	})

	group.PUT("/channels", func(c *gin.Context) {
		var payload struct {
			Channels []platformchannels.Channel `json:"channels"`
			// 指针类型：不传该字段表示保持原值，传空串表示清除（回退到默认助手模型）。
			AssistantModel *string `json:"assistantModel"`
			// 「功能 → 模型」映射：同样不传表示保持原值，空串表示清除该功能的绑定。
			FeatureModels map[string]string `json:"featureModels"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
		if err := c.ShouldBindJSON(&payload); err != nil {
			fail(c, http.StatusBadRequest, errors.New("平台渠道配置格式错误"))
			return
		}
		store, err := platformchannels.New(svc.DataDir())
		if err != nil {
			failService(c, err)
			return
		}
		saved, err := store.SaveAll(payload.Channels, payload.AssistantModel, payload.FeatureModels)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		// 同步镜像为系统渠道：服务端任务执行路径（SelectTaskModel）只认数据库系统渠道。
		warnings := svc.SyncPlatformChannels(app.PlatformChannelInputs(saved))
		assistantModel, err := store.AssistantModel()
		if err != nil {
			failService(c, err)
			return
		}
		featureModels, err := store.FeatureModels()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"channels": platformchannels.Redact(saved), "assistantModel": assistantModel,
			"featureModels": featureModels, "featureKeys": platformchannels.FeatureKeys, "warnings": warnings})
	})

	group.GET("/assistant-model-diagnostics", func(c *gin.Context) {
		duration, err := assistantDiagnosticsWindow(c.Query("window"))
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		limit := 50
		if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
			parsed, parseErr := strconv.Atoi(raw)
			if parseErr != nil || parsed < 1 || parsed > 200 {
				fail(c, http.StatusBadRequest, errors.New("limit 必须是 1–200 的整数"))
				return
			}
			limit = parsed
		}
		turnID := strings.TrimSpace(c.Query("turnId"))
		if turnID != "" && !app.ValidAssistantTurnID(turnID) {
			fail(c, http.StatusBadRequest, errors.New("turnId 格式无效"))
			return
		}
		includeAcceptance := false
		if raw := strings.TrimSpace(c.Query("includeAcceptance")); raw != "" {
			switch raw {
			case "1", "true":
				includeAcceptance = true
			case "0", "false":
			default:
				fail(c, http.StatusBadRequest, errors.New("includeAcceptance 必须是 true 或 false"))
				return
			}
		}
		to := time.Now().UTC()
		snapshot, err := assistantdiagnostics.New(svc.DataDir()).AssistantModelDiagnostics(svc.Database(), assistantdiagnostics.ModelDiagnosticsQuery{
			From: to.Add(-duration), To: to, TurnID: turnID, Limit: limit, IncludeAcceptance: includeAcceptance,
		})
		if err != nil {
			fail(c, http.StatusServiceUnavailable, errors.New("模型路由诊断暂时不可用"))
			return
		}
		ok(c, snapshot)
	})

	group.GET("/canvas-settings", func(c *gin.Context) {
		endpoint := strings.TrimSpace(os.Getenv("CANVAS_OSS_ENDPOINT"))
		bucket := strings.TrimSpace(os.Getenv("CANVAS_OSS_BUCKET"))
		accessKey := strings.TrimSpace(os.Getenv("CANVAS_OSS_ACCESS_KEY"))
		secretKey := strings.TrimSpace(os.Getenv("CANVAS_OSS_SECRET_KEY"))
		ok(c, gin.H{
			"canvasDocumentMB": svc.CanvasService().CanvasDocumentLimitMB(),
			"storage": gin.H{
				"configured":          endpoint != "" && bucket != "" && accessKey != "" && secretKey != "",
				"endpoint":            endpoint,
				"bucket":              bucket,
				"pathPrefix":          strings.TrimSpace(os.Getenv("CANVAS_OSS_PATH_PREFIX")),
				"publicBaseURL":       strings.TrimSpace(os.Getenv("CANVAS_PUBLIC_BASE_URL")),
				"localRetentionHours": strings.TrimSpace(os.Getenv("CANVAS_OSS_LOCAL_RETENTION_HOURS")),
			},
		})
	})

	group.PATCH("/canvas-settings", func(c *gin.Context) {
		var payload struct {
			CanvasDocumentMB *int64 `json:"canvasDocumentMB"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
		if err := c.ShouldBindJSON(&payload); err != nil || payload.CanvasDocumentMB == nil {
			fail(c, http.StatusBadRequest, errors.New("请填写有效的单画布容量上限"))
			return
		}
		limitMB, err := svc.CanvasService().UpdateCanvasDocumentLimitMBBy("aicyld-admin", *payload.CanvasDocumentMB)
		if err != nil {
			fail(c, http.StatusBadRequest, err)
			return
		}
		ok(c, gin.H{"canvasDocumentMB": limitMB})
	})
}

func assistantDiagnosticsWindow(raw string) (time.Duration, error) {
	switch strings.TrimSpace(raw) {
	case "", "24h":
		return 24 * time.Hour, nil
	case "1h":
		return time.Hour, nil
	case "6h":
		return 6 * time.Hour, nil
	case "7d":
		return 7 * 24 * time.Hour, nil
	default:
		return 0, errors.New("window 仅支持 1h、6h、24h、7d")
	}
}

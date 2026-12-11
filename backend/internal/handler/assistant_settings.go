package handler

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/operations"
	"infinite-canvas/backend/internal/workspacesettings"
)

type assistantSettingsService interface {
	Database() *gorm.DB
	DataDir() string
}

// RegisterAssistantSettingsRoutes exposes assistant behavior preferences and
// per-user workspace preferences. Writes change assistant or creation behavior,
// so both use the /assistant route identity and read-only client guard.
func RegisterAssistantSettingsRoutes(r gin.IRouter, svc assistantSettingsService, workspacePreferences *workspacesettings.Store, guard func(*gin.Context, bool) bool) {
	if workspacePreferences == nil {
		workspacePreferences = workspacesettings.NewStore(svc.DataDir())
	}

	r.GET("/assistant/settings", func(c *gin.Context) {
		if !guard(c, false) {
			return
		}
		ok(c, gin.H{"skillScriptAutoRun": operations.SkillScriptAutoRunEnabled(svc.Database())})
	})
	r.PATCH("/assistant/settings", func(c *gin.Context) {
		if !guard(c, true) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
		var req struct {
			SkillScriptAutoRun *bool `json:"skillScriptAutoRun"`
		}
		if err := c.ShouldBindJSON(&req); err != nil || req.SkillScriptAutoRun == nil {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("请填写有效的助手设置"))
			return
		}
		if err := operations.SetSkillScriptAutoRun(svc.Database(), *req.SkillScriptAutoRun); err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"skillScriptAutoRun": *req.SkillScriptAutoRun})
	})

	r.GET("/assistant/workspace-preferences", func(c *gin.Context) {
		if !guard(c, false) {
			return
		}
		userID := strings.TrimSpace(c.GetString("agentUserId"))
		snapshot, err := workspacePreferences.Get(userID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, snapshot)
	})
	r.PATCH("/assistant/workspace-preferences", func(c *gin.Context) {
		if !guard(c, true) {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)
		var req workspacesettings.Patch
		decoder := jsonDecoder(c.Request.Body)
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&req); err != nil || (req.VideoDefaultAudio == nil && req.AssistantModel == nil && req.CanvasAgentFollow == nil) {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("请填写有效的工作区偏好设置"))
			return
		}
		userID := strings.TrimSpace(c.GetString("agentUserId"))
		snapshot, err := workspacePreferences.Update(userID, req)
		if err != nil {
			if errors.Is(err, workspacesettings.ErrValidation) {
				fail(c, http.StatusBadRequest, kernel.BadAuthRequest(strings.TrimPrefix(err.Error(), workspacesettings.ErrValidation.Error()+": ")))
				return
			}
			failService(c, err)
			return
		}
		ok(c, snapshot)
	})
}

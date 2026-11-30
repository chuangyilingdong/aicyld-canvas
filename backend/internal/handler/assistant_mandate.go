package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/mandate"
)

func registerAssistantMandateRoutes(r gin.IRouter, svc *app.Service) {
	guard := func(c *gin.Context) bool {
		if !guardWorkspaceOwner(c, svc) {
			return false
		}
		return true
	}
	r.GET("/assistant/mandates/active", func(c *gin.Context) {
		if !guard(c) {
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		service := mandate.New(svc.Database())
		view, err := service.Active(c.Request.Context(), user.ID, strings.TrimSpace(c.Query("canvasId")), strings.TrimSpace(c.Query("sessionId")))
		if err != nil {
			writeMandateError(c, err)
			return
		}
		ok(c, gin.H{"mandate": view})
	})
	r.POST("/assistant/mandates", func(c *gin.Context) {
		if !guard(c) {
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var input mandate.CreateInput
		decoder := json.NewDecoder(io.LimitReader(c.Request.Body, 64<<10))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&input) != nil {
			fail(c, http.StatusBadRequest, app.BadAuthRequest("制作预算包参数无效"))
			return
		}
		view, err := mandate.New(svc.Database()).Create(c.Request.Context(), user.ID, input)
		if err != nil {
			writeMandateError(c, err)
			return
		}
		ok(c, gin.H{"mandate": view})
	})
	r.POST("/assistant/mandates/:id/revoke", func(c *gin.Context) {
		if !guard(c) {
			return
		}
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		view, err := mandate.New(svc.Database()).Revoke(c.Request.Context(), user.ID, c.Param("id"))
		if err != nil {
			writeMandateError(c, err)
			return
		}
		ok(c, gin.H{"mandate": view})
	})
}

func guardWorkspaceOwner(c *gin.Context, svc *app.Service) bool {
	if !isLoopbackRequest(c.Request) {
		fail(c, http.StatusForbidden, app.Forbidden("制作预算包只接受本机请求"))
		return false
	}
	if !requireOwner(c, svc) {
		return false
	}
	return true
}

func writeMandateError(c *gin.Context, err error) {
	status := http.StatusBadRequest
	reason := "invalid_mandate"
	switch {
	case errors.Is(err, mandate.ErrNotFound):
		status, reason = http.StatusNotFound, "mandate_not_found"
	case errors.Is(err, mandate.ErrInactive):
		status, reason = http.StatusConflict, "mandate_inactive"
	case errors.Is(err, mandate.ErrExhausted):
		status, reason = http.StatusConflict, "mandate_exhausted"
	case errors.Is(err, mandate.ErrKindDenied):
		status, reason = http.StatusForbidden, "mandate_kind_denied"
	case errors.Is(err, mandate.ErrInvalidArgument):
		reason = "invalid_mandate"
	}
	c.JSON(status, gin.H{"code": status, "reason": reason, "msg": err.Error()})
}

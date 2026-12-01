package handler

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/repository"
	"infinite-canvas/backend/internal/workspace"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/testutil"
)

// This catches regressions where request ownership silently falls back to a
// cookie-derived user instead of the desktop workspace injected at startup.
func TestWorkspaceMiddlewareInjectsStableContext(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(WorkspaceMiddleware(workspace.Context{ID: "default", DataDir: "/tmp/canvas"}))
	router.GET("/probe", func(c *gin.Context) {
		scope, err := CurrentWorkspace(c)
		if err != nil {
			c.String(http.StatusInternalServerError, err.Error())
			return
		}
		c.String(http.StatusOK, scope.ID+"|"+scope.DataDir)
	})

	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/probe", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body=%s", response.Code, http.StatusOK, response.Body.String())
	}
	if response.Body.String() != "default|/tmp/canvas" {
		t.Fatalf("workspace = %q, want stable injected scope", response.Body.String())
	}
}

// This catches regressions where business routes still require a session
// cookie after a local workspace has been initialized.
func TestCurrentUserResolvesWorkspaceOwnerWithoutCookie(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	testutil.CloseDBOnCleanup(t, db)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := app.New(repository.New(db), t.TempDir())
	owner, err := svc.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}

	router := gin.New()
	router.Use(WorkspaceMiddleware(workspace.Context{ID: owner.ID, DataDir: t.TempDir()}))
	router.GET("/probe", func(c *gin.Context) {
		user, resolveErr := currentUser(c, svc)
		if resolveErr != nil {
			failService(c, resolveErr)
			return
		}
		c.String(http.StatusOK, user.Username)
	})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/probe", nil))

	if response.Code != http.StatusOK || response.Body.String() != "local" {
		t.Fatalf("status = %d, body = %q; want cookie-free local owner", response.Code, response.Body.String())
	}
	if db.Migrator().HasTable("auth_sessions") {
		t.Fatal("auth_sessions table exists in local workspace schema")
	}
}

func TestCurrentUserResolvesLocalOwnerWithoutWorkspaceMiddleware(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	testutil.CloseDBOnCleanup(t, db)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	svc := app.NewLocal(repository.New(db), t.TempDir())
	router := gin.New()
	router.GET("/probe", func(c *gin.Context) {
		user, resolveErr := currentUser(c, svc)
		if resolveErr != nil {
			failService(c, resolveErr)
			return
		}
		c.String(http.StatusOK, user.Username)
	})
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/probe", nil))
	if response.Code != http.StatusOK || response.Body.String() != "local" {
		t.Fatalf("status = %d, body = %q; want cookie-free local owner", response.Code, response.Body.String())
	}
}
func TestAssistantTurnIDFromRequestReadsRuntimeQuery(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/api/assistant/runtime/canvases/canvas-1/skill-context?turnId=turn-query", nil)
	if got := assistantTurnIDFromRequest(request); got != "turn-query" {
		t.Fatalf("turn id = %q, want query turn id", got)
	}
	pathRequest := httptest.NewRequest(http.MethodGet, "/api/assistant/runtime/turns/turn-path", nil)
	if got := assistantTurnIDFromRequest(pathRequest); got != "turn-path" {
		t.Fatalf("turn id = %q, want path turn id", got)
	}
	headerRequest := httptest.NewRequest(http.MethodPost, "/api/assistant/runtime/canvases/canvas-1/skill-context", nil)
	headerRequest.Header.Set(assistantTurnHeader, "turn-header")
	if got := assistantTurnIDFromRequest(headerRequest); got != "turn-header" {
		t.Fatalf("turn id = %q, want header turn id", got)
	}
}
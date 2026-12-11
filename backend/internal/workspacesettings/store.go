package workspacesettings

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const preferencesFileName = "workspace-preferences.json"

// Preferences is the per-user workspace preference document. AICYLD keeps the
// BeefTV contract for videoDefaultAudio but stores one document per workspace
// owner so hosted accounts cannot leak UI preferences into each other.
type Preferences struct {
	VideoDefaultAudio string `json:"videoDefaultAudio"`
	AssistantModel    string `json:"assistantModel"`
	CanvasAgentFollow bool   `json:"canvasAgentFollow"`
}

// Patch is a partial update; nil fields remain unchanged.
type Patch struct {
	VideoDefaultAudio *string `json:"videoDefaultAudio,omitempty"`
	AssistantModel    *string `json:"assistantModel,omitempty"`
	CanvasAgentFollow *bool   `json:"canvasAgentFollow,omitempty"`
}

type storedEnvelope struct {
	Revision    int64       `json:"revision"`
	Preferences Preferences `json:"preferences"`
}

type Snapshot struct {
	Revision    int64       `json:"revision"`
	Preferences Preferences `json:"preferences"`
}

var ErrValidation = errors.New("invalid workspace settings")

type validationError struct{ msg string }

func (e validationError) Error() string { return e.msg }
func (e validationError) Unwrap() error { return ErrValidation }
func validationErr(msg string) error    { return validationError{msg: msg} }

func DefaultPreferences() Preferences {
	return Preferences{VideoDefaultAudio: "model", CanvasAgentFollow: true}
}

func normalizeAssistantModel(value string) string {
	return strings.TrimSpace(value)
}

func normalizePreferences(in Preferences) Preferences {
	out := DefaultPreferences()
	switch strings.ToLower(strings.TrimSpace(in.VideoDefaultAudio)) {
	case "model", "on", "off":
		out.VideoDefaultAudio = strings.ToLower(strings.TrimSpace(in.VideoDefaultAudio))
	}
	out.AssistantModel = normalizeAssistantModel(in.AssistantModel)
	out.CanvasAgentFollow = in.CanvasAgentFollow
	return out
}

func validAssistantModel(value string) bool {
	if value == "" {
		return true
	}
	if len(value) > 256 || strings.ContainsAny(value, "\r\n\x00") {
		return false
	}
	if strings.Contains(value, "::") {
		channelID, modelID, _ := strings.Cut(value, "::")
		return strings.TrimSpace(channelID) != "" && strings.TrimSpace(modelID) != ""
	}
	return true
}

func applyPatch(current Preferences, patch Patch) (Preferences, error) {
	next := current
	if patch.VideoDefaultAudio != nil {
		value := strings.ToLower(strings.TrimSpace(*patch.VideoDefaultAudio))
		if value != "model" && value != "on" && value != "off" {
			return current, validationErr("视频默认声音只支持 model（跟随模型）、on（始终开启）或 off（始终关闭）")
		}
		next.VideoDefaultAudio = value
	}
	if patch.AssistantModel != nil {
		value := normalizeAssistantModel(*patch.AssistantModel)
		if !validAssistantModel(value) {
			return current, validationErr("助手模型格式无效")
		}
		next.AssistantModel = value
	}
	if patch.CanvasAgentFollow != nil {
		next.CanvasAgentFollow = *patch.CanvasAgentFollow
	}
	return next, nil
}

// Store owns atomic persistence and per-user serialization. It is deliberately
// small: add fields only when the corresponding UI and generation behavior are
// also ported from BeefTV.
type Store struct {
	dataDir string
	mu      sync.Mutex
	users   map[string]*userState
}

type userState struct {
	mu       sync.Mutex
	loaded   bool
	revision int64
	prefs    Preferences
}

func NewStore(dataDir string) *Store {
	return &Store{dataDir: strings.TrimSpace(dataDir), users: map[string]*userState{}}
}

func userKey(userID string) string {
	clean := strings.TrimSpace(userID)
	if clean == "" {
		clean = "local"
	}
	sum := sha256.Sum256([]byte(clean))
	return hex.EncodeToString(sum[:])
}

func (s *Store) state(userID string) *userState {
	key := userKey(userID)
	s.mu.Lock()
	defer s.mu.Unlock()
	if state := s.users[key]; state != nil {
		return state
	}
	state := &userState{prefs: DefaultPreferences()}
	s.users[key] = state
	return state
}

func (s *Store) filePath(userID string) (string, error) {
	if s == nil || strings.TrimSpace(s.dataDir) == "" {
		return "", errors.New("工作区数据目录未就绪")
	}
	return filepath.Join(filepath.Clean(s.dataDir), "users", userKey(userID), preferencesFileName), nil
}

func (s *Store) ensureLoaded(userID string, state *userState) error {
	if state.loaded {
		return nil
	}
	path, err := s.filePath(userID)
	if err != nil {
		return err
	}
	prefs := DefaultPreferences()
	var revision int64
	body, readErr := os.ReadFile(path)
	if readErr == nil {
		var envelope storedEnvelope
		if err := json.Unmarshal(body, &envelope); err != nil {
			return fmt.Errorf("工作区偏好配置文件已损坏: %w", err)
		}
		prefs = normalizePreferences(envelope.Preferences)
		var raw struct {
			Preferences map[string]json.RawMessage `json:"preferences"`
		}
		if json.Unmarshal(body, &raw) == nil {
			if _, exists := raw.Preferences["canvasAgentFollow"]; !exists {
				prefs.CanvasAgentFollow = true
			}
		}
		revision = envelope.Revision
	} else if !errors.Is(readErr, os.ErrNotExist) {
		return fmt.Errorf("无法读取工作区偏好配置: %w", readErr)
	}
	state.prefs = prefs
	state.revision = revision
	state.loaded = true
	return nil
}

func (s *Store) persist(userID string, prefs Preferences, revision int64) error {
	path, err := s.filePath(userID)
	if err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(storedEnvelope{Revision: revision, Preferences: prefs}, "", "  ")
	if err != nil {
		return errors.New("无法编码工作区偏好设置")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("无法创建工作区偏好目录: %w", err)
	}
	temp, err := os.CreateTemp(filepath.Dir(path), ".workspace-preferences-*")
	if err != nil {
		return fmt.Errorf("无法创建工作区偏好临时文件: %w", err)
	}
	tempPath := temp.Name()
	cleanup := func() { _ = temp.Close(); _ = os.Remove(tempPath) }
	if err := temp.Chmod(0o600); err != nil {
		cleanup()
		return fmt.Errorf("无法设置工作区偏好权限: %w", err)
	}
	if _, err := temp.Write(append(encoded, '\n')); err != nil {
		cleanup()
		return fmt.Errorf("无法写入工作区偏好设置: %w", err)
	}
	if err := temp.Sync(); err != nil {
		cleanup()
		return fmt.Errorf("无法同步工作区偏好设置: %w", err)
	}
	if err := temp.Close(); err != nil {
		cleanup()
		return fmt.Errorf("无法关闭工作区偏好临时文件: %w", err)
	}
	if err := os.Rename(tempPath, path); err != nil {
		_ = os.Remove(tempPath)
		return fmt.Errorf("无法保存工作区偏好设置: %w", err)
	}
	return nil
}

func (s *Store) Get(userID string) (Snapshot, error) {
	if s == nil {
		return Snapshot{}, errors.New("工作区偏好服务未初始化")
	}
	state := s.state(userID)
	state.mu.Lock()
	defer state.mu.Unlock()
	if err := s.ensureLoaded(userID, state); err != nil {
		return Snapshot{}, err
	}
	return Snapshot{Revision: state.revision, Preferences: state.prefs}, nil
}

func (s *Store) Update(userID string, patch Patch) (Snapshot, error) {
	if s == nil {
		return Snapshot{}, errors.New("工作区偏好服务未初始化")
	}
	state := s.state(userID)
	state.mu.Lock()
	defer state.mu.Unlock()
	if err := s.ensureLoaded(userID, state); err != nil {
		return Snapshot{}, err
	}
	next, err := applyPatch(state.prefs, patch)
	if err != nil {
		return Snapshot{}, err
	}
	revision := state.revision + 1
	if err := s.persist(userID, next, revision); err != nil {
		return Snapshot{}, err
	}
	state.prefs = next
	state.revision = revision
	return Snapshot{Revision: revision, Preferences: next}, nil
}

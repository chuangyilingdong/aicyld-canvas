package asset

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"strings"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

const MaxEntityRepresentations = 8

// EntityCardData is the persisted document contract for user-level subject
// cards. Project-versioned characters remain owned by the project domain and
// must not be written through this path.
type EntityCardData struct {
	Version          int                    `json:"version,omitempty"`
	Locked           bool                   `json:"locked,omitempty"`
	LockedAt         string                 `json:"lockedAt,omitempty"`
	ProjectExclusive bool                   `json:"projectExclusive,omitempty"`
	LastChangeNote   string                 `json:"lastChangeNote,omitempty"`
	Definition       map[string]any         `json:"definition"`
	Representations  []EntityRepresentation `json:"representations,omitempty"`
	Voice            *EntityVoiceBinding    `json:"voice,omitempty"`
}

type EntityRepresentation struct {
	ID         string  `json:"id"`
	Role       string  `json:"role"`
	Label      string  `json:"label,omitempty"`
	URL        string  `json:"url,omitempty"`
	StorageKey string  `json:"storageKey,omitempty"`
	ResourceID string  `json:"resourceId,omitempty"`
	Width      float64 `json:"width,omitempty"`
	Height     float64 `json:"height,omitempty"`
}

type EntityVoiceBinding struct {
	ProfileID        string `json:"profileId,omitempty"`
	VoiceProfileID   string `json:"voiceProfileId,omitempty"`
	VoiceKey         string `json:"voiceKey,omitempty"`
	VoiceName        string `json:"voiceName,omitempty"`
	Provider         string `json:"provider,omitempty"`
	Language         string `json:"language,omitempty"`
	VoiceAge         string `json:"voiceAge,omitempty"`
	Timbre           string `json:"timbre,omitempty"`
	SampleResourceID string `json:"sampleResourceId,omitempty"`
	SampleStorageKey string `json:"sampleStorageKey,omitempty"`
	SampleURL        string `json:"sampleUrl,omitempty"`
	Instructions     string `json:"instructions,omitempty"`
}

func validateEntityCategoryField(object map[string]json.RawMessage) error {
	category, err := optionalJSONStringField(object, "category")
	if err != nil {
		return err
	}
	switch strings.ToLower(strings.TrimSpace(category)) {
	case "", string(model.AssetCategoryCharacter), string(model.AssetCategoryEnvironment), string(model.AssetCategoryProp):
		return nil
	default:
		return kernel.BadAuthRequest("主体卡分类必须是角色、场景或道具")
	}
}

func validateEntityCardData(data map[string]json.RawMessage) error {
	if err := requireJSONObjectFieldPresent(data, "definition"); err != nil {
		return err
	}
	if err := validateOptionalEntityRepresentations(data); err != nil {
		return err
	}
	if err := validateOptionalEntityVoice(data); err != nil {
		return err
	}
	if err := validateOptionalEntityVersion(data); err != nil {
		return err
	}
	return validateOptionalEntityMetadataFields(data)
}

func validateOptionalEntityRepresentations(data map[string]json.RawMessage) error {
	raw, ok := data["representations"]
	if !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil
	}
	var items []map[string]json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return kernel.BadAuthRequest("主体卡代表图列表格式错误")
	}
	if len(items) > MaxEntityRepresentations {
		return kernel.BadAuthRequest(fmt.Sprintf("主体卡最多保存 %d 张代表图", MaxEntityRepresentations))
	}
	for index, item := range items {
		if item == nil {
			return kernel.BadAuthRequest(fmt.Sprintf("主体卡代表图 #%d 必须是对象", index+1))
		}
		for _, key := range []string{"id", "role", "label", "url", "storageKey", "resourceId"} {
			if _, err := optionalJSONStringField(item, key); err != nil {
				return kernel.BadAuthRequest(fmt.Sprintf("主体卡代表图 #%d 字段 %s 必须是字符串", index+1, key))
			}
		}
		urlValue, _ := optionalJSONStringField(item, "url")
		storageKey, _ := optionalJSONStringField(item, "storageKey")
		resourceID, _ := optionalJSONStringField(item, "resourceId")
		if strings.TrimSpace(urlValue) == "" && strings.TrimSpace(storageKey) == "" && strings.TrimSpace(resourceID) == "" {
			return kernel.BadAuthRequest(fmt.Sprintf("主体卡代表图 #%d 缺少 url、storageKey 或 resourceId", index+1))
		}
		for _, key := range []string{"width", "height"} {
			if _, err := optionalJSONNonNegativeNumberField(item, key); err != nil {
				return kernel.BadAuthRequest(fmt.Sprintf("主体卡代表图 #%d 字段 %s 必须是非负数字", index+1, key))
			}
		}
	}
	return nil
}

func validateOptionalEntityVoice(data map[string]json.RawMessage) error {
	raw, ok := data["voice"]
	if !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil
	}
	var voice map[string]json.RawMessage
	if err := json.Unmarshal(raw, &voice); err != nil || voice == nil {
		return kernel.BadAuthRequest("主体卡音色配置必须是对象")
	}
	for _, key := range []string{
		"profileId", "voiceProfileId", "voiceKey", "voiceName", "provider", "language",
		"voiceAge", "timbre", "sampleResourceId", "sampleStorageKey", "sampleUrl", "instructions",
	} {
		if _, err := optionalJSONStringField(voice, key); err != nil {
			return kernel.BadAuthRequest("主体卡音色字段 " + key + " 必须是字符串")
		}
	}
	return nil
}

func validateOptionalEntityVersion(data map[string]json.RawMessage) error {
	raw, ok := data["version"]
	if !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil
	}
	var version int
	if err := json.Unmarshal(raw, &version); err != nil || version < 1 {
		return kernel.BadAuthRequest("主体卡版本必须是大于等于 1 的整数")
	}
	return nil
}

func validateOptionalEntityMetadataFields(data map[string]json.RawMessage) error {
	for _, key := range []string{"lockedAt", "lastChangeNote"} {
		if _, err := optionalJSONStringField(data, key); err != nil {
			return kernel.BadAuthRequest("主体卡字段 " + key + " 必须是字符串")
		}
	}
	for _, key := range []string{"locked", "projectExclusive"} {
		if err := optionalJSONBooleanField(data, key); err != nil {
			return kernel.BadAuthRequest("主体卡字段 " + key + " 必须是布尔值")
		}
	}
	return nil
}

func optionalJSONNonNegativeNumberField(object map[string]json.RawMessage, key string) (float64, error) {
	raw, ok := object[key]
	if !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return 0, nil
	}
	var value float64
	if err := json.Unmarshal(raw, &value); err != nil || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
		return 0, kernel.BadAuthRequest("字段必须是数字")
	}
	return value, nil
}

func optionalJSONBooleanField(object map[string]json.RawMessage, key string) error {
	raw, ok := object[key]
	if !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil
	}
	var value bool
	if err := json.Unmarshal(raw, &value); err != nil {
		return kernel.BadAuthRequest("字段必须是布尔值")
	}
	return nil
}

func validateEntityVersionMonotonic(existing, incoming *model.Asset) error {
	oldVersion, oldLocked := entityCardVersionAndLock(existing.PayloadJSON)
	newVersion, newLocked := entityCardVersionAndLock(incoming.PayloadJSON)
	if newVersion < oldVersion {
		return kernel.NewAppError(409, fmt.Sprintf("主体卡「%s」已在其他位置升版至 v%d，请刷新后再保存", existing.Title, oldVersion))
	}
	if oldLocked && newLocked && newVersion > oldVersion {
		return kernel.NewAppError(409, fmt.Sprintf("主体卡「%s」已定稿锁定在 v%d，请先解锁后再修改核心设定", existing.Title, oldVersion))
	}
	return nil
}

func entityCardVersionAndLock(payloadJSON string) (int, bool) {
	var payload struct {
		Data struct {
			Version int  `json:"version"`
			Locked  bool `json:"locked"`
		} `json:"data"`
	}
	_ = json.Unmarshal([]byte(payloadJSON), &payload)
	version := payload.Data.Version
	if version < 1 {
		version = 1
	}
	return version, payload.Data.Locked
}

func entityCardVoiceProfileID(payloadJSON string) string {
	var payload struct {
		Data struct {
			Voice struct {
				ProfileID      string `json:"profileId"`
				VoiceProfileID string `json:"voiceProfileId"`
			} `json:"voice"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(payloadJSON), &payload); err != nil {
		return ""
	}
	if value := strings.TrimSpace(payload.Data.Voice.ProfileID); value != "" {
		return value
	}
	return strings.TrimSpace(payload.Data.Voice.VoiceProfileID)
}

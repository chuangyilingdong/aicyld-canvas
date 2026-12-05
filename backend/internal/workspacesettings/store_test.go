package workspacesettings

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func stringPtr(value string) *string { return &value }

func TestStoreDefaultsValidationPersistenceAndUserIsolation(t *testing.T) {
	dataDir := t.TempDir()
	store := NewStore(dataDir)

	initial, err := store.Get("user-a")
	if err != nil {
		t.Fatalf("Get() err = %v", err)
	}
	if initial.Revision != 0 || initial.Preferences.VideoDefaultAudio != "model" || initial.Preferences.AssistantModel != "" {
		t.Fatalf("unexpected default snapshot: %+v", initial)
	}

	updated, err := store.Update("user-a", Patch{VideoDefaultAudio: stringPtr("ON"), AssistantModel: stringPtr(" channel-a::model-a ")})
	if err != nil {
		t.Fatalf("Update() err = %v", err)
	}
	if updated.Revision != 1 || updated.Preferences.VideoDefaultAudio != "on" || updated.Preferences.AssistantModel != "channel-a::model-a" {
		t.Fatalf("unexpected updated snapshot: %+v", updated)
	}
	if _, err := store.Update("user-a", Patch{VideoDefaultAudio: stringPtr("always")}); err == nil {
		t.Fatal("expected invalid videoDefaultAudio to fail")
	}
	if _, err := store.Update("user-a", Patch{AssistantModel: stringPtr("channel-a::")}); err == nil {
		t.Fatal("expected invalid assistantModel to fail")
	}

	other, err := store.Get("user-b")
	if err != nil {
		t.Fatalf("Get(other) err = %v", err)
	}
	if other.Revision != 0 || other.Preferences.VideoDefaultAudio != "model" || other.Preferences.AssistantModel != "" {
		t.Fatalf("user preference leaked across users: %+v", other)
	}

	reloaded, err := NewStore(dataDir).Get("user-a")
	if err != nil {
		t.Fatalf("reloaded Get() err = %v", err)
	}
	if reloaded.Revision != 1 || reloaded.Preferences.VideoDefaultAudio != "on" || reloaded.Preferences.AssistantModel != "channel-a::model-a" {
		t.Fatalf("preference did not persist: %+v", reloaded)
	}

	path := filepath.Join(dataDir, "users", userKey("user-a"), preferencesFileName)
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat preference file: %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("preference file is accessible by other users: %v", info.Mode().Perm())
	}
}

package gui

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/access"
	"github.com/yetone/magpie/internal/settings"
)

func TestNativeSharedStartRejectsUnpreparedLegacyKeyWithoutWrites(t *testing.T) {
	_, root, before := nativeSharedLegacyKeyFixture(t)
	wrap, closeShared, err := nativeSharedStart()
	if closeShared != nil {
		closeShared()
	}
	if err == nil || wrap != nil || !strings.Contains(err.Error(), "automatic migration is disabled") {
		t.Fatal("shared startup accepted an implicitly migratable legacy key")
	}
	if strings.Contains(err.Error(), syntheticUnmigratedLANKey) {
		t.Error("startup error disclosed a credential")
	}
	nativeSharedSettingsUnchanged(t, before)
	if _, err := os.Stat(filepath.Join(root, "caller-keys.json")); !os.IsNotExist(err) {
		t.Error("startup rejection created a caller-key store")
	}
}

func TestNativeSharedStartAcceptsPreparedKeysWithoutWrites(t *testing.T) {
	_, root, _ := nativeSharedLegacyKeyFixture(t)
	k := access.Key{ID: "synthetic-prepared", Name: "Prepared", LAN: true, Secret: syntheticUnmigratedLANKey}
	if err := access.Restore([]access.Key{k}); err != nil {
		t.Fatal(err)
	}
	s := settings.Load()
	s.LANKeyID = k.ID
	if err := settings.Save(s); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(settings.Path())
	if err != nil {
		t.Fatal(err)
	}
	keyPath := filepath.Join(root, "caller-keys.json")
	keyBefore, err := os.ReadFile(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	wrap, closeShared, err := nativeSharedStart()
	if err != nil || wrap == nil {
		t.Fatal("prepared synthetic shared configuration was refused")
	}
	closeShared()
	nativeSharedSettingsUnchanged(t, before)
	keyAfter, err := os.ReadFile(keyPath)
	if err != nil || !bytes.Equal(keyBefore, keyAfter) {
		t.Error("shared startup rewrote the prepared caller-key store")
	}
}

func TestNativeSharedStartRejectsUnknownSettingsWithoutRepair(t *testing.T) {
	_, root := nativeSharedFixture(t)
	before := []byte(`{"lanKey":`)
	if err := os.WriteFile(settings.Path(), before, 0600); err != nil {
		t.Fatal(err)
	}
	wrap, closeShared, err := nativeSharedStart()
	if closeShared != nil {
		closeShared()
	}
	if err == nil || wrap != nil {
		t.Fatal("unreadable settings were accepted as an empty configuration")
	}
	nativeSharedSettingsUnchanged(t, before)
	if _, err := os.Stat(filepath.Join(root, "caller-keys.json")); !os.IsNotExist(err) {
		t.Error("unknown settings caused a key store write")
	}
}

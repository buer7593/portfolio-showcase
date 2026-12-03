package cli

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"github.com/yetone/magpie/internal/settings"
)

func TestManagedServerStartupPreservesFrozenProviders(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, "config"))
	t.Setenv("XDG_CACHE_HOME", filepath.Join(home, "cache"))
	t.Setenv("XDG_STATE_HOME", filepath.Join(home, "state"))
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	if err := os.MkdirAll(settings.Dir(), 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(settings.Dir(), "providers.json")
	original := []byte(`{"providers":[{"id":"vendor-1","name":"Vendor #001","chat":"https://vendor.invalid/v1","key":"fixture-one"},{"id":"vendor-2","name":"Vendor #002","chat":"https://vendor.invalid/v1","key":"fixture-two"}]}`)
	if err := os.WriteFile(path, original, 0600); err != nil {
		t.Fatal(err)
	}
	startUp()
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(after, original) {
		t.Fatal("managed startup folded or rewrote the frozen provider snapshot")
	}
	if _, err := os.Stat(filepath.Join(settings.Dir(), "plugins.yml")); !os.IsNotExist(err) {
		t.Fatal("managed startup created a desktop plugin preset")
	}
}

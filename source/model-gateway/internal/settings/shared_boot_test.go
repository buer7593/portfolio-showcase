package settings

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSharedBootDoesNotImportLegacyHostSettings(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	t.Setenv("MAGPIE_PORTABLE", "")
	for _, key := range []string{"XDG_CONFIG_HOME", "XDG_CACHE_HOME"} {
		root := t.TempDir()
		t.Setenv(key, root)
		old := filepath.Join(root, "dial")
		if err := os.MkdirAll(old, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(old, "synthetic-local.json"), []byte("{}\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	Migrate()
	for _, key := range []string{"XDG_CONFIG_HOME", "XDG_CACHE_HOME"} {
		root := os.Getenv(key)
		if _, err := os.Stat(filepath.Join(root, "magpie")); !os.IsNotExist(err) {
			t.Error("shared startup copied legacy host state")
		}
		if b, err := os.ReadFile(filepath.Join(root, "dial", "synthetic-local.json")); err != nil || string(b) != "{}\n" {
			t.Error("legacy source changed")
		}
	}
}

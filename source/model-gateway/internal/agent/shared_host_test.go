package agent

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/yetone/magpie/internal/catalog"
	"github.com/yetone/magpie/internal/provider"
)

func sharedHostFiles(t *testing.T) map[string]string {
	t.Helper()
	home := syncHome(t)
	cat := filepath.Join(home, ".codex", "magpie-models.json")
	files := map[string]string{
		filepath.Join(home, ".pi", "agent", "models.json"): `{"providers":{"mine":{"baseUrl":"http://127.0.0.1:1"},"magpie":{"models":[]}}}`,
		filepath.Join(home, ".codex", "config.toml"):       "model = \"relay/glm-4.6\"\nmodel_provider = \"magpie\"\nmodel_catalog_json = '" + cat + "'\n",
		cat: `{"models":[]}`,
	}
	for path, body := range files {
		writeFile(t, path, body)
	}
	return files
}

func requireSharedHostFiles(t *testing.T, files map[string]string) {
	t.Helper()
	for path, body := range files {
		got, err := os.ReadFile(path)
		if err != nil || string(got) != body {
			t.Fatalf("shared server changed synthetic host file %s (read error %v)", filepath.Base(path), err)
		}
	}
}

func TestSharedHostCatalogDoesNotWriteConnectedCLIs(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	files := sharedHostFiles(t)
	catalog.Changed = SyncCatalog
	t.Cleanup(func() { catalog.Changed = nil })
	if err := provider.SetModelCompacts("relay", map[string]int{"glm-4.6": 8000}); err != nil {
		t.Fatal(err)
	}
	SyncCatalog()
	requireSharedHostFiles(t, files)
}

func TestSharedHostReseatChangesProviderOnly(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	files := sharedHostFiles(t)
	calls := 0
	moves, err := Reseat(func() error { calls++; return provider.Delete("relay") })
	if err != nil || calls != 1 || len(moves) != 0 {
		t.Fatalf("change callback: calls=%d moves=%d err=%v", calls, len(moves), err)
	}
	if p, _ := provider.Find("relay"); p != nil {
		t.Fatal("provider deletion did not reach native storage")
	}
	requireSharedHostFiles(t, files)
	want := errors.New("synthetic change failed")
	_, err = Reseat(func() error { calls++; return want })
	if err != want || calls != 2 {
		t.Fatal("change error lost or callback replayed")
	}
}

func TestSharedHostRenameChangesProviderOnly(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	files := sharedHostFiles(t)
	moved, err := RenameProvider("relay", "renamed")
	if err != nil || len(moved) != 0 {
		t.Fatalf("rename: moved=%d err=%v", len(moved), err)
	}
	if p, _ := provider.Find("renamed"); p == nil {
		t.Fatal("provider rename did not reach native storage")
	}
	requireSharedHostFiles(t, files)
}

func TestSharedHostOptInLeavesNativeLocalCatalogWorking(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "")
	files := sharedHostFiles(t)
	SyncCatalog()
	changed := 0
	for path, body := range files {
		if readFile(path) != body {
			changed++
		}
	}
	if changed == 0 {
		t.Fatal("ordinary local mode lost native catalog synchronization")
	}
}

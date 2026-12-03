package gui

import (
	"context"
	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/settings"
	"github.com/yetone/magpie/internal/sharedstate"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSharedProviderDialogDeclaredOptions(t *testing.T) {
	home := t.TempDir()
	for _, name := range []string{"HOME", "USERPROFILE"} {
		t.Setenv(name, home)
	}
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, "config"))
	t.Setenv("XDG_CACHE_HOME", filepath.Join(home, "cache"))
	t.Setenv("APPDATA", filepath.Join(home, "roaming"))
	t.Setenv("LOCALAPPDATA", filepath.Join(home, "local"))
	before := plugin.Cached()
	if err := os.MkdirAll(settings.Dir(), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(settings.Dir(), "plugins.json"), []byte(`{"plugins":[{"spec":"synthetic-dialog-plugin"}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	plugin.UseCached([]plugin.Provider{{ID: "dialog-test", Spec: "synthetic-dialog-plugin", Options: []plugin.Option{{Key: "free-only", Label: "Free only"}}}})
	defer plugin.UseCached(before)
	s := settings.Load()
	s.PluginOptions = map[string]map[string]bool{"other": {"keep": true}}
	s.LANKey = "synthetic-private-only"
	if err := settings.Save(s); err != nil {
		t.Fatal(err)
	}
	h := nativeSharedProviderDialog(http.NotFoundHandler())
	post := func(path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		r = r.WithContext(context.WithValue(r.Context(), nativeSharedRequestKey{}, true))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	w := post("/api/shared/provider-option", `{"provider":"dialog-test","key":"free-only","on":true}`)
	if w.Code != 200 || strings.Contains(w.Body.String(), "synthetic-private-only") {
		t.Fatalf("unsafe or failed response: %d", w.Code)
	}
	got := settings.Load()
	if !got.PluginOptions["dialog-test"]["free-only"] || !got.PluginOptions["other"]["keep"] || got.LANKey != s.LANKey {
		t.Fatal("unrelated settings changed")
	}
	for _, body := range []string{`{"provider":"dialog-test","key":"undeclared","on":true}`, `{"provider":"other","key":"free-only","on":true}`, `{"provider":"dialog-test","key":"free-only"}`, `{"provider":"dialog-test","key":"free-only","on":true,"extra":1}`} {
		if w := post("/api/shared/provider-option", body); w.Code < 400 {
			t.Fatal("accepted an invalid option")
		}
	}
	for _, path := range []string{"/api/provider/models", "/api/provider/test"} {
		if w := post(path, `{"id":"dialog-test","typed":true,"chat":"https://example.invalid"}`); w.Code != 400 {
			t.Fatal("typed endpoint was accepted")
		}
	}
}

func TestSharedProviderDialogUsesRevisionAdmission(t *testing.T) {
	for _, path := range []string{"/api/shared/provider-option", "/api/provider/models", "/api/provider/test"} {
		if got := nativeSharedAccess(httptest.NewRequest("GET", path, nil)); got != sharedstate.Blocked {
			t.Errorf("GET %s admitted", path)
		}
		want := sharedstate.ActivityWrite
		if path == "/api/shared/provider-option" {
			want = sharedstate.Write
		}
		if got := nativeSharedAccess(httptest.NewRequest("POST", path, nil)); got != want {
			t.Errorf("POST %s: %v", path, got)
		}
	}
}

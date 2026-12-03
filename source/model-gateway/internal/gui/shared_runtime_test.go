package gui

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/usage"
)

func TestNativeSharedReadOnlyDomainsAreRealEmptyStateNotExamples(t *testing.T) {
	h, root := nativeSharedFixture(t)
	for _, name := range []string{"accounts", "quotas", "plugins", "usage"} {
		w := nativeSharedRequest(h, "GET", "/api/shared/"+name, "", "", nil)
		var data map[string]any
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil || data["readOnly"] != true {
			t.Fatalf("native %s response: %d", name, w.Code)
		}
		if name != "usage" && len(data[name].([]any)) != 0 {
			t.Fatalf("synthetic home had unexpected %s", name)
		}
	}
	if plugin.Running() {
		t.Fatal("read-only page started a plugin host")
	}
	if err := os.WriteFile(filepath.Join(root, "plugins.json"), []byte(`{"plugins":[{"spec":"synthetic-no-install","off":true,"options":{"token":"SYNTHETIC_NOT_FOR_UI"}}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	w := nativeSharedRequest(h, "GET", "/api/shared/plugins", "", "", nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "synthetic-no-install") || strings.Contains(w.Body.String(), "SYNTHETIC_NOT_FOR_UI") {
		t.Fatal("plugin view leaked options or did not read native config")
	}
	if plugin.Running() {
		t.Fatal("listing installed config started a plugin")
	}
}

func TestNativeSharedUsageActivityDoesNotInvalidateProviderDraft(t *testing.T) {
	h, root := nativeSharedFixture(t)
	observe, err := nativeSharedActivity(root)
	if err != nil {
		t.Fatal(err)
	}
	before, err := observe(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	again, err := observe(context.Background())
	if err != nil || before != again {
		t.Fatal("unchanged runtime changed its fingerprint")
	}
	config := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	usage.Append(usage.Record{Provider: "synthetic-provider", Model: "synthetic-model", Status: 200, Input: 12, Output: 7})
	after, err := observe(context.Background())
	if err != nil || before == after {
		t.Fatal("native usage append was not observed")
	}
	w := nativeSharedRequest(h, "GET", "/api/shared/usage?period=month", "", "", nil)
	var result struct{ Totals usage.Totals }
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Totals.Calls != 1 || result.Totals.Input != 12 {
		t.Fatal("usage did not read authoritative native record")
	}
	if strings.Contains(w.Body.String(), `"sessions"`) || strings.Contains(w.Body.String(), `"path"`) {
		t.Fatal("shared usage exposed local session/file fields")
	}
	if w.Header().Get("ETag") != config {
		t.Fatal("usage expired a configuration draft")
	}
}

func TestNativeSharedUnknownRuntimeFailsClosedWithoutBlockingConfig(t *testing.T) {
	h, root := nativeSharedFixture(t)
	if err := os.WriteFile(filepath.Join(root, "quotas.json"), []byte(`{"broken`), 0600); err != nil {
		t.Fatal(err)
	}
	if w := nativeSharedRequest(h, "GET", "/api/shared/quotas", "", "", nil); w.Code != 503 {
		t.Fatal("invalid native readings were treated as an empty list")
	}
	if w := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil); w.Code != 200 {
		t.Fatal("runtime failure blocked configuration")
	}
	for _, path := range []string{"/api/usage/quotas?asked=1", "/api/plugins", "/api/usage/requests/content"} {
		if w := nativeSharedRequest(h, "GET", path, "", "", nil); w.Code != 403 {
			t.Fatalf("side-effectful read allowed: %s", path)
		}
	}
}

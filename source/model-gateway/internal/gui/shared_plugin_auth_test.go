package gui

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeSharedPluginAuthAndGitHubStageRemainBounded(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	list := nativeSharedRequest(h, "GET", "/api/shared/plugin-auth", "", "", nil)
	if list.Code != 200 || strings.Contains(list.Body.String(), "SYNTHETIC_PRIVATE") {
		t.Fatalf("plugin authorization directory failed: %d %s", list.Code, list.Body.String())
	}
	if w := nativeSharedRequest(h, "POST", "/api/plugin-signin", list.Header().Get("ETag"), `{}`, nil); w.Code != 400 {
		t.Fatalf("unbounded plugin authorization request accepted: %d", w.Code)
	}
	state := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil)
	if w := nativeSharedRequest(h, "POST", "/api/shared/plugins/stage", state.Header().Get("ETag"), `{"operation":"stage-operation-0001","spec":"@fixture/plugin","confirmed":true}`, nil); w.Code != 400 {
		t.Fatalf("npm source bypassed GitHub staging boundary: %d", w.Code)
	}
	for _, raw := range []string{
		`https://u:p@vendor.invalid/oauth`,
		`javascript:alert(1)`,
		`https://vendor.invalid/oauth#private`,
	} {
		if _, ok := safePluginAuthURL(raw); ok {
			t.Fatalf("unsafe plugin auth URL exposed: %q", raw)
		}
	}
	if _, ok := safePluginAuthURL("https://vendor.invalid/oauth?state=SYNTHETIC&client_id=fixture"); !ok {
		t.Fatal("native OAuth query parameters were discarded from explicit detail view")
	}
}

func TestNativePluginAuthRestartMarksUnfinishedOperationUncertain(t *testing.T) {
	_, root := nativeSharedFixture(t)
	path := filepath.Join(root, "plugin-auth-operations.json")
	raw, err := json.Marshal(sharedPluginAuthStore{Operations: []sharedPluginAuthOperation{{
		Operation: "plugin-auth-restart-01", Provider: "fixture", Method: 0, State: "waiting",
		CreatedAt: "2026-10-20T12:00:00Z", UpdatedAt: "2026-10-20T12:00:00Z",
	}}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, append(raw, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	m, err := newSharedPluginAuthManager(root)
	if err != nil {
		t.Fatal(err)
	}
	rows := m.list()
	if len(rows) != 1 || rows[0].State != "uncertain" || rows[0].Code != "server_restarted" || rows[0].NativeID != "" {
		t.Fatalf("unfinished auth was replayable after restart: %+v", rows)
	}
}

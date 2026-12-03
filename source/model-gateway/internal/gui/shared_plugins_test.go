package gui

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/plugin"
)

func TestNativeSharedPluginsNeverTransmitPrivateSources(t *testing.T) {
	h, root := nativeSharedFixture(t)
	specs := []string{
		"@fixture/plugin@1.2.3", "github:fixture/plugin#main",
		"git+https://user:SYNTHETIC_PRIVATE_PASSWORD@example.invalid/repo?token=SYNTHETIC_PRIVATE_QUERY",
		"/srv/SYNTHETIC_PRIVATE_DIRECTORY/plugin", `C:\SYNTHETIC_PRIVATE_DIRECTORY\plugin`,
		"git+ssh://SYNTHETIC_PRIVATE_USER@example.invalid/SYNTHETIC_PRIVATE_PATH",
		"file:///srv/SYNTHETIC_PRIVATE_FILE", "unknown:SYNTHETIC_PRIVATE_SOURCE",
	}
	entries := []map[string]any{}
	for _, spec := range specs {
		entries = append(entries, map[string]any{"spec": spec, "off": true, "options": map[string]any{"key": "SYNTHETIC_PRIVATE_OPTION"}})
	}
	raw, _ := json.Marshal(map[string]any{"plugins": entries, "config": map[string]any{"secret": "SYNTHETIC_PRIVATE_CONFIG"}})
	path := filepath.Join(root, "plugins.json")
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	w := nativeSharedRequest(h, "GET", "/api/shared/plugins", "", "", nil)
	if w.Code != 200 || strings.Contains(w.Body.String(), "SYNTHETIC_PRIVATE") {
		t.Fatalf("plugin directory transmitted private native source or failed: status=%d", w.Code)
	}
	var result struct {
		Plugins []struct {
			Spec                   string
			Off, OptionsConfigured bool
		}
	}
	if json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Plugins) != len(specs) {
		t.Fatal("native plugin rows lost")
	}
	if result.Plugins[0].Spec != specs[0] || result.Plugins[1].Spec != specs[1] {
		t.Fatal("public package identities lost")
	}
	for _, row := range result.Plugins {
		if !row.Off || !row.OptionsConfigured || row.Spec == "" {
			t.Fatal("native metadata lost")
		}
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(raw, after) || plugin.Running() {
		t.Fatal("read modified native file or started plugins")
	}
}

func TestNativeSharedPluginsRejectInvalidNativeShape(t *testing.T) {
	for _, raw := range []string{
		`null`, `[]`, `{"plugins":"invalid"}`, `{"plugins":[null]}`,
		`{"plugins":[{"spec":"fixture","off":"yes"}]}`,
		`{"plugins":[{"spec":"fixture","options":[]}]}`,
		`{"plugins":[{"spec":"fixture","spec":"replacement"}]}`,
		`{"plugins":[{"spec":"fixture","options":{"x":1,"x":2}}]}`,
		`{"plugins":[{"spec":""}]}`, `{"plugins":[{"spec":"fixture"},{"spec":"fixture"}]}`,
	} {
		t.Run("invalid", func(t *testing.T) {
			h, root := nativeSharedFixture(t)
			path := filepath.Join(root, "plugins.json")
			if err := os.WriteFile(path, []byte(raw), 0600); err != nil {
				t.Fatal(err)
			}
			w := nativeSharedRequest(h, "GET", "/api/shared/plugins", "", "", nil)
			if w.Code != 503 {
				t.Fatalf("invalid configuration represented as usable directory: %d", w.Code)
			}
			after, _ := os.ReadFile(path)
			if !bytes.Equal([]byte(raw), after) || plugin.Running() {
				t.Fatal("read repaired configuration or started host")
			}
		})
	}
}

func TestNativeSharedPluginsUseCurrentFileWithoutBackupRepair(t *testing.T) {
	h, root := nativeSharedFixture(t)
	path := filepath.Join(root, "plugins.json")
	before, _ := os.ReadDir(root)
	w := nativeSharedRequest(h, "GET", "/api/shared/plugins", "", "", nil)
	after, _ := os.ReadDir(root)
	if w.Code != 200 || len(after) != len(before) {
		t.Fatal("absent configuration created files")
	}
	if err := os.WriteFile(path, []byte(`{"plugins":null}`), 0600); err != nil {
		t.Fatal(err)
	}
	w = nativeSharedRequest(h, "GET", "/api/shared/plugins", "", "", nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"plugins":[]`) {
		t.Fatal("native null list not preserved as empty")
	}
	if err := os.WriteFile(path, []byte(`{"plugins":[{"spec":"fixture","options":{"counter":9007199254740993}}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	w = nativeSharedRequest(h, "GET", "/api/shared/plugins", "", "", nil)
	if w.Code != 200 {
		t.Fatal("valid native option number rejected")
	}
}

func TestNativeSharedPluginManagementUsesNativeStoreAndRevision(t *testing.T) {
	h, root := nativeSharedFixture(t)
	path := filepath.Join(root, "plugins.json")
	initial := []byte(`{"plugins":[{"spec":"@fixture/plugin@1.2.3","options":{"counter":9007199254740993}}],"config":{"keep":9007199254740993}}`)
	if err := os.WriteFile(path, initial, 0600); err != nil {
		t.Fatal(err)
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if rev == "" {
		t.Fatal("missing shared revision")
	}
	options := `{"action":"options","spec":"@fixture/plugin@1.2.3","options":{"counter":9007199254740993,"enabled":true}}`
	w := nativeSharedRequest(h, "POST", "/api/shared/plugins/manage", rev, options, nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"saved":true`) {
		t.Fatalf("native options edit failed: %d %s", w.Code, w.Body.String())
	}
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Contains(after, []byte(`9007199254740993`)) || !bytes.Contains(after, []byte(`"enabled": true`)) {
		t.Fatalf("native options or large number was not preserved: %s", after)
	}
	newRev := w.Header().Get("ETag")
	if newRev == "" || newRev == rev {
		t.Fatal("native plugin edit did not advance shared revision")
	}
	off := `{"action":"off","spec":"@fixture/plugin@1.2.3","off":true}`
	if w = nativeSharedRequest(h, "POST", "/api/shared/plugins/manage", newRev, off, nil); w.Code != 200 {
		t.Fatalf("native off edit failed: %d %s", w.Code, w.Body.String())
	}
	if w = nativeSharedRequest(h, "POST", "/api/shared/plugins/manage", rev, off, nil); w.Code != 412 {
		t.Fatalf("stale plugin edit was accepted: %d", w.Code)
	}
	afterOff, _ := os.ReadFile(path)
	if !bytes.Contains(afterOff, []byte(`"off": true`)) {
		t.Fatal("native off state was not saved")
	}
}

func TestNativeSharedPluginManagementRejectsPrivateAndUnsupportedActions(t *testing.T) {
	h, root := nativeSharedFixture(t)
	path := filepath.Join(root, "plugins.json")
	initial := []byte(`{"plugins":[{"spec":"git+https://user:SYNTHETIC_PRIVATE_PASSWORD@example.invalid/repo?token=SYNTHETIC_PRIVATE_QUERY"}]}`)
	if err := os.WriteFile(path, initial, 0600); err != nil {
		t.Fatal(err)
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	private := `{"action":"off","spec":"git+https://user:SYNTHETIC_PRIVATE_PASSWORD@example.invalid/repo?token=SYNTHETIC_PRIVATE_QUERY","off":true}`
	if w := nativeSharedRequest(h, "POST", "/api/shared/plugins/manage", rev, private, nil); w.Code != 422 || strings.Contains(w.Body.String(), "SYNTHETIC_PRIVATE") {
		t.Fatalf("private source was writable or leaked: %d %s", w.Code, w.Body.String())
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(initial, after) {
		t.Fatal("private plugin rejection changed native file")
	}
	unsupported := `{"action":"remove","spec":"@fixture/plugin@1.2.3"}`
	if err := os.WriteFile(path, []byte(`{"plugins":[{"spec":"@fixture/plugin@1.2.3"}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	rev = nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if w := nativeSharedRequest(h, "POST", "/api/shared/plugins/manage", rev, unsupported, nil); w.Code != 501 {
		t.Fatalf("download/removal action was not kept separate: %d", w.Code)
	}
}

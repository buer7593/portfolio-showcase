package gui

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/plugin"
)

func pluginLifecycleDoubles(t *testing.T, run func(context.Context, string) error) {
	t.Helper()
	add, remove, upgrade, migrated := sharedPluginAdd, sharedPluginRemove, sharedPluginUpgrade, sharedPluginMigrated
	sharedPluginAdd, sharedPluginRemove, sharedPluginUpgrade = run, run, run
	sharedPluginMigrated = func(string) bool { return false }
	t.Cleanup(func() {
		sharedPluginAdd, sharedPluginRemove, sharedPluginUpgrade, sharedPluginMigrated = add, remove, upgrade, migrated
	})
}

func TestNativeSharedPluginLifecycleVersionAndPackageOperations(t *testing.T) {
	for _, action := range []string{"add", "remove", "upgrade"} {
		t.Run(action, func(t *testing.T) {
			h, root := nativeSharedFixture(t)
			initial := `{"plugins":[{"spec":"@fixture/plugin@1.2.3","off":true,"options":{"limit":9007199254740993}}]}`
			if action == "add" {
				initial = `{"plugins":[]}`
			}
			path := filepath.Join(root, "plugins.json")
			if err := os.WriteFile(path, []byte(initial), 0600); err != nil {
				t.Fatal(err)
			}
			calls := 0
			pluginLifecycleDoubles(t, func(ctx context.Context, spec string) error {
				calls++
				deadline, ok := ctx.Deadline()
				if !ok || time.Until(deadline) > 5*time.Minute || ctx.Err() != nil || spec != "@fixture/plugin@1.2.3" {
					return errors.New("native package context or identity lost")
				}
				if action == "add" {
					return os.WriteFile(path, []byte(`{"plugins":[{"spec":"@fixture/plugin@1.2.3"}]}`), 0600)
				}
				if action == "remove" {
					return os.WriteFile(path, []byte(`{"plugins":[]}`), 0600)
				}
				return nil
			})
			rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
			operation := "synthetic-operation-" + action
			body := `{"action":"` + action + `","spec":"@fixture/plugin@1.2.3","confirmed":true,"operation":"` + operation + `"}`
			if w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", "", body, nil); w.Code != 428 {
				t.Fatal("missing version was admitted")
			}
			w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", rev, body, nil)
			if w.Code != 202 || !strings.Contains(w.Body.String(), `"accepted":true`) {
				t.Fatalf("package action failed: %d %s", w.Code, w.Body.String())
			}
			waitSharedPluginOperation(t, h, operation, "succeeded")
			if calls != 1 {
				t.Fatal("native package call count changed")
			}
			if w.Header().Get("ETag") == rev {
				t.Fatal("even same-spec upgrade must advance shared version")
			}
			if w = nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", rev, body, nil); w.Code != 412 || calls != 1 {
				t.Fatal("old request was replayed")
			}
			if action == "upgrade" {
				after, _ := os.ReadFile(path)
				if string(after) != initial {
					t.Fatal("upgrade changed options or off state")
				}
			}
			if plugin.Running() {
				t.Fatal("synthetic package test started the real plugin host")
			}
		})
	}
}

func TestNativeSharedPluginLifecycleRejectsUnconfirmedPrivateAliasAndMigration(t *testing.T) {
	h, root := nativeSharedFixture(t)
	path := filepath.Join(root, "plugins.json")
	if err := os.WriteFile(path, []byte(`{"plugins":[{"spec":"@fixture/plugin@1.2.3"}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	calls := 0
	pluginLifecycleDoubles(t, func(context.Context, string) error { calls++; return nil })
	for _, body := range []string{
		`{"action":"remove","spec":"@fixture/plugin@1.2.3"}`,
		`{"action":"add","spec":"@fixture/plugin@2","confirmed":true}`,
		`{"action":"remove","spec":"@fixture/plugin@2","confirmed":true}`,
		`{"action":"add","spec":"github:fixture/new","confirmed":true}`,
		`{"action":"update-all","spec":"@fixture/plugin@1.2.3","confirmed":true}`,
		`{"action":"add","spec":"https://SYNTHETIC_PRIVATE_TOKEN@example.invalid/a","confirmed":true}`,
		`{"action":"remove","spec":"@fixture/plugin@1.2.3","confirmed":true,"confirmed":false}`,
		`{"action":"remove","spec":"@fixture/plugin@1.2.3","confirmed":true,"options":{}}`,
	} {
		body = strings.TrimSuffix(body, "}") + `,"operation":"synthetic-invalid-operation"}`
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", rev, body, nil)
		if w.Code < 400 || strings.Contains(w.Body.String(), "SYNTHETIC_PRIVATE") || calls != 0 {
			t.Fatalf("invalid package action admitted: %d", w.Code)
		}
	}
	sharedPluginMigrated = func(string) bool { return true }
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", rev, `{"action":"remove","spec":"@fixture/plugin@1.2.3","confirmed":true,"operation":"synthetic-migration-operation"}`, nil)
	if w.Code != 409 || calls != 0 {
		t.Fatal("package operation moved migrated accounts")
	}
}

func TestNativeSharedPluginLifecycleFailureIsUncertainAndRedacted(t *testing.T) {
	h, root := nativeSharedFixture(t)
	if err := os.WriteFile(filepath.Join(root, "plugins.json"), []byte(`{"plugins":[]}`), 0600); err != nil {
		t.Fatal(err)
	}
	pluginLifecycleDoubles(t, func(context.Context, string) error { return errors.New("SYNTHETIC_PRIVATE_UPSTREAM_ERROR") })
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", rev, `{"action":"add","spec":"fixture","confirmed":true,"operation":"synthetic-failure-operation"}`, nil)
	if w.Code != 202 {
		t.Fatalf("unsafe native error: %d %s", w.Code, w.Body.String())
	}
	job := waitSharedPluginOperation(t, h, "synthetic-failure-operation", "uncertain")
	if strings.Contains(job.Code, "SYNTHETIC_PRIVATE") {
		t.Fatal("native error leaked")
	}
}

func waitSharedPluginOperation(t *testing.T, h http.Handler, id, want string) sharedPluginOperation {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		w := nativeSharedRequest(h, "GET", "/api/shared/plugins/operations?operation="+id, "", "", nil)
		var reply struct {
			Operation sharedPluginOperation `json:"operation"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &reply) != nil {
			t.Fatalf("operation status unavailable: %d", w.Code)
		}
		if reply.Operation.State == want {
			return reply.Operation
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("operation did not reach %s", want)
	return sharedPluginOperation{}
}

package gui

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestNativeSharedPluginOperationsKeepReadsLiveAndRejectParallelWrites(t *testing.T) {
	h, root := nativeSharedFixture(t)
	if err := os.WriteFile(filepath.Join(root, "plugins.json"), []byte(`{"plugins":[]}`), 0600); err != nil {
		t.Fatal(err)
	}
	entered, release := make(chan struct{}), make(chan struct{})
	var released atomic.Bool
	defer func() {
		if released.CompareAndSwap(false, true) {
			close(release)
		}
	}()
	var calls atomic.Int32
	pluginLifecycleDoubles(t, func(ctx context.Context, spec string) error {
		calls.Add(1)
		close(entered)
		select {
		case <-release:
		case <-ctx.Done():
			return ctx.Err()
		}
		return os.WriteFile(filepath.Join(root, "plugins.json"), []byte(`{"plugins":[{"spec":"fixture"}]}`), 0600)
	})
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	body := `{"action":"add","spec":"fixture","confirmed":true,"operation":"synthetic-blocked-operation"}`
	accepted := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", rev, body, nil)
	if accepted.Code != 202 {
		t.Fatalf("background request not admitted: %d %s", accepted.Code, accepted.Body.String())
	}
	select {
	case <-entered:
	case <-time.After(time.Second):
		t.Fatal("native worker did not start")
	}
	read := make(chan int, 1)
	go func() { read <- nativeSharedRequest(h, "GET", "/api/providers", "", "", nil).Code }()
	select {
	case status := <-read:
		if status != 200 {
			t.Fatal("native read failed during package work")
		}
	case <-time.After(time.Second):
		t.Fatal("package worker held the configuration gate")
	}
	newRev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if w := nativeSharedRequest(h, "POST", "/api/provider/save", newRev, `{"id":"parallel","new":true}`, nil); w.Code != 423 {
		t.Fatalf("parallel configuration write admitted: %d", w.Code)
	}
	newRev = nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", newRev, body, nil); w.Code != 200 || calls.Load() != 1 {
		t.Fatal("same operation executed twice")
	}
	newRev = nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", newRev, strings.Replace(body, "fixture", "other", 1), nil); w.Code != 409 {
		t.Fatal("same operation accepted different input")
	}
	newRev = nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if w := nativeSharedRequest(h, "POST", "/api/shared/plugins/lifecycle", newRev, strings.Replace(body, "synthetic-blocked-operation", "synthetic-parallel-operation", 1), nil); w.Code != 423 {
		t.Fatal("second worker admitted")
	}
	beforeFinish := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	released.Store(true)
	close(release)
	waitSharedPluginOperation(t, h, "synthetic-blocked-operation", "succeeded")
	deadline := time.Now().Add(time.Second)
	for {
		current := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if current != beforeFinish {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("completed package operation was not published")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if calls.Load() != 1 {
		t.Fatal("background operation replayed")
	}
}

func TestNativeSharedPluginOperationRecoveryNeverReplaysOrRewrites(t *testing.T) {
	root := t.TempDir()
	commit := func(context.Context) error { t.Fatal("recovery published a write"); return nil }
	o, err := newSharedPluginOperations(root, commit, func() string { return "synthetic-revision" })
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	o.jobs = []sharedPluginOperation{{ID: "synthetic-recovery-operation", Action: "add", Spec: "fixture", State: "running", CreatedAt: now, UpdatedAt: now}}
	if err := o.saveLocked(); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(root, "plugin-operations.json")
	before, _ := os.ReadFile(path)
	recovered, err := newSharedPluginOperations(root, commit, func() string { return "synthetic-revision" })
	if err != nil {
		t.Fatal(err)
	}
	job, status := recovered.admit(sharedPluginLifecycleInput{Operation: "synthetic-recovery-operation", Action: "add", Spec: "fixture"})
	if status != 200 || job.State != "uncertain" || job.Code != "server_restarted" || recovered.busy() {
		t.Fatal("recovery replayed or hid an unfinished operation")
	}
	after, _ := os.ReadFile(path)
	if string(before) != string(after) {
		t.Fatal("read-only recovery rewrote its journal")
	}
	if _, status := recovered.admit(sharedPluginLifecycleInput{Operation: "synthetic-next-operation", Action: "add", Spec: "other"}); status != 409 {
		t.Fatal("unreviewed uncertainty allowed another package operation")
	}
	if status := recovered.acknowledge(job.ID); status != 200 {
		t.Fatal("explicit recovery acknowledgement failed")
	}
	var raw map[string]any
	_ = json.Unmarshal(before, &raw)
	raw["operations"].([]any)[0].(map[string]any)["code"] = "SYNTHETIC_PRIVATE_ERROR"
	bad, _ := json.Marshal(raw)
	_ = os.WriteFile(path, bad, 0600)
	if _, err := newSharedPluginOperations(root, commit, func() string { return "synthetic-revision" }); err == nil {
		t.Fatal("unrecognized journal error could be transmitted")
	}
}

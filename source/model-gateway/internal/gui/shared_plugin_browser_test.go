package gui

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Opt-in browser host uses the real management routes, assets and shared
// controller. The package boundary is replaced; no package manager is run.
func TestNativeSharedPluginBrowserHost(t *testing.T) {
	work := os.Getenv("MAGPIE_PLUGIN_BROWSER_WORK")
	if work == "" {
		t.Skip("explicit synthetic browser host only")
	}
	if !filepath.IsAbs(work) {
		t.Fatal("absolute browser fixture output required")
	}
	if err := os.Mkdir(work, 0700); err != nil {
		t.Fatal(err)
	}
	h, root := nativeSharedFixture(t)
	if err := os.WriteFile(filepath.Join(root, "plugins.json"), []byte(`{"plugins":[]}`), 0600); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	pluginLifecycleDoubles(t, func(ctx context.Context, spec string) error {
		calls.Add(1)
		tick := time.NewTicker(100 * time.Millisecond)
		defer tick.Stop()
		for {
			if _, err := os.Stat(filepath.Join(work, "release")); err == nil {
				break
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-tick.C:
			}
		}
		if strings.Contains(spec, "uncertain") {
			return errors.New("SYNTHETIC_PRIVATE_PACKAGE_ERROR")
		}
		raw, _ := json.Marshal(map[string]any{"plugins": []map[string]any{{"spec": spec, "off": true}}})
		return os.WriteFile(filepath.Join(root, "plugins.json"), raw, 0600)
	})
	listener, err := net.Listen("tcp", "127.0.0.1:41980")
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = server.Serve(listener) }()
	defer server.Close()
	ready, _ := json.Marshal(map[string]any{"url": "http://127.0.0.1:41980/native-admin/", "synthetic": true, "realPackageDownloads": 0})
	if err := os.WriteFile(filepath.Join(work, "ready.json"), ready, 0600); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(15 * time.Minute)
	for {
		if _, err := os.Stat(filepath.Join(work, "stop")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("synthetic browser host expired")
		}
		time.Sleep(250 * time.Millisecond)
	}
	result, _ := json.Marshal(map[string]any{"syntheticPackageCalls": calls.Load(), "realPackageDownloads": 0, "realPluginHostStarted": false})
	if err := os.WriteFile(filepath.Join(work, "result.json"), result, 0600); err != nil {
		t.Fatal(err)
	}
}

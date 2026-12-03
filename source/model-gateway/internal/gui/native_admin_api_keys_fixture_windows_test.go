//go:build windows

package gui

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/settings"
)

// TestNativeAdminAPIKeysBrowserFixture serves the real management page and
// real caller-key routes over loopback for an isolated Playwright acceptance
// run. The data root is a temporary directory, never the user's Magpie data.
// This test runs only when the browser harness asks for it explicitly.
func TestNativeAdminAPIKeysBrowserFixture(t *testing.T) {
	if os.Getenv("MAGPIE_API_KEYS_FIXTURE") != "1" {
		t.Skip("browser fixture is opt-in")
	}
	sandboxHome(t)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	if err := os.MkdirAll(settings.Dir(), 0700); err != nil {
		t.Fatal(err)
	}
	settingsJSON := `{"noAccountDiscovery":true,"noAutoUpdate":true,"noAutoDownload":true,"noStats":true,"noUsageStats":true,"currency":"usd","quotaReads":"asked"}`
	if err := os.WriteFile(settings.Path(), []byte(settingsJSON), 0600); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	providerRoutes(mux, webHost{})
	callerKeyRoutes(mux)
	wrap, closeShared, err := newNativeShared(settings.Dir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeShared)

	random := make([]byte, 24)
	if _, err := rand.Read(random); err != nil {
		t.Fatal(err)
	}
	managementKey := hex.EncodeToString(random)
	handler := nativeSharedBrowserHandler("0", managementKey, time.Hour, wrap(held(mux)))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() { _ = server.Close() })

	manifest := struct {
		URL           string `json:"url"`
		ManagementKey string `json:"managementKey"`
		DataRoot      string `json:"dataRoot"`
	}{
		URL:           "http://" + listener.Addr().String(),
		ManagementKey: managementKey,
		DataRoot:      filepath.Clean(settings.Dir()),
	}
	raw, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	path := os.Getenv("MAGPIE_API_KEYS_FIXTURE_MANIFEST")
	if path == "" {
		fmt.Println(string(raw))
	} else if err := os.WriteFile(path, append(raw, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	// Hold the process until the harness kills this test binary.
	<-make(chan struct{})
}

package gui

import (
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/provider"
)

func TestNativeSharedStoredProviderIconUsesNativeImageBoundary(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	icon, err := provider.StoreIcon([]byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M0 0h16v16H0z"/></svg>`))
	if err != nil {
		t.Fatal(err)
	}
	w := nativeSharedRequest(h, "GET", "/api/icons/"+strings.TrimPrefix(icon, "file:"), "", "", nil)
	if w.Code != 200 || !strings.Contains(w.Header().Get("Content-Security-Policy"), "default-src 'none'") {
		t.Fatalf("stored icon not safely served: %d", w.Code)
	}
	for _, path := range []string{"/api/icons/providers.json", "/api/icons/../providers.json", "/api/icons/not-an-icon.svg"} {
		w := nativeSharedRequest(h, "GET", path, "", "", nil)
		if w.Code != 400 && w.Code != 403 {
			t.Fatalf("non-icon path admitted: %s %d", path, w.Code)
		}
	}
}

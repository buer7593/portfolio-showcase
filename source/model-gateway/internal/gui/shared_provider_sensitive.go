package gui

import (
	"errors"
	"io"
	"net/http"

	"github.com/yetone/magpie/internal/provider"
)

func nativeSharedProviderSensitiveHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/shared/provider-settings" {
			next.ServeHTTP(w, r)
			return
		}
		if !nativeSharedEnabled() || !isNativeSharedRequest(r) {
			http.Error(w, "shared provider settings unavailable", 403)
			return
		}
		if r.URL.RawQuery != "" || r.URL.ForceQuery {
			http.Error(w, "invalid provider settings request", 400)
			return
		}
		if r.Method == http.MethodGet {
			rows, err := provider.SharedProviderSensitiveDirectory()
			if err != nil {
				http.Error(w, "provider settings unavailable", 503)
				return
			}
			writeJSON(w, map[string]any{"providers": rows, "readOnly": true})
			return
		}
		if r.Method != http.MethodPost {
			http.Error(w, "invalid provider settings method", 405)
			return
		}
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 128<<10))
		if err != nil {
			http.Error(w, "invalid provider settings request", 400)
			return
		}
		row, field, mode, err := provider.ChangeSharedProviderSensitive(raw)
		if err != nil {
			status := 503
			if errors.Is(err, provider.ErrSharedSensitiveInput) {
				status = 400
			} else if errors.Is(err, provider.ErrSharedSensitiveChanged) {
				status = 409
			}
			http.Error(w, http.StatusText(status), status)
			return
		}
		writeJSON(w, map[string]any{"provider": row, "field": field, "mode": mode, "applied": true})
	})
}

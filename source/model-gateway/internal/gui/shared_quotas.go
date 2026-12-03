package gui

import (
	"errors"
	"net/http"

	"github.com/yetone/magpie/internal/provider"
)

func nativeSharedQuotaHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/shared/quotas/refresh" {
			next.ServeHTTP(w, r)
			return
		}
		if !isNativeSharedRequest(r) || !nativeSharedEnabled() {
			http.Error(w, "shared quota refresh unavailable", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodPost || r.URL.RawQuery != "" {
			http.Error(w, "invalid quota refresh request", http.StatusBadRequest)
			return
		}
		account, _, ok := nativeSharedAccountDecode(w, r, "quota-refresh")
		if !ok {
			return
		}
		quota, err := provider.RefreshSharedQuota(r.Context(), account)
		if err != nil {
			code := http.StatusServiceUnavailable
			switch {
			case errors.Is(err, provider.ErrSharedAccountInput):
				code = http.StatusBadRequest
			case errors.Is(err, provider.ErrSharedAccountChanged), errors.Is(err, provider.ErrSharedQuotaBusy):
				code = http.StatusConflict
			case errors.Is(err, provider.ErrSharedQuotaRead):
				code = http.StatusBadGateway
			}
			http.Error(w, http.StatusText(code), code)
			return
		}
		writeJSON(w, map[string]any{"refreshed": true, "persisted": true, "account": account, "quota": quota,
			"source": "native-explicit-read"})
	})
}

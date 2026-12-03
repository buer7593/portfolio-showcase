package gui

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/yetone/magpie/internal/provider"
)

func nativeSharedAccountAction(path string) string {
	if !strings.HasPrefix(path, "/api/shared/accounts/") {
		return ""
	}
	action := strings.TrimPrefix(path, "/api/shared/accounts/")
	switch action {
	case "on", "off", "forget", "arrange":
		return action
	}
	return ""
}

// Exactly one action-specific field, no duplicate JSON keys or trailing values.
func nativeSharedAccountDecode(w http.ResponseWriter, r *http.Request, action string) (string, []string, bool) {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10))
	field := "account"
	if action == "arrange" {
		field = "order"
	}
	var account string
	var order []string
	valid := func() bool {
		if token, err := d.Token(); err != nil || token != json.Delim('{') || !d.More() {
			return false
		}
		if token, err := d.Token(); err != nil || token != field {
			return false
		}
		if field == "order" {
			if d.Decode(&order) != nil || len(order) == 0 {
				return false
			}
		} else if d.Decode(&account) != nil || account == "" {
			return false
		}
		if d.More() {
			return false
		}
		if token, err := d.Token(); err != nil || token != json.Delim('}') {
			return false
		}
		var tail any
		return d.Decode(&tail) == io.EOF
	}()
	if !valid {
		http.Error(w, "invalid account request", http.StatusBadRequest)
	}
	return account, order, valid
}

func nativeSharedAccountHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		action := nativeSharedAccountAction(r.URL.Path)
		if action == "" {
			next.ServeHTTP(w, r)
			return
		}
		if !isNativeSharedRequest(r) || !nativeSharedEnabled() {
			http.Error(w, "shared account management unavailable", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodPost || r.URL.RawQuery != "" {
			http.Error(w, "invalid account request", http.StatusBadRequest)
			return
		}
		account, order, ok := nativeSharedAccountDecode(w, r, action)
		if !ok {
			return
		}
		if err := provider.ChangeSharedAccount(action, account, order); err != nil {
			code := http.StatusServiceUnavailable
			if errors.Is(err, provider.ErrSharedAccountInput) {
				code = http.StatusBadRequest
			} else if errors.Is(err, provider.ErrSharedAccountChanged) {
				code = http.StatusConflict
			}
			http.Error(w, http.StatusText(code), code)
			return
		}
		writeJSON(w, map[string]any{"applied": true, "action": action, "account": account, "order": order})
	})
}

package gui

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/yetone/magpie/internal/provider"
)

func nativeSharedPolicyDecode(w http.ResponseWriter, r *http.Request) (string, string, json.RawMessage, bool) {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10))
	var account, field string
	var value json.RawMessage
	valid := func() bool {
		if token, err := d.Token(); err != nil || token != json.Delim('{') {
			return false
		}
		seen := map[string]bool{}
		for d.More() {
			token, err := d.Token()
			key, ok := token.(string)
			if err != nil || !ok || seen[key] {
				return false
			}
			seen[key] = true
			switch key {
			case "account":
				if d.Decode(&account) != nil || account == "" {
					return false
				}
			case "field":
				if d.Decode(&field) != nil || field == "" {
					return false
				}
			case "value":
				if d.Decode(&value) != nil {
					return false
				}
			default:
				return false
			}
		}
		if token, err := d.Token(); err != nil || token != json.Delim('}') || len(seen) != 3 {
			return false
		}
		var tail any
		return d.Decode(&tail) == io.EOF
	}()
	if !valid {
		http.Error(w, "invalid account policy request", http.StatusBadRequest)
	}
	return account, field, value, valid
}

func nativeSharedAccountPolicyHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		read := r.URL.Path == "/api/shared/account-policies"
		if !read && r.URL.Path != "/api/shared/accounts/policy" {
			next.ServeHTTP(w, r)
			return
		}
		if !isNativeSharedRequest(r) || !nativeSharedEnabled() {
			http.Error(w, "shared account policies unavailable", http.StatusForbidden)
			return
		}
		if r.URL.RawQuery != "" || r.URL.ForceQuery || read && r.Method != http.MethodGet || !read && r.Method != http.MethodPost {
			http.Error(w, "invalid account policy request", http.StatusBadRequest)
			return
		}
		if read {
			policies, err := provider.SharedAccountPolicies()
			if err != nil {
				http.Error(w, "native account policies unavailable", http.StatusServiceUnavailable)
				return
			}
			writeJSON(w, map[string]any{"policies": policies, "readOnly": true})
			return
		}
		account, field, value, ok := nativeSharedPolicyDecode(w, r)
		if !ok {
			return
		}
		policy, err := provider.ChangeSharedAccountPolicy(account, field, value)
		if err != nil {
			code := http.StatusServiceUnavailable
			if errors.Is(err, provider.ErrSharedAccountInput) {
				code = http.StatusBadRequest
			} else if errors.Is(err, provider.ErrSharedAccountChanged) {
				code = http.StatusConflict
			}
			http.Error(w, http.StatusText(code), code)
			return
		}
		writeJSON(w, map[string]any{"applied": true, "field": field, "policy": policy})
	})
}

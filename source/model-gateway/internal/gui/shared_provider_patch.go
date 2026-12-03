package gui

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/yetone/magpie/internal/provider"
)

// Existing native provider saves treat omitted fields as zero values for some
// fields that the native editor normally sends back. The shared page only
// edits a display name, so fill omissions from the authoritative provider
// before the native handler sees the request. Explicit JSON fields win.
func nativeSharedProviderPatch(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isNativeSharedRequest(r) || r.Method != http.MethodPost || r.URL.Path != "/api/provider/save" {
			next.ServeHTTP(w, r)
			return
		}

		body, err := io.ReadAll(r.Body)
		if err != nil {
			next.ServeHTTP(w, r)
			return
		}
		restore := func(raw []byte) {
			r.Body = io.NopCloser(bytes.NewReader(raw))
			r.ContentLength = int64(len(raw))
		}
		defer func() {
			if r.Body == nil {
				restore(body)
			}
		}()

		var submitted map[string]json.RawMessage
		if err := json.Unmarshal(body, &submitted); err != nil || submitted == nil {
			restore(body)
			next.ServeHTTP(w, r)
			return
		}
		var isNew bool
		if raw, ok := submitted["new"]; ok && json.Unmarshal(raw, &isNew) == nil && isNew {
			restore(body)
			next.ServeHTTP(w, r)
			return
		}
		id := sharedProviderRequestID(submitted, "from")
		if id == "" {
			id = sharedProviderRequestID(submitted, "id")
		}
		if id == "" {
			restore(body)
			next.ServeHTTP(w, r)
			return
		}
		current, err := provider.Find(id)
		if err != nil || current == nil {
			restore(body)
			next.ServeHTTP(w, r)
			return
		}
		encoded, err := json.Marshal(current)
		if err != nil {
			restore(body)
			next.ServeHTTP(w, r)
			return
		}
		var native map[string]json.RawMessage
		if err := json.Unmarshal(encoded, &native); err != nil {
			restore(body)
			next.ServeHTTP(w, r)
			return
		}
		protected := append([]string(nil), nativeSharedSensitiveFields...)
		for _, key := range []string{"chat", "responses", "anthropic", "gemini", "decide", "balanceURL", "modelsURL", "catalog", "website", "keysUrl"} {
			var value string
			if json.Unmarshal(native[key], &value) == nil && !nativeSharedSafeProviderURL(value) {
				protected = append(protected, key)
			}
		}
		for _, key := range protected {
			if value, sent := submitted[key]; sent {
				if !nativeSharedEmptyProtected(key, value) && !bytes.Equal(value, native[key]) {
					http.Error(w, "protected provider fields require the dedicated editor", http.StatusForbidden)
					return
				}
				delete(submitted, key)
			}
		}
		for key, value := range native {
			if _, present := submitted[key]; !present {
				submitted[key] = value
			}
		}
		patched, err := json.Marshal(submitted)
		if err != nil {
			restore(body)
			next.ServeHTTP(w, r)
			return
		}
		restore(patched)
		next.ServeHTTP(w, r)
	})
}

func sharedProviderRequestID(body map[string]json.RawMessage, field string) string {
	var value string
	if raw, ok := body[field]; !ok || json.Unmarshal(raw, &value) != nil {
		return ""
	}
	return strings.TrimSpace(value)
}

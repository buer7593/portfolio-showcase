package gui

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/yetone/magpie/internal/provider"
)

var nativeSignInID = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,80}$`)

func nativeSharedSignInRoute(path string) (operation, action string, ok bool) {
	if path == "/api/shared/signins" {
		return "", "list", true
	}
	parts := strings.Split(strings.TrimPrefix(path, "/api/shared/signins/"), "/")
	if !strings.HasPrefix(path, "/api/shared/signins/") || len(parts) > 2 || !nativeSignInID.MatchString(parts[0]) {
		return "", "", false
	}
	if len(parts) == 1 {
		return parts[0], "status", true
	}
	if parts[1] == "cancel" || parts[1] == "callback" {
		return parts[0], parts[1], true
	}
	return "", "", false
}

// URL, native errors and proxy values never enter the directory or SSE. Only
// an explicit detail read reveals a still-live vendor authorization link.
func nativeSharedSignInView(row provider.SharedSignInState, detail bool) map[string]any {
	st := row.Native
	view := map[string]any{"operation": row.Operation, "account": row.Account, "agent": st.Agent,
		"state": st.State, "finishing": row.Finishing, "callbackRejected": row.CallbackRejected,
		"renewal": row.Account != "", "user": st.User, "plan": st.Plan}
	if st.Error != "" {
		view["error"] = "native_signin_failed"
	}
	if detail && st.State == "waiting" && !row.Finishing {
		u, err := url.Parse(st.URL)
		if st.Agent == "codex" && err == nil && u.Scheme == "https" && u.Host == "auth.openai.com" && u.User == nil && u.Path == "/oauth/authorize" && u.Fragment == "" {
			view["url"], view["pasteCallback"] = u.String(), true
		}
		if st.Agent == "copilot" && err == nil && u.Scheme == "https" && u.Host == "github.com" && u.User == nil && u.Path == "/login/device" && u.RawQuery == "" && u.Fragment == "" && st.Code != "" {
			view["deviceURL"], view["deviceCode"] = u.String(), st.Code
		}
	}
	return view
}

func nativeSharedSignInDecode(w http.ResponseWriter, r *http.Request, out any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 20<<10))
	d.DisallowUnknownFields()
	if err := d.Decode(out); err != nil {
		http.Error(w, "invalid sign-in request", http.StatusBadRequest)
		return false
	}
	var tail any
	if d.Decode(&tail) != io.EOF {
		http.Error(w, "invalid sign-in request", http.StatusBadRequest)
		return false
	}
	return true
}

func nativeSharedSignInError(w http.ResponseWriter, err error) {
	code := http.StatusBadRequest
	switch {
	case errors.Is(err, provider.ErrSharedSignInBusy):
		code = http.StatusConflict
	case errors.Is(err, provider.ErrSharedSignInMissing):
		code = http.StatusNotFound
	case errors.Is(err, provider.ErrSharedSignInUnavailable):
		code = http.StatusServiceUnavailable
	}
	// Do not serialize native/vendor errors, which may include callback secrets.
	http.Error(w, http.StatusText(code), code)
}

func nativeSharedSignInHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		operation, action, ok := nativeSharedSignInRoute(r.URL.Path)
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		if r.URL.RawQuery != "" {
			http.Error(w, "sign-in query forbidden", http.StatusBadRequest)
			return
		}
		if r.Method == http.MethodGet && action == "list" {
			rows := []map[string]any{}
			for _, row := range provider.SharedSignIns() {
				rows = append(rows, nativeSharedSignInView(row, false))
			}
			accounts, err := provider.SharedSignInAccounts()
			// Both clients implement these native flows. A disabled discovery
			// setting or unreadable account store keeps the method visible but
			// unavailable; pending operations remain readable and cancelable.
			methods := []map[string]any{
				{"agent": "codex", "name": "ChatGPT / Codex", "available": provider.SharedSignInAgentAvailable("codex") && err == nil, "mode": "remote-paste-callback"},
				{"agent": "copilot", "name": "GitHub Copilot", "available": provider.SharedSignInAgentAvailable("copilot") && err == nil, "mode": "github-device-code"},
			}
			// A broken login store is unknown, not empty. Keep the operation
			// directory readable so an existing flow can still be canceled.
			if err != nil {
				accounts = nil
			}
			writeJSON(w, map[string]any{"signins": rows, "renewableAccounts": accounts, "methods": methods, "processLocal": true})
			return
		}
		var row provider.SharedSignInState
		var err error
		switch {
		case r.Method == http.MethodGet && action == "status":
			row, err = provider.SharedSignInStatus(operation)
		case r.Method == http.MethodPost && action == "list":
			var in struct {
				Operation string `json:"operation"`
				Agent     string `json:"agent"`
				Account   string `json:"account"`
			}
			if !nativeSharedSignInDecode(w, r, &in) {
				return
			}
			if in.Agent != "codex" && in.Agent != "copilot" {
				nativeSharedSignInError(w, provider.ErrSharedSignInInput)
				return
			}
			row, err = provider.StartSharedSignIn(in.Operation, in.Agent, in.Account)
		case r.Method == http.MethodPost && action == "cancel":
			var in struct{}
			if !nativeSharedSignInDecode(w, r, &in) {
				return
			}
			row, err = provider.CancelSharedSignIn(operation)
		case r.Method == http.MethodPost && action == "callback":
			current, currentErr := provider.SharedSignInStatus(operation)
			if currentErr != nil || current.Native.Agent != "codex" {
				nativeSharedSignInError(w, provider.ErrSharedSignInInput)
				return
			}
			var in struct {
				URL string `json:"url"`
			}
			if !nativeSharedSignInDecode(w, r, &in) {
				return
			}
			row, err = provider.SubmitSharedSignInCallback(operation, in.URL)
		default:
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if err != nil {
			nativeSharedSignInError(w, err)
			return
		}
		writeJSON(w, nativeSharedSignInView(row, true))
	})
}

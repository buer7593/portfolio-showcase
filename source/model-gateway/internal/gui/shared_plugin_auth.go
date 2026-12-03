package gui

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/steady"
)

var sharedPluginAuthID = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)
var sharedPluginProviderID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$`)

var (
	sharedPluginAuthAPIKey = provider.PluginAPIKey
	sharedPluginAuthStart  = provider.StartPluginSignInWith
)

type sharedPluginAuthOperation struct {
	Operation    string `json:"operation"`
	Provider     string `json:"provider"`
	Method       int    `json:"method"`
	State        string `json:"state"`
	Code         string `json:"code,omitempty"`
	Acknowledged bool   `json:"acknowledged,omitempty"`
	NativeID     string `json:"nativeID,omitempty"`
	CreatedAt    string `json:"createdAt"`
	UpdatedAt    string `json:"updatedAt"`
}

type sharedPluginAuthStore struct {
	Operations []sharedPluginAuthOperation `json:"operations"`
}

type sharedPluginAuthManager struct {
	mu   sync.Mutex
	path string
	data sharedPluginAuthStore
}

func newSharedPluginAuthManager(root string) (*sharedPluginAuthManager, error) {
	m := &sharedPluginAuthManager{path: filepath.Join(root, "plugin-auth-operations.json"), data: sharedPluginAuthStore{Operations: []sharedPluginAuthOperation{}}}
	raw, err := os.ReadFile(m.path)
	if os.IsNotExist(err) {
		return m, nil
	}
	if err != nil || len(raw) > 2<<20 || json.Unmarshal(raw, &m.data) != nil || len(m.data.Operations) > 256 {
		return nil, errors.New("plugin authorization journal unavailable")
	}
	changed := false
	seen := map[string]bool{}
	for i := range m.data.Operations {
		op := &m.data.Operations[i]
		if !sharedPluginAuthID.MatchString(op.Operation) || !sharedPluginProviderID.MatchString(op.Provider) || op.Method < 0 || op.Method > 10000 || seen[op.Operation] {
			return nil, errors.New("plugin authorization journal unavailable")
		}
		seen[op.Operation] = true
		if op.State == "waiting" || op.State == "installing" || op.State == "running" {
			op.State, op.Code, op.NativeID, op.UpdatedAt = "uncertain", "server_restarted", "", time.Now().UTC().Format(time.RFC3339Nano)
			changed = true
		}
	}
	if changed && m.saveLocked() != nil {
		return nil, errors.New("plugin authorization journal unavailable")
	}
	return m, nil
}

func (m *sharedPluginAuthManager) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(m.path), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(m.data, "", "  ")
	if err != nil {
		return err
	}
	return steady.WriteFile(m.path, append(raw, '\n'), 0o600)
}

func (m *sharedPluginAuthManager) list() []sharedPluginAuthOperation {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]sharedPluginAuthOperation{}, m.data.Operations...)
}

func (m *sharedPluginAuthManager) findLocked(id string) *sharedPluginAuthOperation {
	for i := range m.data.Operations {
		if m.data.Operations[i].Operation == id {
			return &m.data.Operations[i]
		}
	}
	return nil
}

func sharedPluginProvider(id string) (plugin.Provider, bool) {
	if !sharedPluginProviderID.MatchString(id) {
		return plugin.Provider{}, false
	}
	for _, pp := range plugin.Cached() {
		if pp.ID == id {
			return pp, true
		}
	}
	return plugin.Provider{}, false
}

func sharedPluginMethod(pp plugin.Provider, method int) (plugin.Method, bool) {
	for i, candidate := range pp.Methods {
		index := i
		if index == method {
			return candidate, true
		}
	}
	return plugin.Method{}, false
}

type sharedPluginAuthInput struct {
	Operation string            `json:"operation"`
	Provider  string            `json:"provider"`
	Method    int               `json:"method"`
	Inputs    map[string]string `json:"inputs,omitempty"`
	Key       string            `json:"key,omitempty"`
	User      string            `json:"user,omitempty"`
	Proxy     *string           `json:"proxy,omitempty"`
	Confirmed bool              `json:"confirmed"`
}

func decodeSharedPluginAuth(w http.ResponseWriter, r *http.Request, out any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(out); err != nil {
		writeSharedPluginError(w, http.StatusBadRequest, "invalid plugin authorization request")
		return false
	}
	var tail any
	if decoder.Decode(&tail) != io.EOF {
		writeSharedPluginError(w, http.StatusBadRequest, "invalid plugin authorization request")
		return false
	}
	return true
}

func sharedPluginAuthView(m *sharedPluginAuthOperation, detail bool) map[string]any {
	view := map[string]any{"operation": m.Operation, "provider": m.Provider, "method": m.Method, "state": m.State,
		"acknowledged": m.Acknowledged, "createdAt": m.CreatedAt, "updatedAt": m.UpdatedAt}
	if m.Code != "" {
		view["code"] = m.Code
	}
	if detail && m.NativeID != "" {
		if st, ok := provider.SignInStatus(m.NativeID); ok {
			if u, valid := safePluginAuthURL(st.URL); valid {
				view["url"] = u
			}
			if st.Code != "" {
				view["deviceCode"] = st.Code
			}
			if st.Instructions != "" {
				view["instructions"] = st.Instructions
			}
			view["nativeState"] = st.State
			view["pasteCallback"] = st.PasteCallback
			view["pasteCode"] = st.PasteCode
		}
	}
	return view
}

func safePluginAuthURL(raw string) (string, bool) {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 8192 || strings.ContainsAny(raw, "\r\n\x00") || u.User != nil || u.Fragment != "" || u.Path == "" {
		return "", false
	}
	if u.Scheme == "https" && u.Host != "" {
		return u.String(), true
	}
	if u.Scheme == "http" && u.RawQuery == "" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost" || u.Hostname() == "::1") {
		return u.String(), true
	}
	return "", false
}

func (m *sharedPluginAuthManager) updateNativeLocked(op *sharedPluginAuthOperation) {
	if op.NativeID == "" || op.State == "uncertain" || op.State == "canceled" || op.State == "failed" {
		return
	}
	st, ok := provider.SignInStatus(op.NativeID)
	if !ok {
		op.State, op.Code, op.NativeID = "uncertain", "native_status_unavailable", ""
	} else {
		switch st.State {
		case "done":
			op.State, op.Code = "succeeded", ""
		case "failed":
			op.State, op.Code = "failed", "native_auth_failed"
		case "canceled":
			op.State, op.Code = "canceled", ""
		default:
			op.State = st.State
		}
	}
	op.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
}

func (m *sharedPluginAuthManager) status(id string, detail bool) (map[string]any, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	op := m.findLocked(id)
	if op == nil {
		return nil, os.ErrNotExist
	}
	before := op.State + op.Code + op.NativeID
	m.updateNativeLocked(op)
	if before != op.State+op.Code+op.NativeID {
		if err := m.saveLocked(); err != nil {
			return nil, err
		}
	}
	return sharedPluginAuthView(op, detail), nil
}

func (m *sharedPluginAuthManager) start(ctx context.Context, in sharedPluginAuthInput) (map[string]any, int, error) {
	if !in.Confirmed || !sharedPluginAuthID.MatchString(in.Operation) || in.Proxy != nil || in.Method < 0 || in.Method > 10000 || len(in.Provider) > 80 {
		return nil, http.StatusBadRequest, errors.New("explicit plugin authorization confirmation required")
	}
	pp, ok := sharedPluginProvider(in.Provider)
	if !ok {
		return nil, http.StatusNotFound, errors.New("plugin provider is not available")
	}
	method, ok := sharedPluginMethod(pp, in.Method)
	if !ok {
		return nil, http.StatusUnprocessableEntity, errors.New("plugin authorization method is not available")
	}
	if len(in.Inputs) > 32 || len(in.Key) > 8192 || len(in.User) > 256 {
		return nil, http.StatusRequestEntityTooLarge, errors.New("plugin authorization input is too large")
	}
	if method.Type == "api" && !method.Keyless && strings.TrimSpace(in.Key) == "" {
		return nil, http.StatusBadRequest, errors.New("plugin authorization key is required")
	}
	m.mu.Lock()
	if existing := m.findLocked(in.Operation); existing != nil {
		if existing.Provider != in.Provider || existing.Method != in.Method {
			m.mu.Unlock()
			return nil, http.StatusConflict, errors.New("plugin authorization operation identity changed")
		}
		view := sharedPluginAuthView(existing, true)
		m.mu.Unlock()
		return view, http.StatusOK, nil
	}
	for _, existing := range m.data.Operations {
		if existing.Provider == in.Provider && (existing.State == "waiting" || existing.State == "installing" || existing.State == "running") {
			m.mu.Unlock()
			return nil, http.StatusConflict, errors.New("plugin authorization for this provider is already active")
		}
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	initial := sharedPluginAuthOperation{Operation: in.Operation, Provider: in.Provider, Method: in.Method, State: "running", CreatedAt: now, UpdatedAt: now}
	m.data.Operations = append(m.data.Operations, initial)
	if err := m.saveLocked(); err != nil {
		m.data.Operations = m.data.Operations[:len(m.data.Operations)-1]
		m.mu.Unlock()
		return nil, http.StatusServiceUnavailable, errors.New("plugin authorization journal unavailable")
	}
	m.mu.Unlock()

	var native provider.SignInState
	var err error
	if method.Type == "api" {
		callCtx, cancel := context.WithTimeout(ctx, time.Minute)
		_, err = sharedPluginAuthAPIKey(callCtx, in.Provider, in.Method, in.Inputs, in.Key)
		cancel()
		native.State = "done"
	} else {
		native, err = sharedPluginAuthStart(in.Provider, in.Method, in.Inputs, provider.SignInOptions{User: in.User})
	}
	m.mu.Lock()
	op := m.findLocked(in.Operation)
	if op == nil {
		m.mu.Unlock()
		return nil, http.StatusServiceUnavailable, errors.New("plugin authorization operation disappeared")
	}
	if err != nil {
		op.State, op.Code = "uncertain", "native_result_unknown"
	} else if method.Type == "api" {
		op.State, op.Code = "succeeded", ""
	} else {
		op.State, op.NativeID = native.State, native.ID
		if op.State == "" {
			op.State = "waiting"
		}
	}
	op.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	saveErr := m.saveLocked()
	view := sharedPluginAuthView(op, true)
	m.mu.Unlock()
	if saveErr != nil {
		return nil, http.StatusServiceUnavailable, errors.New("plugin authorization journal unavailable")
	}
	if err != nil {
		return view, http.StatusAccepted, nil
	}
	return view, http.StatusAccepted, nil
}

func (m *sharedPluginAuthManager) cancel(id string) (map[string]any, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	op := m.findLocked(id)
	if op == nil {
		return nil, os.ErrNotExist
	}
	if op.NativeID != "" && (op.State == "waiting" || op.State == "installing" || op.State == "running") {
		provider.CancelSignIn(op.NativeID)
	}
	if op.State == "waiting" || op.State == "installing" || op.State == "running" {
		op.State, op.Code, op.NativeID = "canceled", "", ""
		op.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		if err := m.saveLocked(); err != nil {
			return nil, err
		}
	}
	return sharedPluginAuthView(op, false), nil
}

func (m *sharedPluginAuthManager) callback(id, raw string) (map[string]any, error) {
	if len(raw) == 0 || len(raw) > 8192 || strings.ContainsAny(raw, "\r\n") {
		return nil, errors.New("invalid plugin authorization callback")
	}
	m.mu.Lock()
	op := m.findLocked(id)
	if op == nil || op.NativeID == "" || op.State != "waiting" {
		m.mu.Unlock()
		return nil, errors.New("plugin authorization is not waiting for a callback")
	}
	nativeID := op.NativeID
	m.mu.Unlock()
	if err := provider.SubmitSignInCallback(nativeID, raw); err != nil {
		m.mu.Lock()
		op = m.findLocked(id)
		if op != nil {
			op.State, op.Code, op.NativeID = "uncertain", "native_result_unknown", ""
			op.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
			_ = m.saveLocked()
		}
		m.mu.Unlock()
		return nil, errors.New("plugin authorization result is uncertain")
	}
	view, err := m.status(id, true)
	return view, err
}

func (m *sharedPluginAuthManager) acknowledge(id string) (map[string]any, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	op := m.findLocked(id)
	if op == nil {
		return nil, os.ErrNotExist
	}
	if op.State == "uncertain" && !op.Acknowledged {
		op.Acknowledged = true
		op.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		if err := m.saveLocked(); err != nil {
			return nil, err
		}
	}
	return sharedPluginAuthView(op, false), nil
}

func nativeSharedPluginAuthHandler(m *sharedPluginAuthManager, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawQuery != "" {
			if strings.HasPrefix(r.URL.Path, "/api/plugin-signin") || strings.HasPrefix(r.URL.Path, "/api/shared/plugin-auth") {
				writeSharedPluginError(w, http.StatusBadRequest, "plugin authorization query forbidden")
				return
			}
		}
		if r.URL.Path == "/api/shared/plugin-auth" && r.Method == http.MethodGet {
			ops := m.list()
			providers := []map[string]any{}
			for _, pp := range plugin.Cached() {
				methods := []map[string]any{}
				for i, method := range pp.Methods {
					index := i
					methods = append(methods, map[string]any{"index": index, "type": method.Type, "label": method.Label, "placeholder": method.Placeholder, "keyless": method.Keyless})
				}
				providers = append(providers, map[string]any{"id": pp.ID, "name": pp.Name, "methods": methods})
			}
			rows := make([]map[string]any, 0, len(ops))
			for i := range ops {
				rows = append(rows, sharedPluginAuthView(&ops[i], false))
			}
			writeJSON(w, map[string]any{"providers": providers, "operations": rows, "processLocal": true})
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/shared/plugin-auth/") {
			parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/shared/plugin-auth/"), "/")
			if len(parts) == 1 && sharedPluginAuthID.MatchString(parts[0]) && r.Method == http.MethodGet {
				view, err := m.status(parts[0], true)
				if errors.Is(err, os.ErrNotExist) {
					writeSharedPluginError(w, http.StatusNotFound, "plugin authorization operation not found")
					return
				}
				if err != nil {
					writeSharedPluginError(w, http.StatusServiceUnavailable, "plugin authorization status unavailable")
					return
				}
				writeJSON(w, view)
				return
			}
			if len(parts) == 2 && sharedPluginAuthID.MatchString(parts[0]) && r.Method == http.MethodPost {
				var view map[string]any
				var err error
				switch parts[1] {
				case "cancel":
					view, err = m.cancel(parts[0])
				case "callback":
					var in struct {
						URL string `json:"url"`
					}
					if !decodeSharedPluginAuth(w, r, &in) {
						return
					}
					view, err = m.callback(parts[0], in.URL)
				case "acknowledge":
					var in struct {
						Confirmed bool `json:"confirmed"`
					}
					if !decodeSharedPluginAuth(w, r, &in) || !in.Confirmed {
						writeSharedPluginError(w, http.StatusBadRequest, "explicit acknowledgement required")
						return
					}
					view, err = m.acknowledge(parts[0])
				default:
					next.ServeHTTP(w, r)
					return
				}
				if errors.Is(err, os.ErrNotExist) {
					writeSharedPluginError(w, http.StatusNotFound, "plugin authorization operation not found")
					return
				}
				if err != nil {
					writeSharedPluginError(w, http.StatusConflict, "plugin authorization operation is unavailable")
					return
				}
				writeJSON(w, view)
				return
			}
		}
		if r.URL.Path == "/api/shared/plugin-auth/start" && r.Method == http.MethodPost {
			var in sharedPluginAuthInput
			if !decodeSharedPluginAuth(w, r, &in) {
				return
			}
			view, status, err := m.start(r.Context(), in)
			if err != nil && view == nil {
				writeSharedPluginError(w, status, err.Error())
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]any{"accepted": true, "authorization": view})
			return
		}
		if r.URL.Path == "/api/plugin-signin/prompt" && r.Method == http.MethodPost {
			var in struct {
				Provider string            `json:"provider"`
				Method   int               `json:"method"`
				Inputs   map[string]string `json:"inputs"`
				Key      string            `json:"key"`
				Value    string            `json:"value"`
			}
			if !decodeSharedPluginAuth(w, r, &in) {
				return
			}
			pp, ok := sharedPluginProvider(in.Provider)
			if !ok {
				writeSharedPluginError(w, http.StatusNotFound, "plugin provider is not available")
				return
			}
			if _, ok := sharedPluginMethod(pp, in.Method); !ok {
				writeSharedPluginError(w, http.StatusUnprocessableEntity, "plugin authorization method is not available")
				return
			}
			if in.Inputs == nil {
				in.Inputs = map[string]string{}
			}
			if len(in.Inputs) > 32 || len(in.Key) > 256 || len(in.Value) > 8192 {
				writeSharedPluginError(w, http.StatusRequestEntityTooLarge, "plugin authorization input is too large")
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), time.Minute)
			defer cancel()
			if in.Key != "" {
				msg, err := plugin.Validate(ctx, in.Provider, in.Method, in.Key, in.Value)
				if err != nil {
					writeSharedPluginError(w, http.StatusServiceUnavailable, "plugin authorization prompt unavailable")
					return
				}
				if msg != "" {
					writeJSON(w, map[string]any{"error": "plugin_input_rejected"})
					return
				}
				in.Inputs[in.Key] = in.Value
			}
			prompt, err := plugin.NextPrompt(ctx, in.Provider, in.Method, in.Inputs)
			if err != nil {
				writeSharedPluginError(w, http.StatusServiceUnavailable, "plugin authorization prompt unavailable")
				return
			}
			writeJSON(w, map[string]any{"prompt": prompt})
			return
		}
		if r.URL.Path == "/api/plugin-signin" && r.Method == http.MethodPost {
			var in sharedPluginAuthInput
			if !decodeSharedPluginAuth(w, r, &in) {
				return
			}
			view, status, err := m.start(r.Context(), in)
			if err != nil && view == nil {
				writeSharedPluginError(w, status, err.Error())
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(view)
			return
		}
		next.ServeHTTP(w, r)
	})
}

package gateway

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/access"
	"github.com/yetone/magpie/internal/catalog"
	"github.com/yetone/magpie/internal/provider"
)

func sharedCodexGateway(t *testing.T) (string, []map[string]any) {
	t.Helper()
	fresh(t)
	home := t.TempDir()
	setHome(t, home)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	claims := func(m map[string]any) string {
		return "h." + base64.RawURLEncoding.EncodeToString(mustJSON(m)) + ".synthetic"
	}
	var saved []map[string]any
	for _, id := range []string{"first", "second", "disabled"} {
		saved = append(saved, map[string]any{"id": id, "agent": "codex", "user": id + "@example.invalid", "on": id != "disabled",
			"auth": map[string]any{"auth_mode": "chatgpt", "tokens": map[string]any{
				"id_token":      claims(map[string]any{"email": id + "@example.invalid"}),
				"access_token":  claims(map[string]any{"exp": time.Now().Add(time.Hour).Unix()}),
				"refresh_token": "synthetic-" + id, "account_id": "acct-" + id}}})
	}
	path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, mustJSON(saved), 0600); err != nil {
		t.Fatal(err)
	}
	provider.ForgetAccounts()
	t.Cleanup(provider.ForgetAccounts)
	return home, saved
}

func TestSharedCodexGatewayRoutesSavedPoolAndEnforcesCallerScope(t *testing.T) {
	home, _ := sharedCodexGateway(t)
	path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
	before, _ := os.ReadFile(path)
	var mu sync.Mutex
	var tried []string
	vendor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("chatgpt-account-id")
		mu.Lock()
		tried = append(tried, id)
		mu.Unlock()
		if id == "acct-first" {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"error":{"type":"usage_limit_reached","message":"synthetic quota","resets_in_seconds":3600}}`)
			return
		}
		_, _ = io.WriteString(w, sse(
			`data: {"type":"response.created","response":{"id":"synthetic-response","model":"gpt-5.5"}}`,
			`data: {"type":"response.output_text.delta","delta":"synthetic saved pool"}`,
			`data: {"type":"response.completed","response":{"id":"synthetic-response","usage":{"input_tokens":1,"output_tokens":1}}}`))
	}))
	defer vendor.Close()
	old := provider.CodexBase
	provider.CodexBase = vendor.URL + "/backend-api/codex"
	t.Cleanup(func() { provider.CodexBase = old })
	keys, secrets := newCaller(t, "Shared synthetic", "Denied synthetic")
	for i, ids := range [][]string{{"codex/first", "codex/second"}, {"codex/disabled"}} {
		if _, err := access.Update("accounts-key", access.Change{Key: keys[i].ID, Accounts: ids}); err != nil {
			t.Fatal(err)
		}
	}
	s := New()
	post := func(key string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"model":"codex/gpt-5.5","stream":true,"input":"synthetic"}`))
		req.Header.Set("Authorization", "Bearer "+key)
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		return rec
	}
	denied := post(secrets[1])
	if denied.Code != http.StatusForbidden {
		t.Fatalf("missing stable account scope status = %d", denied.Code)
	}
	mu.Lock()
	beforeCalls := len(tried)
	mu.Unlock()
	if beforeCalls != 0 {
		t.Fatal("denied caller reached the synthetic vendor")
	}
	served := post(secrets[0])
	if served.Code != http.StatusOK || !strings.Contains(served.Body.String(), "synthetic saved pool") {
		t.Fatalf("native shared pool did not serve: HTTP %d", served.Code)
	}
	mu.Lock()
	got := strings.Join(tried, ",")
	mu.Unlock()
	if got != "acct-first,acct-second" {
		t.Fatalf("native failover selected %s", got)
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(before, after) {
		t.Fatal("native gateway discovery changed unexpired saved account bytes")
	}
	if _, err := os.Stat(filepath.Join(home, ".codex", "auth.json")); !os.IsNotExist(err) {
		t.Fatal("native gateway created a local CLI login")
	}
}

func TestSharedCodexGatewayAllDisabledDoesNotUseClientToken(t *testing.T) {
	_, saved := sharedCodexGateway(t)
	var calls atomic.Int32
	vendor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer vendor.Close()
	old := provider.CodexBase
	provider.CodexBase = vendor.URL + "/backend-api/codex"
	t.Cleanup(func() { provider.CodexBase = old })
	for _, l := range saved {
		l["on"] = false
	}
	path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
	if err := os.WriteFile(path, mustJSON(saved), 0600); err != nil {
		t.Fatal(err)
	}
	provider.ForgetAccounts()
	_, secrets := newCaller(t, "Disabled synthetic")
	s := New()
	for _, route := range []string{"/v1/responses", CodexPath + "/responses", CodexPath + "/responses/compact"} {
		model := "codex/gpt-5.5"
		if strings.HasPrefix(route, CodexPath) {
			model = "gpt-5.5"
		}
		b, _ := json.Marshal(map[string]any{"model": model, "stream": true, "input": "synthetic"})
		req := httptest.NewRequest(http.MethodPost, route, bytes.NewReader(b))
		req.Header.Set("Authorization", "Bearer "+secrets[0])
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		if rec.Code >= 200 && rec.Code < 300 {
			t.Fatalf("all-disabled pool accepted %s", route)
		}
	}
	if calls.Load() != 0 {
		t.Fatal("all-disabled pool forwarded a request to the vendor")
	}
}

func TestSharedCodexGatewaySingleAccountOwnModelUsesSavedSigner(t *testing.T) {
	_, saved := sharedCodexGateway(t)
	saved[1]["on"] = false
	path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
	if err := os.WriteFile(path, mustJSON(saved), 0600); err != nil {
		t.Fatal(err)
	}
	provider.ForgetAccounts()
	var calls atomic.Int32
	vendor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("chatgpt-account-id") != "acct-first" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer h.") {
			t.Error("single saved account was bypassed by a caller credential")
		}
		_, _ = io.WriteString(w, sse(
			`data: {"type":"response.created","response":{"id":"synthetic-one","model":"gpt-5.5"}}`,
			`data: {"type":"response.output_text.delta","delta":"synthetic one"}`,
			`data: {"type":"response.completed","response":{"id":"synthetic-one","usage":{"input_tokens":1,"output_tokens":1}}}`))
	}))
	defer vendor.Close()
	old := provider.CodexBase
	provider.CodexBase = vendor.URL + "/backend-api/codex"
	t.Cleanup(func() { provider.CodexBase = old })
	_, secrets := newCaller(t, "Single synthetic")
	req := httptest.NewRequest(http.MethodPost, CodexPath+"/responses", strings.NewReader(`{"model":"gpt-5.5","stream":true,"input":"synthetic"}`))
	req.Header.Set("Authorization", "Bearer "+secrets[0])
	rec := httptest.NewRecorder()
	New().Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || calls.Load() != 1 || !strings.Contains(rec.Body.String(), "synthetic one") {
		t.Fatalf("single native account route failed: HTTP %d", rec.Code)
	}
}

func TestSharedCodexGatewayDirectoryAndUnauditedRelayNeverForwardCaller(t *testing.T) {
	sharedCodexGateway(t)
	var calls atomic.Int32
	vendor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer vendor.Close()
	old := provider.CodexBase
	provider.CodexBase = vendor.URL + "/backend-api/codex"
	t.Cleanup(func() { provider.CodexBase = old })
	if err := catalog.SaveLive("codex", provider.CodexBase, []catalog.Model{{ID: "gpt-5.5", Name: "Synthetic GPT"}}); err != nil {
		t.Fatal(err)
	}
	_, secrets := newCaller(t, "Directory synthetic")
	s := New()
	for _, route := range []string{CodexPath + "/models", CodexPath + "/unadapted-CLI-endpoint"} {
		req := httptest.NewRequest(http.MethodGet, route, strings.NewReader(`{"model":"gpt-5.5","input":"synthetic"}`))
		req.Header.Set("Authorization", "Bearer "+secrets[0])
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		if strings.HasSuffix(route, "/models") {
			var list struct{ Models []json.RawMessage }
			if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &list) != nil || len(list.Models) == 0 || !strings.Contains(rec.Body.String(), "gpt-5.5") {
				t.Fatal("native shared model catalog is not a valid Codex directory")
			}
		} else if rec.Code != http.StatusForbidden {
			t.Fatalf("unaudited CLI relay status = %d", rec.Code)
		}
	}
	if calls.Load() != 0 {
		t.Fatal("shared directory or unaudited passthrough sent the caller key upstream")
	}
}

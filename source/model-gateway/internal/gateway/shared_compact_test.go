package gateway

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/access"
	"github.com/yetone/magpie/internal/provider"
)

const syntheticCompactReply = `{"object":"response.compaction","output":[{"type":"compaction","encrypted_content":"synthetic-checkpoint-first"}],"usage":{"input_tokens":7,"output_tokens":3}}`

func compactRequest(s *Server, key, body, pin string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodPost, CodexPath+"/responses/compact", strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+key)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Accept", "application/json")
	r.Header.Set("Cookie", "synthetic-caller-cookie=private")
	r.Header.Set("X-Api-Key", "synthetic-caller-key")
	r.Header.Set("Chatgpt-Account-Id", "synthetic-caller-account")
	r.Header.Set(AccountHeader, pin)
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, r)
	return w
}

func compactVendor(t *testing.T, h http.HandlerFunc) {
	t.Helper()
	v := httptest.NewServer(h)
	t.Cleanup(v.Close)
	old := provider.CodexBase
	provider.CodexBase = v.URL + "/backend-api/codex"
	t.Cleanup(func() { provider.CodexBase = old })
}

func TestSharedCompactSignsSavedAccount(t *testing.T) {
	home, _ := sharedCodexGateway(t)
	const body = `{"model":"gpt-5.5","input":[{"role":"user","content":"synthetic"}],"instructions":"preserve me"}`
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/backend-api/codex/responses/compact" || r.Header.Get("Chatgpt-Account-Id") != "acct-first" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer h.") {
			t.Error("compact did not use the saved signer and endpoint")
		}
		if r.Header.Get("Cookie") != "" || r.Header.Get("X-Api-Key") != "" || r.Header.Get(AccountHeader) != "" {
			t.Error("caller credential or account selector leaked upstream")
		}
		b, _ := io.ReadAll(r.Body)
		if string(b) != body || r.Header.Get("Accept") != "application/json" {
			t.Error("native compact wire body or accept header was changed")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, syntheticCompactReply)
	})
	_, secrets := newCaller(t, "Synthetic compact")
	s := New()
	w := compactRequest(s, secrets[0], body, "")
	if w.Code != 200 || w.Body.String() != syntheticCompactReply || calls.Load() != 1 {
		t.Fatalf("saved compact unavailable: status=%d calls=%d", w.Code, calls.Load())
	}
	s.mu.Lock()
	if len(s.recent) != 1 || s.recent[0].Kind != "compaction" || s.recent[0].Usage.Input != 7 || s.recent[0].Usage.Output != 3 {
		t.Error("native compact usage was not recorded")
	}
	s.mu.Unlock()
	b, err := os.ReadFile(checkpointsPath())
	if err != nil {
		t.Fatal(err)
	}
	var checkpoints map[string]map[string]any
	if json.Unmarshal(b, &checkpoints) != nil || checkpoints[checkpointKey("synthetic-checkpoint-first")]["accountId"] != "first" {
		t.Fatal("native checkpoint has no stable saved-account owner")
	}
	if _, err := os.Stat(filepath.Join(home, ".codex", "auth.json")); !os.IsNotExist(err) {
		t.Fatal("compact created a local CLI auth file")
	}
}

func TestSharedCompactScopeAndPin(t *testing.T) {
	sharedCodexGateway(t)
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Chatgpt-Account-Id") != "acct-second" {
			t.Error("compact escaped the caller account scope")
		}
		_, _ = io.WriteString(w, syntheticCompactReply)
	})
	keys, secrets := newCaller(t, "Allowed second", "Denied disabled", "Denied model")
	for i, ids := range [][]string{{"codex/second"}, {"codex/disabled"}} {
		if _, err := access.Update("accounts-key", access.Change{Key: keys[i].ID, Accounts: ids}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := access.Update("models-key", access.Change{Key: keys[2].ID, Models: []string{"codex/gpt-5.4"}}); err != nil {
		t.Fatal(err)
	}
	s := New()
	const body = `{"model":"gpt-5.5","input":[]}`
	for _, tc := range []struct{ key, pin string }{{secrets[1], ""}, {secrets[2], ""}, {secrets[0], "first@example.invalid"}} {
		w := compactRequest(s, tc.key, body, tc.pin)
		if w.Code < 400 || calls.Load() != 0 {
			t.Fatalf("denied compact reached upstream: %d", w.Code)
		}
	}
	w := compactRequest(s, secrets[0], body, "second@example.invalid")
	if w.Code != 200 || calls.Load() != 1 {
		t.Fatalf("allowed pin was not used: %d", w.Code)
	}
}

func TestSharedCompactRejectsUnknownLegacyAndConflictingSeals(t *testing.T) {
	sharedCodexGateway(t)
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) { calls.Add(1) })
	rows := map[string]map[string]any{}
	for seal, id := range map[string]string{"known-first": "first", "known-second": "second", "legacy": ""} {
		rows[checkpointKey(seal)] = map[string]any{"who": "codex@" + id + "@example.invalid", "provider": "codex", "model": "gpt-5.5", "at": time.Now(), "accountId": id}
	}
	if err := os.WriteFile(checkpointsPath(), mustJSON(rows), 0600); err != nil {
		t.Fatal(err)
	}
	_, secrets := newCaller(t, "Seals synthetic")
	s := New()
	for _, seals := range [][]string{{"unknown"}, {"legacy"}, {"known-first", "known-second"}, {"known-first", "unknown"}} {
		var items []map[string]any
		for _, seal := range seals {
			items = append(items, map[string]any{"type": "compaction", "encrypted_content": seal})
		}
		body := string(mustJSON(map[string]any{"model": "gpt-5.5", "input": items}))
		w := compactRequest(s, secrets[0], body, "")
		if w.Code != 400 || calls.Load() != 0 {
			t.Fatalf("ambiguous compaction accepted: %v status=%d", seals, w.Code)
		}
	}
}

func TestSharedCompactFailureDoesNotSaveCheckpoint(t *testing.T) {
	for _, tc := range []struct {
		name, reply string
		status      int
	}{
		{"refused", syntheticCompactReply, 429},
		{"truncated", strings.TrimSuffix(syntheticCompactReply, "}"), 200},
		{"empty", `{}`, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sharedCodexGateway(t)
			compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.reply)
			})
			_, secrets := newCaller(t, "Failure synthetic")
			w := compactRequest(New(), secrets[0], `{"model":"gpt-5.5","input":[]}`, "")
			want := tc.status
			if want == 200 {
				want = 502
			}
			if w.Code != want {
				t.Fatalf("status=%d want=%d", w.Code, want)
			}
			checkpoints.Lock()
			_, known := checkpointFor("synthetic-checkpoint-first")
			checkpoints.Unlock()
			if known {
				t.Fatal("failed compact saved a checkpoint")
			}
		})
	}
}

func TestSharedCompactStableOwnerRejectsSameNameReplacement(t *testing.T) {
	_, saved := sharedCodexGateway(t)
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = io.WriteString(w, syntheticCompactReply)
	})
	_, secrets := newCaller(t, "Replacement synthetic")
	s := New()
	if w := compactRequest(s, secrets[0], `{"model":"gpt-5.5","input":[]}`, ""); w.Code != 200 {
		t.Fatalf("initial compact=%d", w.Code)
	}
	path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
	saved[0]["id"] = "replacement"
	if err := os.WriteFile(path, mustJSON(saved), 0600); err != nil {
		t.Fatal(err)
	}
	provider.ForgetAccounts()
	const body = `{"model":"gpt-5.5","input":[{"type":"compaction","encrypted_content":"synthetic-checkpoint-first"}]}`
	for _, route := range []string{CodexPath + "/responses/compact", CodexPath + "/responses", "/v1/responses"} {
		b := body
		if route == "/v1/responses" {
			b = strings.Replace(b, `"gpt-5.5"`, `"codex/gpt-5.5"`, 1)
		}
		r := httptest.NewRequest(http.MethodPost, route, bytes.NewBufferString(b))
		r.Header.Set("Authorization", "Bearer "+secrets[0])
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		if w.Code != 400 || calls.Load() != 1 {
			t.Fatalf("checkpoint reused a replaced identity via %s: %d calls=%d", route, w.Code, calls.Load())
		}
	}
}

func TestSharedCompactRetainsKnownWriterAcrossRename(t *testing.T) {
	_, saved := sharedCodexGateway(t)
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Chatgpt-Account-Id") != "acct-second" {
			t.Error("checkpoint moved to another account")
		}
		_, _ = io.WriteString(w, syntheticCompactReply)
	})
	_, secrets := newCaller(t, "Rename synthetic")
	s := New()
	if w := compactRequest(s, secrets[0], `{"model":"gpt-5.5","input":[]}`, "second@example.invalid"); w.Code != 200 {
		t.Fatalf("initial compact=%d", w.Code)
	}
	saved[1]["user"] = "renamed@example.invalid"
	path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
	if err := os.WriteFile(path, mustJSON(saved), 0600); err != nil {
		t.Fatal(err)
	}
	provider.ForgetAccounts()
	// Discard the in-process checkpoint cache to prove native-file roundtrip.
	checkpoints.Lock()
	checkpoints.m = map[string]checkpointWriter{}
	checkpoints.from, checkpoints.mod = "", time.Time{}
	checkpoints.Unlock()
	w := compactRequest(s, secrets[0], `{"model":"gpt-5.5","input":[{"type":"compaction","encrypted_content":"synthetic-checkpoint-first"}]}`, "")
	if w.Code != 200 || calls.Load() != 2 {
		t.Fatalf("stable checkpoint lost after rename: status=%d calls=%d", w.Code, calls.Load())
	}
}

func TestSharedCompactHonorsNativeLaneCancellation(t *testing.T) {
	sharedCodexGateway(t)
	one := 1
	if err := provider.Save(provider.Provider{ID: "codex", MaxConcurrency: &one}); err != nil {
		t.Fatal(err)
	}
	p, _, ok := provider.Resolve("codex/gpt-5.5")
	if !ok {
		t.Fatal("saved provider missing")
	}
	s := New()
	c := candidate{p: p, model: "gpt-5.5", rest: p.ID}
	release, ok := s.lanes.acquire(context.Background(), c.who(), 1)
	if !ok {
		t.Fatal("could not hold native lane")
	}
	defer release()
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = io.WriteString(w, syntheticCompactReply)
	})
	_, secrets := newCaller(t, "Queue synthetic")
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	r := httptest.NewRequest(http.MethodPost, CodexPath+"/responses/compact", strings.NewReader(`{"model":"gpt-5.5","input":[]}`)).WithContext(ctx)
	r.Header.Set("Authorization", "Bearer "+secrets[0])
	r.Header.Set(AccountHeader, "first@example.invalid")
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, r)
	if w.Code < 400 || calls.Load() != 0 {
		t.Fatalf("compact escaped native lane: status=%d calls=%d", w.Code, calls.Load())
	}
	release()
	w = compactRequest(s, secrets[0], `{"model":"gpt-5.5","input":[]}`, "first@example.invalid")
	if w.Code != 200 || calls.Load() != 1 {
		t.Fatalf("cancelled compact leaked a lane: %d", w.Code)
	}
}

func TestSharedCompactCallerKeyPrefixNeverSelectsAPIEndpoint(t *testing.T) {
	sharedCodexGateway(t)
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer h.") {
			t.Error("caller key was forwarded")
		}
		_, _ = io.WriteString(w, syntheticCompactReply)
	})
	p, _, ok := provider.Resolve("codex/gpt-5.5")
	if !ok {
		t.Fatal("saved provider missing")
	}
	r := httptest.NewRequest(http.MethodPost, CodexPath+"/responses/compact", nil)
	r.Header.Set("Authorization", "Bearer sk-synthetic-caller")
	w := httptest.NewRecorder()
	New().codexUpstreamOn(w, r, "/responses/compact", []byte(`{"model":"gpt-5.5","input":[]}`), &p)
	if w.Code != 200 || calls.Load() != 1 {
		t.Fatalf("caller prefix selected wrong endpoint: %d", w.Code)
	}
}

func TestSharedCompactAccountModelListAndCorruptStoreFailClosed(t *testing.T) {
	for _, corrupt := range []bool{false, true} {
		t.Run(map[bool]string{false: "account-models", true: "corrupt-store"}[corrupt], func(t *testing.T) {
			sharedCodexGateway(t)
			var calls atomic.Int32
			compactVendor(t, func(w http.ResponseWriter, r *http.Request) { calls.Add(1) })
			if corrupt {
				// Warm discovery before corrupting the store: no last-good bypass.
				provider.Resolve("codex/gpt-5.5")
				path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
				if err := os.WriteFile(path, []byte(`{"truncated"`), 0600); err != nil {
					t.Fatal(err)
				}
			} else {
				if err := provider.Save(provider.Provider{ID: "codex", AccountModels: map[string][]string{"first@example.invalid": {"gpt-5.4"}, "second@example.invalid": {"gpt-5.4"}}}); err != nil {
					t.Fatal(err)
				}
			}
			_, secrets := newCaller(t, "Closed synthetic")
			w := compactRequest(New(), secrets[0], `{"model":"gpt-5.5","input":[]}`, "")
			if w.Code < 400 || calls.Load() != 0 {
				t.Fatalf("compact bypassed account constraints: %d", w.Code)
			}
		})
	}
}

func TestSharedCompactCheckpointContinuesOnNativeResponses(t *testing.T) {
	sharedCodexGateway(t)
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Chatgpt-Account-Id") != "acct-second" {
			t.Error("sealed conversation switched account")
		}
		if strings.HasSuffix(r.URL.Path, "/compact") {
			_, _ = io.WriteString(w, syntheticCompactReply)
		} else {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, sse(
				`data: {"type":"response.output_text.delta","delta":"synthetic continuation"}`,
				`data: {"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":1}}}`))
		}
	})
	_, secrets := newCaller(t, "Continuation synthetic")
	s := New()
	if w := compactRequest(s, secrets[0], `{"model":"gpt-5.5","input":[]}`, "second@example.invalid"); w.Code != 200 {
		t.Fatalf("compact status=%d", w.Code)
	}
	for _, route := range []string{CodexPath + "/responses", "/v1/responses"} {
		model := "gpt-5.5"
		if route == "/v1/responses" {
			model = "codex/" + model
		}
		r := httptest.NewRequest(http.MethodPost, route, strings.NewReader(`{"model":"`+model+`","stream":true,"input":[{"type":"compaction","encrypted_content":"synthetic-checkpoint-first"}]}`))
		r.Header.Set("Authorization", "Bearer "+secrets[0])
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		if w.Code != 200 || !strings.Contains(w.Body.String(), "synthetic continuation") {
			t.Fatalf("native continuation failed via %s: %d", route, w.Code)
		}
	}
	if calls.Load() != 3 {
		t.Fatalf("unexpected retry count=%d", calls.Load())
	}
}

func TestSharedCompactAllUnavailableAccountsNeverRelay(t *testing.T) {
	for _, state := range []string{"off", "paused", "removed"} {
		t.Run(state, func(t *testing.T) {
			_, saved := sharedCodexGateway(t)
			for _, acct := range saved {
				if state == "off" {
					acct["on"] = false
				} else {
					acct["paused"] = true
				}
			}
			if state == "removed" {
				saved = []map[string]any{}
			}
			path := filepath.Join(filepath.Dir(provider.Path()), "logins.json")
			if err := os.WriteFile(path, mustJSON(saved), 0600); err != nil {
				t.Fatal(err)
			}
			provider.ForgetAccounts()
			var calls atomic.Int32
			compactVendor(t, func(w http.ResponseWriter, r *http.Request) { calls.Add(1) })
			_, secrets := newCaller(t, "Unavailable synthetic")
			w := compactRequest(New(), secrets[0], `{"model":"gpt-5.5","input":[]}`, "")
			if w.Code < 400 || calls.Load() != 0 {
				t.Fatalf("unavailable account reached upstream: %s status=%d", state, w.Code)
			}
		})
	}
}

func TestSharedCompactStrictAffinityCannotSwitchUnavailableAccount(t *testing.T) {
	sharedCodexGateway(t)
	if err := provider.Save(provider.Provider{ID: "codex", Affinity: provider.AffinityStrict}); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	compactVendor(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = io.WriteString(w, syntheticCompactReply)
	})
	_, secrets := newCaller(t, "Strict synthetic")
	body := []byte(`{"model":"gpt-5.5","input":[]}`)
	r := httptest.NewRequest(http.MethodPost, CodexPath+"/responses/compact", bytes.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+secrets[0])
	r.Header.Set("Session_id", "synthetic-strict-session")
	key := "codex/gpt-5.5|" + conversationID(r.Header, body)
	sticks.Lock()
	stickOf(key)
	sticks.m[key] = stick{who: "codex@removed@example.invalid", rest: "codex", model: "gpt-5.5", at: time.Now()}
	sticks.Unlock()
	w := httptest.NewRecorder()
	New().Handler().ServeHTTP(w, r)
	if w.Code != 409 || calls.Load() != 0 {
		t.Fatalf("strict affinity changed account: status=%d calls=%d", w.Code, calls.Load())
	}
}

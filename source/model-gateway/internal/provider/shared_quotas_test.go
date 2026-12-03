package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/testenv"
)

func sharedQuotaFixture(t *testing.T, serve http.HandlerFunc) (savedLogin, *atomic.Int32, string) {
	t.Helper()
	home := sharedCodexFixture(t)
	resetLoginUsage(t)
	clear := func() {
		lastQuotas.Lock()
		lastQuotas.m = nil
		lastQuotas.loaded = false
		lastQuotas.Unlock()
		subscriptionUsageCache.Lock()
		subscriptionUsageCache.data = nil
		subscriptionUsageCache.Unlock()
	}
	clear()
	t.Cleanup(clear)
	l := sharedCodexAdd(t, "quota-one")
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "GET" || r.URL.Path != "/wham/usage" || r.Header.Get("chatgpt-account-id") != "acct-quota-one" {
			t.Error("quota refresh left the native saved-account GET boundary")
			w.WriteHeader(400)
			return
		}
		if serve != nil {
			serve(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":27,"limit_window_seconds":18000,"reset_after_seconds":3600}}}`))
	}))
	old := CodexBase
	CodexBase = srv.URL + "/codex"
	t.Cleanup(func() { srv.Close(); CodexBase = old })
	return l, &calls, home
}

func TestSharedQuotaExplicitReadNativeCacheAndLocalProtection(t *testing.T) {
	l, calls, home := sharedQuotaFixture(t, nil)
	localPath, local := sharedCodexLocal(t, home)
	protected := map[string][]byte{}
	for _, p := range []string{loginsPath(), Path(), localPath} {
		protected[p], _ = os.ReadFile(p)
	}
	before, err := SharedQuotaReport(time.Now())
	if err != nil || len(before) != 1 || len(before[0].Windows) != 0 || before[0].ReadAt != nil || calls.Load() != 0 {
		t.Fatal("passive reading fetched or fabricated quota")
	}
	q, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID)
	if err != nil || q.Account != "codex/"+l.ID || len(q.Windows) != 1 || q.Windows[0].Used != 27 || q.ReadAt == nil || calls.Load() != 1 {
		t.Fatal("native quota refresh failed", err)
	}
	for p, b := range protected {
		now, _ := os.ReadFile(p)
		if !bytes.Equal(b, now) {
			t.Fatal("quota changed protected native configuration")
		}
	}
	current, _ := os.ReadFile(localPath)
	if !bytes.Equal(local, current) {
		t.Fatal("local CLI changed")
	}
	lastQuotas.Lock()
	lastQuotas.m = nil
	lastQuotas.loaded = false
	lastQuotas.Unlock()
	read, err := SharedQuotaReport(time.Now())
	if err != nil || len(read) != 1 || read[0].ReadAt == nil || !read[0].ReadAt.Equal(*q.ReadAt) || read[0].Windows[0].Used != 27 || calls.Load() != 1 {
		t.Fatal("native persisted reading was not recovered without network")
	}
	raw, _ := os.ReadFile(lastQuotasPath())
	if bytes.Contains(raw, []byte("access_token")) || bytes.Contains(raw, []byte("refresh_token")) {
		t.Fatal("quota cache persisted credentials")
	}
}

func TestSharedQuotaProjectsSavedOtherProviderAndHonorsCanceledRead(t *testing.T) {
	sharedCodexFixture(t)
	l := savedLogin{ID: "synthetic-claude-quota", Agent: "claude", User: "quota@example.invalid",
		Auth: json.RawMessage(`{"access":"synthetic-claude-quota-secret"}`), On: true}
	loginsMu.Lock()
	err := writeLogins([]savedLogin{l})
	loginsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	at := time.Now().Add(-time.Minute)
	lastQuotas.Lock()
	lastQuotas.m = map[string]lastQuota{"claude/" + strings.ToLower(l.User): {
		At: at,
		Q: SubscriptionQuota{Provider: "claude", Name: "Claude Code", User: l.User,
			SharedAccount: "claude/" + l.ID, ReadAt: &at,
			Windows: []QuotaWindow{{Name: "five-hour", Used: 12}},
		},
	}}
	lastQuotas.loaded = true
	lastQuotas.Unlock()
	qs, err := SharedQuotaReport(time.Now())
	if err != nil || len(qs) != 1 || qs[0].Account != "claude/"+l.ID || qs[0].Refreshable || qs[0].Windows[0].Used != 12 {
		t.Fatalf("saved other-provider quota was not projected: %+v, %v", qs, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := RefreshSharedQuota(ctx, "claude/"+l.ID); !errors.Is(err, ErrSharedAccountUnavailable) {
		t.Fatalf("unsupported reader must not start a host CLI: %v", err)
	}
}

func sharedSavedCopilotQuotaFixture(t *testing.T, handler http.HandlerFunc) savedLogin {
	t.Helper()
	_, _, _ = sharedQuotaFixture(t, nil)
	l := savedLogin{ID: "shared-copilot-quota", Agent: "copilot", User: "shared-copilot",
		Auth: json.RawMessage(`{"oauth_token":"synthetic-saved-copilot"}`), On: true}
	loginsMu.Lock()
	err := writeLogins([]savedLogin{l})
	loginsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(handler)
	old := CopilotUserURL
	CopilotUserURL = srv.URL + "/copilot_internal/user"
	t.Cleanup(func() { srv.Close(); CopilotUserURL = old })
	return l
}

func TestSharedQuotaCopilotUsesOnlySavedCredentialsAndPreservesFailure(t *testing.T) {
	var calls atomic.Int32
	var fail atomic.Bool
	l := sharedSavedCopilotQuotaFixture(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "GET" || r.URL.Path != "/copilot_internal/user" || r.Header.Get("Authorization") != "token synthetic-saved-copilot" {
			t.Error("quota reader left the saved credential GET boundary")
			w.WriteHeader(400)
			return
		}
		if fail.Load() {
			http.Error(w, "synthetic-vendor-private", 502)
			return
		}
		_, _ = w.Write([]byte(`{"copilot_plan":"individual","quota_snapshots":{"premium_interactions":{"entitlement":300,"quota_remaining":225}}}`))
	})
	before, _ := os.ReadFile(loginsPath())
	q, err := RefreshSharedQuota(context.Background(), "copilot/"+l.ID)
	if err != nil || len(q.Windows) != 1 || q.Windows[0].Used != 25 || q.User != l.User || q.ReadAt == nil || q.Account != "copilot/"+l.ID {
		t.Fatalf("saved Copilot read failed: %+v %v", q, err)
	}
	cache, _ := os.ReadFile(lastQuotasPath())
	fail.Store(true)
	if _, err = RefreshSharedQuota(context.Background(), "copilot/"+l.ID); !errors.Is(err, ErrSharedQuotaRead) {
		t.Fatal("vendor failure was not bounded")
	}
	afterCache, _ := os.ReadFile(lastQuotasPath())
	after, _ := os.ReadFile(loginsPath())
	if calls.Load() != 2 || !bytes.Equal(before, after) || !bytes.Equal(cache, afterCache) {
		t.Fatal("quota read renewed credentials or replaced a good reading on failure")
	}
}

func TestSharedQuotaCopilotRejectsOffProviderAndInvalidHostBeforeNetwork(t *testing.T) {
	var calls atomic.Int32
	l := sharedSavedCopilotQuotaFixture(t, func(w http.ResponseWriter, r *http.Request) { calls.Add(1); w.WriteHeader(500) })
	f, err := read()
	if err != nil {
		t.Fatal(err)
	}
	f.Providers = append(f.Providers, Provider{ID: "copilot", Off: true})
	if err := store(f); err != nil {
		t.Fatal(err)
	}
	if _, err = RefreshSharedQuota(context.Background(), "copilot/"+l.ID); !errors.Is(err, ErrSharedAccountUnavailable) {
		t.Fatal("off provider was queried")
	}
	f.Providers = nil
	if err := store(f); err != nil {
		t.Fatal(err)
	}
	l.Auth = json.RawMessage(`{"oauth_token":"synthetic-saved-copilot","host":"attacker.invalid"}`)
	loginsMu.Lock()
	err = writeLogins([]savedLogin{l})
	loginsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = RefreshSharedQuota(context.Background(), "copilot/"+l.ID); !errors.Is(err, ErrSharedAccountUnavailable) || calls.Load() != 0 {
		t.Fatal("untrusted host passed saved credential validation")
	}
}

func TestSharedQuotaCorruptLoginStoreIsUnknown(t *testing.T) {
	_, _, _ = sharedQuotaFixture(t, nil)
	if err := os.WriteFile(loginsPath(), []byte(`{"unexpected":"shape"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := SharedQuotaReport(time.Now()); err == nil {
		t.Fatal("corrupt login store became a successful empty quota list")
	}
}

func TestSharedQuotaCopilotReplacementDiscardsInFlightResult(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	l := sharedSavedCopilotQuotaFixture(t, func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		_, _ = w.Write([]byte(`{"quota_snapshots":{"premium_interactions":{"entitlement":300,"quota_remaining":225}}}`))
	})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	done := make(chan error, 1)
	go func() { _, err := RefreshSharedQuota(ctx, "copilot/"+l.ID); done <- err }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("saved read did not start")
	}
	replacement := l
	replacement.ID = "replacement-copilot"
	loginsMu.Lock()
	err := writeLogins([]savedLogin{replacement})
	loginsMu.Unlock()
	close(release)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if !errors.Is(err, ErrSharedAccountChanged) {
			t.Fatalf("replaced identity accepted the old response: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("read did not settle")
	}
	if _, err := os.Stat(lastQuotasPath()); !os.IsNotExist(err) {
		t.Fatal("stale identity reading was persisted")
	}
}

func TestSharedQuotaInvalidOffExpiredAndCanceledNeverRead(t *testing.T) {
	l, calls, _ := sharedQuotaFixture(t, nil)
	for _, id := range []string{"", "codex/", "codex/unknown", "codex/a/b", "claude/" + l.ID} {
		if _, err := RefreshSharedQuota(context.Background(), id); err == nil {
			t.Fatal("invalid account accepted")
		}
	}
	if err := ChangeSharedAccount("off", "codex/"+l.ID, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); err == nil {
		t.Fatal("disabled account read")
	}
	if err := ChangeSharedAccount("on", "codex/"+l.ID, nil); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := RefreshSharedQuota(ctx, "codex/"+l.ID); !errors.Is(err, ErrSharedQuotaRead) {
		t.Fatal("canceled read started")
	}
	var a codexAuth
	_ = json.Unmarshal(l.Auth, &a)
	a.Tokens.AccessToken = fakeJWT(map[string]any{"exp": time.Now().Add(-time.Minute).Unix()})
	l.Auth, _ = json.Marshal(a)
	if err := writeLogins([]savedLogin{l}); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(loginsPath())
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); err == nil {
		t.Fatal("expired credential accepted")
	}
	after, _ := os.ReadFile(loginsPath())
	if calls.Load() != 0 || !bytes.Equal(before, after) {
		t.Fatal("rejected refresh sent a request or renewed credentials")
	}
}

func TestSharedQuotaProviderOffDoesNotRead(t *testing.T) {
	l, calls, _ := sharedQuotaFixture(t, nil)
	setProxies(t, "codex", "direct", nil)
	data := load()
	for i := range data.Providers {
		if data.Providers[i].ID == "codex" {
			data.Providers[i].Off = true
		}
	}
	raw, _ := json.Marshal(data)
	if err := os.WriteFile(Path(), raw, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); err == nil || calls.Load() != 0 {
		t.Fatal("off provider queried")
	}
}

func TestSharedQuotaFailurePreservesDatedReading(t *testing.T) {
	var fail atomic.Bool
	l, _, _ := sharedQuotaFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if fail.Load() {
			http.Error(w, "synthetic-secret-not-for-management", 502)
			return
		}
		_, _ = w.Write([]byte(`{"rate_limit":{"primary_window":{"used_percent":33,"limit_window_seconds":18000,"reset_after_seconds":3600}}}`))
	})
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(lastQuotasPath())
	fail.Store(true)
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); !errors.Is(err, ErrSharedQuotaRead) || strings.Contains(err.Error(), "synthetic-secret") {
		t.Fatal("vendor error was not bounded")
	}
	after, _ := os.ReadFile(lastQuotasPath())
	if !bytes.Equal(before, after) {
		t.Fatal("failed read overwrote last good reading")
	}
}

func TestSharedQuotaReplacementAndInFlightChangeDiscardResult(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	l, calls, _ := sharedQuotaFixture(t, func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-release
		_, _ = w.Write([]byte(`{"rate_limit":{"primary_window":{"used_percent":12,"limit_window_seconds":18000}}}`))
	})
	done := make(chan error, 1)
	go func() { _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); done <- err }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("synthetic read did not start")
	}
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); !errors.Is(err, ErrSharedQuotaBusy) {
		t.Error("duplicate in-flight read not rejected")
	}
	replaced := l
	replaced.ID = "replacement-id"
	loginsMu.Lock()
	err := writeLogins([]savedLogin{replaced})
	loginsMu.Unlock()
	close(release)
	if err != nil {
		t.Fatal(err)
	}
	if err = <-done; !errors.Is(err, ErrSharedAccountChanged) {
		t.Fatal("replaced account response was accepted", err)
	}
	if _, err = os.Stat(lastQuotasPath()); !os.IsNotExist(err) || calls.Load() != 1 {
		t.Fatal("discarded response entered cache")
	}
}

func TestSharedQuotaOldUsernameReadingNotGivenToReplacement(t *testing.T) {
	l, _, _ := sharedQuotaFixture(t, nil)
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); err != nil {
		t.Fatal(err)
	}
	l.ID = "new-account-id"
	if err := writeLogins([]savedLogin{l}); err != nil {
		t.Fatal(err)
	}
	qs, err := SharedQuotaReport(time.Now())
	if err != nil || len(qs) != 1 || qs[0].Account != "codex/new-account-id" || qs[0].ReadAt != nil || len(qs[0].Windows) != 0 {
		t.Fatal("old user reading attached to new stable ID")
	}
}

func TestSharedQuotaPersistenceFailureIsNotSuccess(t *testing.T) {
	l, _, _ := sharedQuotaFixture(t, nil)
	if err := os.MkdirAll(filepath.Clean(lastQuotasPath()), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); !errors.Is(err, ErrSharedQuotaCache) {
		t.Fatal("native best-effort write claimed durable success", err)
	}
}

func TestSharedWorkBuddyQuotaUsesPluginAndStableIdentity(t *testing.T) {
	sharedCodexFixture(t)
	bun := testenv.Bun(t)
	claudeHome(t)
	t.Setenv("MAGPIE_BUN", bun)
	t.Setenv("FAKE_ID", "workbuddy")
	t.Cleanup(plugin.Settle)
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	dir, _ := filepath.Abs("../plugin/testdata/fake/index.js")
	if _, err := plugin.Add(ctx, dir); err != nil {
		t.Fatal(err)
	}
	key, err := plugin.Import(ctx, "workbuddy", map[string]any{
		"type": "oauth", "access": "synthetic-access", "refresh": "synthetic-refresh",
		"expires": float64(9e15), "accountId": "Work user", "uid": "uid-work-user",
	})
	if err != nil {
		t.Fatal(err)
	}
	l := savedLogin{
		ID: "server-workbuddy-account", Agent: "plugin:workbuddy", User: "Work user",
		Home: key, Plan: "Fake Pro", On: true,
	}
	loginsMu.Lock()
	err = writeLogins([]savedLogin{l})
	loginsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := plugin.Providers(ctx); err != nil {
		t.Fatal(err)
	}

	account := "plugin:workbuddy/" + l.ID
	q, err := RefreshSharedQuota(ctx, account)
	if err != nil {
		t.Fatal(err)
	}
	if q.Provider != "plugin:workbuddy" || q.Account != account || q.User != l.User ||
		q.ReadAt == nil || len(q.Windows) == 0 {
		t.Fatalf("WorkBuddy plugin quota = %+v", q)
	}
	if q.Windows[0].Name != "5 hours" || q.Windows[0].Used != 25 {
		t.Fatalf("WorkBuddy plugin windows = %+v", q.Windows)
	}
	if q.Windows[0].StartsAt == nil || q.Windows[0].ResetsAt == nil {
		t.Fatalf("WorkBuddy pace bounds = %+v", q.Windows[0])
	}
	goodSnapshot, err := os.ReadFile(sharedQuotaReadingsPath())
	if err != nil {
		t.Fatal(err)
	}
	broken := []byte(`{"plugin:workbuddy/broken":`)
	if err := os.WriteFile(sharedQuotaReadingsPath(), broken, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := RefreshSharedQuota(ctx, account); !errors.Is(err, ErrSharedQuotaCache) {
		t.Fatalf("a corrupted snapshot was not fail-closed: %v", err)
	}
	afterFailure, _ := os.ReadFile(sharedQuotaReadingsPath())
	if !bytes.Equal(broken, afterFailure) {
		t.Fatal("a failed persistence overwrote the corrupt snapshot")
	}
	if err := os.WriteFile(sharedQuotaReadingsPath(), goodSnapshot, 0600); err != nil {
		t.Fatal(err)
	}
	report, err := SharedQuotaReport(time.Now())
	if err != nil || len(report) != 1 || report[0].Account != account ||
		report[0].ReadAt == nil || !report[0].ReadAt.Equal(*q.ReadAt) ||
		!report[0].Refreshable || report[0].Windows[0].Used != 25 {
		t.Fatalf("persisted WorkBuddy card = %+v, %v", report, err)
	}

	// A new saved identity with the same username must not inherit the old
	// plugin account's snapshot.
	l.ID = "server-workbuddy-replacement"
	if err := writeLogins([]savedLogin{l}); err != nil {
		t.Fatal(err)
	}
	report, err = SharedQuotaReport(time.Now())
	if err != nil || len(report) != 1 || report[0].Account != "plugin:workbuddy/"+l.ID ||
		report[0].ReadAt != nil || len(report[0].Windows) != 0 {
		t.Fatalf("replacement inherited WorkBuddy quota: %+v, %v", report, err)
	}
}

func TestSharedWorkBuddyCorruptSnapshotIsNotOverwritten(t *testing.T) {
	sharedCodexFixture(t)
	raw := []byte(`{"plugin:workbuddy/bad":{"provider":"plugin:workbuddy","account":"plugin:workbuddy/bad","user":"x","readAt":"2026-11-12T00:00:00Z","windows":[]},"broken":`)
	if err := os.MkdirAll(filepath.Dir(sharedQuotaReadingsPath()), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(sharedQuotaReadingsPath(), raw, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := sharedQuotaReadings(); !errors.Is(err, ErrSharedQuotaCache) {
		t.Fatalf("corrupt snapshot became readable: %v", err)
	}
	now, _ := os.ReadFile(sharedQuotaReadingsPath())
	if !bytes.Equal(raw, now) {
		t.Fatal("a passive read changed the corrupt snapshot")
	}
}

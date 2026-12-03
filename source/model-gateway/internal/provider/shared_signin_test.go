package provider

import (
	"bytes"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func sharedSignInFixture(t *testing.T, respond func(http.ResponseWriter, *http.Request)) (string, *atomic.Int32) {
	t.Helper()
	home := claudeHome(t)
	CloseSharedSignIns()
	sharedSignInOps.Lock()
	sharedSignInOps.rows = map[string]*sharedSignInOperationState{}
	sharedSignInOps.Unlock()
	signIns.Lock()
	signIns.m = map[string]*signInFlow{}
	signIns.Unlock()
	var calls atomic.Int32
	vendor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if respond != nil {
			respond(w, r)
			return
		}
		sharedSignInToken(w, r)
	}))
	oldToken, oldAddr := codexTokenURL, codexCallbackAddr
	codexTokenURL, codexCallbackAddr = vendor.URL, "127.0.0.1:1455"
	t.Cleanup(func() {
		CloseSharedSignIns()
		vendor.Close()
		codexTokenURL, codexCallbackAddr = oldToken, oldAddr
		sharedSignInOps.Lock()
		sharedSignInOps.rows = map[string]*sharedSignInOperationState{}
		sharedSignInOps.Unlock()
		signIns.Lock()
		signIns.m = map[string]*signInFlow{}
		signIns.Unlock()
	})
	setProxies(t, "codex", "direct", nil)
	return home, &calls
}

func sharedSignInToken(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	user, _, _ := strings.Cut(r.Form.Get("code"), ":")
	if user == "" || r.Form.Get("code_verifier") == "" {
		w.WriteHeader(400)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"id_token":      fakeJWT(map[string]any{"email": user + "@example.invalid", "https://api.openai.com/auth": map[string]any{"chatgpt_plan_type": "plus", "chatgpt_account_id": "acct-" + user}}),
		"access_token":  fakeJWT(map[string]any{"exp": float64(time.Now().Add(time.Hour).Unix())}),
		"refresh_token": "synthetic-refresh-" + r.Form.Get("code"),
	})
}

func sharedSignInStart(t *testing.T, operation, account string) SharedSignInState {
	t.Helper()
	st, err := StartSharedSignIn(operation, "codex", account)
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func sharedSignInCallback(st SharedSignInState, code string) string {
	u, _ := url.Parse(st.Native.URL)
	return u.Query().Get("redirect_uri") + "?" + url.Values{"state": {u.Query().Get("state")}, "code": {code}}.Encode()
}

func sharedSignInWait(t *testing.T, operation string, terminal bool) SharedSignInState {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		st, err := SharedSignInStatus(operation)
		if err != nil {
			t.Fatal(err)
		}
		if !st.Finishing && (!terminal || !sharedSignInPending(st.Native.State)) {
			return st
		}
	}
	t.Fatal("synthetic sign-in did not settle")
	return SharedSignInState{}
}

func sharedSignInComplete(t *testing.T, st SharedSignInState, code string) SharedSignInState {
	t.Helper()
	if _, err := SubmitSharedSignInCallback(st.Operation, sharedSignInCallback(st, code)); err != nil {
		t.Fatal(err)
	}
	return sharedSignInWait(t, st.Operation, true)
}

func TestSharedSignInStoresOnlyNativeAccountAndKeepsLocalCLI(t *testing.T) {
	home, calls := sharedSignInFixture(t, nil)
	local := filepath.Join(home, ".codex", "auth.json")
	if err := os.MkdirAll(filepath.Dir(local), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(local, []byte("synthetic-local-CLI-sentinel"), 0600); err != nil {
		t.Fatal(err)
	}
	config, _ := os.ReadFile(Path())
	st := sharedSignInStart(t, "operation-native-store-001", "")
	if !st.Native.PasteCallback || calls.Load() != 0 {
		t.Fatal("starting must only prepare the native OAuth URL")
	}
	st = sharedSignInComplete(t, st, "one:initial")
	if st.Native.State != "done" || st.Native.Using || calls.Load() != 1 {
		t.Fatal("native token exchange or server-only result differs")
	}
	ls := readLogins()
	if len(ls) != 1 || ls[0].User != "one@example.invalid" || !ls[0].On || ls[0].ID == "" {
		t.Fatal("account not in native login storage")
	}
	got, _ := os.ReadFile(local)
	after, _ := os.ReadFile(Path())
	if string(got) != "synthetic-local-CLI-sentinel" || !bytes.Equal(config, after) {
		t.Fatal("local CLI or provider configuration changed")
	}
	duplicate, err := StartSharedSignIn(st.Operation, "codex", "")
	if err != nil || duplicate.Native.ID != st.Native.ID || duplicate.Native.State != "done" || calls.Load() != 1 {
		t.Fatal("accepted operation was replayed")
	}
}

func TestSharedSignInKeepsCallbackPortAndRejectsCompetingStarts(t *testing.T) {
	_, calls := sharedSignInFixture(t, nil)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	codexCallbackAddr = ln.Addr().String()
	st := sharedSignInStart(t, "operation-pending-001", "")
	if _, err := StartSharedSignIn("operation-pending-002", "codex", ""); !errors.Is(err, ErrSharedSignInBusy) {
		t.Fatal("another client replaced a live flow")
	}
	if _, err := StartSignInWith("codex", SignInOptions{}); !errors.Is(err, ErrSharedSignInBusy) {
		t.Fatal("native CLI entry replaced a live shared flow")
	}
	if got, _ := SharedSignInStatus(st.Operation); got.Native.State != "waiting" || got.Native.ID != st.Native.ID || calls.Load() != 0 {
		t.Fatal("pending flow changed")
	}
	if _, err := StartSharedSignIn(st.Operation, "codex", "codex/another-account"); !errors.Is(err, ErrSharedSignInInput) {
		t.Fatal("operation reused with different intent")
	}
	if _, err := CancelSharedSignIn(st.Operation); err != nil {
		t.Fatal(err)
	}
	if got, err := StartSharedSignIn(st.Operation, "codex", ""); err != nil || got.Native.State != "canceled" {
		t.Fatal("canceled operation replayed")
	}
	// Concurrent new intents still produce exactly one flow.
	var wg sync.WaitGroup
	var started atomic.Int32
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			op := "concurrent-operation-" + string(rune('a'+i))
			if _, err := StartSharedSignIn(op, "codex", ""); err == nil {
				started.Add(1)
			} else if !errors.Is(err, ErrSharedSignInBusy) {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	if started.Load() != 1 {
		t.Fatal("competing start count differs")
	}
}

func TestSharedSignInRenewalPreservesIdentityAndPerAccountChoices(t *testing.T) {
	_, _ = sharedSignInFixture(t, nil)
	st := sharedSignInComplete(t, sharedSignInStart(t, "operation-initial-001", ""), "one:old")
	if st.Native.State != "done" {
		t.Fatal("initial sign-in failed")
	}
	ls := readLogins()
	ls[0].On = false
	ls[0].Order = 23
	ls[0].Paused = true
	ls[0].ID = "stable-original-id"
	if err := writeLogins(ls); err != nil {
		t.Fatal(err)
	}
	setProxies(t, "codex", "direct", map[string]string{"one@example.invalid": "direct"})
	before, _ := os.ReadFile(Path())
	st = sharedSignInComplete(t, sharedSignInStart(t, "operation-renewal-001", "codex/stable-original-id"), "one:new")
	ls = readLogins()
	if st.Native.State != "done" || len(ls) != 1 || ls[0].On || !ls[0].Paused || ls[0].Order != 23 || ls[0].ID != "stable-original-id" || !strings.Contains(string(ls[0].Auth), "synthetic-refresh-one:new") {
		t.Fatal("renewal changed identity, choices or failed to replace credentials")
	}
	after, _ := os.ReadFile(Path())
	if !bytes.Equal(before, after) {
		t.Fatal("renewal changed proxy configuration")
	}
}

func TestSharedSignInRejectsWrongRenewalAndDuplicateAdd(t *testing.T) {
	sharedSignInFixture(t, nil)
	sharedSignInComplete(t, sharedSignInStart(t, "operation-existing-001", ""), "one:old")
	before, _ := os.ReadFile(loginsPath())
	ls := readLogins()
	account := "codex/" + ls[0].ID
	for _, x := range []struct{ operation, account, code string }{{"operation-wrong-user-001", account, "two:new"}, {"operation-duplicate-001", "", "one:new"}} {
		st := sharedSignInComplete(t, sharedSignInStart(t, x.operation, x.account), x.code)
		after, _ := os.ReadFile(loginsPath())
		if st.Native.State != "failed" || !bytes.Equal(before, after) {
			t.Fatal("wrong identity overwrote an existing account")
		}
	}
	st := sharedSignInStart(t, "operation-removed-001", account)
	if err := writeLogins(nil); err != nil {
		t.Fatal(err)
	}
	st = sharedSignInComplete(t, st, "one:resurrect")
	if st.Native.State != "failed" || len(readLogins()) != 0 {
		t.Fatal("renewal resurrected a removed account")
	}
}

func TestSharedSignInCallbackChecksIdentityAndCancellationWins(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	_, calls := sharedSignInFixture(t, func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		select {
		case <-release:
			sharedSignInToken(w, r)
		case <-r.Context().Done():
		}
	})
	st := sharedSignInStart(t, "operation-cancel-001", "")
	wrong := strings.Replace(sharedSignInCallback(st, "one:new"), "state=", "state=wrong", 1)
	if _, err := SubmitSharedSignInCallback(st.Operation, wrong); err != nil {
		t.Fatal(err)
	}
	got := sharedSignInWait(t, st.Operation, false)
	if !got.CallbackRejected || got.Native.State != "waiting" || calls.Load() != 0 {
		t.Fatal("wrong callback reached token exchange")
	}
	if _, err := SubmitSharedSignInCallback(st.Operation, sharedSignInCallback(st, "one:new")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("token exchange not reached")
	}
	if _, err := SubmitSharedSignInCallback(st.Operation, sharedSignInCallback(st, "one:new")); !errors.Is(err, ErrSharedSignInBusy) {
		t.Fatal("callback submitted twice")
	}
	got, err := CancelSharedSignIn(st.Operation)
	if err != nil || got.Native.State != "canceled" {
		t.Fatal("pending exchange prevented cancel")
	}
	close(release)
	got = sharedSignInWait(t, st.Operation, true)
	if got.Native.State != "canceled" || len(readLogins()) != 0 || calls.Load() != 1 {
		t.Fatal("canceled exchange kept an account")
	}
}

func TestSharedSignInTimeoutUnsupportedAndCorruptStoreFailClosed(t *testing.T) {
	sharedSignInFixture(t, nil)
	for _, agent := range []string{"claude", "grok", "gemini", "codex-plugin"} {
		if _, err := StartSharedSignIn("operation-unsupported-001", agent, ""); !errors.Is(err, ErrSharedSignInInput) {
			t.Fatal("unaudited vendor/CLI accepted")
		}
	}
	old := signInTimeout
	signInTimeout = 10 * time.Millisecond
	st := sharedSignInStart(t, "operation-timeout-001", "")
	signInTimeout = old
	st = sharedSignInWait(t, st.Operation, true)
	if st.Native.State != "failed" {
		t.Fatal("timeout not terminal")
	}
	st = sharedSignInStart(t, "operation-corrupt-001", "")
	bad := []byte(`[{"agent":123}]`)
	if err := os.WriteFile(loginsPath(), bad, 0600); err != nil {
		t.Fatal(err)
	}
	st = sharedSignInComplete(t, st, "one:new")
	got, _ := os.ReadFile(loginsPath())
	if st.Native.State != "failed" || !bytes.Equal(got, bad) {
		t.Fatal("corrupt native account file was overwritten")
	}
}

func TestSharedSignInCallbackMetadataConcurrentWithFinish(t *testing.T) {
	// finish replaces st under its mutex. A callback must take that same lock
	// even for the apparently constant Agent field in the replaced struct.
	s := &signInFlow{st: SignInState{Agent: "codex", State: "waiting"}, state: "synthetic-state"}
	u, _ := url.Parse("http://localhost:1455/auth/callback?state=synthetic-state&code=synthetic")
	start, done := make(chan struct{}), make(chan bool)
	go func() { <-start; done <- s.ownCallback(u, "http://localhost:1455/auth/callback") }()
	s.mu.Lock()
	close(start)
	s.st = SignInState{Agent: "codex", State: "canceled"}
	s.mu.Unlock()
	if !<-done {
		t.Fatal("callback identity changed with terminal status")
	}
}

func TestSharedSignInRenewableDirectoryOnlySavedIDsAndCorruptIsUnknown(t *testing.T) {
	home, calls := sharedSignInFixture(t, nil)
	local := filepath.Join(home, ".codex", "auth.json")
	if err := os.MkdirAll(filepath.Dir(local), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(local, []byte("synthetic-local-cli-sentinel"), 0600); err != nil {
		t.Fatal(err)
	}
	ids, err := SharedSignInAccounts()
	if err != nil || ids == nil || len(ids) != 0 || calls.Load() != 0 {
		t.Fatal("local CLI was treated as renewable or a vendor request was made")
	}
	st := sharedSignInStart(t, "renewable-directory-001", "")
	sharedSignInComplete(t, st, "saved:initial")
	ls := readLogins()
	want := "codex/" + loginID(ls[0])
	ls = append(ls, savedLogin{Agent: "claude", ID: "other-provider", User: "other@example.invalid"})
	if err := writeLogins(ls); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(loginsPath())
	ids, err = SharedSignInAccounts()
	after, _ := os.ReadFile(loginsPath())
	if err != nil || len(ids) != 1 || ids[0] != want || !bytes.Equal(before, after) || calls.Load() != 1 {
		t.Fatal("renewal directory changed account data, leaked other provider or called vendor")
	}
	localAfter, _ := os.ReadFile(local)
	if string(localAfter) != "synthetic-local-cli-sentinel" {
		t.Fatal("renewal directory changed local CLI login")
	}
	if err := os.WriteFile(loginsPath(), []byte("{corrupt"), 0600); err != nil {
		t.Fatal(err)
	}
	ids, err = SharedSignInAccounts()
	if !errors.Is(err, ErrSharedSignInUnavailable) || ids != nil {
		t.Fatal("corrupt login store was treated as empty renewable directory")
	}
}

package provider

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func sharedCopilotFixture(t *testing.T, token, user string, device http.HandlerFunc, identity ...http.HandlerFunc) (string, *atomic.Int32) {
	t.Helper()
	home, _ := sharedSignInFixture(t, nil)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	setProxies(t, "copilot", "direct", nil)
	var polls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/device":
			if device != nil {
				device(w, r)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"device_code": "synthetic-private-device", "user_code": "ABCD-1234", "verification_uri": "https://github.com/login/device", "interval": 0})
		case "/token":
			polls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]string{"access_token": token})
		case "/user":
			if len(identity) != 0 {
				identity[0](w, r)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"login": user})
		case "/plan":
			_ = json.NewEncoder(w).Encode(map[string]string{"copilot_plan": "individual"})
		default:
			t.Errorf("unexpected native request path %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	oldDevice, oldToken, oldUser, oldPlan, oldFloor := gitHubDeviceURL, gitHubTokenURL, GitHubUserURL, CopilotUserURL, devicePollFloor
	gitHubDeviceURL, gitHubTokenURL, GitHubUserURL, CopilotUserURL = srv.URL+"/device", srv.URL+"/token", srv.URL+"/user", srv.URL+"/plan"
	devicePollFloor = 10 * time.Millisecond
	t.Cleanup(func() {
		CloseSharedSignIns()
		srv.Close()
		gitHubDeviceURL, gitHubTokenURL, GitHubUserURL, CopilotUserURL, devicePollFloor = oldDevice, oldToken, oldUser, oldPlan, oldFloor
	})
	return home, &polls
}

func TestSharedCopilotSignInCancelWhileIdentityRequestHeld(t *testing.T) {
	held, release := make(chan struct{}), make(chan struct{})
	sharedCopilotFixture(t, "synthetic-late-token", "late-user", nil, func(w http.ResponseWriter, r *http.Request) {
		close(held)
		<-release
		_ = json.NewEncoder(w).Encode(map[string]string{"login": "late-user"})
	})
	t.Cleanup(func() { close(release) })
	st, err := StartSharedSignIn("copilot-operation-cancel-identity", "copilot", "")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-held:
	case <-time.After(3 * time.Second):
		t.Fatal("native identity request did not start")
	}
	if _, err := CancelSharedSignIn(st.Operation); err != nil {
		t.Fatal(err)
	}
	CloseSharedSignIns()
	st, err = SharedSignInStatus(st.Operation)
	if err != nil || st.Native.State != "canceled" || len(readLogins()) != 0 {
		t.Fatal("late identity response saved a canceled account")
	}
}

func TestSharedCopilotSignInSameNameReplacementIsNotRenewed(t *testing.T) {
	held, release := make(chan struct{}), make(chan struct{})
	var releaseOnce sync.Once
	sharedCopilotFixture(t, "synthetic-new-token", "server-user", func(w http.ResponseWriter, r *http.Request) {
		close(held)
		<-release
		_ = json.NewEncoder(w).Encode(map[string]any{"device_code": "private", "user_code": "ABCD-1234", "verification_uri": "https://github.com/login/device"})
	})
	t.Cleanup(func() { releaseOnce.Do(func() { close(release) }) })
	if err := writeLogins([]savedLogin{{ID: "old-id", Agent: "copilot", User: "server-user", Auth: json.RawMessage(`{"oauth_token":"synthetic-old"}`)}}); err != nil {
		t.Fatal(err)
	}
	st, err := StartSharedSignIn("copilot-operation-replaced-id", "copilot", "copilot/old-id")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-held:
	case <-time.After(3 * time.Second):
		t.Fatal("native device request did not start")
	}
	if err := writeLogins([]savedLogin{{ID: "new-id", Agent: "copilot", User: "server-user", Auth: json.RawMessage(`{"oauth_token":"synthetic-replacement"}`)}}); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(loginsPath())
	releaseOnce.Do(func() { close(release) })
	st = sharedSignInWait(t, st.Operation, true)
	after, _ := os.ReadFile(loginsPath())
	if st.Native.State != "failed" || !bytes.Equal(before, after) {
		t.Fatal("same-name replacement inherited a previous account renewal")
	}
}

func TestSharedCopilotSignInKeepsNativeStoreOnly(t *testing.T) {
	home, polls := sharedCopilotFixture(t, "synthetic-oauth-one", "server-user", nil)
	local := filepath.Join(home, ".config", "github-copilot", "apps.json")
	if err := os.MkdirAll(filepath.Dir(local), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(local, []byte("synthetic-editor-sentinel"), 0600); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(Path())
	st, err := StartSharedSignIn("copilot-operation-new-001", "copilot", "")
	if err != nil {
		t.Fatalf("native Copilot device flow is not available: %v", err)
	}
	st = sharedSignInWait(t, st.Operation, true)
	if st.Native.State != "done" || st.Native.Using || polls.Load() != 1 {
		t.Fatalf("unexpected native outcome: %s polls=%d", st.Native.State, polls.Load())
	}
	ls := readLogins()
	if len(ls) != 1 || ls[0].Agent != "copilot" || ls[0].User != "server-user" || ls[0].ID == "" || !ls[0].On || !strings.Contains(string(ls[0].Auth), "synthetic-oauth-one") {
		t.Fatal("native saved account missing")
	}
	after, _ := os.ReadFile(Path())
	got, _ := os.ReadFile(local)
	if !bytes.Equal(before, after) || string(got) != "synthetic-editor-sentinel" {
		t.Fatal("host editor or provider configuration changed")
	}
	again, err := StartSharedSignIn(st.Operation, "copilot", "")
	if err != nil || again.Native.ID != st.Native.ID || polls.Load() != 1 {
		t.Fatal("accepted device authorization was replayed")
	}
}

func TestSharedCopilotSignInRenewalKeepsStableChoices(t *testing.T) {
	sharedCopilotFixture(t, "synthetic-oauth-new", "server-user", nil)
	old := savedLogin{ID: "stable-copilot", Agent: "copilot", User: "server-user", Plan: "old", Order: 17, On: false, Paused: true, Auth: json.RawMessage(`{"oauth_token":"synthetic-old"}`)}
	if err := writeLogins([]savedLogin{old}); err != nil {
		t.Fatal(err)
	}
	st, err := StartSharedSignIn("copilot-operation-renew-001", "copilot", "copilot/stable-copilot")
	if err != nil {
		t.Fatal(err)
	}
	st = sharedSignInWait(t, st.Operation, true)
	ls := readLogins()
	if st.Native.State != "done" || len(ls) != 1 || ls[0].ID != old.ID || ls[0].Order != old.Order || ls[0].On || !ls[0].Paused || !strings.Contains(string(ls[0].Auth), "synthetic-oauth-new") {
		t.Fatal("renewal changed identity or saved choices")
	}
}

func TestSharedCopilotSignInWrongIdentityAndDuplicateFailClosed(t *testing.T) {
	sharedCopilotFixture(t, "synthetic-oauth-new", "other-user", nil)
	if err := writeLogins([]savedLogin{{ID: "kept-user", Agent: "copilot", User: "server-user", Auth: json.RawMessage(`{"oauth_token":"synthetic-kept"}`)}}); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(loginsPath())
	st, err := StartSharedSignIn("copilot-operation-wrong-001", "copilot", "copilot/kept-user")
	if err != nil {
		t.Fatal(err)
	}
	st = sharedSignInWait(t, st.Operation, true)
	after, _ := os.ReadFile(loginsPath())
	if st.Native.State != "failed" || !bytes.Equal(before, after) {
		t.Fatal("a different GitHub identity replaced the saved account")
	}
	if err := writeLogins([]savedLogin{{ID: "kept-other", Agent: "copilot", User: "other-user", Auth: json.RawMessage(`{"oauth_token":"synthetic-kept"}`)}}); err != nil {
		t.Fatal(err)
	}
	before, _ = os.ReadFile(loginsPath())
	st, err = StartSharedSignIn("copilot-operation-duplicate-001", "copilot", "")
	if err != nil {
		t.Fatal(err)
	}
	st = sharedSignInWait(t, st.Operation, true)
	after, _ = os.ReadFile(loginsPath())
	if st.Native.State != "failed" || !bytes.Equal(before, after) {
		t.Fatal("new authorization silently renewed an existing identity")
	}
}

func TestSharedCopilotSignInCancelWhileDeviceRequestHeld(t *testing.T) {
	held, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	sharedCopilotFixture(t, "synthetic-unused", "unused", func(w http.ResponseWriter, r *http.Request) {
		once.Do(func() { close(held) })
		<-release
		_ = json.NewEncoder(w).Encode(map[string]any{"device_code": "late-private", "user_code": "LATE-1234", "verification_uri": "https://github.com/login/device"})
	})
	t.Cleanup(func() { close(release) })
	st, err := StartSharedSignIn("copilot-operation-cancel-001", "copilot", "")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-held:
	case <-time.After(3 * time.Second):
		t.Fatal("native device request did not start")
	}
	if _, err := CancelSharedSignIn(st.Operation); err != nil {
		t.Fatal(err)
	}
	st = sharedSignInWait(t, st.Operation, true)
	if st.Native.State != "canceled" || len(readLogins()) != 0 {
		t.Fatal("canceled device flow wrote an account")
	}
	if _, err := SubmitSharedSignInCallback(st.Operation, "http://localhost:1455/auth/callback?code=not-copilot"); !errors.Is(err, ErrSharedSignInInput) {
		t.Fatal("device flow accepted a pasted callback")
	}
}

func TestSharedCopilotSignInRejectsVendorLinkAndHiddenRenewal(t *testing.T) {
	_, polls := sharedCopilotFixture(t, "synthetic-unused", "unused", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"device_code": "private", "user_code": "ABCD-1234", "verification_uri": "https://unrelated.invalid/login/device"})
	})
	st, err := StartSharedSignIn("copilot-operation-url-001", "copilot", "")
	if err != nil {
		t.Fatal(err)
	}
	st = sharedSignInWait(t, st.Operation, true)
	if st.Native.State != "failed" || polls.Load() != 0 || len(readLogins()) != 0 {
		t.Fatal("untrusted authorization target reached polling or saved storage")
	}
	if err := writeLogins([]savedLogin{{ID: "hidden-copilot", Agent: "copilot", User: "hidden-user", Hidden: "shared-management", Auth: json.RawMessage(`{"oauth_token":"synthetic"}`)}}); err != nil {
		t.Fatal(err)
	}
	if _, err := StartSharedSignIn("copilot-operation-hidden-001", "copilot", "copilot/hidden-copilot"); !errors.Is(err, ErrSharedSignInInput) {
		t.Fatal("hidden account became a renewal target")
	}
}

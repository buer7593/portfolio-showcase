package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/catalog"
)

func sharedCodexFixture(t *testing.T) string {
	t.Helper()
	home, _ := sharedSignInFixture(t, nil)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	return home
}

func sharedCodexAdd(t *testing.T, user string) savedLogin {
	t.Helper()
	st := sharedSignInComplete(t, sharedSignInStart(t, "runtime-signin-operation-"+user, ""), user+":runtime")
	if st.Native.State != "done" {
		t.Fatal("synthetic native authorization did not complete")
	}
	for _, l := range readLogins() {
		if l.Agent == "codex" && l.User == user+"@example.invalid" {
			return l
		}
	}
	t.Fatal("authorized account not saved")
	return savedLogin{}
}

func sharedCodexLocal(t *testing.T, home string) (string, []byte) {
	t.Helper()
	path := filepath.Join(home, ".codex", "auth.json")
	writeFile(t, path, map[string]any{
		"auth_mode": "chatgpt", "tokens": map[string]any{
			"id_token":      fakeJWT(map[string]any{"email": "local@example.invalid", "https://api.openai.com/auth": map[string]any{"chatgpt_plan_type": "pro", "chatgpt_account_id": "local-only"}}),
			"access_token":  fakeJWT(map[string]any{"exp": float64(time.Now().Add(time.Hour).Unix())}),
			"refresh_token": "REPLACE_WITH_YOUR_VALUE", "account_id": "local-only",
		},
	})
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return path, b
}

func TestSharedCodexAuthorizedAccountReachesNativeCatalogAndSigner(t *testing.T) {
	home := sharedCodexFixture(t)
	l := sharedCodexAdd(t, "one")
	if err := catalog.SaveLive("codex", CodexBase, []catalog.Model{{ID: "gpt-5.5", Name: "Synthetic GPT"}}); err != nil {
		t.Fatal(err)
	}
	p, ok := find(All(), "codex")
	if !ok || p.Account == nil || p.Account.User != l.User || !p.On() {
		t.Fatal("saved shared account is absent from native providers without a CLI login")
	}
	found := false
	for _, e := range Catalog() {
		found = found || e.ID == "codex/gpt-5.5"
	}
	if !found {
		t.Fatal("saved account model is absent from native catalog")
	}
	resolved, model, ok := Resolve("codex/gpt-5.5")
	if !ok || model != "gpt-5.5" || resolved.AccountID() != loginID(l) {
		t.Fatal("native resolve lost the saved account identity")
	}
	vendor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("chatgpt-account-id") != "acct-one" || r.Header.Get("Authorization") == "" || r.Header.Get("OpenAI-Beta") != "responses=experimental" {
			t.Error("native signing did not use the shared saved account")
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer vendor.Close()
	req, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, vendor.URL, nil)
	if err := resolved.Account.sign(req.Context(), req, nil); err != nil {
		t.Fatal("native saved-account signer failed")
	}
	resp, err := vendor.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatal("synthetic vendor request failed")
	}
	if _, err := os.Stat(filepath.Join(home, ".codex", "auth.json")); !os.IsNotExist(err) {
		t.Fatal("shared runtime created a local CLI login")
	}
}

func TestSharedCodexReadDoesNotAdoptValidLocalCLI(t *testing.T) {
	home := sharedCodexFixture(t)
	l := sharedCodexAdd(t, "shared")
	path, local := sharedCodexLocal(t, home)
	before, _ := os.ReadFile(loginsPath())
	config, _ := os.ReadFile(Path())
	p, ok := find(All(), "codex")
	if !ok || p.Account == nil || p.Account.User != l.User {
		t.Error("shared runtime selected the machine's valid CLI login")
	}
	for _, a := range Logins("codex") {
		if a.User != l.User || a.Active {
			t.Error("shared account directory exposed an active local CLI login")
		}
	}
	if ok {
		for _, a := range p.AccountIDs() {
			if a.ID != loginID(l) {
				t.Error("shared account IDs adopted a local identity")
			}
		}
	}
	after, _ := os.ReadFile(loginsPath())
	localAfter, _ := os.ReadFile(path)
	configAfter, _ := os.ReadFile(Path())
	if !bytes.Equal(before, after) || !bytes.Equal(local, localAfter) || !bytes.Equal(config, configAfter) {
		t.Fatal("read-only shared discovery changed login or provider bytes")
	}
}

func TestSharedCodexLocalModeStillUsesOriginalCLI(t *testing.T) {
	home := sharedCodexFixture(t)
	sharedCodexAdd(t, "saved")
	path, before := sharedCodexLocal(t, home)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "")
	p, ok := codexAccount(home)
	if !ok || p.Account.User != "local@example.invalid" || !p.On() {
		t.Fatal("ordinary native mode stopped using its own CLI login")
	}
	req, _ := http.NewRequest(http.MethodGet, "https://example.invalid", nil)
	if err := p.Account.sign(context.Background(), req, nil); err != nil || req.Header.Get("chatgpt-account-id") != "local-only" {
		t.Fatal("ordinary native signer changed")
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(before, after) {
		t.Fatal("unexpired local CLI credentials changed")
	}
	var a codexAuth
	if json.Unmarshal(after, &a) != nil || a.Tokens.RefreshToken != "synthetic-local-only" {
		t.Fatal("local synthetic fixture changed")
	}
}

func sharedCodexEdit(t *testing.T, edit func([]savedLogin)) {
	t.Helper()
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls := readLogins()
	edit(ls)
	if err := writeLogins(ls); err != nil {
		t.Fatal(err)
	}
}

func TestSharedCodexPoolKeepsNativeOrderSettingsAndDisabledState(t *testing.T) {
	sharedCodexFixture(t)
	one := sharedCodexAdd(t, "one")
	two := sharedCodexAdd(t, "two")
	three := sharedCodexAdd(t, "three")
	sharedCodexEdit(t, func(ls []savedLogin) {
		for i := range ls {
			switch ls[i].User {
			case one.User:
				ls[i].Order, ls[i].On = 1, false
			case two.User:
				ls[i].Order = 3
			case three.User:
				ls[i].Order = 2
			}
		}
	})
	p, ok := find(All(), "codex")
	if !ok || p.Account.User != three.User || FirstLogin("codex") != three.User {
		t.Fatal("native saved order or disabled first account was ignored")
	}
	p.Models, p.Routing = []string{"gpt-5.5"}, "round-robin"
	p.AccountModels = map[string][]string{accountKey(two.User): {"gpt-5.4"}}
	p.AccountProxies = map[string]string{accountKey(two.User): "direct"}
	p.AccountCaps = map[string]int{accountKey(two.User): 70}
	p.QueueWait = 4
	if err := Save(p); err != nil {
		t.Fatal(err)
	}
	p, _ = find(All(), "codex")
	also := p.AlsoOn()
	if len(also) != 1 || also[0].AccountID() != loginID(two) || len(also[0].AlsoOn()) != 0 {
		t.Fatal("native pool duplicated its primary or lost the second enabled account")
	}
	if !reflect.DeepEqual(p.Models, also[0].Models) || p.Routing != also[0].Routing || also[0].QueueWait != 4 ||
		!reflect.DeepEqual(p.AccountProxies, also[0].AccountProxies) || !reflect.DeepEqual(p.AccountCaps, also[0].AccountCaps) ||
		also[0].AccountServes(two.User, "gpt-5.5") {
		t.Fatal("native provider/account settings were not inherited by the pool")
	}
	sharedCodexEdit(t, func(ls []savedLogin) {
		for i := range ls {
			if ls[i].User == three.User {
				ls[i].Paused = true
			}
		}
	})
	p, _ = find(All(), "codex")
	if p.AccountID() != loginID(two) || len(p.AlsoOn()) != 0 || FirstLogin("codex") != two.User {
		t.Fatal("paused account remained in the shared pool")
	}
	sharedCodexEdit(t, func(ls []savedLogin) {
		for i := range ls {
			ls[i].On = false
		}
	})
	p, ok = find(All(), "codex")
	if !ok || p.On() || p.Ready() || len(p.AlsoOn()) != 0 || len(p.AccountIDs()) != 3 {
		t.Fatal("all-disabled accounts vanished from management or became usable through provider picks")
	}
	if _, _, ok := Resolve("codex/gpt-5.5"); ok || FirstLogin("codex") != "" {
		t.Fatal("all-disabled provider still resolves")
	}
}

func TestSharedCodexStaleIdentityCorruptStoreAndCLIFallbackFailClosed(t *testing.T) {
	home := sharedCodexFixture(t)
	l := sharedCodexAdd(t, "one")
	path, local := sharedCodexLocal(t, home)
	p, _ := find(All(), "codex")
	sharedCodexEdit(t, func(ls []savedLogin) { ls[0].ID = "synthetic-replacement-id" })
	if p.AccountID() != loginID(l) {
		t.Fatal("held provider identity changed to a replacement account with the same name")
	}
	req, _ := http.NewRequest(http.MethodGet, "https://example.invalid", nil)
	if err := p.Account.sign(context.Background(), req, nil); err == nil || req.Header.Get("Authorization") != "" {
		t.Fatal("stale provider signed as a replacement identity")
	}
	if err := SwitchLogin("codex", l.User); err == nil {
		t.Fatal("shared runtime allowed a CLI login switch")
	}
	if _, _, err := codexToken(context.Background(), path); err == nil {
		t.Fatal("shared runtime fell back to valid local CLI credentials")
	}
	bad := []byte(`[{"agent":123}]`)
	if err := os.WriteFile(loginsPath(), bad, 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := find(All(), "codex"); ok || len(Logins("codex")) != 0 {
		t.Fatal("corrupt store was served from last-good credentials")
	}
	if _, _, err := savedLoginToken(context.Background(), "codex", l.User); err == nil {
		t.Fatal("native token refresh accepted a corrupt shared store")
	}
	after, _ := os.ReadFile(loginsPath())
	localAfter, _ := os.ReadFile(path)
	if !bytes.Equal(after, bad) || !bytes.Equal(local, localAfter) {
		t.Fatal("rejected shared actions wrote the protected files")
	}
}

func sharedCodexExpire(t *testing.T) {
	t.Helper()
	sharedCodexEdit(t, func(ls []savedLogin) {
		for i := range ls {
			var a map[string]any
			if json.Unmarshal(ls[i].Auth, &a) != nil {
				t.Fatal("invalid synthetic auth")
			}
			a["tokens"].(map[string]any)["access_token"] = fakeJWT(map[string]any{"exp": time.Now().Add(-time.Hour).Unix()})
			ls[i].Auth, _ = json.Marshal(a)
		}
	})
}

func TestSharedCodexConcurrentNativeRefreshUsesOneSavedRotation(t *testing.T) {
	var calls atomic.Int32
	home, _ := sharedSignInFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") {
			sharedSignInToken(w, r)
			return
		}
		calls.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"access_token":  fakeJWT(map[string]any{"exp": time.Now().Add(time.Hour).Unix()}),
			"refresh_token": "REPLACE_WITH_YOUR_VALUE",
		})
	})
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	l := sharedCodexAdd(t, "one")
	path, local := sharedCodexLocal(t, home)
	config, _ := os.ReadFile(Path())
	sharedCodexExpire(t)
	p, _ := find(All(), "codex")
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			req, _ := http.NewRequest(http.MethodGet, "https://example.invalid", nil)
			if err := p.Account.sign(context.Background(), req, nil); err != nil || req.Header.Get("chatgpt-account-id") != "acct-one" {
				t.Error("native concurrent refresh lost the account")
			}
		}()
	}
	wg.Wait()
	ls := readLogins()
	if calls.Load() != 1 || len(ls) != 1 || ls[0].ID != l.ID || ls[0].Renewed.IsZero() || !strings.Contains(string(ls[0].Auth), "synthetic-rotated-runtime") {
		t.Fatal("native saved token rotation did not persist exactly once")
	}
	after, _ := os.ReadFile(path)
	configAfter, _ := os.ReadFile(Path())
	if !bytes.Equal(local, after) || !bytes.Equal(config, configAfter) {
		t.Fatal("saved token rotation changed the CLI or provider settings")
	}
}

func TestSharedCodexOldRefreshCannotOverwriteNewAuthorization(t *testing.T) {
	for _, refused := range []bool{false, true} {
		name := "success"
		if refused {
			name = "refused"
		}
		t.Run(name, func(t *testing.T) {
			entered, release := make(chan struct{}), make(chan struct{})
			var once sync.Once
			sharedSignInFixture(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") {
					sharedSignInToken(w, r)
					return
				}
				close(entered)
				<-release
				if refused {
					w.WriteHeader(http.StatusUnauthorized)
					return
				}
				_ = json.NewEncoder(w).Encode(map[string]string{
					"access_token":  fakeJWT(map[string]any{"exp": time.Now().Add(time.Hour).Unix()}),
					"refresh_token": "REPLACE_WITH_YOUR_VALUE",
				})
			})
			t.Cleanup(func() { once.Do(func() { close(release) }) })
			t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
			l := sharedCodexAdd(t, "one")
			sharedCodexExpire(t)
			p, _ := find(All(), "codex")
			done := make(chan error, 1)
			go func() {
				req, _ := http.NewRequest(http.MethodGet, "https://example.invalid", nil)
				done <- p.Account.sign(context.Background(), req, nil)
			}()
			select {
			case <-entered:
			case <-time.After(5 * time.Second):
				t.Fatal("native refresh did not reach synthetic vendor")
			}
			st := sharedSignInComplete(t, sharedSignInStart(t, "runtime-reauthorization-001", "codex/"+l.ID), "one:newer")
			if st.Native.State != "done" {
				t.Fatal("concurrent reauthorization did not complete")
			}
			before, _ := os.ReadFile(loginsPath())
			once.Do(func() { close(release) })
			select {
			case err := <-done:
				if err == nil {
					t.Fatal("old refresh remained usable after new authorization")
				}
			case <-time.After(5 * time.Second):
				t.Fatal("native refresh did not settle")
			}
			after, _ := os.ReadFile(loginsPath())
			if !bytes.Equal(before, after) {
				t.Fatal("old refresh overwrote or marked lapsed the newer native authorization")
			}
		})
	}
}

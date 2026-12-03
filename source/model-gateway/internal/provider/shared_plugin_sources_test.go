package provider

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/settings"
)

// The production importer keeps WorkBuddy in Magpie's native plugin stores.
// Shared mode must route those saved accounts without adopting desktop logins
// or repairing either store as a side effect of a catalog read.
func TestSharedSavedWorkBuddySources(t *testing.T) {
	home := sharedCodexFixture(t)
	const spec = "@magpie-community/opencode-workbuddy-auth@0.1.34"
	writeFile(t, filepath.Join(settings.Dir(), "plugins.json"), plugin.List{
		Plugins: []plugin.Entry{{Spec: spec}},
	})
	var rows []savedLogin
	auths := map[string]any{}
	var providers []plugin.Provider
	for _, id := range []string{"workbuddy", WorkBuddyAIID} {
		if err := setMigration(id, func(m *Migration) { m.State = MovePlugin }); err != nil {
			t.Fatal(err)
		}
		user := id + "@synthetic.invalid"
		rows = append(rows, savedLogin{ID: "server-" + id, Agent: "plugin:" + id,
			User: user, Home: id, On: true, Seen: time.Now().UTC().Truncate(time.Second)})
		auths[id] = map[string]any{"type": "oauth", "access": "synthetic-access",
			"refresh": "synthetic-refresh", "uid": "server-" + id, "accountId": user}
		providers = append(providers, plugin.Provider{ID: id, Name: id, Spec: spec,
			NPM: "@ai-sdk/openai-compatible", API: "https://synthetic.invalid/v2",
			Models:   []plugin.Model{{ID: "hy3", NPM: "@ai-sdk/openai-compatible"}},
			Accounts: []plugin.Account{{Key: id, Type: "oauth", AccountID: user}}})
	}
	saveLogins(t, rows...)
	writeFile(t, plugin.AuthPath(), auths)
	plugin.UseCached(providers)
	t.Cleanup(func() { plugin.UseCached(nil) })
	before, _ := os.ReadFile(loginsPath())
	authBefore, _ := os.ReadFile(plugin.AuthPath())
	// Saved native refresh remains available in production, while the
	// desktop bookmark loop must not discover an unrelated local account.
	sharedCodexLocal(t, home)
	t.Setenv("MAGPIE_NO_ACCOUNT_REFRESH", "0")
	rememberLogins(true)
	if after, _ := os.ReadFile(loginsPath()); !bytes.Equal(before, after) {
		t.Fatal("shared refresh adopted a local desktop account")
	}
	calls := 0
	was := pluginOwnUser
	pluginOwnUser = func(string) string { calls++; return "host-only" }
	t.Cleanup(func() { pluginOwnUser = was })

	accounts := Accounts()
	var stale Provider
	for _, id := range []string{"workbuddy", WorkBuddyAIID} {
		p, ok := find(accounts, id)
		if !ok || !p.IsPlugin() || p.Account.User != id+"@synthetic.invalid" {
			t.Fatalf("shared mode lost saved %s plugin account", id)
		}
		if id == "workbuddy" {
			stale = p
		}
		resolved, model, ok := Resolve(id + "/hy3")
		if !ok || model != "hy3" || !resolved.IsPlugin() {
			t.Fatalf("shared mode cannot resolve saved %s model", id)
		}
	}
	if calls != 0 {
		t.Fatal("shared mode discovered a host account")
	}
	writeFile(t, Path(), file{Providers: []Provider{{ID: "workbuddy", Off: true,
		AccountNames: map[string]string{accountKey("workbuddy@synthetic.invalid"): "Server alias"}}}})
	managed, err := SharedAccounts()
	if err != nil || len(managed) != 2 {
		t.Fatal("saved plugin accounts missing from shared management")
	}
	for _, row := range managed {
		if row.Provider == "plugin:workbuddy" && (!row.ProviderOff || row.Alias != "Server alias" || row.ProviderName != "WorkBuddy") {
			t.Fatal("shared plugin projection lost the native provider state")
		}
	}
	after, _ := os.ReadFile(loginsPath())
	authAfter, _ := os.ReadFile(plugin.AuthPath())
	if !bytes.Equal(before, after) || !bytes.Equal(authBefore, authAfter) {
		t.Fatal("shared catalog rewrote native account stores")
	}

	// A saved desktop marker must never become permission to read the host.
	auths["workbuddy"] = map[string]any{"type": "oauth", "source": "desktop"}
	writeFile(t, plugin.AuthPath(), auths)
	if _, ok := find(Accounts(), "workbuddy"); ok {
		t.Fatal("shared mode accepted a desktop credential reference")
	}
	if _, err := stale.Account.transport(httptest.NewRequest("POST", "https://synthetic.invalid/v2/chat/completions", nil)); !errors.Is(err, ErrSharedAccountUnavailable) {
		t.Fatal("stale native route did not reject a desktop marker before starting its host")
	}
	// A corrupt credential store is unknown, never a reason to adopt a host.
	if err := os.WriteFile(plugin.AuthPath(), []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	if len(Accounts()) != 0 {
		t.Fatal("shared mode accepted a malformed plugin credential store")
	}
	// A valid plugin credential without a saved login is not auto-adopted.
	auths["workbuddy"] = map[string]any{"type": "oauth", "access": "synthetic",
		"uid": "unregistered", "accountId": "unregistered"}
	writeFile(t, plugin.AuthPath(), auths)
	writeFile(t, loginsPath(), []savedLogin{})
	if len(Accounts()) != 0 {
		t.Fatal("shared mode adopted an unregistered plugin login")
	}
	raw, _ := os.ReadFile(loginsPath())
	var empty []savedLogin
	if json.Unmarshal(raw, &empty) != nil || len(empty) != 0 {
		t.Fatal("shared lookup populated the native login file")
	}
}

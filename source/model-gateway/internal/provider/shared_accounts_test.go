package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/settings"
)

func sharedAccountsRead(t *testing.T) []savedLogin {
	t.Helper()
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedSignInLogins()
	if err != nil {
		t.Fatal(err)
	}
	return ls
}

func sharedAccountsApply(t *testing.T, action, account string, order ...string) {
	t.Helper()
	if err := ChangeSharedAccount(action, account, order); err != nil {
		t.Fatalf("bounded native %s failed: %v", action, err)
	}
}

func TestSharedAccountsManageSavedPoolWithoutCLIOrSettingsWrites(t *testing.T) {
	home := sharedCodexFixture(t)
	one, two := sharedCodexAdd(t, "one"), sharedCodexAdd(t, "two")
	localPath, local := sharedCodexLocal(t, home)
	other := savedLogin{ID: "synthetic-other", Agent: "claude", User: "other@example.invalid", On: true,
		Auth: json.RawMessage(`{"synthetic":"other-preserved"}`), Home: "synthetic-other-home", Order: 7}
	loginsMu.Lock()
	err := writeLogins(append(readLogins(), other))
	loginsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range sharedAccountsRead(t) {
		if l.ID == other.ID {
			other = l
		}
	}
	config, _ := os.ReadFile(Path())
	sharedAccountsApply(t, "off", "codex/"+one.ID)
	if _, err := sharedCodexLookup(one.ID); err == nil {
		t.Fatal("disabled account remains schedulable")
	}
	sharedCodexEdit(t, func(ls []savedLogin) {
		for i := range ls {
			if ls[i].ID == two.ID {
				ls[i].Paused, ls[i].On = true, false
			}
		}
	})
	sharedAccountsApply(t, "on", "codex/"+two.ID)
	sharedAccountsApply(t, "arrange", "", "codex/"+two.ID, "codex/"+one.ID)
	rows, err := SharedAccounts()
	var codexRows []SharedAccount
	for _, row := range rows {
		if row.Provider == "codex" {
			codexRows = append(codexRows, row)
		}
	}
	if err != nil || len(codexRows) != 2 || codexRows[0].ID != "codex/"+two.ID || !codexRows[0].On || codexRows[0].Paused || codexRows[0].Order != 1 || codexRows[1].On || codexRows[1].Order != 2 {
		t.Fatal("directory lost native order or enabled/paused state")
	}
	for _, l := range sharedAccountsRead(t) {
		switch l.ID {
		case one.ID:
			if !bytes.Equal(l.Auth, one.Auth) {
				t.Fatal("off or arrange modified credentials")
			}
		case two.ID:
			if !bytes.Equal(l.Auth, two.Auth) {
				t.Fatal("on or arrange modified credentials")
			}
		}
	}
	sharedAccountsApply(t, "forget", "codex/"+one.ID)
	sharedAccountsApply(t, "forget", "codex/"+two.ID)
	ls := sharedAccountsRead(t)
	if len(ls) != 1 || !reflect.DeepEqual(ls[0], other) {
		t.Fatal("forget changed the unrelated native account")
	}
	gotLocal, _ := os.ReadFile(localPath)
	gotConfig, _ := os.ReadFile(Path())
	if !bytes.Equal(local, gotLocal) || !bytes.Equal(config, gotConfig) {
		t.Fatal("account management changed local CLI or provider configuration")
	}
	if _, ok := find(All(), "codex"); ok {
		t.Fatal("deleting the last saved account adopted the local CLI login")
	}
}

func TestSharedAccountsManageSavedOtherProviderWithoutLocalAdoption(t *testing.T) {
	sharedCodexFixture(t)
	one := savedLogin{ID: "synthetic-claude-one", Agent: "claude", User: "one@example.invalid",
		Auth: json.RawMessage(`{"access":"synthetic-claude-secret-one"}`), On: true, Order: 1}
	two := savedLogin{ID: "synthetic-claude-two", Agent: "claude", User: "two@example.invalid",
		Auth: json.RawMessage(`{"access":"synthetic-claude-secret-two"}`), On: true, Order: 2}
	loginsMu.Lock()
	err := writeLogins([]savedLogin{one, two})
	loginsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	rows, err := SharedAccounts()
	if err != nil || len(rows) != 2 || rows[0].Provider != "claude" || rows[0].ProviderName != "Claude Code" {
		t.Fatalf("other provider was not projected: %+v, %v", rows, err)
	}
	sharedAccountsApply(t, "off", "claude/"+one.ID)
	sharedAccountsApply(t, "on", "claude/"+two.ID)
	sharedAccountsApply(t, "arrange", "", "claude/"+two.ID, "claude/"+one.ID)
	ls := sharedAccountsRead(t)
	for _, l := range ls {
		if l.Agent == "claude" && l.ID == one.ID && !bytes.Contains(l.Auth, []byte("synthetic-claude-secret-one")) {
			t.Fatal("other-provider account credentials changed")
		}
	}
	sharedAccountsApply(t, "forget", "claude/"+one.ID)
	ls = sharedAccountsRead(t)
	if len(ls) != 1 || ls[0].ID != two.ID || !ls[0].On || ls[0].Order != 1 {
		t.Fatalf("other-provider management did not preserve native state: %+v", ls)
	}
}

func TestSharedAccountsRejectInvalidIdentityAndPartialOrderWithoutWrites(t *testing.T) {
	sharedCodexFixture(t)
	one, two := sharedCodexAdd(t, "one"), sharedCodexAdd(t, "two")
	before, _ := os.ReadFile(loginsPath())
	cases := []struct {
		action, account string
		order           []string
	}{
		{"switch", "codex/" + one.ID, nil}, {"off", "claude/" + one.ID, nil}, {"off", "codex/unknown", nil},
		{"off", "codex/" + one.ID, []string{"codex/" + two.ID}}, {"arrange", "codex/" + one.ID, nil},
		{"arrange", "", nil}, {"arrange", "", []string{"codex/" + one.ID}},
		{"arrange", "", []string{"codex/" + one.ID, "codex/" + one.ID}},
		{"arrange", "", []string{"codex/" + one.ID, "claude/" + two.ID}},
	}
	for _, c := range cases {
		if ChangeSharedAccount(c.action, c.account, c.order) == nil {
			t.Fatal("invalid account operation accepted")
		}
		if after, _ := os.ReadFile(loginsPath()); !bytes.Equal(before, after) {
			t.Fatal("rejected action changed login bytes")
		}
	}
	sharedAccountsApply(t, "off", "codex/"+two.ID)
	before, _ = os.ReadFile(loginsPath())
	if err := ChangeSharedAccount("arrange", "", []string{"codex/" + two.ID, "codex/" + one.ID}); !errors.Is(err, ErrSharedAccountInput) {
		t.Fatal("disabled account silently enabled by order")
	}
	after, _ := os.ReadFile(loginsPath())
	if !bytes.Equal(before, after) {
		t.Fatal("failed first-account order wrote ranks")
	}
}

func TestSharedAccountsStableIdentitySurvivesRenameRejectsReplacement(t *testing.T) {
	sharedCodexFixture(t)
	one := sharedCodexAdd(t, "one")
	sharedCodexEdit(t, func(ls []savedLogin) { ls[0].User = "renamed@example.invalid" })
	sharedAccountsApply(t, "off", "codex/"+one.ID)
	if ls := sharedAccountsRead(t); len(ls) != 1 || ls[0].On || ls[0].User != "renamed@example.invalid" {
		t.Fatal("stable identity lost on native rename")
	}
	sharedCodexEdit(t, func(ls []savedLogin) { ls[0].ID = "synthetic-replacement" })
	before, _ := os.ReadFile(loginsPath())
	for _, action := range []string{"on", "off", "forget"} {
		if err := ChangeSharedAccount(action, "codex/"+one.ID, nil); !errors.Is(err, ErrSharedAccountChanged) {
			t.Fatal("old stable identity targeted a same-name replacement")
		}
	}
	after, _ := os.ReadFile(loginsPath())
	if !bytes.Equal(before, after) {
		t.Fatal("stale account action changed replacement bytes")
	}
}

func TestSharedAccountsRefuseCorruptAmbiguousOrNormalizingStores(t *testing.T) {
	sharedCodexFixture(t)
	one := sharedCodexAdd(t, "one")
	valid, _ := os.ReadFile(loginsPath())
	var row map[string]any
	var rows []map[string]any
	if json.Unmarshal(valid, &rows) != nil {
		t.Fatal("invalid synthetic store")
	}
	row = rows[0]
	duplicate := map[string]any{}
	for k, v := range row {
		duplicate[k] = v
	}
	duplicate["user"], duplicate["auth"] = "another@example.invalid", map[string]any{"synthetic": "different"}
	duplicateID, _ := json.Marshal([]any{row, duplicate})
	duplicateRecord, _ := json.Marshal([]any{row, row})
	legacy, _ := json.Marshal([]any{row, map[string]any{"agent": "dimagent", "id": "legacy-only", "user": "other", "auth": nil}})
	unknown := bytes.Replace(valid, []byte(`"agent": "codex"`), []byte(`"unknownExtension": true, "agent": "codex"`), 1)
	missingID := bytes.Replace(valid, []byte(`"id": "`+one.ID+`",`), nil, 1)
	for _, raw := range [][]byte{[]byte("{broken"), []byte(`{"not":"array"}`), []byte(`null`), duplicateID, duplicateRecord, legacy, unknown, missingID} {
		if err := os.WriteFile(loginsPath(), raw, 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := SharedAccounts(); !errors.Is(err, ErrSharedAccountUnavailable) {
			t.Fatal("ambiguous native state was exposed as manageable")
		}
		if err := ChangeSharedAccount("off", "codex/"+one.ID, nil); !errors.Is(err, ErrSharedAccountUnavailable) {
			t.Fatal("unsafe native store was normalized by a small account operation")
		}
		after, _ := os.ReadFile(loginsPath())
		if !bytes.Equal(raw, after) {
			t.Fatal("rejected store was overwritten")
		}
	}
}

func TestSharedAccountsRequireExplicitSharedRoleAndDiscovery(t *testing.T) {
	sharedCodexFixture(t)
	one := sharedCodexAdd(t, "one")
	before, _ := os.ReadFile(loginsPath())
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "")
	if err := ChangeSharedAccount("off", "codex/"+one.ID, nil); !errors.Is(err, ErrSharedAccountUnavailable) {
		t.Fatal("shared management mutated ordinary native mode")
	}
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	if err := os.WriteFile(settings.Path(), []byte(`{"noAccountDiscovery":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := ChangeSharedAccount("off", "codex/"+one.ID, nil); !errors.Is(err, ErrSharedAccountUnavailable) {
		t.Fatal("shared management overrode discovery opt-out")
	}
	after, _ := os.ReadFile(loginsPath())
	if !bytes.Equal(before, after) {
		t.Fatal("rejected operation wrote native logins")
	}
}

func TestSharedAccountsConcurrentRefreshKeepsManagementEditsAndDeletion(t *testing.T) {
	for _, action := range []string{"off", "arrange", "forget"} {
		t.Run(action, func(t *testing.T) {
			entered, release := make(chan struct{}), make(chan struct{})
			var once sync.Once
			sharedSignInFixture(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") {
					sharedSignInToken(w, r)
					return
				}
				close(entered)
				<-release
				_ = json.NewEncoder(w).Encode(map[string]string{
					"access_token": fakeJWT(map[string]any{"exp": time.Now().Add(time.Hour).Unix()}), "refresh_token": "REPLACE_WITH_YOUR_VALUE"})
			})
			t.Cleanup(func() { once.Do(func() { close(release) }) })
			t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
			one, two := sharedCodexAdd(t, "one"), sharedCodexAdd(t, "two")
			sharedCodexExpire(t)
			done := make(chan error, 1)
			go func() { _, _, err := savedLoginToken(context.Background(), "codex", one.User); done <- err }()
			select {
			case <-entered:
			case <-time.After(5 * time.Second):
				t.Fatal("synthetic refresh did not start")
			}
			if action == "arrange" {
				sharedAccountsApply(t, action, "", "codex/"+two.ID, "codex/"+one.ID)
			} else {
				sharedAccountsApply(t, action, "codex/"+one.ID)
			}
			once.Do(func() { close(release) })
			select {
			case err := <-done:
				if (action == "forget") != (err != nil) {
					t.Fatal("native refresh outcome did not respect deletion")
				}
			case <-time.After(5 * time.Second):
				t.Fatal("native refresh did not settle")
			}
			for _, l := range sharedAccountsRead(t) {
				if l.ID != one.ID {
					continue
				}
				if action == "forget" || action == "off" && l.On || action == "arrange" && l.Order != 2 {
					t.Fatal("refresh lost management edit or resurrected deleted account")
				}
				if !strings.Contains(string(l.Auth), "synthetic-account-management-rotation") {
					t.Fatal("management edit discarded valid native rotation")
				}
			}
		})
	}
}

func TestSharedAccountsRenewalCannotResurrectDeletedIdentity(t *testing.T) {
	sharedCodexFixture(t)
	one := sharedCodexAdd(t, "one")
	st := sharedSignInStart(t, "account-management-pending-renewal", "codex/"+one.ID)
	sharedAccountsApply(t, "forget", "codex/"+one.ID)
	before, _ := os.ReadFile(loginsPath())
	st = sharedSignInComplete(t, st, "one:renewal")
	if st.Native.State != "failed" {
		t.Fatal("pending native renewal accepted a deleted identity")
	}
	after, _ := os.ReadFile(loginsPath())
	if !bytes.Equal(before, after) || len(sharedAccountsRead(t)) != 0 {
		t.Fatal("pending native renewal resurrected deleted account")
	}
}

func TestSharedAccountsNewAuthorizationAfterDeleteCannotReuseIdentity(t *testing.T) {
	sharedCodexFixture(t)
	one := sharedCodexAdd(t, "one")
	sharedAccountsApply(t, "forget", "codex/"+one.ID)
	st := sharedSignInComplete(t, sharedSignInStart(t, "account-management-new-after-delete", ""), "one:new-authorization")
	if st.Native.State != "done" {
		t.Fatal("synthetic fresh authorization did not complete")
	}
	ls := sharedAccountsRead(t)
	if len(ls) != 1 || ls[0].User != one.User || ls[0].ID == one.ID {
		t.Fatal("new authorization reused the deleted native identity and its old access/checkpoint bindings")
	}
	before, _ := os.ReadFile(loginsPath())
	if err := ChangeSharedAccount("forget", "codex/"+one.ID, nil); !errors.Is(err, ErrSharedAccountChanged) {
		t.Fatal("old identity can delete the newly authorized account")
	}
	after, _ := os.ReadFile(loginsPath())
	if !bytes.Equal(before, after) {
		t.Fatal("stale identity changed the new authorization")
	}
}

func TestSharedAccountsNativeBackupFailureLeavesLoginUntouched(t *testing.T) {
	sharedCodexFixture(t)
	one := sharedCodexAdd(t, "one")
	before, _ := os.ReadFile(loginsPath())
	sharedAccountsApply(t, "off", "codex/"+one.ID)
	backup, err := os.ReadFile(loginsPath() + ".bak")
	if err != nil || !bytes.Equal(before, backup) {
		t.Fatal("native exact pre-write backup missing")
	}
	if err := os.Rename(loginsPath()+".bak", loginsPath()+".fixture-previous-bak"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(loginsPath()+".bak", 0700); err != nil {
		t.Fatal(err)
	}
	before, _ = os.ReadFile(loginsPath())
	if err := ChangeSharedAccount("on", "codex/"+one.ID, nil); err == nil {
		t.Fatal("native mutation ignored backup failure")
	}
	after, _ := os.ReadFile(loginsPath())
	if !bytes.Equal(before, after) {
		t.Fatal("backup failure still overwrote native logins")
	}
}

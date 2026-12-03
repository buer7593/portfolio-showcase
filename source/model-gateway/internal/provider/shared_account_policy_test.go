package provider

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
)

func policyFixture(t *testing.T) (savedLogin, savedLogin, string, []byte) {
	t.Helper()
	home := sharedCodexFixture(t)
	one, two := sharedCodexAdd(t, "one"), sharedCodexAdd(t, "two")
	localPath, local := sharedCodexLocal(t, home)
	f, err := read()
	if err != nil {
		t.Fatal(err)
	}
	p, index, err := sharedPolicyProvider(f)
	if err != nil || index < 0 || p.Proxy != "direct" {
		t.Fatal("native sign-in fixture should already have one Codex proxy record")
	}
	f.Providers[index] = Provider{ID: "codex", Proxy: "direct", KeepLogin: false,
		AccountNames: map[string]string{two.User: "Keep other"}, AccountCaps: map[string]int{two.User: 88},
		AccountWindowCaps: map[string]map[string]int{two.User: {"weekly": 70}},
		AccountModels:     map[string][]string{two.User: {"other-model"}}, AccountConcurrency: map[string]int{two.User: 3}}
	if err := store(f); err != nil {
		t.Fatal(err)
	}
	return one, two, localPath, local
}

func applyPolicy(t *testing.T, id, field, value string) SharedAccountPolicy {
	t.Helper()
	p, err := ChangeSharedAccountPolicy("codex/"+id, field, json.RawMessage(value))
	if err != nil {
		t.Fatalf("bounded policy %s failed: %v", field, err)
	}
	return p
}

func TestSharedAccountPolicyNativeConsumptionAndProtectedState(t *testing.T) {
	one, two, localPath, local := policyFixture(t)
	logins, _ := os.ReadFile(loginsPath())
	initial, _, _ := sharedPolicyFile()
	otherBefore := sharedPolicyOf(two, initial.Providers[len(initial.Providers)-1])
	applyPolicy(t, one.ID, "alias", `"  Synthetic\n primary  "`)
	applyPolicy(t, one.ID, "models", `[" model-a ","model-a","model-b"]`)
	applyPolicy(t, one.ID, "cap", `65`)
	applyPolicy(t, one.ID, "window", `{"name":" Weekly ","cap":100}`)
	row := applyPolicy(t, one.ID, "concurrency", `0`)
	if row.Alias != "Synthetic primary" || !reflect.DeepEqual(row.Models, []string{"model-a", "model-b"}) || row.Cap != 65 || row.Windows["weekly"] != 100 || row.Concurrency == nil || *row.Concurrency != 0 {
		t.Fatal("native normalization or explicit zero semantics lost")
	}
	p, err := Find("codex")
	if err != nil || p.AccountName(one.User) != row.Alias || !p.AccountServes(one.User, "model-a") || p.AccountServes(one.User, "unselected") || p.LaneLimit() != 0 {
		t.Fatal("native provider business did not consume saved policies")
	}
	if share, _ := p.CapsOf(one.User).Of("weekly"); share != 0 {
		t.Fatal("100 percent window override must remove that window cap")
	}
	if share, _ := p.CapsOf(one.User).Of("5 hours"); share != 65 {
		t.Fatal("other windows must inherit the account cap")
	}
	rows, err := SharedAccountPolicies()
	if err != nil || len(rows) != 2 || !reflect.DeepEqual(rows[1], otherBefore) {
		t.Fatal("policy update affected the sibling account")
	}
	for _, c := range []struct{ field, value string }{{"alias", `""`}, {"models", `[]`}, {"cap", `0`}, {"window", `{"name":"weekly","cap":0}`}, {"concurrency", `null`}} {
		row = applyPolicy(t, one.ID, c.field, c.value)
	}
	if row.Alias != "" || len(row.Models) != 0 || row.Cap != 0 || len(row.Windows) != 0 || row.Concurrency != nil {
		t.Fatal("native defaults were not restored")
	}
	after, _ := os.ReadFile(loginsPath())
	localAfter, _ := os.ReadFile(localPath)
	if !bytes.Equal(logins, after) || !bytes.Equal(local, localAfter) {
		t.Fatal("policy edit changed authorization or host CLI bytes")
	}
	f, _, _ := sharedPolicyFile()
	if f.Providers[len(f.Providers)-1].Proxy != "direct" || !reflect.DeepEqual(f.Providers[:len(f.Providers)-1], initial.Providers[:len(initial.Providers)-1]) {
		t.Fatal("policy edit changed proxy or other providers")
	}
	if _, err := os.Stat(Path() + ".bak"); err != nil {
		t.Fatal("native persistence did not preserve a backup")
	}
}

func TestSharedAccountPolicyMatchesNativeSetters(t *testing.T) {
	one, _, _, _ := policyFixture(t)
	f, _, _ := sharedPolicyFile()
	limit := 7
	cases := []struct {
		field, value string
		native       func() error
	}{
		{"alias", `"  Native\tName "`, func() error { return SetAccountName("codex", one.User, "  Native\tName ") }},
		{"models", `[" a ","b","a"]`, func() error { return SetAccountModels("codex", one.User, []string{" a ", "b", "a"}) }},
		{"cap", `75`, func() error { return SetAccountCap("codex", one.User, 75) }},
		{"window", `{"name":" Weekly ","cap":40}`, func() error { return SetWindowCap("codex", one.User, " Weekly ", 40) }},
		{"concurrency", `7`, func() error { return SetAccountConcurrency("codex", one.User, &limit) }},
	}
	for _, c := range cases {
		t.Run(c.field, func(t *testing.T) {
			if err := store(f); err != nil {
				t.Fatal(err)
			}
			if err := c.native(); err != nil {
				t.Fatal(err)
			}
			rows, err := SharedAccountPolicies()
			if err != nil {
				t.Fatal(err)
			}
			if err := store(f); err != nil {
				t.Fatal(err)
			}
			got := applyPolicy(t, one.ID, c.field, c.value)
			if !reflect.DeepEqual(got, rows[0]) {
				t.Fatal("shared edit differs from native setter")
			}
		})
	}
}

func TestSharedAccountPolicyRejectsInvalidValuesAndReplacement(t *testing.T) {
	one, _, _, _ := policyFixture(t)
	before, _ := os.ReadFile(Path())
	for _, c := range []struct{ field, value string }{
		{"proxy", `"direct"`}, {"alias", `null`}, {"alias", `"` + strings.Repeat("x", 65) + `"`},
		{"models", `null`}, {"models", `[4]`}, {"cap", `100`}, {"cap", `-1`}, {"cap", `1.5`}, {"cap", `null`},
		{"window", `{"name":"weekly"}`}, {"window", `{"name":" ","cap":50}`}, {"window", `{"name":"weekly","cap":101}`},
		{"window", `{"name":"weekly","cap":1,"cap":2}`}, {"window", `{"name":"weekly","cap":1,"proxy":"direct"}`},
		{"concurrency", `-1`}, {"concurrency", `1001`}, {"concurrency", `"1"`}, {"concurrency", `null {}`},
	} {
		if _, err := ChangeSharedAccountPolicy("codex/"+one.ID, c.field, json.RawMessage(c.value)); !errors.Is(err, ErrSharedAccountInput) {
			t.Fatalf("invalid %s value accepted", c.field)
		}
	}
	sharedCodexEdit(t, func(ls []savedLogin) { ls[0].ID = "synthetic-new-identity" })
	if _, err := ChangeSharedAccountPolicy("codex/"+one.ID, "cap", json.RawMessage(`50`)); !errors.Is(err, ErrSharedAccountChanged) {
		t.Fatal("old stable ID changed the replacement account")
	}
	after, _ := os.ReadFile(Path())
	if !bytes.Equal(before, after) {
		t.Fatal("rejected policy request changed providers")
	}
}

func TestSharedAccountPolicyRejectsUnknownOrAmbiguousDiskWithoutRepair(t *testing.T) {
	one, _, _, _ := policyFixture(t)
	for _, raw := range []string{`null`, `{"providers":[],"future":true}`, `{"providers":[],"providers":[]}`, `{"providers":[{"id":"codex","future":true}]}`, `{"providers":[{"id":"codex"},{"id":"codex"}]}`, `{"providers":`} {
		if err := os.WriteFile(Path(), []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := SharedAccountPolicies(); err == nil {
			t.Fatal("ambiguous policy source displayed as empty")
		}
		if _, err := ChangeSharedAccountPolicy("codex/"+one.ID, "cap", json.RawMessage(`50`)); err == nil {
			t.Fatal("ambiguous policy source overwritten")
		}
		after, _ := os.ReadFile(Path())
		if string(after) != raw {
			t.Fatal("invalid policy file was repaired implicitly")
		}
	}
}

func TestSharedAccountPolicyConcurrentFieldsKeepBothUpdates(t *testing.T) {
	one, _, _, _ := policyFixture(t)
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for _, field := range []string{"cap", "concurrency"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := ChangeSharedAccountPolicy("codex/"+one.ID, field, json.RawMessage(`25`))
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	rows, err := SharedAccountPolicies()
	if err != nil || rows[0].Cap != 25 || rows[0].Concurrency == nil || *rows[0].Concurrency != 25 {
		t.Fatal("concurrent policy edit lost a field")
	}
}

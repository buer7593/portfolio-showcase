package provider

import (
	"bytes"
	"encoding/json"
	"io"
	"maps"
	"os"
	"slices"
	"strings"

	"github.com/yetone/magpie/internal/settings"
)

type SharedAccountPolicy struct {
	ID          string         `json:"id"`
	Alias       string         `json:"alias"`
	Models      []string       `json:"models"`
	Cap         int            `json:"cap"`
	Windows     map[string]int `json:"windows"`
	Concurrency *int           `json:"concurrency"`
}

// Reject ambiguous/unknown disk state rather than make a small edit silently
// normalize it, discard future fields, or adopt a backup generation.
func sharedPolicyJSON(raw []byte, out any) bool {
	d := json.NewDecoder(bytes.NewReader(raw))
	var walk func() bool
	walk = func() bool {
		token, err := d.Token()
		if err != nil {
			return false
		}
		delim, compound := token.(json.Delim)
		if !compound {
			return true
		}
		if delim != '{' && delim != '[' {
			return false
		}
		seen := map[string]bool{}
		for d.More() {
			if delim == '{' {
				key, err := d.Token()
				name, ok := key.(string)
				if err != nil || !ok || seen[name] {
					return false
				}
				seen[name] = true
			}
			if !walk() {
				return false
			}
		}
		end, err := d.Token()
		return err == nil && (delim == '{' && end == json.Delim('}') || delim == '[' && end == json.Delim(']'))
	}
	if !walk() {
		return false
	}
	if _, err := d.Token(); err != io.EOF {
		return false
	}
	d = json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	return d.Decode(out) == nil
}

func sharedPolicyFile() (file, []byte, error) {
	var f file
	st, err := os.Lstat(Path())
	if os.IsNotExist(err) {
		return f, nil, nil
	}
	if err != nil || !st.Mode().IsRegular() || st.Size() > 16<<20 {
		return f, nil, ErrSharedAccountUnavailable
	}
	raw, err := os.ReadFile(Path())
	if err != nil || !bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{")) || !sharedPolicyJSON(raw, &f) {
		return f, nil, ErrSharedAccountUnavailable
	}
	seen := map[string]bool{}
	for _, p := range f.Providers {
		if p.ID == "" || seen[p.ID] {
			return f, nil, ErrSharedAccountUnavailable
		}
		seen[p.ID] = true
	}
	return f, raw, nil
}

func sharedPolicyOf(l savedLogin, p Provider) SharedAccountPolicy {
	k := accountKey(l.User)
	models := slices.Clone(p.AccountModels[k])
	if models == nil {
		models = []string{}
	}
	windows := maps.Clone(p.AccountWindowCaps[k])
	if windows == nil {
		windows = map[string]int{}
	}
	var limit *int
	if n, ok := p.AccountConcurrency[k]; ok {
		limit = &n
	}
	return SharedAccountPolicy{"codex/" + l.ID, p.AccountNames[k], models, p.AccountCaps[k], windows, limit}
}

func sharedPolicyProvider(f file) (Provider, int, error) {
	i := slices.IndexFunc(f.Providers, func(p Provider) bool { return p.ID == "codex" })
	if i < 0 {
		return Provider{ID: "codex"}, i, nil
	}
	p := f.Providers[i]
	if hasEndpoint(p) || p.Key != "" || len(p.Keys) != 0 || p.Account != nil {
		return Provider{}, i, ErrSharedAccountUnavailable
	}
	return p, i, nil
}

func SharedAccountPolicies() ([]SharedAccountPolicy, error) {
	if sharedCodexMode() && settings.AccountDiscoveryOff() {
		return []SharedAccountPolicy{}, nil
	}
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedAccountLogins()
	if err != nil {
		return nil, err
	}
	f, _, err := sharedPolicyFile()
	if err != nil {
		return nil, err
	}
	p, _, err := sharedPolicyProvider(f)
	if err != nil {
		return nil, err
	}
	rows := []SharedAccountPolicy{}
	for _, l := range ls {
		if l.Agent == "codex" {
			rows = append(rows, sharedPolicyOf(l, p))
		}
	}
	return rows, nil
}

// The native edits below are extracted unchanged from SetAccount*; only
// identity resolution and persistence are supplied by the shared boundary.
// Never call Find/Save while holding loginsMu: those rediscover accounts.
func ChangeSharedAccountPolicy(account, field string, value json.RawMessage) (SharedAccountPolicy, error) {
	var zero SharedAccountPolicy
	if !strings.HasPrefix(account, "codex/") || strings.TrimPrefix(account, "codex/") == "" || len(value) > 32<<10 {
		return zero, ErrSharedAccountInput
	}
	var alias string
	var models []string
	var cap int
	var limit *int
	var window struct {
		Name *string `json:"name"`
		Cap  *int    `json:"cap"`
	}
	null := bytes.Equal(bytes.TrimSpace(value), []byte("null"))
	valid := false
	switch field {
	case "alias":
		valid = !null && sharedPolicyJSON(value, &alias)
	case "models":
		valid = !null && sharedPolicyJSON(value, &models) && len(models) <= 4096
	case "cap":
		valid = !null && sharedPolicyJSON(value, &cap)
	case "window":
		valid = !null && sharedPolicyJSON(value, &window) && window.Name != nil && window.Cap != nil
	case "concurrency":
		valid = sharedPolicyJSON(value, &limit)
	}
	if !valid {
		return zero, ErrSharedAccountInput
	}
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedAccountLogins()
	if err != nil {
		return zero, err
	}
	i := slices.IndexFunc(ls, func(l savedLogin) bool { return l.Agent == "codex" && "codex/"+l.ID == account })
	if i < 0 {
		return zero, ErrSharedAccountChanged
	}
	l := ls[i]
	f, before, err := sharedPolicyFile()
	if err != nil {
		return zero, err
	}
	p, index, err := sharedPolicyProvider(f)
	if err != nil {
		return zero, err
	}
	persisted := false
	persist := func(next Provider) error {
		persisted = true
		_, now, err := sharedPolicyFile()
		if err != nil || !bytes.Equal(before, now) {
			return ErrSharedAccountChanged
		}
		if index < 0 {
			f.Providers = append(f.Providers, next)
		} else {
			f.Providers[index] = next
		}
		return store(f)
	}
	switch field {
	case "alias":
		err = setResolvedAccountName(&p, l.User, alias, persist)
	case "models":
		err = setResolvedAccountModels(&p, l.User, models, persist)
	case "cap":
		err = setResolvedAccountCap(&p, l.User, cap, persist)
	case "window":
		err = setResolvedWindowCap(&p, l.User, *window.Name, *window.Cap, persist)
	case "concurrency":
		err = setResolvedAccountConcurrency(&p, l.User, limit, persist)
	}
	if err != nil {
		if !persisted {
			return zero, ErrSharedAccountInput
		}
		return zero, err
	}
	return sharedPolicyOf(l, p), nil
}

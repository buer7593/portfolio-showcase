package provider

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"strings"

	"github.com/yetone/magpie/internal/settings"
)

var (
	ErrSharedAccountInput       = errors.New("shared account request rejected")
	ErrSharedAccountChanged     = errors.New("shared account identity or order changed")
	ErrSharedAccountUnavailable = errors.New("shared account management unavailable")
)

// This is a projection, never an account store. Credentials and settings stay
// in the native login/provider files; callers address saved accounts by ID.
type SharedAccount struct {
	ID, Provider, ProviderName, User, Plan string
	Alias                                  string
	ProviderOff                            bool
	On, Paused                             bool
	Order                                  int
}

func sharedAccountID(agent, id string) string { return agent + "/" + id }

func sharedAccountParts(account string) (agent, id string, ok bool) {
	if strings.ContainsAny(account, "\\") {
		return "", "", false
	}
	i := strings.IndexByte(account, '/')
	if i <= 0 || i == len(account)-1 || strings.IndexByte(account[i+1:], '/') >= 0 {
		return "", "", false
	}
	return account[:i], account[i+1:], true
}

func sharedProviderName(agent string) string {
	switch agent {
	case "codex":
		return "Codex"
	case "claude":
		return "Claude Code"
	case "copilot":
		return "GitHub Copilot"
	case "gemini":
		return "Gemini"
	case "antigravity":
		return "Antigravity"
	case "plugin:workbuddy":
		return "WorkBuddy"
	case "plugin:workbuddy-ai":
		return "WorkBuddy AI"
	default:
		return agent
	}
}

// Hold loginsMu. Do not let a small management action also normalize legacy
// records, drop unknown fields, or settle another provider's renamed account.
func sharedAccountLogins() ([]savedLogin, error) {
	if !sharedCodexMode() || settings.AccountDiscoveryOff() {
		return nil, ErrSharedAccountUnavailable
	}
	raw, err := os.ReadFile(loginsPath())
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil || !bytes.HasPrefix(bytes.TrimSpace(raw), []byte("[")) {
		return nil, ErrSharedAccountUnavailable
	}
	var disk []savedLogin
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&disk) != nil || !validLogins(raw) {
		return nil, ErrSharedAccountUnavailable
	}
	ls, err := sharedSignInLogins()
	if err != nil || !reflect.DeepEqual(disk, ls) {
		return nil, ErrSharedAccountUnavailable
	}
	ids, users := map[string]bool{}, map[string]bool{}
	for _, l := range ls {
		if l.ID == "" || l.was != "" || strings.TrimSpace(l.Agent) == "" || strings.ContainsAny(l.Agent, "/\\") {
			return nil, ErrSharedAccountUnavailable
		}
		key := l.Agent + "\x00" + l.ID
		userKey := l.Agent + "\x00" + accountKey(l.User)
		if strings.TrimSpace(l.User) == "" || strings.ContainsAny(l.ID, "/\\") || ids[key] || users[userKey] {
			return nil, ErrSharedAccountUnavailable
		}
		ids[key], users[userKey] = true, true
	}
	return ls, nil
}

func SharedAccounts() ([]SharedAccount, error) {
	if sharedCodexMode() && settings.AccountDiscoveryOff() {
		return []SharedAccount{}, nil
	}
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedAccountLogins()
	if err != nil {
		return nil, err
	}
	f, err := read()
	if err != nil {
		return nil, ErrSharedAccountUnavailable
	}
	picks := map[string]Provider{}
	for _, p := range f.Providers {
		picks[p.ID] = p
	}
	rows := []SharedAccount{}
	for _, l := range ls {
		if l.Hidden != "" {
			continue
		}
		providerID := l.Agent
		if id, ok := strings.CutPrefix(l.Agent, "plugin:"); ok {
			providerID = PluginID(id)
		}
		p := picks[providerID]
		rows = append(rows, SharedAccount{ID: sharedAccountID(l.Agent, l.ID), Provider: l.Agent,
			ProviderName: sharedProviderName(l.Agent), User: l.User, Plan: l.Plan,
			Alias: p.AccountNames[accountKey(l.User)], ProviderOff: p.Off || p.Hidden,
			On: l.On, Paused: l.Paused, Order: l.Order})
	}
	return rows, nil
}

// Resolve identity and mutate under the same native cross-process mutex.
// None of these paths switch a CLI, reseat agents, or rewrite their catalogs.
func ChangeSharedAccount(action, account string, order []string) error {
	if action != "on" && action != "off" && action != "forget" && action != "arrange" {
		return ErrSharedAccountInput
	}
	if action == "arrange" {
		if account != "" || len(order) == 0 {
			return ErrSharedAccountInput
		}
	} else if account == "" || len(order) != 0 {
		return ErrSharedAccountInput
	}
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedAccountLogins()
	if err != nil {
		return err
	}
	agent := ""
	if action != "arrange" {
		var ok bool
		agent, account, ok = sharedAccountParts(account)
		if !ok {
			return ErrSharedAccountInput
		}
	} else {
		var ok bool
		agent, _, ok = sharedAccountParts(order[0])
		if !ok {
			return ErrSharedAccountInput
		}
	}
	available, byID := []string{}, map[string]int{}
	for i, l := range ls {
		if l.Agent == agent && l.Hidden == "" {
			id := sharedAccountID(agent, l.ID)
			available = append(available, id)
			byID[id] = i
		}
	}
	if action == "arrange" {
		if validateAccountOrder(available, order) != nil {
			return ErrSharedAccountChanged
		}
		for _, id := range order {
			rowAgent, _, ok := sharedAccountParts(id)
			if !ok || rowAgent != agent {
				return ErrSharedAccountInput
			}
		}
		first := ls[byID[order[0]]]
		if !first.On || first.Paused {
			return ErrSharedAccountInput
		}
		users := make([]string, len(order))
		for i, id := range order {
			users[i] = ls[byID[id]].User
		}
		_, err = setLoginOrderLocked(ls, agent, users)
		return err
	}
	i, ok := byID[sharedAccountID(agent, account)]
	if !ok {
		return ErrSharedAccountChanged
	}
	if action == "forget" {
		return forgetSharedLoginLocked(ls, agent, i)
	}
	ls[i].On = action == "on"
	if action == "on" {
		ls[i].Paused = false
	}
	return writeLogins(ls)
}

// Shared management edits only the server-owned login projection. It never
// adopts or rewrites a local CLI credential, even when a row represents the
// same user as a local sign-in.
func forgetSharedLoginLocked(ls []savedLogin, agent string, index int) error {
	if ls[index].own() {
		ls[index].Hidden, ls[index].First, ls[index].On, ls[index].Paused = "shared-management", false, false, false
		return writeLogins(ls)
	}
	return writeLogins(append(ls[:index], ls[index+1:]...))
}

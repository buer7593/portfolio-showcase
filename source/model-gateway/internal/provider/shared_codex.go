package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
)

var errSharedCodexUnavailable = errors.New("shared Codex account is unavailable or changed; reload its native state")

// This is a process role, not a request-local switch. Desktop/local discovery
// retains the upstream behavior; a shared server never adopts a Codex CLI login.
func sharedCodexMode() bool { return os.Getenv("MAGPIE_SHARED_MANAGEMENT") == "1" }

type sharedCodexState struct {
	id          string
	lead, ready bool
}

func sharedCodexSaved() ([]savedLogin, error) {
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedSignInLogins()
	if err != nil {
		return nil, err
	}
	var out []savedLogin
	for _, l := range ls {
		if l.Agent == "codex" && l.User != "" {
			out = append(out, l)
		}
	}
	return out, nil
}

func sharedCodexCanServe(l savedLogin) bool {
	var a codexAuth
	return l.On && !l.Paused && l.Lapsed == "" && l.Refused == "" &&
		json.Unmarshal(l.Auth, &a) == nil && a.AuthMode != "apikey" && a.Tokens.AccessToken != ""
}

func sharedCodexFirst(ls []savedLogin) int {
	for i, l := range ls {
		if sharedCodexCanServe(l) {
			return i
		}
	}
	return -1
}

func sharedCodexLogins() []Login {
	ls, err := sharedCodexSaved()
	if err != nil {
		return nil
	}
	first := sharedCodexFirst(ls)
	out := make([]Login, 0, len(ls))
	for i, l := range ls {
		out = append(out, Login{Agent: l.Agent, User: l.User, Plan: l.Plan, Seen: l.Seen,
			On: l.On, Paused: l.Paused, Lapsed: revokedLapse(l), first: i == first})
	}
	return out
}

func sharedCodexAccount() (Provider, bool) {
	ls, err := sharedCodexSaved()
	if err != nil || len(ls) == 0 || !SharedSignInAvailable() {
		return Provider{}, false
	}
	first := sharedCodexFirst(ls)
	if first < 0 {
		// Keep disabled accounts visible for management without making a ready
		// provider. Provider picks must not turn this placeholder back on.
		first = 0
	}
	return sharedCodexProvider(ls[first], true), true
}

func sharedCodexProvider(l savedLogin, lead bool) Provider {
	id := loginID(l)
	a := &Account{Agent: "codex", User: l.User, Plan: l.Plan, Stream: true,
		sharedCodex: &sharedCodexState{id: id, lead: lead, ready: sharedCodexCanServe(l)}}
	a.token = func(ctx context.Context) (string, error) {
		tok, _, err := sharedCodexToken(ctx, id)
		return tok, err
	}
	a.sign = codexSign(func(ctx context.Context) (string, string, error) { return sharedCodexToken(ctx, id) })
	return codexProvider(a)
}

func sharedCodexAlsoOn(p Provider) []Provider {
	if !p.Account.sharedCodex.lead {
		return nil
	}
	ls, err := sharedCodexSaved()
	if err != nil {
		return nil
	}
	var out []Provider
	for _, l := range ls {
		if loginID(l) != p.Account.sharedCodex.id && sharedCodexCanServe(l) {
			out = append(out, sharedCodexProvider(l, false))
		}
	}
	return out
}

func sharedCodexLookup(id string) (savedLogin, error) {
	ls, err := sharedCodexSaved()
	if err == nil {
		for _, l := range ls {
			if loginID(l) == id && sharedCodexCanServe(l) {
				return l, nil
			}
		}
	}
	return savedLogin{}, errSharedCodexUnavailable
}

func sharedCodexToken(ctx context.Context, id string) (string, string, error) {
	l, err := sharedCodexLookup(id)
	if err != nil {
		return "", "", err
	}
	tok, account, err := savedLoginToken(ctx, "codex", l.User)
	if err != nil {
		return "", "", err
	}
	current, err := sharedCodexLookup(id)
	if err != nil || current.User != l.User {
		return "", "", errSharedCodexUnavailable
	}
	return tok, account, nil
}

// Called under the native login mutex. Refresh still uses the upstream token
// mutex, proxy, exchange and persistence; only the shared ownership check is new.
func sharedRefreshLogins(agent string) ([]savedLogin, error) {
	if sharedCodexMode() && agent == "codex" {
		return sharedSignInLogins()
	}
	return readLogins(), nil
}

func sharedCodexRefreshMatches(ls []savedLogin, expected savedLogin) bool {
	for _, l := range ls {
		if l.Agent == "codex" && loginID(l) == loginID(expected) &&
			strings.EqualFold(l.User, expected.User) && bytes.Equal(l.Auth, expected.Auth) {
			return true
		}
	}
	return false
}

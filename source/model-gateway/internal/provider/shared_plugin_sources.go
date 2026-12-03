package provider

import (
	"encoding/json"
	"os"
	"slices"
	"strings"

	"github.com/yetone/magpie/internal/plugin"
)

// Shared WorkBuddy subscriptions use the native plugin and the server's
// explicitly saved logins. The desktop discovery path normalizes and adopts
// plugin accounts; none of those writes or host lookups belongs to a shared
// catalog read. Other plugins need their own saved-source boundary first.
func sharedPluginLogins(pp plugin.Provider) []pluginLogin {
	if pp.ID != "workbuddy" && pp.ID != WorkBuddyAIID {
		return nil
	}
	raw, err := os.ReadFile(plugin.AuthPath())
	if err != nil {
		return nil
	}
	var auths map[string]map[string]any
	if json.Unmarshal(raw, &auths) != nil {
		return nil
	}
	loginsMu.Lock()
	ls, err := sharedAccountLogins()
	loginsMu.Unlock()
	if err != nil {
		return nil
	}
	ls = slices.Clone(ls)
	slices.SortStableFunc(ls, func(a, b savedLogin) int {
		if a.First != b.First {
			if a.First {
				return -1
			}
			return 1
		}
		if a.Order < b.Order {
			return -1
		}
		if a.Order > b.Order {
			return 1
		}
		return 0
	})
	var out []pluginLogin
	for _, l := range ls {
		if l.Agent != pluginAgent(pp) || !l.On || l.Paused || l.Hidden != "" || l.Lapsed != "" || l.Refused != "" {
			continue
		}
		a, ok := auths[l.Home]
		if !ok || a["type"] != "oauth" || str(a["source"]) != "" || str(a["access"]) == "" || str(a["uid"]) == "" {
			continue
		}
		for _, account := range pp.Accounts {
			if account.Key != l.Home || account.Type != "oauth" ||
				str(a["accountId"]) != l.User || account.AccountID != l.User ||
				(l.Home != pp.ID && !strings.HasPrefix(l.Home, pp.ID+"#")) {
				continue
			}
			out = append(out, pluginLogin{
				sideLogin: sideLogin{Login: Login{Agent: l.Agent, User: l.User, Plan: l.Plan,
					Seen: l.Seen, Active: len(out) == 0, On: true}, saved: l},
				acct: account,
			})
			break
		}
	}
	return out
}

func sharedPluginReady(pp plugin.Provider, key string) bool {
	for _, l := range sharedPluginLogins(pp) {
		if l.acct.Key == key {
			return true
		}
	}
	return false
}

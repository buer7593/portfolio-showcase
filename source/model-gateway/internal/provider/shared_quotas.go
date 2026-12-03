package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/yetone/magpie/internal/settings"
)

var (
	ErrSharedQuotaBusy  = errors.New("shared quota read already in progress")
	ErrSharedQuotaRead  = errors.New("shared quota read failed; previous reading was not refreshed")
	ErrSharedQuotaCache = errors.New("shared quota persistence could not be verified")
	sharedQuotaRead     sync.Mutex
)

type SharedQuota struct {
	Quota
	Account     string `json:"account,omitempty"`
	Refreshable bool   `json:"refreshable"`
}

// Hold loginsMu. The identity and provider boundary are checked again after
// the network read, before any reading can enter the native cache.
func sharedQuotaAccount(account string) (savedLogin, codexAuth, error) {
	var auth codexAuth
	if !strings.HasPrefix(account, "codex/") || strings.Count(account, "/") != 1 {
		return savedLogin{}, auth, ErrSharedAccountInput
	}
	ls, err := sharedAccountLogins()
	if err != nil {
		return savedLogin{}, auth, err
	}
	for _, p := range load().Providers {
		if p.ID == "codex" && (p.Off || p.Hidden) {
			return savedLogin{}, auth, ErrSharedAccountUnavailable
		}
	}
	for _, l := range ls {
		if l.Agent != "codex" || "codex/"+l.ID != account {
			continue
		}
		if !sharedCodexCanServe(l) || json.Unmarshal(l.Auth, &auth) != nil {
			return savedLogin{}, auth, ErrSharedAccountUnavailable
		}
		if auth.Tokens.AccountID == "" {
			auth.Tokens.AccountID = claimString(jwtClaims(auth.Tokens.IDToken), "https://api.openai.com/auth", "chatgpt_account_id")
		}
		// This action reads allowance only. It never renews tokens, authorizes
		// an account, switches a CLI, or spends a reset credit.
		exp, _ := jwtClaims(auth.Tokens.AccessToken)["exp"].(float64)
		if auth.Tokens.AccountID == "" || (exp != 0 && time.Until(time.Unix(int64(exp), 0)) <= 30*time.Second) {
			return savedLogin{}, auth, ErrSharedAccountUnavailable
		}
		return l, auth, nil
	}
	return savedLogin{}, auth, ErrSharedAccountChanged
}

func sharedQuotaLoginLocked(ls []savedLogin, account string) (savedLogin, error) {
	agent, id, ok := sharedAccountParts(account)
	if !ok {
		return savedLogin{}, ErrSharedAccountInput
	}
	if agent != "copilot" {
		return savedLogin{}, ErrSharedAccountUnavailable
	}
	f, err := read()
	if err != nil || Moved(agent) {
		return savedLogin{}, ErrSharedAccountUnavailable
	}
	for _, p := range f.Providers {
		if p.ID == agent && (p.Off || p.Hidden) {
			return savedLogin{}, ErrSharedAccountUnavailable
		}
	}
	for _, l := range ls {
		if l.Agent != agent || l.ID != id {
			continue
		}
		if !l.On || l.Paused || l.Lapsed != "" || l.Refused != "" || l.Hidden != "" || l.Home != "" {
			return savedLogin{}, ErrSharedAccountUnavailable
		}
		if _, valid := copilotSaved(l); !valid {
			return savedLogin{}, ErrSharedAccountUnavailable
		}
		return l, nil
	}
	return savedLogin{}, ErrSharedAccountChanged
}

func sharedQuotaLogin(account string) (savedLogin, error) {
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedAccountLogins()
	if err != nil {
		return savedLogin{}, err
	}
	return sharedQuotaLoginLocked(ls, account)
}

// Only explicit saved credentials reach the native vendor reader. loginQuota
// also discovers host CLIs and may renew credentials, so it is not this path.
func refreshSharedSavedQuota(ctx context.Context, account string) (SharedQuota, error) {
	l, err := sharedQuotaLogin(account)
	if err != nil {
		return SharedQuota{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	ctx, _ = quotaReading(Asked(ctx))
	ctx = ViaLogin(ctx, l.Agent, l.User)
	if ctx.Err() != nil {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	auth, _ := copilotSaved(l)
	q := copilotSubscriptionUsage(ctx, auth.Token, auth.Host)
	if q.Error != "" || (len(q.Windows) == 0 && q.Balance == "") || ctx.Err() != nil {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	q.SharedAccount, q.User = account, l.User
	q = readNow(q)
	loginsMu.Lock()
	ls, currentErr := sharedAccountLogins()
	current, identityErr := sharedQuotaLoginLocked(ls, account)
	if currentErr != nil || identityErr != nil || current.User != l.User || !bytes.Equal(current.Auth, l.Auth) {
		loginsMu.Unlock()
		return SharedQuota{}, ErrSharedAccountChanged
	}
	if ctx.Err() != nil {
		loginsMu.Unlock()
		return SharedQuota{}, ErrSharedQuotaRead
	}
	q = keepReading(ctx, q, l.User)
	loginsMu.Unlock()
	if ctx.Err() != nil {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	raw, err := os.ReadFile(lastQuotasPath())
	var disk map[string]lastQuota
	if err != nil || json.Unmarshal(raw, &disk) != nil {
		return SharedQuota{}, ErrSharedQuotaCache
	}
	kept := disk[l.Agent+"/"+strings.ToLower(l.User)].Q
	if kept.SharedAccount != account || kept.ReadAt == nil || q.ReadAt == nil || !kept.ReadAt.Equal(*q.ReadAt) {
		return SharedQuota{}, ErrSharedQuotaCache
	}
	if err := keepSharedQuotaReading(q); err != nil {
		return SharedQuota{}, err
	}
	return sharedQuotaCard(q, account, true, time.Now()), nil
}

// sharedPluginQuotaAccount resolves the server's saved stable identity to
// the plugin sign-in that actually serves it. Plugin providers keep their
// credentials in plugin-auth.json and their public account list in
// logins.json; pluginLoginQuota deliberately joins the two so this path
// cannot fall back to a host CLI or a same-named desktop sign-in.
func sharedPluginQuotaAccount(account string) (savedLogin, pluginLogin, error) {
	agent, id, ok := sharedAccountParts(account)
	if !ok || !strings.HasPrefix(agent, "plugin:") {
		return savedLogin{}, pluginLogin{}, ErrSharedAccountInput
	}
	loginsMu.Lock()
	ls, err := sharedAccountLogins()
	loginsMu.Unlock()
	if err != nil {
		return savedLogin{}, pluginLogin{}, err
	}
	var saved savedLogin
	for _, l := range ls {
		if l.Agent != agent || l.ID != id {
			continue
		}
		saved = l
		break
	}
	if saved.ID == "" {
		return savedLogin{}, pluginLogin{}, ErrSharedAccountChanged
	}
	if !saved.On || saved.Paused || saved.Hidden != "" || saved.Lapsed != "" ||
		saved.Refused != "" || saved.Home == "" {
		return savedLogin{}, pluginLogin{}, ErrSharedAccountUnavailable
	}

	pp, ok := pluginOfAgent(agent)
	if !ok || !pp.Usage || !pp.SignedIn {
		return savedLogin{}, pluginLogin{}, ErrSharedAccountUnavailable
	}
	f, err := read()
	if err != nil {
		return savedLogin{}, pluginLogin{}, ErrSharedAccountUnavailable
	}
	for _, p := range f.Providers {
		if p.ID == PluginID(pp.ID) && (p.Off || p.Hidden) {
			return savedLogin{}, pluginLogin{}, ErrSharedAccountUnavailable
		}
	}
	for _, current := range sharedPluginLogins(pp) {
		if current.saved.Agent == saved.Agent && current.saved.ID == saved.ID &&
			current.saved.Home == saved.Home && current.User == saved.User {
			return saved, current, nil
		}
	}
	return savedLogin{}, pluginLogin{}, ErrSharedAccountChanged
}

// refreshSharedPluginQuota asks only the plugin account the saved stable ID
// identifies. The plugin may renew its own OAuth token while reading usage;
// the account identity, provider state and sign-in key are checked again
// before the reading is committed.
func refreshSharedPluginQuota(ctx context.Context, account string) (SharedQuota, error) {
	l, _, err := sharedPluginQuotaAccount(account)
	if err != nil {
		return SharedQuota{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	ctx, _ = quotaReading(Asked(ctx))
	if ctx.Err() != nil {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	q := pluginLoginQuota(ctx, Login{Agent: l.Agent, User: l.User, Plan: l.Plan})
	if ctx.Err() != nil || q.Error != "" ||
		(len(q.Windows) == 0 && q.Balance == "") {
		return SharedQuota{}, ErrSharedQuotaRead
	}

	// Shared management identifies a card by its saved account boundary.
	// The plugin's own provider id remains in Name/Icon and the usage
	// projection; Provider follows logins.json so a WorkBuddy account and
	// a WorkBuddy AI account can never share a cache entry.
	q.Provider, q.User = l.Agent, l.User
	q.SharedAccount = account
	q = readNow(q)
	current, _, err := sharedPluginQuotaAccount(account)
	if err != nil || current.User != l.User || current.Home != l.Home {
		return SharedQuota{}, ErrSharedAccountChanged
	}
	if ctx.Err() != nil {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	if err := keepSharedQuotaReading(q); err != nil {
		return SharedQuota{}, err
	}
	return sharedQuotaCard(q, account, true, time.Now()), nil
}

// RefreshSharedQuota reuses the native Codex reader and native quota cache,
// not the whole-page reader, which also discovers this machine's other CLIs.
func RefreshSharedQuota(ctx context.Context, account string) (SharedQuota, error) {
	if !sharedQuotaRead.TryLock() {
		return SharedQuota{}, ErrSharedQuotaBusy
	}
	defer sharedQuotaRead.Unlock()
	agent, _, ok := sharedAccountParts(account)
	if !ok {
		return SharedQuota{}, ErrSharedAccountInput
	}
	if strings.HasPrefix(agent, "plugin:") {
		return refreshSharedPluginQuota(ctx, account)
	}
	if agent != "codex" {
		return refreshSharedSavedQuota(ctx, account)
	}
	loginsMu.Lock()
	l, auth, err := sharedQuotaAccount(account)
	loginsMu.Unlock()
	if err != nil {
		return SharedQuota{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	ctx, _ = quotaReading(Asked(ctx))
	ctx = ViaLogin(ctx, "codex", l.User)
	if ctx.Err() != nil {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	q := SubscriptionQuota{Provider: "codex", Name: "Codex", Icon: "codex-color", User: l.User,
		Plan: l.Plan, SharedAccount: account, Windows: []QuotaWindow{}}
	plan, windows, resets, balance, held, err := codexWindows(ctx, auth.Tokens.AccessToken, auth.Tokens.AccountID)
	if err != nil || ctx.Err() != nil || (len(windows) == 0 && balance == "") {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	q.Windows, q.Resets, q.Balance, q.Held = windows, resets, balance, held
	if plan != "" {
		q.Plan = plan
	}
	q = readNow(q)
	loginsMu.Lock()
	defer loginsMu.Unlock()
	current, _, err := sharedQuotaAccount(account)
	if err != nil || current.User != l.User || !bytes.Equal(current.Auth, l.Auth) {
		return SharedQuota{}, ErrSharedAccountChanged
	}
	if ctx.Err() != nil {
		return SharedQuota{}, ErrSharedQuotaRead
	}
	q = keepReading(ctx, q, l.User)
	// The upstream cache's disk write is best-effort. Do not report durable
	// success if it failed, or if a newer unbound reading won the cache race.
	raw, err := os.ReadFile(lastQuotasPath())
	var disk map[string]lastQuota
	if err != nil || json.Unmarshal(raw, &disk) != nil || q.SharedAccount != account {
		return SharedQuota{}, ErrSharedQuotaCache
	}
	kept := disk["codex/"+strings.ToLower(l.User)].Q
	if kept.SharedAccount != account || kept.ReadAt == nil || q.ReadAt == nil || !kept.ReadAt.Equal(*q.ReadAt) {
		return SharedQuota{}, ErrSharedQuotaCache
	}
	if err := keepSharedQuotaReading(q); err != nil {
		return SharedQuota{}, err
	}
	return sharedQuotaCard(q, account, true, time.Now()), nil
}

func sharedQuotaCard(q SubscriptionQuota, account string, refreshable bool, now time.Time) SharedQuota {
	return SharedQuota{Quota: quotaReport([]SubscriptionQuota{q}, nil, nil, now)[0], Account: account, Refreshable: refreshable}
}

// SharedQuotaReport projects the existing native cache. An old username-only
// entry is never attributed to a replacement account with the same name.
func SharedQuotaReport(now time.Time) ([]SharedQuota, error) {
	out := []SharedQuota{}
	if settings.AccountDiscoveryOff() {
		return out, nil
	}
	readings, err := sharedQuotaReadings()
	if err != nil {
		return nil, err
	}
	loginsMu.Lock()
	ls, err := sharedAccountLogins()
	loginsMu.Unlock()
	if err != nil {
		return nil, err
	}
	managed := map[string]bool{}
	for _, l := range ls {
		managed[l.Agent+"/"+strings.ToLower(l.User)] = true
	}
	for _, q := range KeptQuotaReport(now) {
		if q.Kind != "subscription" && !managed[q.Provider+"/"+strings.ToLower(q.User)] {
			out = append(out, SharedQuota{Quota: q})
		}
	}
	for _, l := range ls {
		if l.Hidden != "" {
			continue
		}
		account := sharedAccountID(l.Agent, l.ID)
		q := SubscriptionQuota{Provider: l.Agent, Name: sharedProviderName(l.Agent), User: l.User, Plan: l.Plan, Windows: []QuotaWindow{}}
		lastQuotas.Lock()
		lastQuotas.load()
		if kept, ok := lastQuotas.reported(l.Agent + "/" + strings.ToLower(l.User)); ok && kept.SharedAccount == account {
			q = kept
		}
		lastQuotas.Unlock()
		if q.SharedAccount != account {
			if kept, ok := readings[account]; ok && kept.Provider == l.Agent && kept.User == l.User {
				q = kept
			}
		}
		refreshable := false
		if strings.HasPrefix(l.Agent, "plugin:") {
			_, _, err = sharedPluginQuotaAccount(account)
			refreshable = err == nil
		} else if l.Agent == "codex" {
			loginsMu.Lock()
			_, _, err = sharedQuotaAccount(account)
			loginsMu.Unlock()
			refreshable = err == nil
		} else {
			_, err = sharedQuotaLoginLocked(ls, account)
			refreshable = err == nil
		}
		out = append(out, sharedQuotaCard(q, account, refreshable, now))
	}
	return out, nil
}

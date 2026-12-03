package gui

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/sharedstate"
	"github.com/yetone/magpie/internal/usageapi"
)

type nativeSharedAccount struct {
	ID           string `json:"id"`
	Provider     string `json:"provider"`
	ProviderName string `json:"providerName"`
	User         string `json:"user"`
	Plan         string `json:"plan"`
	Alias        string `json:"alias"`
	ProviderOff  bool   `json:"providerOff"`
	Manageable   bool   `json:"manageable"`
	On           bool   `json:"on"`
	Paused       bool   `json:"paused"`
	Order        int    `json:"order"`
}

func nativeSharedAccounts() ([]nativeSharedAccount, error) {
	rows := []nativeSharedAccount{}
	managed, err := provider.SharedAccounts()
	if err != nil {
		return nil, err
	}
	for _, a := range managed {
		rows = append(rows, nativeSharedAccount{ID: a.ID, Provider: a.Provider, ProviderName: a.ProviderName,
			User: a.User, Plan: a.Plan, Alias: a.Alias, ProviderOff: a.ProviderOff,
			Manageable: true, On: a.On, Paused: a.Paused, Order: a.Order})
	}
	return rows, nil
}

// These views call native business readers but never the host-starting plugin
// endpoint, a vendor refresh, OAuth, session contents, or a second state store.
func nativeSharedRuntime(next http.Handler, observe sharedstate.Snapshot) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/shared/quotas" || r.URL.Path == "/api/shared/usage" || r.URL.Path == "/api/shared/usage/requests" || r.URL.Path == "/api/shared/usage/heatmap" || r.URL.Path == "/api/shared/usage/export" {
			if _, err := observe(r.Context()); err != nil {
				http.Error(w, "native runtime state unavailable", http.StatusServiceUnavailable)
				return
			}
		}
		switch r.URL.Path {
		case "/api/shared/accounts":
			accounts, err := nativeSharedAccounts()
			if err != nil {
				http.Error(w, "native account state unavailable", http.StatusServiceUnavailable)
				return
			}
			writeJSON(w, map[string]any{"accounts": accounts, "readOnly": true})
		case "/api/shared/quotas":
			quotas, err := provider.SharedQuotaReport(time.Now())
			if err != nil {
				http.Error(w, "native quota state unavailable", http.StatusServiceUnavailable)
				return
			}
			history := provider.QuotaHistories(time.Now().Add(-45*24*time.Hour), "", "")
			writeJSON(w, map[string]any{"quotas": quotas, "history": nativeSharedQuotaCurves(quotas, history), "source": "native-last-read", "readOnly": true})
		case "/api/shared/plugins":
			rows, err := nativeSharedPlugins()
			if err != nil {
				http.Error(w, "native plugin configuration unavailable", http.StatusServiceUnavailable)
				return
			}
			writeJSON(w, map[string]any{"plugins": rows, "source": "native-installed-config", "readOnly": true})
		case "/api/shared/usage":
			s := usageapi.Page(usageapi.PeriodOf(r.URL.Query().Get("period")))
			_, offset := time.Now().Zone()
			writeJSON(w, map[string]any{"period": s.Period, "since": s.Since, "totals": s.Totals,
				"agents": nativeSharedUsageGroups(s.Agents, "agent"), "models": nativeSharedUsageGroups(s.Models, "model"), "accounts": nativeSharedUsageGroups(s.Accounts, "account"), "callerKeys": nativeSharedUsageGroups(s.CallerKeys, "caller"),
				"series": s.Series, "bucket": s.Bucket, "source": "native-usage-log", "readOnly": true,
				"sessionCounters": nativeSharedUsageSessions(s.Sessions), "sessionCount": s.SessionCount, "contentAvailable": false,
				"timeZone": time.Now().Location().String(), "utcOffsetSeconds": offset})
		case "/api/shared/usage/requests", "/api/shared/usage/heatmap":
			nativeSharedUsage(w, r)
		case "/api/shared/usage/export":
			nativeSharedUsageExport(w, r)
		default:
			next.ServeHTTP(w, r)
		}
	})
}

// Runtime invalidations are separate from editing revisions. Native usage is
// append-only; its stamp avoids hashing an unbounded request log every second.
func nativeSharedActivity(root string) (sharedstate.Snapshot, error) {
	quotaFiles, err := sharedstate.JSONFiles(root, []string{"quotas.json"})
	if err != nil {
		return nil, err
	}
	return func(ctx context.Context) (string, error) {
		q, err := quotaFiles(ctx)
		if err != nil {
			return "", err
		}
		stamp := "missing"
		if st, err := os.Lstat(filepath.Join(root, "usage.jsonl")); err == nil {
			if !st.Mode().IsRegular() {
				return "", fmt.Errorf("native usage is not a regular file")
			}
			stamp = fmt.Sprintf("%d:%d", st.Size(), st.ModTime().UnixNano())
		} else if !os.IsNotExist(err) {
			return "", err
		}
		// Only stable vendor readings enter the fingerprint, not relative
		// countdowns or 'now', which would invalidate unchanged views forever.
		cards := []any{}
		for _, card := range provider.CachedCards(time.Now()) {
			windows := []any{}
			for _, win := range card.Windows {
				windows = append(windows, []any{win.Name, win.Used, win.Amount, win.Limit, win.ResetsAt, win.Unlimited})
			}
			cards = append(cards, []any{card.Provider, card.User, card.Kind, card.Plan, card.Balance, card.Error, card.ReadAt, card.AsOf, windows})
		}
		signins := []any{}
		for _, row := range provider.SharedSignIns() {
			signins = append(signins, []any{row.Operation, row.Native.State, row.Finishing, row.CallbackRejected})
		}
		data, err := json.Marshal([]any{q, stamp, cards, signins})
		if err != nil {
			return "", err
		}
		sum := sha256.Sum256(data)
		return hex.EncodeToString(sum[:]), nil
	}, nil
}

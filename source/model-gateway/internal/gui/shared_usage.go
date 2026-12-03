package gui

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/usage"
	"github.com/yetone/magpie/internal/usageapi"
)

// Native group IDs and subtitles can include host/key fingerprints. Keep the
// native grouping and totals, exposing an opaque group ID and public names only.
type nativeSharedUsageGroup struct {
	usage.Totals
	ID          string `json:"id"`
	Name        string `json:"name"`
	Provider    string `json:"provider"`
	Sub         string `json:"sub"`
	Model       string `json:"model,omitempty"`
	Account     string `json:"account,omitempty"`
	CallerKeyID string `json:"callerKeyId,omitempty"`
}

// Session locators may be local paths or archive IDs. Only a stable opaque ID,
// agent ID and counters leave the server; never a title, path or transcript.
type nativeSharedUsageSession struct {
	usage.Totals
	ID    string `json:"id"`
	Agent string `json:"agent"`
}

func nativeSharedUsageSessions(groups []usage.Group) []nativeSharedUsageSession {
	out := make([]nativeSharedUsageSession, 0, min(len(groups), usageapi.PageSessions))
	for _, g := range groups[:min(len(groups), usageapi.PageSessions)] {
		digest := sha256.Sum256([]byte("shared-usage-session\x00" + g.Agent + "\x00" + g.ID))
		out = append(out, nativeSharedUsageSession{Totals: g.Totals, ID: fmt.Sprintf("%x", digest), Agent: g.Agent})
	}
	return out
}

func nativeSharedUsageGroups(groups []usageapi.Group, kind string) []nativeSharedUsageGroup {
	names := map[string]string{}
	for _, p := range provider.All() {
		names[p.ID] = p.Name
	}
	out := make([]nativeSharedUsageGroup, 0, len(groups))
	for _, g := range groups {
		digest := sha256.Sum256([]byte(kind + "\x00" + g.ID))
		id := fmt.Sprintf("%x", digest)
		if kind == "agent" {
			id = g.ID
		}
		name := g.Name
		if kind == "model" {
			name = g.Model
		}
		sub := names[g.Provider]
		if sub == "" {
			sub = g.Provider
		}
		out = append(out, nativeSharedUsageGroup{Totals: g.Totals, ID: id, Name: name,
			Provider: g.Provider, Sub: sub, Model: g.Model, Account: g.Account, CallerKeyID: g.CallerKeyID})
	}
	return out
}

type nativeSharedUsageQuery struct {
	period usage.Period
	filter usage.Filter
	offset int
	limit  int
}

// Reject ambiguous filters instead of silently reading a broader set of calls.
func parseNativeSharedUsageQuery(raw string, heatmap bool) (nativeSharedUsageQuery, error) {
	out := nativeSharedUsageQuery{period: usage.Month, limit: 100}
	bad := errors.New("invalid shared usage query")
	if len(raw) > 8192 {
		return out, bad
	}
	q, err := url.ParseQuery(raw)
	if err != nil {
		return out, bad
	}
	for k, values := range q {
		if len(values) != 1 || !utf8.ValidString(values[0]) || len(values[0]) > 512 || strings.IndexFunc(values[0], unicode.IsControl) >= 0 {
			return out, bad
		}
		v := values[0]
		switch k {
		case "period":
			if heatmap || !(v == "today" || v == "7d" || v == "30d" || v == "all" || usage.Period(v).IsRange()) {
				return out, bad
			}
			out.period = usage.Period(v)
		case "offset", "limit", "route":
			n, err := strconv.ParseInt(v, 10, 64)
			if err != nil || n < 0 || strconv.FormatInt(n, 10) != v {
				return out, bad
			}
			if k == "route" {
				out.filter.RouteID = n
			} else if heatmap || n > 2147483647 || (k == "limit" && (n < 1 || n > 500)) {
				return out, bad
			} else if k == "offset" {
				out.offset = int(n)
			} else {
				out.limit = int(n)
			}
		case "day":
			if _, err := time.Parse(time.DateOnly, v); err != nil {
				return out, bad
			}
		case "failed", "retried":
			if v != "0" && v != "1" {
				return out, bad
			}
		case "via":
			if v != "" && v != usage.SourceGateway && v != usage.SourceReported {
				return out, bad
			}
		case "model", "agent", "provider", "purpose", "account", "callerKey", "q":
		default:
			return out, bad
		}
	}
	// The parser is native; the boundary only limits supported inputs.
	out.filter = usageapi.FilterOf(q)
	return out, nil
}

// Deliberately not an embedded usage.Record: adding a native field must not
// expose errors, session/archive locators, endpoints or provider key fingerprints.
type nativeSharedUsageRow struct {
	Time            time.Time `json:"t"`
	RouteID         string    `json:"routeId,omitempty"`
	Agent           string    `json:"agent"`
	AgentName       string    `json:"agentName"`
	Provider        string    `json:"provider"`
	ProviderName    string    `json:"providerName"`
	ProviderAccount string    `json:"providerAccount,omitempty"`
	CallerKeyID     string    `json:"callerKeyId,omitempty"`
	CallerKeyLabel  string    `json:"callerKeyLabel,omitempty"`
	Model           string    `json:"model"`
	Requested       string    `json:"req,omitempty"`
	Served          string    `json:"served,omitempty"`
	PricingModel    string    `json:"pricing_model,omitempty"`
	Access          string    `json:"access,omitempty"`
	Source          string    `json:"source"`
	Input           int       `json:"in"`
	Output          int       `json:"out"`
	CacheRead       int       `json:"cache_read"`
	CacheWrite      int       `json:"cache_write"`
	CacheWrite1h    int       `json:"cache_write_1h,omitempty"`
	Reasoning       int       `json:"reasoning,omitempty"`
	Millis          int64     `json:"ms"`
	TTFT            int64     `json:"ttft_ms,omitempty"`
	FirstText       int64     `json:"first_text_ms,omitempty"`
	Sent            int64     `json:"sent_ms,omitempty"`
	Queued          int64     `json:"queued_ms,omitempty"`
	RetriedMillis   int64     `json:"retried_ms,omitempty"`
	OwnMillis       int64     `json:"own_ms,omitempty"`
	Flow            int64     `json:"flow_ms,omitempty"`
	Cost            float64   `json:"cost"`
	Priced          bool      `json:"priced"`
	Swapped         bool      `json:"swapped"`
	Routed          bool      `json:"routed"`
	Status          int       `json:"status"`
	Failed          bool      `json:"failed"`
	LostRequest     bool      `json:"lostRequest"`
	RetriedRequest  bool      `json:"retriedRequest"`
	Rejected        bool      `json:"rejected"`
	HandedOn        bool      `json:"handed_on"`
	Tries           int       `json:"tries,omitempty"`
	Effort          string    `json:"effort,omitempty"`
	TierAsked       string    `json:"tier_asked,omitempty"`
	TierSent        string    `json:"tier_sent,omitempty"`
	TierServed      string    `json:"tier_served,omitempty"`
}

func nativeSharedUsageRows(rows []usageapi.Row) []nativeSharedUsageRow {
	out := make([]nativeSharedUsageRow, 0, len(rows))
	for _, r := range rows {
		id := ""
		if r.RouteID != 0 {
			id = strconv.FormatInt(r.RouteID, 10)
		}
		out = append(out, nativeSharedUsageRow{Time: r.Time, RouteID: id, Agent: r.Agent, AgentName: r.AgentName,
			Provider: r.Provider, ProviderName: r.ProviderName, ProviderAccount: r.ProviderAccount,
			CallerKeyID: r.CallerKeyID, CallerKeyLabel: r.CallerKeyLabel,
			Model: r.Model, Requested: r.Requested, Served: r.Served, PricingModel: r.PricingModel,
			Access: r.Access, Source: usage.SourceOf(r.Row), Input: r.Input, Output: r.Output,
			CacheRead: r.CacheRead, CacheWrite: r.CacheWrite, CacheWrite1h: r.CacheWrite1h, Reasoning: r.Reasoning,
			Millis: r.Millis, TTFT: r.TTFT, FirstText: r.FirstText, Sent: r.Sent, Queued: r.Queued,
			RetriedMillis: r.Retried, OwnMillis: r.Own, Flow: r.Flow, Cost: r.Cost, Priced: r.Priced,
			Swapped: r.Swapped, Routed: r.Routed, Status: r.Status, Failed: r.Failed(), LostRequest: r.LostRequest(),
			RetriedRequest: r.RetriedRequest(), Rejected: r.IsRejected(), HandedOn: r.HandedOn, Tries: r.Tries,
			Effort: r.Effort, TierAsked: r.TierAsked, TierSent: r.TierSent, TierServed: r.TierServed})
	}
	return out
}

func nativeSharedUsage(w http.ResponseWriter, r *http.Request) {
	if !nativeSharedEnabled() {
		http.Error(w, "shared usage requires isolated server mode", http.StatusServiceUnavailable)
		return
	}
	heatmap := r.URL.Path == "/api/shared/usage/heatmap"
	q, err := parseNativeSharedUsageQuery(r.URL.RawQuery, heatmap)
	if err != nil || r.URL.ForceQuery {
		http.Error(w, "invalid shared usage query", http.StatusBadRequest)
		return
	}
	now := usage.Clock()
	zone, offset := now.Zone()
	out := map[string]any{"source": "native-usage-log", "scope": "server-usage-log", "readOnly": true,
		"localSessionsIncluded": false, "contentAvailable": false,
		"timeZone": now.Location().String(), "zone": zone, "utcOffsetSeconds": offset}
	if heatmap {
		h := usage.HeatmapOf(q.filter)
		out["from"], out["to"], out["days"] = h.From, h.To, h.Days
	} else {
		l := usageapi.LedgerPage(q.period, q.filter, q.offset, q.limit)
		out["period"], out["day"] = l.Period, l.Day
		out["rows"], out["offset"], out["limit"], out["total"] = nativeSharedUsageRows(l.Rows), l.Offset, q.limit, l.Total
		out["totals"], out["through"], out["reported"] = l.Totals, l.Through, l.Reported
		out["bucket"], out["series"], out["by"], out["chartBy"] = l.Bucket, l.Series, l.By, l.ChartBy
		out["agents"], out["providers"], out["accounts"], out["purposes"] = l.Agents, l.Providers, l.Accounts, l.Purposes
		keys := []map[string]any{}
		for _, k := range l.CallerKeys {
			keys = append(keys, map[string]any{"id": k.ID, "callerKeyId": k.CallerKeyID, "name": k.Name, "totals": k.Totals})
		}
		out["callerKeys"] = keys
	}
	writeJSON(w, out)
}

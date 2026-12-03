package gui

import (
	"encoding/csv"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/yetone/magpie/internal/usage"
)

var nativeSharedCSVHeader = []string{"time", "agent", "provider", "provider_account", "caller_key_id", "caller_key_label", "requested_model", "model", "served_model", "effort",
	"input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "reasoning_tokens", "cost_usd", "priced", "duration_ms", "status", "failed", "lost_request", "retried_request", "rejected", "handed_on", "route_id", "tries", "source"}

func nativeSharedCSVText(value string) string {
	trimmed := strings.TrimLeftFunc(value, func(c rune) bool { return unicode.IsSpace(c) || unicode.IsControl(c) })
	if strings.HasPrefix(trimmed, "=") || strings.HasPrefix(trimmed, "+") || strings.HasPrefix(trimmed, "-") || strings.HasPrefix(trimmed, "@") {
		return "'" + value
	}
	return value
}

func writeNativeSharedCSV(w io.Writer, rows []usage.Row) error {
	cw := csv.NewWriter(w)
	if err := cw.Write(nativeSharedCSVHeader); err != nil {
		return err
	}
	for _, r := range rows {
		cost, route := "", ""
		if r.Priced {
			cost = strconv.FormatFloat(r.Cost, 'f', 6, 64)
		}
		if r.RouteID != 0 {
			route = strconv.FormatInt(r.RouteID, 10)
		}
		text := nativeSharedCSVText
		if err := cw.Write([]string{r.Time.Format(time.RFC3339), text(r.Agent), text(r.Provider), text(r.ProviderAccount), text(r.CallerKeyID), text(r.CallerKeyName),
			text(r.Requested), text(r.Model), text(r.Served), text(r.Effort), strconv.Itoa(r.Input), strconv.Itoa(r.Output), strconv.Itoa(r.CacheRead), strconv.Itoa(r.CacheWrite),
			strconv.Itoa(r.Reasoning), cost, strconv.FormatBool(r.Priced), strconv.FormatInt(r.Millis, 10), strconv.Itoa(r.Status), strconv.FormatBool(r.Failed()),
			strconv.FormatBool(r.LostRequest()), strconv.FormatBool(r.RetriedRequest()), strconv.FormatBool(r.IsRejected()), strconv.FormatBool(r.HandedOn), route, strconv.Itoa(r.Tries), usage.SourceOf(r)}); err != nil {
			return err
		}
	}
	cw.Flush()
	return cw.Error()
}

func nativeSharedUsageExport(w http.ResponseWriter, r *http.Request) {
	if !nativeSharedEnabled() {
		http.Error(w, "shared usage export requires server mode", http.StatusServiceUnavailable)
		return
	}
	q, err := parseNativeSharedUsageQuery(r.URL.RawQuery, false)
	if err != nil || r.URL.ForceQuery || r.URL.Query().Has("offset") || r.URL.Query().Has("limit") {
		http.Error(w, "invalid shared export query", http.StatusBadRequest)
		return
	}
	now := usage.Clock()
	rows, err := usage.SharedManagementExport(r.Context(), q.period, q.filter, now)
	if err != nil {
		http.Error(w, "shared export unavailable", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+csvStamp(q.period, q.filter.Day, now)+`.csv"`)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Magpie-Usage-Rows", strconv.Itoa(len(rows)))
	w.Header().Set("Cache-Control", "no-store")
	_ = writeNativeSharedCSV(w, rows)
}

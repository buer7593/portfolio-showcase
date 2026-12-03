package gui

import (
	"strings"

	"github.com/yetone/magpie/internal/provider"
)

// Curves are bound to accounts already in the authenticated shared directory.
// This projection reads existing local history only; it does not refresh a
// vendor, consult a remote magpie, or expose an unlisted account's identity.
func nativeSharedQuotaCurves(rows []provider.SharedQuota, histories []provider.QuotaHistory) map[string][]provider.QuotaLine {
	out := make(map[string][]provider.QuotaLine)
	allowed := make(map[string]string)
	for _, row := range rows {
		if row.Account != "" && row.Provider != "" && row.User != "" {
			allowed[row.Provider+"\x00"+strings.ToLower(strings.TrimSpace(row.User))] = row.Account
		}
	}
	remaining := 10000
	for _, history := range histories {
		account := allowed[history.Provider+"\x00"+strings.ToLower(strings.TrimSpace(history.User))]
		if account == "" || remaining == 0 {
			continue
		}
		for _, line := range history.Lines {
			if len(out[account]) >= 16 || len(line.Points) == 0 || remaining == 0 {
				continue
			}
			n := min(len(line.Points), 600, remaining)
			points := append([]provider.QuotaPoint(nil), line.Points[len(line.Points)-n:]...)
			out[account] = append(out[account], provider.QuotaLine{Name: line.Name, Points: points})
			remaining -= n
		}
	}
	return out
}

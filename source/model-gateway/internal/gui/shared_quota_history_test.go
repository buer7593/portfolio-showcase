package gui

import (
	"testing"
	"time"

	"github.com/yetone/magpie/internal/provider"
)

func TestSharedQuotaHistoryOnlyCurrentAccounts(t *testing.T) {
	rows := []provider.SharedQuota{{Quota: provider.Quota{Provider: "codex", User: "Visible@example.test"}, Account: "codex/visible"}}
	point := provider.QuotaPoint{At: time.Unix(1, 0), Left: 71}
	history := []provider.QuotaHistory{
		{Provider: "codex", User: "visible@example.test", Lines: []provider.QuotaLine{{Name: "7天", Points: []provider.QuotaPoint{point}}}},
		{Provider: "codex", User: "hidden@example.test", Lines: []provider.QuotaLine{{Name: "hidden", Points: []provider.QuotaPoint{point}}}},
		{Provider: "other", User: "visible@example.test", Lines: []provider.QuotaLine{{Name: "other", Points: []provider.QuotaPoint{point}}}},
	}
	got := nativeSharedQuotaCurves(rows, history)
	if len(got) != 1 || len(got["codex/visible"]) != 1 || got["codex/visible"][0].Points[0].Left != 71 {
		t.Fatalf("unexpected account projection: %#v", got)
	}
}

func TestSharedQuotaHistoryBoundedAndCopied(t *testing.T) {
	points := make([]provider.QuotaPoint, 601)
	for i := range points {
		points[i] = provider.QuotaPoint{At: time.Unix(int64(i), 0), Left: 50}
	}
	rows := []provider.SharedQuota{{Quota: provider.Quota{Provider: "codex", User: "a"}, Account: "codex/a"}}
	got := nativeSharedQuotaCurves(rows, []provider.QuotaHistory{{Provider: "codex", User: "a", Lines: []provider.QuotaLine{{Name: "week", Points: points}}}})
	line := got["codex/a"][0]
	if len(line.Points) != 600 || !line.Points[0].At.Equal(time.Unix(1, 0)) {
		t.Fatal("history bound did not preserve newest points")
	}
	line.Points[0].Left = 0
	if points[1].Left != 50 {
		t.Fatal("projection aliases the native history")
	}
}

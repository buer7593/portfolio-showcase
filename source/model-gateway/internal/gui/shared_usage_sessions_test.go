package gui

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/usage"
)

func TestSharedUsageSessionsAreBoundedOpaqueCounters(t *testing.T) {
	groups := make([]usage.Group, 110)
	for i := range groups {
		groups[i] = usage.Group{ID: "/private/device/session.jsonl", Agent: "codex", Host: "private-host", ProviderKeyID: "private-key", Totals: usage.Totals{Calls: 2, Input: 42}}
	}
	got := nativeSharedUsageSessions(groups)
	if len(got) != 100 || len(got[0].ID) != 64 || got[0].Calls != 2 || got[0].Input != 42 || got[0].Agent != "codex" {
		t.Fatalf("unexpected counter projection: %#v", got[0])
	}
	raw, _ := json.Marshal(got)
	for _, secret := range []string{"private", "session.jsonl", "host", "providerKey"} {
		if strings.Contains(string(raw), secret) {
			t.Fatalf("private locator exposed: %s", secret)
		}
	}
	if got[0].ID != nativeSharedUsageSessions(groups)[0].ID {
		t.Fatal("unstable ID")
	}
}

func TestSharedUsageSessionCountersDoNotExposeNativeSessions(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	usage.Append(usage.Record{Agent: "codex", Session: "/private/device/session.jsonl", Provider: "synthetic", Model: "synthetic", Status: 200, Input: 12, Output: 7})
	w := nativeSharedRequest(h, "GET", "/api/shared/usage?period=all", "", "", nil)
	var result struct {
		SessionCounters []nativeSharedUsageSession `json:"sessionCounters"`
		SessionCount    int                        `json:"sessionCount"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.SessionCounters) != 1 || result.SessionCount != 1 || result.SessionCounters[0].Input != 12 {
		t.Fatal("missing authoritative session counters")
	}
	for _, field := range []string{`"sessions"`, `"path"`, "/private/device", "session.jsonl"} {
		if strings.Contains(w.Body.String(), field) {
			t.Fatalf("native session field exposed: %s", field)
		}
	}
}

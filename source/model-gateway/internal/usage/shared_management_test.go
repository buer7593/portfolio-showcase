package usage

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/sessions"
)

func TestSharedUsageExportAllRowsMatchesNativePagesAndIgnoresHost(t *testing.T) {
	now := sharedUsageHome(t)
	sharedUsageHostFixtures(t, now)
	old := LogCalls
	defer func() { LogCalls = old }()
	called := false
	LogCalls = func(time.Time) []sessions.Call { called = true; return nil }
	for i := 0; i < 610; i++ {
		Append(Record{Time: now.Add(time.Duration(i+1) * time.Microsecond), Agent: "synthetic-client", Provider: "openai", Model: "m", Input: i + 1, Output: 2, Status: 200})
	}
	rows, err := SharedManagementExport(context.Background(), All, Filter{}, now)
	if err != nil || len(rows) != 611 || called {
		t.Fatalf("all-row isolated export: count=%d err=%v host=%t", len(rows), err, called)
	}
	want := append(QueryPage(All, Filter{}, 0, 500).Rows, QueryPage(All, Filter{}, 500, 500).Rows...)
	if !reflect.DeepEqual(rows, want) {
		t.Fatal("export differs from native page pricing/filter/order")
	}
}

func TestSharedUsageExportSnapshotSurvivesAppendAndHonorsCancellation(t *testing.T) {
	now := sharedUsageHome(t)
	st := sharedManagementRequestState(now)
	Append(Record{Time: now.Add(time.Second), Provider: "openai", Model: "m", Input: 30, Status: 200, RouteID: 9007199254740993})
	frozen, err := sharedManagementExportSnapshot(context.Background(), All, Filter{}, now, st)
	if err != nil || len(frozen) != 1 {
		t.Fatal("append changed captured log snapshot")
	}
	rows, err := SharedManagementExport(context.Background(), All, Filter{RouteID: 9007199254740993}, now)
	if err != nil || len(rows) != 1 || rows[0].RouteID != 9007199254740993 {
		t.Fatal("fresh export or native route filter lost")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := SharedManagementExport(ctx, All, Filter{}, now); err != context.Canceled {
		t.Fatal("cancelled export was not rejected")
	}
}

func sharedUsageHome(t *testing.T) time.Time {
	t.Helper()
	pageHome(t)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	now := holdClock(t, time.Date(2026, 10, 19, 12, 0, 0, 0, time.Local))
	old := LogCalls
	LogCalls = nil
	t.Cleanup(func() { LogCalls = old })
	Append(Record{Time: now.Add(-time.Hour), Agent: "synthetic-client", Provider: "openai", Model: "m", Input: 100, Output: 10, Status: 200})
	return now
}

func sharedUsageHostFixtures(t *testing.T, now time.Time) []string {
	t.Helper()
	session := filepath.Join(sessions.CodexDir(), "sessions", "rollout-2026-10-19T00-00-00-synthetic.jsonl")
	data := `{"type":"session_meta","payload":{"id":"synthetic-host-only","model_provider":"custom"}}` + "\n" +
		`{"type":"turn_context","payload":{"model":"synthetic-private-model"}}` + "\n" +
		fmt.Sprintf(`{"timestamp":%q,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":999,"output_tokens":99},"last_token_usage":{"input_tokens":999,"output_tokens":99}}}}`, now.Format(time.RFC3339Nano)) + "\n"
	day := now.Format(time.DateOnly)
	other := filepath.Join(OthersDir(), "12345678", day+".json")
	otherData, err := json.Marshal(SharedDay{Computer: "12345678", Name: "synthetic-other-host", Day: day,
		Calls: []SharedCall{{Record: Record{Time: now, Provider: "synthetic-other", Model: "private", Input: 888, Status: 200}}}})
	if err != nil {
		t.Fatal(err)
	}
	for path, raw := range map[string][]byte{session: []byte(data), other: otherData} {
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	return []string{session, other}
}

func TestSharedUsageDoesNotDiscoverHostSources(t *testing.T) {
	now := sharedUsageHome(t)
	sharedUsageHostFixtures(t, now)
	st := readRequestState(now)
	if len(st.sources) != 0 || len(st.codexIdentities) != 0 || len(st.days) != 0 || st.someShared {
		t.Fatal("shared request index discovered host sessions or synchronized computers")
	}
	if _, err := os.Stat(filepath.Join(dir(), "usage-computer.json")); !os.IsNotExist(err) {
		t.Fatal("read-only shared index created or read a local sync identity")
	}
}

func TestSharedUsageIgnoresLocalSessionReader(t *testing.T) {
	now := sharedUsageHome(t)
	reads := 0
	LogCalls = func(time.Time) []sessions.Call {
		reads++
		return []sessions.Call{{Time: now, Agent: "codex", Model: "synthetic-local", Tokens: sessions.Tokens{Input: 999}}}
	}
	p := QueryPage(All, Filter{}, 0, 100)
	if reads != 0 || p.Total != 1 || p.Sum.Input != 100 || p.Direct.Calls != 0 {
		t.Fatalf("shared page mixed local reader: reads=%d total=%d input=%d", reads, p.Total, p.Sum.Input)
	}
}

func TestSharedUsageLocalAndSharedCachesStaySeparate(t *testing.T) {
	now := sharedUsageHome(t)
	paths := sharedUsageHostFixtures(t, now)
	before := map[string][]byte{}
	for _, p := range paths {
		before[p], _ = os.ReadFile(p)
	}
	for _, mode := range []string{"", "1", "", "1"} {
		t.Setenv("MAGPIE_SHARED_MANAGEMENT", mode)
		p := QueryPage(All, Filter{}, 0, 100)
		want := 3
		if mode == "1" {
			want = 1
			if p.Direct.Calls != 0 || len(p.Computers) != 0 {
				t.Fatal("shared page retained local-only dimensions")
			}
		}
		if p.Total != want {
			t.Fatalf("mode %q total=%d want=%d", mode, p.Total, want)
		}
	}
	for _, p := range paths {
		after, _ := os.ReadFile(p)
		if !reflect.DeepEqual(after, before[p]) {
			t.Fatal("session/sync fixture changed")
		}
	}
}

func TestSharedUsageNativeFiltersPricingAndHeatmap(t *testing.T) {
	now := sharedUsageHome(t)
	cost := 0.125
	Append(Record{Time: now.Add(-30 * time.Minute), Agent: "synthetic-client", Provider: "openai", Model: "m", Input: 5, Status: 429, Error: "synthetic failure", ProviderAccount: "fixture@example.test", CallerKeyID: "caller-a", RouteID: 42})
	Append(Record{Time: now.Add(-20 * time.Minute), Agent: "synthetic-client", Provider: "openai", Model: "m", Input: 8, Output: 2, Status: 200, Tries: 2, Source: SourceReported, OwnCost: &cost})
	Append(Record{Time: now.Add(-10 * time.Minute), Agent: "synthetic-client", Provider: "openai", Model: "m", Input: 500, Status: 403, Rejected: true})
	filters := []Filter{{}, {Failed: true}, {Retried: true}, {Account: "fixture@example.test"}, {CallerKey: "caller-a"}, {RouteID: 42}, {Query: "M"}, {Through: SourceReported}, {Through: SourceGateway}, {Day: now.Format(time.DateOnly)}}
	for i, f := range filters {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			t.Setenv("MAGPIE_SHARED_MANAGEMENT", "")
			want := QueryPage(All, f, 1, 2)
			h := HeatmapOf(f)
			t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
			equalPage(t, QueryPage(All, f, 1, 2), want)
			if !reflect.DeepEqual(HeatmapOf(f), h) {
				t.Fatal("shared heatmap changed native aggregation")
			}
		})
	}
	p := QueryPage(All, Filter{}, 0, 100)
	if p.Total != 4 || p.Sum.Calls != 3 || p.Sum.Input != 113 || p.Sum.Errors != 1 || p.Sum.Retried != 1 || p.Reported.Calls != 1 || p.Through.Calls != 2 {
		t.Fatalf("native counting semantics changed: total=%d sum=%+v", p.Total, p.Sum)
	}
	if p.Sum.Cost <= cost || !p.Rows[1].Priced || p.Rows[1].Cost != cost {
		t.Fatal("native reported or catalog pricing was lost")
	}
}

func TestSharedUsageAppendInvalidatesOnlyNativeIndex(t *testing.T) {
	now := sharedUsageHome(t)
	before := QueryPage(All, Filter{}, 0, 1)
	Append(Record{Time: now, Agent: "synthetic-client", Provider: "openai", Model: "new", Input: 7, Status: 200})
	after := QueryPage(All, Filter{}, 0, 1)
	if before.Total != 1 || after.Total != 2 || len(after.Rows) != 1 || after.Rows[0].Model != "new" || after.Sum.Input != 107 {
		t.Fatal("native append did not invalidate the shared page")
	}
}

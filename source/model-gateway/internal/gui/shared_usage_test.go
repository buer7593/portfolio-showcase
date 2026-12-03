package gui

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/usage"
	"github.com/yetone/magpie/internal/usageapi"
)

func TestNativeSharedUsageQueryBoundary(t *testing.T) {
	for _, raw := range []string{"", "period=today", "period=7d", "period=30d", "period=all",
		"period=2026-10-01..2026-10-19", "offset=0&limit=500", "route=9223372036854775807",
		"model=m&agent=codex&provider=p&purpose=compact&account=fixture%40example.test&callerKey=k&q=model",
		"failed=1&retried=0&day=2026-10-19&via=reported"} {
		if _, err := parseNativeSharedUsageQuery(raw, false); err != nil {
			t.Fatalf("valid query rejected: %s", raw)
		}
	}
	for _, raw := range []string{"period=", "period=bad", "period=last:24h", "period=2026-02-30..2026-03-01",
		"period=2026-10-19..2026-10-01", "period=all&period=7d", "q=a&q=b", "limit=0", "limit=501",
		"offset=-1", "offset=01", "offset=2147483648", "route=9223372036854775808", "route=%2B42",
		"route=1.0", "failed=true", "retried=2", "day=2026-02-29", "via=session", "computer=others",
		"key=x", "path=x", "content=1", "q=%00", "q=%FF", "q=%", "q=a;b", "q=" + strings.Repeat("x", 513)} {
		if _, err := parseNativeSharedUsageQuery(raw, false); err == nil {
			t.Fatalf("invalid query accepted: %s", raw)
		}
	}
	for _, raw := range []string{"period=all", "offset=0", "limit=100"} {
		if _, err := parseNativeSharedUsageQuery(raw, true); err == nil {
			t.Fatal("heatmap accepted pagination or period")
		}
	}
	q, err := parseNativeSharedUsageQuery("route=9007199254740993&failed=1&retried=0&via=through&account=fixture%40example.test", false)
	if err != nil || q.filter.RouteID != 9007199254740993 || !q.filter.Failed || q.filter.Retried || q.filter.Account != "fixture@example.test" || q.filter.Through != usage.SourceGateway {
		t.Fatal("native filter semantics changed")
	}
}

func TestNativeSharedUsageSummaryGroupProjection(t *testing.T) {
	h, root := nativeSharedFixture(t)
	nativeSharedUsageRecords(t)
	before, _ := os.ReadFile(filepath.Join(root, "usage.jsonl"))
	w := nativeSharedRequest(h, "GET", "/api/shared/usage?period=all", "", "", nil)
	var data struct {
		Totals                               usage.Totals
		Models, Accounts, CallerKeys, Agents []nativeSharedUsageGroup
		TimeZone                             string
		UTCOffsetSeconds                     int
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil {
		t.Fatalf("summary status %d", w.Code)
	}
	if strings.Contains(w.Body.String(), "SYNTHETIC_HIDDEN") {
		t.Fatal("native group host/key identity leaked")
	}
	if data.TimeZone == "" || data.UTCOffsetSeconds < -86400 || data.UTCOffsetSeconds > 86400 {
		t.Fatal("server timezone metadata missing")
	}
	if data.Totals.Calls != 4 || data.Totals.Input != 1112 || len(data.Models) == 0 || len(data.CallerKeys) != 1 {
		t.Fatalf("native totals/grouping lost: %+v", data.Totals)
	}
	for _, group := range data.Models {
		if len(group.ID) != 64 || group.Name != group.Model || group.Sub != group.Provider {
			t.Fatal("unsafe summary identity or title")
		}
	}
	if data.CallerKeys[0].CallerKeyID != "synthetic-caller" || data.CallerKeys[0].Name != "Fixture caller" {
		t.Fatal("public caller ID/name lost")
	}
	if len(data.Agents) == 0 || data.Agents[0].ID == "" {
		t.Fatal("public native client grouping lost")
	}
	after, _ := os.ReadFile(filepath.Join(root, "usage.jsonl"))
	if !reflect.DeepEqual(before, after) {
		t.Fatal("summary read changed logs")
	}
}

func nativeSharedUsageRecords(t *testing.T) time.Time {
	t.Helper()
	now := time.Now().Add(-time.Minute)
	rows := []usage.Record{
		{Agent: "synthetic-client", Provider: "synthetic-provider", Model: "synthetic-model", Requested: "synthetic-alias", Served: "synthetic-served", Status: 200, Input: 1000, Output: 100, CacheRead: 100, ProviderAccount: "fixture@example.test", CallerKeyID: "synthetic-caller", CallerKeyName: "Fixture caller", RouteID: 9007199254740993},
		{Provider: "synthetic-provider", Model: "synthetic-model", Status: 429, Input: 30, RouteID: 55, HandedOn: true},
		{Provider: "synthetic-provider", Model: "synthetic-model", Status: 200, Input: 70, Output: 7, RouteID: 55, Tries: 2},
		{Provider: "synthetic-provider", Model: "unknown", Status: 500, RouteID: 56},
		{Provider: "synthetic-provider", Model: "unknown", Status: 403, Input: 1000, Rejected: true, RouteID: 57},
		{Provider: "synthetic-reported", Model: "reported", Status: 200, Input: 12, Output: 2, Source: usage.SourceReported},
	}
	cost := 0.125
	rows[5].OwnCost = &cost
	for i, r := range rows {
		r.Time = now.Add(time.Duration(i) * time.Second)
		r.Host, r.Session, r.NativeSession = "SYNTHETIC_HIDDEN_HOST", "SYNTHETIC_HIDDEN_SESSION", "SYNTHETIC_HIDDEN_NATIVE"
		r.ProviderKeyID, r.ProviderKeyName = "SYNTHETIC_HIDDEN_KEY_ID", "SYNTHETIC_HIDDEN_KEY_NAME"
		r.Archive, r.Endpoint, r.RequestID, r.ResponseID = "SYNTHETIC_HIDDEN_ARCHIVE", "SYNTHETIC_HIDDEN_ENDPOINT", "SYNTHETIC_HIDDEN_REQUEST", "SYNTHETIC_HIDDEN_RESPONSE"
		if i == 1 || i == 3 || i == 4 {
			r.Error = "SYNTHETIC_HIDDEN_VENDOR_ERROR"
		}
		usage.Append(r)
	}
	return now
}

func TestNativeSharedUsageRequestsReadNativeAndWhitelistFields(t *testing.T) {
	h, root := nativeSharedFixture(t)
	nativeSharedUsageRecords(t)
	before, _ := os.ReadFile(filepath.Join(root, "usage.jsonl"))
	config, _ := os.ReadFile(filepath.Join(root, "settings.json"))
	w := nativeSharedRequest(h, "GET", "/api/shared/usage/requests?period=all&limit=500", "", "", nil)
	var data struct {
		Rows                  []map[string]any
		Total, Offset, Limit  int
		ReadOnly              bool
		LocalSessionsIncluded bool
		ContentAvailable      bool
		Source, Scope         string
		Totals                usage.Totals
		Through, Reported     usage.Totals
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil {
		t.Fatalf("requests status %d", w.Code)
	}
	if !data.ReadOnly || data.LocalSessionsIncluded || data.ContentAvailable || data.Scope != "server-usage-log" || data.Source != "native-usage-log" {
		t.Fatal("incorrect shared usage boundary metadata")
	}
	if data.Total != 6 || len(data.Rows) != 6 || data.Offset != 0 || data.Limit != 500 || data.Totals.Calls != 4 || data.Totals.Input != 1112 || data.Totals.Errors != 1 || data.Totals.Retried != 1 || data.Through.Calls != 3 || data.Reported.Calls != 1 {
		t.Fatalf("lost native retry/rejection semantics: total=%d totals=%+v", data.Total, data.Totals)
	}
	if strings.Contains(w.Body.String(), "SYNTHETIC_HIDDEN") || strings.Contains(w.Body.String(), `"computers"`) || strings.Contains(w.Body.String(), `"path"`) {
		t.Fatal("private native record fields escaped whitelist")
	}
	if data.Rows[5]["routeId"] != "9007199254740993" || data.Rows[0]["source"] != "reported" || data.Rows[0]["cost"] != 0.125 || data.Rows[0]["priced"] != true {
		t.Fatal("route precision or reported pricing lost")
	}
	after, _ := os.ReadFile(filepath.Join(root, "usage.jsonl"))
	configAfter, _ := os.ReadFile(filepath.Join(root, "settings.json"))
	if !reflect.DeepEqual(before, after) || !reflect.DeepEqual(config, configAfter) {
		t.Fatal("reading statistics changed native files")
	}
	if _, err := os.Stat(filepath.Join(root, "usage-computer.json")); !os.IsNotExist(err) {
		t.Fatal("statistics created host synchronization identity")
	}
}

func TestNativeSharedUsageFiltersPaginationMatchNative(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	nativeSharedUsageRecords(t)
	for _, query := range []string{"period=all&offset=1&limit=2", "period=all&offset=999&limit=2", "period=all&failed=1",
		"period=all&retried=1", "period=all&route=55", "period=all&route=9007199254740993", "period=all&provider=synthetic-reported",
		"period=all&account=fixture%40example.test", "period=all&callerKey=synthetic-caller", "period=all&model=reported", "period=all&via=reported", "period=all&q=no-match"} {
		t.Run(query, func(t *testing.T) {
			q, err := parseNativeSharedUsageQuery(query, false)
			if err != nil {
				t.Fatal(err)
			}
			want := usageapi.LedgerPage(q.period, q.filter, q.offset, q.limit)
			w := nativeSharedRequest(h, "GET", "/api/shared/usage/requests?"+query, "", "", nil)
			var got struct {
				Total, Offset int
				Rows          []nativeSharedUsageRow
				Totals        usage.Totals
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || got.Total != want.Total || got.Offset != want.Offset || !reflect.DeepEqual(got.Totals, want.Totals) {
				t.Fatal("request projection diverged from native ledger")
			}
			gotRows, _ := json.Marshal(got.Rows)
			wantRows, _ := json.Marshal(nativeSharedUsageRows(want.Rows))
			if string(gotRows) != string(wantRows) {
				t.Fatal("projected rows diverged from native ledger")
			}
		})
	}
}

func TestNativeSharedUsageHeatmapMatchesNative(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	nativeSharedUsageRecords(t)
	w := nativeSharedRequest(h, "GET", "/api/shared/usage/heatmap?provider=synthetic-provider&day=2000-01-01", "", "", nil)
	var got usage.Heatmap
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil {
		t.Fatal("heatmap unavailable")
	}
	want := usage.HeatmapOf(usage.Filter{Provider: "synthetic-provider"})
	if !reflect.DeepEqual(got, want) || len(got.Days) != 1 || got.Days[0].Calls != 3 {
		t.Fatal("heatmap did not preserve native whole-span/day-filter semantics")
	}
}

func TestNativeSharedUsageUnauthorizedSideEffectsAndMalformedQueriesDenied(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	for _, path := range []string{"/api/shared/usage/requests", "/api/shared/usage/heatmap"} {
		guest := httptest.NewRecorder()
		h.ServeHTTP(guest, httptest.NewRequest("GET", path, nil))
		if guest.Code != 401 || nativeSharedRequest(h, "POST", path, "", "{}", nil).Code != 403 {
			t.Fatal("shared usage authentication or method guard failed")
		}
		if nativeSharedRequest(h, "GET", path+"?unknown=x", "", "", nil).Code != 400 {
			t.Fatal("unknown filter silently broadened query")
		}
		if nativeSharedRequest(h, "GET", path, "", "", map[string]string{"Sec-Fetch-Site": "cross-site"}).Code != 403 {
			t.Fatal("cross-site usage read allowed")
		}
	}
	for _, path := range []string{"/api/usage", "/api/usage/requests", "/api/usage/requests/content", "/api/shared/usage/requests/content", "/api/usage/requests.csv", "/api/shared/usage/requests.csv", "/api/usage/quotas?asked=1"} {
		if got := nativeSharedRequest(h, "GET", path, "", "", nil).Code; got != 403 {
			t.Fatalf("unsafe route allowed: %s %d", path, got)
		}
	}
	for _, path := range []string{"/api/usage/requests/export", "/api/shared/usage/requests/export"} {
		if nativeSharedRequest(h, "POST", path, "", "{}", nil).Code != 403 {
			t.Fatal("native host export allowed")
		}
	}
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "")
	w := httptest.NewRecorder()
	nativeSharedUsage(w, httptest.NewRequest("GET", "/api/shared/usage/requests", nil))
	if w.Code != http.StatusServiceUnavailable {
		t.Fatal("shared usage ran without host isolation")
	}
}

func TestNativeSharedUsageRevisionStableAndAppendVisible(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	a := nativeSharedRequest(h, "GET", "/api/shared/usage/requests", "", "", nil)
	nativeSharedUsageRecords(t)
	b := nativeSharedRequest(h, "GET", "/api/shared/usage/requests", "", "", nil)
	if a.Code != 200 || b.Code != 200 || a.Header().Get("ETag") == "" || a.Header().Get("ETag") != b.Header().Get("ETag") || strings.Contains(a.Body.String(), `"total":6`) || !strings.Contains(b.Body.String(), `"total":6`) {
		t.Fatal("runtime append lost rows or expired configuration revision")
	}
	for _, suffix := range []string{"requests?limit=501", "requests?period=bad", "heatmap?period=all"} {
		w := nativeSharedRequest(h, "GET", "/api/shared/usage/"+suffix, "", "", nil)
		if w.Code != 400 || w.Header().Get("ETag") != a.Header().Get("ETag") {
			t.Fatal(fmt.Sprintf("invalid query changed config: %s", suffix))
		}
	}
}

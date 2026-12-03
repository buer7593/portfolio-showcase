package gui

import (
	"bytes"
	"encoding/csv"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/usage"
)

func TestNativeSharedUsageExportMetadataAndNativeSemantics(t *testing.T) {
	h, root := nativeSharedFixture(t)
	nativeSharedUsageRecords(t)
	before, _ := os.ReadFile(filepath.Join(root, "usage.jsonl"))
	w := nativeSharedRequest(h, "GET", "/api/shared/usage/export?period=all", "", "", nil)
	if w.Code != 200 || w.Header().Get("Content-Type") != "text/csv; charset=utf-8" || w.Header().Get("X-Magpie-Usage-Rows") != "6" {
		t.Fatalf("export status %d", w.Code)
	}
	if strings.Contains(w.Body.String(), "SYNTHETIC_HIDDEN") {
		t.Fatal("private fields leaked into CSV")
	}
	rows, err := csv.NewReader(w.Body).ReadAll()
	if err != nil || len(rows) != 7 || !reflect.DeepEqual(rows[0], nativeSharedCSVHeader) {
		t.Fatal("CSV row count/header differs")
	}
	at := map[string]int{}
	for i, name := range rows[0] {
		at[name] = i
	}
	gotRoute, gotReported, gotReject := false, false, false
	for _, row := range rows[1:] {
		if row[at["route_id"]] == "9007199254740993" {
			gotRoute = true
		}
		if row[at["source"]] == "reported" && row[at["cost_usd"]] == "0.125000" {
			gotReported = true
		}
		if row[at["rejected"]] == "true" {
			gotReject = true
		}
		if row[at["priced"]] == "false" && row[at["cost_usd"]] != "" {
			t.Fatal("unpriced row fabricated a bill")
		}
	}
	if !gotRoute || !gotReported || !gotReject {
		t.Fatal("route precision, pricing or local rejection lost")
	}
	filtered := nativeSharedRequest(h, "GET", "/api/shared/usage/export?period=all&callerKey=synthetic-caller&account=fixture%40example.test", "", "", nil)
	if filtered.Code != 200 || filtered.Header().Get("X-Magpie-Usage-Rows") != "1" {
		t.Fatal("native filter lost in export")
	}
	after, _ := os.ReadFile(filepath.Join(root, "usage.jsonl"))
	if !bytes.Equal(before, after) {
		t.Fatal("CSV read changed logs")
	}
}

func TestNativeSharedUsageExportRejectsPaginationAndUnsharedInputs(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	for _, query := range []string{"limit=500", "offset=0", "period=all&period=7d", "computer=local", "path=Downloads", "content=1", "via=direct", "period=bad", "callerKey=a&callerKey=b"} {
		w := nativeSharedRequest(h, "GET", "/api/shared/usage/export?"+query, "", "", nil)
		if w.Code != 400 {
			t.Fatalf("invalid export query accepted: %s status=%d", query, w.Code)
		}
	}
	for _, request := range [][2]string{{"POST", "/api/shared/usage/export"}, {"GET", "/api/usage/requests.csv"}, {"POST", "/api/usage/requests/export"}} {
		if w := nativeSharedRequest(h, request[0], request[1], "", "", nil); w.Code < 400 {
			t.Fatal("native host export route opened")
		}
	}
}

func TestNativeSharedUsageCSVFormulaEscapingAndUTF8(t *testing.T) {
	var b bytes.Buffer
	r := usage.Row{Record: usage.Record{Time: time.Now(), Model: "合成模型", Provider: " =SUM(1,2)", CallerKeyName: "\t@SUM(1)", ProviderAccount: "+synthetic", Status: 200}}
	if err := writeNativeSharedCSV(&b, []usage.Row{r}); err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(&b).ReadAll()
	if err != nil || len(rows) != 2 || rows[1][2] != "' =SUM(1,2)" || rows[1][3] != "'+synthetic" || rows[1][5] != "'\t@SUM(1)" || rows[1][7] != "合成模型" {
		t.Fatal("CSV text escaped incorrectly")
	}
}

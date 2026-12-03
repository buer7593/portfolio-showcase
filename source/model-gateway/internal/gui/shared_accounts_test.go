package gui

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/settings"
)

func nativeSharedAccountFixture(t *testing.T) (http.Handler, string) {
	t.Helper()
	h, root := nativeSharedFixture(t)
	raw, err := os.ReadFile(settings.Path())
	if err != nil {
		t.Fatal(err)
	}
	raw = bytes.ReplaceAll(raw, []byte(`"noAccountDiscovery":true`), []byte(`"noAccountDiscovery":false`))
	if err := os.WriteFile(settings.Path(), raw, 0600); err != nil {
		t.Fatal(err)
	}
	logins := `[{"id":"synthetic-one-id","agent":"codex","user":"one@example.invalid","on":true,"order":1,"auth":{"synthetic":"one"}},
		{"id":"synthetic-two-id","agent":"codex","user":"two@example.invalid","on":true,"order":2,"auth":{"synthetic":"two"}}]`
	if err := os.WriteFile(root+"/logins.json", []byte(logins), 0600); err != nil {
		t.Fatal(err)
	}
	return h, root
}

func TestNativeSharedAccountsOffReachesSavedNativeRecord(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	w := nativeSharedRequest(h, "POST", "/api/shared/accounts/off", rev, `{"account":"codex/synthetic-one-id"}`, nil)
	if w.Code != http.StatusOK {
		t.Fatalf("bounded shared account off status=%d; want 200", w.Code)
	}
	raw, err := os.ReadFile(root + "/logins.json")
	var ls []struct {
		ID string `json:"id"`
		On bool   `json:"on"`
	}
	if err != nil || json.Unmarshal(raw, &ls) != nil || len(ls) != 2 || ls[0].ID != "synthetic-one-id" || ls[0].On || !ls[1].On {
		t.Fatal("shared off did not modify exactly the selected native record")
	}
}

func TestNativeSharedSavedAccountsKeepProviderMetadataAndHiddenRows(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	rows := `[{"id":"saved","agent":"copilot","user":"fixture","on":true,"auth":{"oauth_token":"synthetic-saved"}},
		{"id":"hidden","agent":"copilot","user":"removed","hidden":"shared-management","auth":null}]`
	if err := os.WriteFile(root+"/logins.json", []byte(rows), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(root+"/providers.json", []byte(`{"providers":[{"id":"copilot","off":true,"accountNames":{"fixture":"Server alias"}}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	read := nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil)
	var data struct{ Accounts []nativeSharedAccount }
	if read.Code != 200 || json.Unmarshal(read.Body.Bytes(), &data) != nil || len(data.Accounts) != 1 || data.Accounts[0].Alias != "Server alias" || !data.Accounts[0].ProviderOff {
		t.Fatal("saved account projection dropped provider choices or revealed hidden accounts")
	}
	if nativeSharedRequest(h, "POST", "/api/shared/accounts/on", read.Header().Get("ETag"), `{"account":"copilot/hidden"}`, nil).Code != 409 {
		t.Fatal("a hidden account was silently re-enabled")
	}
}

func TestNativeSharedAccountsAuthRevisionScopeAndStrictJSON(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	body := `{"account":"codex/synthetic-one-id"}`
	before, _ := os.ReadFile(root + "/logins.json")
	guest := httptest.NewRecorder()
	h.ServeHTTP(guest, httptest.NewRequest("POST", "/api/shared/accounts/off", strings.NewReader(body)))
	if guest.Code != 401 {
		t.Fatal("unauthenticated account action reached native backend")
	}
	if nativeSharedRequest(h, "POST", "/api/shared/accounts/off", "", body, nil).Code != 428 {
		t.Fatal("account mutation did not require revision")
	}
	for _, path := range []string{"/api/login/off", "/api/login/forget", "/api/login/switch", "/api/provider/arrange", "/api/shared/accounts/switch", "/api/shared/accounts/off/"} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if nativeSharedRequest(h, "POST", path, rev, body, nil).Code != 403 {
			t.Fatal("legacy local-agent entry or unknown account action opened")
		}
	}
	for _, headers := range []map[string]string{{"Origin": "https://foreign.invalid"}, {"Sec-Fetch-Site": "cross-site"}} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if nativeSharedRequest(h, "POST", "/api/shared/accounts/off", rev, body, headers).Code != 403 {
			t.Fatal("cross-origin account mutation accepted")
		}
	}
	for _, bad := range []string{`null`, `[]`, `{}`, `{"account":null}`, `{"account":[]}`, `{"account":"codex/synthetic-one-id","account":"codex/synthetic-two-id"}`,
		`{"account":"codex/synthetic-one-id","proxy":"direct"}`, `{"account":"codex/synthetic-one-id","on":false}`,
		`{"account":"codex/synthetic-one-id"} {}`, `{"account":"claude/synthetic-one-id/extra"}`, `{"order":["codex/synthetic-one-id"]}`} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if nativeSharedRequest(h, "POST", "/api/shared/accounts/off", rev, bad, nil).Code != 400 {
			t.Fatal("ambiguous or out-of-scope account body accepted")
		}
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if nativeSharedRequest(h, "POST", "/api/shared/accounts/off?account=other", rev, body, nil).Code != 400 {
		t.Fatal("query account selection allowed")
	}
	after, _ := os.ReadFile(root + "/logins.json")
	if !bytes.Equal(before, after) {
		t.Fatal("rejected HTTP operation changed native logins")
	}
}

func TestNativeSharedAccountsProjectionActionsAndStaleReadback(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	read := nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil)
	var data struct {
		Accounts []nativeSharedAccount `json:"accounts"`
		ReadOnly bool                  `json:"readOnly"`
	}
	if read.Code != 200 || json.Unmarshal(read.Body.Bytes(), &data) != nil || !data.ReadOnly || len(data.Accounts) != 2 || !data.Accounts[0].Manageable || !data.Accounts[0].On {
		t.Fatal("native account directory lacks saved management state")
	}
	for _, secret := range []string{`"auth"`, `"home"`, `"proxy"`, `"synthetic":"one"`} {
		if strings.Contains(read.Body.String(), secret) {
			t.Fatal("native account directory leaked private fields")
		}
	}
	stale := read.Header().Get("ETag")
	for _, row := range []struct{ action, body string }{
		{"off", `{"account":"codex/synthetic-one-id"}`},
		{"on", `{"account":"codex/synthetic-one-id"}`},
		{"arrange", `{"order":["codex/synthetic-two-id","codex/synthetic-one-id"]}`},
		{"forget", `{"account":"codex/synthetic-one-id"}`},
	} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil).Header().Get("ETag")
		w := nativeSharedRequest(h, "POST", "/api/shared/accounts/"+row.action, rev, row.body, nil)
		if w.Code != 200 || w.Header().Get("ETag") == rev || !strings.Contains(w.Body.String(), `"applied":true`) {
			t.Fatalf("native %s did not return committed version: %d", row.action, w.Code)
		}
	}
	if nativeSharedRequest(h, "POST", "/api/shared/accounts/on", stale, `{"account":"codex/synthetic-one-id"}`, nil).Code != 412 {
		t.Fatal("stale editor overwrote account state")
	}
	read = nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil)
	if read.Code != 200 || json.Unmarshal(read.Body.Bytes(), &data) != nil || len(data.Accounts) != 1 || data.Accounts[0].ID != "codex/synthetic-two-id" || data.Accounts[0].Order != 1 {
		t.Fatal("readback disagrees with native sorted/deleted accounts")
	}
	before, _ := os.ReadFile(root + "/logins.json")
	missing := nativeSharedRequest(h, "POST", "/api/shared/accounts/forget", read.Header().Get("ETag"), `{"account":"codex/synthetic-one-id"}`, nil)
	after, _ := os.ReadFile(root + "/logins.json")
	if missing.Code != 409 || !bytes.Equal(before, after) {
		t.Fatal("missing stable identity was silently accepted or changed another account")
	}
}

func TestNativeSharedAccountsInvalidStoreAndDiscoveryStayReadOnly(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	for _, raw := range []string{`[{"agent":123}]`, `[{"agent":"codex","user":"unknown","auth":{},"id":"x","future":true}]`} {
		if err := os.WriteFile(root+"/logins.json", []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		if nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil).Code != 503 {
			t.Fatal("unknown account store was presented as empty")
		}
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if nativeSharedRequest(h, "POST", "/api/shared/accounts/off", rev, `{"account":"codex/synthetic-one-id"}`, nil).Code != 503 {
			t.Fatal("unknown account store was accepted for mutation")
		}
		after, _ := os.ReadFile(root + "/logins.json")
		if string(after) != raw {
			t.Fatal("failed store validation changed native bytes")
		}
	}
	if err := os.WriteFile(settings.Path(), []byte(`{"noAccountDiscovery":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if nativeSharedRequest(h, "POST", "/api/shared/accounts/off", rev, `{"account":"codex/synthetic-one-id"}`, nil).Code != 503 {
		t.Fatal("shared mutation enabled native discovery")
	}
}

func TestNativeSharedAccountsSSETwoReadersObserveOneAuthoritativeChange(t *testing.T) {
	h, _ := nativeSharedAccountFixture(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	listen := func() <-chan string {
		req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/shared/events", nil)
		req.AddCookie(&http.Cookie{Name: "magpie_web_19880", Value: "synthetic-management-key-only"})
		res, err := srv.Client().Do(req)
		if err != nil || res.StatusCode != 200 {
			t.Fatal("synthetic SSE reader did not connect")
		}
		frames := make(chan string, 8)
		go func() {
			defer close(frames)
			defer res.Body.Close()
			scanner := bufio.NewScanner(res.Body)
			state := false
			for scanner.Scan() {
				line := scanner.Text()
				if strings.HasPrefix(line, "event:") {
					state = line == "event: state"
				}
				if state && strings.HasPrefix(line, "data: ") {
					select {
					case frames <- strings.TrimPrefix(line, "data: "):
					case <-ctx.Done():
						return
					}
				}
			}
		}()
		return frames
	}
	next := func(ch <-chan string) string {
		select {
		case data := <-ch:
			var event struct{ Revision string }
			if json.Unmarshal([]byte(data), &event) != nil || event.Revision == "" || strings.Contains(data, "synthetic-one-id") {
				t.Fatal("SSE did not contain only the shared revision")
			}
			return `"` + event.Revision + `"`
		case <-ctx.Done():
			t.Fatal("shared account invalidation did not reach reader")
			return ""
		}
	}
	one, two := listen(), listen()
	first, second := next(one), next(two)
	if first != second {
		t.Fatal("two shared readers started from different state")
	}
	w := nativeSharedRequest(h, "POST", "/api/shared/accounts/off", first, `{"account":"codex/synthetic-one-id"}`, nil)
	if w.Code != 200 {
		t.Fatal("SSE test write failed")
	}
	if next(one) != w.Header().Get("ETag") || next(two) != w.Header().Get("ETag") {
		t.Fatal("two readers did not observe the exact committed version")
	}
	read := nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil)
	if read.Code != 200 || read.Header().Get("ETag") != w.Header().Get("ETag") {
		t.Fatal("SSE version did not identify authoritative readback")
	}
	cancel()
}

type nativeSharedAccountLostReply struct{ *httptest.ResponseRecorder }

func (w nativeSharedAccountLostReply) Write(p []byte) (int, error) {
	return 0, errors.New("synthetic reply connection lost")
}

func TestNativeSharedAccountsLostReplyCanBeReadBackWithoutReplay(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	rev := nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil).Header().Get("ETag")
	body := `{"account":"codex/synthetic-one-id"}`
	r := httptest.NewRequest("POST", "/api/shared/accounts/forget", strings.NewReader(body))
	r.AddCookie(&http.Cookie{Name: "magpie_web_19880", Value: "synthetic-management-key-only"})
	r.Header.Set("If-Match", rev)
	h.ServeHTTP(nativeSharedAccountLostReply{httptest.NewRecorder()}, r)
	before, _ := os.ReadFile(root + "/logins.json")
	if nativeSharedRequest(h, "POST", "/api/shared/accounts/forget", rev, body, nil).Code != 412 {
		t.Fatal("lost-response mutation could be replayed with old revision")
	}
	read := nativeSharedRequest(h, "GET", "/api/shared/accounts", "", "", nil)
	after, _ := os.ReadFile(root + "/logins.json")
	if read.Code != 200 || strings.Contains(read.Body.String(), "codex/synthetic-one-id") || !strings.Contains(read.Body.String(), "codex/synthetic-two-id") || !bytes.Equal(before, after) {
		t.Fatal("lost-response outcome could not be safely read back")
	}
}

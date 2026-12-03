package gui

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/provider"
)

func nativeSharedQuotaFixture(t *testing.T) (http.Handler, string, *atomic.Int32) {
	t.Helper()
	h, root := nativeSharedAccountFixture(t)
	logins := `[{"id":"quota-http-id","agent":"codex","user":"quota-http@example.invalid","on":true,"order":1,"auth":{"auth_mode":"chatgpt","tokens":{"access_token":"synthetic-quota-http-access","account_id":"quota-http-account"}}}]`
	if err := os.WriteFile(root+"/logins.json", []byte(logins), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(root+"/providers.json", []byte(`{"providers":[{"id":"codex","proxy":"direct"}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	vendor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "GET" || r.URL.Path != "/wham/usage" || r.Header.Get("chatgpt-account-id") != "quota-http-account" || r.Header.Get("Authorization") != "Bearer synthetic-quota-http-access" {
			t.Error("wrong quota request boundary")
			w.WriteHeader(400)
			return
		}
		_, _ = w.Write([]byte(`{"plan_type":"plus","rate_limit":{"primary_window":{"used_percent":43,"limit_window_seconds":18000,"reset_after_seconds":3600}}}`))
	}))
	old := provider.CodexBase
	provider.CodexBase = vendor.URL + "/codex"
	t.Cleanup(func() { vendor.Close(); provider.CodexBase = old })
	return h, root, &calls
}

func TestNativeSharedQuotaHTTPAndTwoActivityReaders(t *testing.T) {
	h, root, calls := nativeSharedQuotaFixture(t)
	path, body := "/api/shared/quotas/refresh", `{"account":"codex/quota-http-id"}`
	protected := map[string][]byte{}
	for _, name := range []string{"settings.json", "providers.json", "logins.json"} {
		protected[name], _ = os.ReadFile(root + "/" + name)
	}
	guest := httptest.NewRecorder()
	h.ServeHTTP(guest, httptest.NewRequest("POST", path, strings.NewReader(body)))
	if guest.Code != 401 {
		t.Fatal("guest reached quota refresh")
	}
	read := nativeSharedRequest(h, "GET", "/api/shared/quotas", "", "", nil)
	if read.Code != 200 || calls.Load() != 0 {
		t.Fatal("passive quota GET made vendor request")
	}
	rev := read.Header().Get("ETag")
	if nativeSharedRequest(h, "POST", path, "", body, nil).Code != 428 {
		t.Fatal("refresh omitted displayed revision")
	}
	for _, bad := range []string{`{}`, `{"account":"codex/quota-http-id","account":"codex/other"}`, `{"account":"codex/quota-http-id","force":true}`, body + `{}`, `{"account":"codex/a/b"}`} {
		if nativeSharedRequest(h, "POST", path, rev, bad, nil).Code != 400 {
			t.Fatal("ambiguous quota request accepted")
		}
	}
	for _, p := range []string{path + "/", "/api/usage/quotas?asked=1", "/api/usage/refresh"} {
		if nativeSharedRequest(h, "POST", p, rev, body, nil).Code != 403 {
			t.Fatal("unscoped native quota path opened")
		}
	}
	if nativeSharedRequest(h, "POST", path+"?account=other", rev, body, nil).Code != 400 {
		t.Fatal("query accepted")
	}
	if nativeSharedRequest(h, "POST", path, rev, body, map[string]string{"Origin": "https://other.invalid"}).Code != 403 {
		t.Fatal("cross-origin refresh accepted")
	}
	if calls.Load() != 0 {
		t.Fatal("invalid refresh caused vendor request")
	}
	changed := nativeSharedRequest(h, "POST", "/api/shared/accounts/off", rev, body, nil)
	if changed.Code != 200 || nativeSharedRequest(h, "POST", path, rev, body, nil).Code != 412 {
		t.Fatal("stale quota selector accepted")
	}
	if nativeSharedRequest(h, "POST", path, changed.Header().Get("ETag"), body, nil).Code != 503 {
		t.Fatal("disabled account queried")
	}
	back := nativeSharedRequest(h, "POST", "/api/shared/accounts/on", changed.Header().Get("ETag"), body, nil)
	if back.Code != 200 {
		t.Fatal("synthetic enable failed")
	}
	// Account on/off is a separate fixture operation; protect its final bytes.
	protected["logins.json"], _ = os.ReadFile(root + "/logins.json")
	rev = back.Header().Get("ETag")
	srv := httptest.NewServer(h)
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	listen := func() <-chan string {
		req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/api/shared/events", nil)
		req.AddCookie(&http.Cookie{Name: "magpie_web_19880", Value: "synthetic-management-key-only"})
		res, err := srv.Client().Do(req)
		if err != nil || res.StatusCode != 200 {
			t.Fatal("SSE reader failed")
		}
		ch := make(chan string, 8)
		go func() {
			defer close(ch)
			defer res.Body.Close()
			scan := bufio.NewScanner(res.Body)
			activity := false
			for scan.Scan() {
				line := scan.Text()
				if strings.HasPrefix(line, "event:") {
					activity = line == "event: activity"
				}
				if activity && strings.HasPrefix(line, "data: ") {
					select {
					case ch <- strings.TrimPrefix(line, "data: "):
					case <-ctx.Done():
						return
					}
				}
			}
		}()
		return ch
	}
	next := func(ch <-chan string) string {
		select {
		case s, ok := <-ch:
			if !ok || strings.Contains(s, "quota-http") {
				t.Fatal("closed or non-opaque activity event")
			}
			return s
		case <-ctx.Done():
			t.Fatal("quota activity did not arrive")
			return ""
		}
	}
	one, two := listen(), listen()
	initialOne, initialTwo := next(one), next(two)
	result := nativeSharedRequest(h, "POST", path, rev, body, nil)
	if result.Code != 200 || result.Header().Get("ETag") != rev || calls.Load() != 1 {
		t.Fatalf("quota refresh status=%d calls=%d or changed editor revision", result.Code, calls.Load())
	}
	var payload struct {
		Refreshed, Persisted bool
		Account              string
		Quota                provider.SharedQuota
	}
	if json.Unmarshal(result.Body.Bytes(), &payload) != nil || !payload.Refreshed || !payload.Persisted || payload.Account != "codex/quota-http-id" || payload.Quota.Windows[0].Used != 43 {
		t.Fatal("native success contract failed")
	}
	if next(one) == initialOne || next(two) == initialTwo {
		t.Fatal("runtime activity did not update both peers")
	}
	for name, before := range protected {
		after, _ := os.ReadFile(root + "/" + name)
		if !bytes.Equal(before, after) {
			t.Fatal("quota refresh changed protected config", name)
		}
	}
	read = nativeSharedRequest(h, "GET", "/api/shared/quotas", "", "", nil)
	if read.Code != 200 || read.Header().Get("ETag") != rev || !strings.Contains(read.Body.String(), `"used":43`) || strings.Contains(read.Body.String(), "synthetic-quota-http-access") || calls.Load() != 1 {
		t.Fatal("passive authoritative readback not safe")
	}
	cancel()
}

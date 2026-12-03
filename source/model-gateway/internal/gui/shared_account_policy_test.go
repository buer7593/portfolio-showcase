package gui

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestNativeSharedPolicyEndpointContract(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	before, _ := os.ReadFile(root + "/logins.json")
	w := nativeSharedRequest(h, "GET", "/api/shared/account-policies", "", "", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("shared policy directory status=%d; want 200", w.Code)
	}
	var rows struct {
		Policies []map[string]any `json:"policies"`
		ReadOnly bool             `json:"readOnly"`
	}
	if json.Unmarshal(w.Body.Bytes(), &rows) != nil || !rows.ReadOnly || len(rows.Policies) != 2 || rows.Policies[0]["id"] != "codex/synthetic-one-id" {
		t.Fatal("policy directory is not bound to saved identities")
	}
	stale := w.Header().Get("ETag")
	for _, c := range []struct{ field, value string }{{"alias", `"Shared name"`}, {"models", `["a","b"]`}, {"cap", `60`}, {"window", `{"name":"weekly","cap":100}`}, {"concurrency", `0`}} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/account-policies", "", "", nil).Header().Get("ETag")
		body := `{"account":"codex/synthetic-one-id","field":"` + c.field + `","value":` + c.value + `}`
		w = nativeSharedRequest(h, "POST", "/api/shared/accounts/policy", rev, body, nil)
		if w.Code != 200 || w.Header().Get("ETag") == rev {
			t.Fatalf("policy %s status=%d or revision unchanged", c.field, w.Code)
		}
	}
	if nativeSharedRequest(h, "POST", "/api/shared/accounts/policy", stale, `{"account":"codex/synthetic-one-id","field":"cap","value":55}`, nil).Code != 412 {
		t.Fatal("stale editor overwrote a policy")
	}
	read := nativeSharedRequest(h, "GET", "/api/shared/account-policies", "", "", nil)
	if !strings.Contains(read.Body.String(), `"cap":60`) || !strings.Contains(read.Body.String(), `"concurrency":0`) {
		t.Fatal("current policy not readable after a lost/ignored response")
	}
	for _, secret := range []string{`"auth"`, `"proxy"`, `"home"`, `"key"`, `"synthetic":"one"`} {
		if strings.Contains(read.Body.String(), secret) {
			t.Fatal("policy projection leaked private state")
		}
	}
	after, _ := os.ReadFile(root + "/logins.json")
	if !bytes.Equal(before, after) {
		t.Fatal("policy HTTP changed login credentials")
	}
}

func TestNativeSharedPolicyStrictScopeAuthAndJSON(t *testing.T) {
	h, root := nativeSharedAccountFixture(t)
	before, _ := os.ReadFile(root + "/providers.json")
	body := `{"account":"codex/synthetic-one-id","field":"cap","value":50}`
	guest := httptest.NewRecorder()
	h.ServeHTTP(guest, httptest.NewRequest("POST", "/api/shared/accounts/policy", strings.NewReader(body)))
	if guest.Code != 401 || nativeSharedRequest(h, "POST", "/api/shared/accounts/policy", "", body, nil).Code != 428 {
		t.Fatal("policy action lacks authentication/version gate")
	}
	for _, invalid := range []string{`null`, `{}`, strings.Replace(body, `"value":50`, `"value":null`, 1),
		strings.Replace(body, `"field":"cap"`, `"field":"proxy"`, 1),
		strings.Replace(body, `"value":50`, `"value":50,"value":60`, 1),
		strings.Replace(body, `"value":50`, `"value":50,"extra":true`, 1), body + `{}`} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if nativeSharedRequest(h, "POST", "/api/shared/accounts/policy", rev, invalid, nil).Code != 400 {
			t.Fatal("ambiguous policy request was accepted")
		}
	}
	for _, path := range []string{"/api/provider/accountcap", "/api/provider/accountname", "/api/provider/accountmodels", "/api/provider/windowcap", "/api/provider/accountconcurrency"} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if nativeSharedRequest(h, "POST", path, rev, body, nil).Code != 403 {
			t.Fatal("name-addressed native policy bypass was opened")
		}
	}
	for _, query := range []string{"?", "?account=codex/other"} {
		if nativeSharedRequest(h, "GET", "/api/shared/account-policies"+query, "", "", nil).Code != 400 {
			t.Fatal("ambiguous policy query accepted")
		}
	}
	after, _ := os.ReadFile(root + "/providers.json")
	if !bytes.Equal(before, after) {
		t.Fatal("rejected policy requests changed providers")
	}
}

func TestNativeSharedPolicyDiscoveryOffMatchesAccountDirectory(t *testing.T) {
	h, root := nativeSharedFixture(t)
	// Existing saved accounts remain invisible while discovery is disabled.
	files := map[string]string{
		"logins.json":    `[{"id":"synthetic-one-id","agent":"codex","user":"one@example.invalid","on":true}]`,
		"providers.json": `{"providers":[]}`,
	}
	for name, content := range files {
		if err := os.WriteFile(root+"/"+name, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, resource := range []struct{ path, field string }{
		{"/api/shared/accounts", "accounts"},
		{"/api/shared/account-policies", "policies"},
	} {
		w := nativeSharedRequest(h, "GET", resource.path, "", "", nil)
		var body map[string]json.RawMessage
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &body) != nil || string(body[resource.field]) != "[]" {
			t.Fatalf("disabled discovery directory %s status=%d; want explicit empty array", resource.path, w.Code)
		}
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	w := nativeSharedRequest(h, "POST", "/api/shared/accounts/policy", rev,
		`{"account":"codex/synthetic-one-id","field":"cap","value":50}`, nil)
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("disabled discovery policy write status=%d; want 503", w.Code)
	}
	for name, content := range files {
		raw, err := os.ReadFile(root + "/" + name)
		if err != nil || string(raw) != content {
			t.Fatal("disabled account data changed")
		}
	}
}

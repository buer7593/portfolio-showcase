package gui

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/provider"
)

func sensitiveFixture(t *testing.T) (http.Handler, provider.Provider, string) {
	h, root := nativeSharedFixture(t)
	p := provider.Provider{ID: "sensitive-probe", Name: "Synthetic provider", Chat: "http://127.0.0.1:1/v1", Key: "SYNTHETIC_PROTECTED_KEY", Proxy: "direct", Models: []string{"fixture-model"},
		Headers: map[string]string{"Authorization": "SYNTHETIC_PROTECTED_HEADER"}, ExtraBody: provider.ExtraBody{"tenant": json.RawMessage(`"SYNTHETIC_PROTECTED_BODY"`)},
		BalanceURL: "http://127.0.0.1:1/balance", BalanceToken: "SYNTHETIC_PROTECTED_BALANCE", Routing: "rotate", Contexts: map[string]int{"*": 8000}, AccountNames: map[string]string{"fixture": "preserve"}}
	if err := provider.Save(p); err != nil {
		t.Fatal(err)
	}
	q, err := provider.Find(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	return h, *q, root
}

func TestNativeSharedProviderSensitiveSafeMetadataAndAuthentication(t *testing.T) {
	h, _, _ := sensitiveFixture(t)
	guest := httptest.NewRecorder()
	h.ServeHTTP(guest, httptest.NewRequest("GET", "http://example.test/api/shared/provider-settings", nil))
	if guest.Code != 401 {
		t.Fatal("unauthenticated metadata accepted")
	}
	r := nativeSharedRequest(h, "GET", "/api/shared/provider-settings", "", "", nil)
	if r.Code != 200 || strings.Contains(r.Body.String(), "SYNTHETIC_PROTECTED") || strings.Contains(r.Body.String(), "Authorization") || strings.Contains(r.Body.String(), "127.0.0.1") {
		t.Fatal("sensitive directory leaked native values")
	}
	var data struct {
		Providers []provider.SharedProviderSensitive
	}
	if json.Unmarshal(r.Body.Bytes(), &data) != nil || len(data.Providers) != 1 || !data.Providers[0].Fields["key"].Set || data.Providers[0].Fields["headers"].Count != 1 {
		t.Fatal("metadata incorrect")
	}
	for _, path := range []string{"/api/shared/provider-settings?key=secret", "/api/shared/provider-settings?"} {
		if nativeSharedRequest(h, "GET", path, "", "", nil).Code < 400 {
			t.Fatal("query accepted")
		}
	}
}

func TestNativeSharedProviderSensitiveCloudPairAndCrossOrigin(t *testing.T) {
	h, p, _ := sensitiveFixture(t)
	p.Chat = "https://tokenhub.tencentmaas.com/plan/v1"
	if err := provider.Save(p); err != nil {
		t.Fatal(err)
	}
	r := nativeSharedRequest(h, "GET", "/api/shared/provider-settings", "", "", nil)
	body := `{"id":"sensitive-probe","field":"accessKey","mode":"replace","value":{"id":"SYNTHETIC_CLOUD_ID","secret":"SYNTHETIC_CLOUD_SECRET"}}`
	if w := nativeSharedRequest(h, "POST", "/api/shared/provider-settings", r.Header().Get("ETag"), body, map[string]string{"Origin": "https://foreign.test"}); w.Code != 403 {
		t.Fatal("foreign write accepted")
	}
	w := nativeSharedRequest(h, "POST", "/api/shared/provider-settings", r.Header().Get("ETag"), body, nil)
	if w.Code != 200 || strings.Contains(w.Body.String(), "SYNTHETIC_CLOUD") {
		t.Fatalf("cloud pair status=%d", w.Code)
	}
	q, err := provider.Find(p.ID)
	if err != nil || q.AccessKeyID != "SYNTHETIC_CLOUD_ID" || q.SecretAccessKey != "SYNTHETIC_CLOUD_SECRET" || q.Key != p.Key {
		t.Fatal("cloud pair persistence")
	}
	r = nativeSharedRequest(h, "GET", "/api/shared/provider-settings", "", "", nil)
	w = nativeSharedRequest(h, "POST", "/api/shared/provider-settings", r.Header().Get("ETag"), `{"id":"sensitive-probe","field":"accessKey","mode":"clear"}`, nil)
	q, err = provider.Find(p.ID)
	if w.Code != 200 || err != nil || q.AccessKeyID != "" || q.SecretAccessKey != "" || q.Key != p.Key {
		t.Fatal("cloud pair clear")
	}
}

func TestNativeSharedProviderSensitiveIndependentWritesAndConflict(t *testing.T) {
	h, original, root := sensitiveFixture(t)
	protected := map[string][]byte{}
	for _, name := range []string{"settings.json", "logins.json", "caller-keys.json", "quotas.json"} {
		protected[name], _ = os.ReadFile(filepath.Join(root, name))
	}
	for _, step := range []struct{ field, mode, value string }{
		{"headers", "replace", `{"X-New":"SYNTHETIC_NEW_HEADER"}`}, {"extraBody", "replace", `{"!tenant":{"source":"SYNTHETIC_NEW_BODY"},"count":9007199254740993}`},
		{"proxy", "replace", `"http://fixture-user:SYNTHETIC_NEW_PROXY@127.0.0.1:9"`}, {"key", "replace", `"SYNTHETIC_NEW_KEY"`}, {"balanceToken", "replace", `"SYNTHETIC_NEW_BALANCE"`},
		{"headers", "clear", ""}, {"extraBody", "clear", ""}, {"proxy", "clear", ""}, {"balanceToken", "clear", ""}, {"key", "clear", ""},
	} {
		read := nativeSharedRequest(h, "GET", "/api/shared/provider-settings", "", "", nil)
		raw := `{"id":"sensitive-probe","field":"` + step.field + `","mode":"` + step.mode + `"`
		if step.value != "" {
			raw += `,"value":` + step.value
		}
		raw += "}"
		w := nativeSharedRequest(h, "POST", "/api/shared/provider-settings", read.Header().Get("ETag"), raw, nil)
		if w.Code != 200 || strings.Contains(w.Body.String(), "SYNTHETIC_NEW") || !strings.Contains(w.Body.String(), `"applied":true`) {
			t.Fatalf("%s/%s status=%d", step.field, step.mode, w.Code)
		}
		p, err := provider.Find(original.ID)
		if err != nil {
			t.Fatal(err)
		}
		if p.Name != original.Name || p.Chat != original.Chat || p.Routing != original.Routing || !reflect.DeepEqual(p.Models, original.Models) || !reflect.DeepEqual(p.Contexts, original.Contexts) || !reflect.DeepEqual(p.AccountNames, original.AccountNames) {
			t.Fatal("unrelated native fields changed")
		}
		if w.Header().Get("ETag") != read.Header().Get("ETag") && nativeSharedRequest(h, "POST", "/api/shared/provider-settings", read.Header().Get("ETag"), raw, nil).Code != 412 {
			t.Fatal("stale write accepted")
		}
	}
	for name, before := range protected {
		now, _ := os.ReadFile(filepath.Join(root, name))
		if !reflect.DeepEqual(before, now) {
			t.Fatalf("protected %s changed", name)
		}
	}
}

func TestNativeSharedProviderSensitiveRejectsAmbiguousInputBeforeWrite(t *testing.T) {
	h, _, root := sensitiveFixture(t)
	before, _ := os.ReadFile(filepath.Join(root, "providers.json"))
	for _, body := range []string{
		`{"id":"sensitive-probe","field":"key","mode":"replace","value":"x","extra":true}`,
		`{"id":"sensitive-probe","id":"other","field":"key","mode":"replace","value":"x"}`,
		`{"id":"sensitive-probe","field":"headers","mode":"replace","value":{"X-A":"a","x-a":"b"}}`,
		`{"id":"sensitive-probe","field":"headers","mode":"replace","value":{"X-A":"a","X-A":"b"}}`,
		`{"id":"sensitive-probe","field":"headers","mode":"replace","value":{"X-A":"a\r\nInjected: yes"}}`,
		`{"id":"sensitive-probe","field":"extraBody","mode":"replace","value":{"model":"forbidden"}}`,
		`{"id":"sensitive-probe","field":"extraBody","mode":"replace","value":[]}`,
		`{"id":"sensitive-probe","field":"headers","mode":"replace","value":null}`,
		`{"id":"sensitive-probe","field":"key","mode":"clear","value":"ignored"}`,
		`{"id":"sensitive-probe","field":"key","mode":"replace","value":"one two"}`,
		`{"id":"sensitive-probe","field":"proxy","mode":"replace","value":"file:///tmp/x"}`,
		`{"id":"sensitive-probe","field":"accountProxies","mode":"clear"}`,
	} {
		r := nativeSharedRequest(h, "GET", "/api/shared/provider-settings", "", "", nil)
		w := nativeSharedRequest(h, "POST", "/api/shared/provider-settings", r.Header().Get("ETag"), body, nil)
		if w.Code != 400 || strings.Contains(w.Body.String(), "Injected") {
			t.Fatalf("invalid input status=%d", w.Code)
		}
		after, _ := os.ReadFile(filepath.Join(root, "providers.json"))
		if !reflect.DeepEqual(before, after) {
			t.Fatal("invalid input wrote catalog")
		}
	}
}

func TestNativeSharedProviderSensitiveRejectsUnknownDiskWithoutAdoptingBackup(t *testing.T) {
	h, _, root := sensitiveFixture(t)
	path := filepath.Join(root, "providers.json")
	original, _ := os.ReadFile(path)
	for _, raw := range []string{`{"providers":[],"futureSecret":"SYNTHETIC"}`, `{"providers":[{"id":"x","id":"y"}]}`, `{"providers":[{"id":"x","extraBody":{"tenant":1,"tenant":2}}]}`} {
		if os.WriteFile(path, []byte(raw), 0600) != nil {
			t.Fatal("fixture write")
		}
		w := nativeSharedRequest(h, "GET", "/api/shared/provider-settings", "", "", nil)
		if w.Code != 503 {
			t.Fatal("unknown disk accepted")
		}
		after, _ := os.ReadFile(path)
		if string(after) != raw {
			t.Fatal("disk recovered implicitly")
		}
	}
	_ = os.WriteFile(path, original, 0600)
}

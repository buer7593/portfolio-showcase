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
	"github.com/yetone/magpie/internal/settings"
)

func nativeSharedFixture(t *testing.T) (http.Handler, string) {
	t.Helper()
	sandboxHome(t)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	if err := os.MkdirAll(settings.Dir(), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(settings.Path(), []byte(`{"noAccountDiscovery":true,"noAutoUpdate":true,"noAutoDownload":true,"noStats":true,"noUsageStats":true,"currency":"usd","quotaReads":"asked"}`), 0600); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	providerRoutes(mux, webHost{})
	callerKeyRoutes(mux)
	wrap, closeShared, err := newNativeShared(settings.Dir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeShared)
	return webHandler("19880", "synthetic-management-key-only", 0, wrap(held(mux))), settings.Dir()
}

func nativeSharedRequest(h http.Handler, method, path, match, body string, headers map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "http://example.test"+path, strings.NewReader(body))
	r.AddCookie(&http.Cookie{Name: "magpie_web_19880", Value: "synthetic-management-key-only"})
	if match != "" {
		r.Header.Set("If-Match", match)
	}
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestNativeSharedAuthAndETagSurviveHTTPWrappers(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	guest := httptest.NewRecorder()
	h.ServeHTTP(guest, httptest.NewRequest("GET", "/api/shared/state", nil))
	if guest.Code != 401 {
		t.Fatalf("unauthenticated state: %d", guest.Code)
	}
	w := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", map[string]string{"Accept-Encoding": "gzip"})
	var state struct{ Revision string }
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &state) != nil {
		t.Fatal("state contract failed")
	}
	if w.Header().Get("ETag") != `"`+state.Revision+`"` || w.Header().Get("Content-Encoding") != "" {
		t.Fatal("compression changed the revision ETag")
	}
}

func TestNativeSharedWritesReachOnlyNativeStorageAndRejectStaleEditors(t *testing.T) {
	h, root := nativeSharedFixture(t)
	initial := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	body := `{"id":"shared-probe","new":true,"name":"Server original","chat":"http://127.0.0.1:1/v1","models":["probe-model"],"key":"synthetic-upstream-only"}`
	created := nativeSharedRequest(h, "POST", "/api/provider/save", initial, body, nil)
	if created.Code != 200 {
		t.Fatalf("native save status=%d", created.Code)
	}
	read := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil)
	if read.Code != 200 || !strings.Contains(read.Body.String(), "shared-probe") {
		t.Fatal("native provider missing")
	}
	editing := read.Header().Get("ETag")
	first := nativeSharedRequest(h, "POST", "/api/provider/off", editing, `{"id":"shared-probe"}`, nil)
	stale := nativeSharedRequest(h, "POST", "/api/provider/on", editing, `{"id":"shared-probe"}`, nil)
	if first.Code != 200 || stale.Code != 412 {
		t.Fatalf("first=%d stale=%d", first.Code, stale.Code)
	}
	p, err := provider.Find("shared-probe")
	if err != nil || !p.Off {
		t.Fatal("native storage was overwritten")
	}
	if filepath.Dir(provider.Path()) != root {
		t.Fatal("native writer left synthetic config root")
	}
	if nativeSharedRequest(h, "POST", "/api/provider/on", "", `{"id":"shared-probe"}`, nil).Code != 428 {
		t.Fatal("missing precondition accepted")
	}
}

func TestNativeSharedProviderNameOnlySavePreservesUnsubmittedNativeFields(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	secondaryID := provider.KeyID("secondary-key")
	original := provider.Provider{
		ID:      "shared-preserve",
		Name:    "Original provider",
		Key:     "synthetic-provider-key",
		Chat:    "http://127.0.0.1:1/v1",
		Models:  []string{"model-a", "model-b"},
		Headers: map[string]string{"X-Synthetic": "preserve-header"},
		ExtraBody: provider.ExtraBody{
			"tenant": json.RawMessage(`"preserve-extra-body"`),
		},
		Proxy:          "direct",
		Keys:           []provider.KeyAccount{{Name: "secondary", Key: "secondary-key"}},
		AccountProxies: map[string]string{secondaryID: "https://proxy.invalid"},
		AccountModels:  map[string][]string{secondaryID: {"model-a"}},
		Routing:        "rotate",
		Affinity:       "session",
		Fallback:       []string{"fallback/model"},
		Contexts:       map[string]int{"model-a": 12345},
	}
	if err := provider.Save(original); err != nil {
		t.Fatal(err)
	}
	read := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil)
	if read.Code != http.StatusOK {
		t.Fatalf("provider read status=%d", read.Code)
	}
	nameOnly := nativeSharedRequest(h, "POST", "/api/provider/save", read.Header().Get("ETag"),
		`{"id":"shared-preserve","from":"shared-preserve","name":"Renamed provider"}`, nil)
	if nameOnly.Code != http.StatusOK {
		t.Fatalf("name-only save status=%d body=%s", nameOnly.Code, nameOnly.Body.String())
	}
	got, err := provider.Find("shared-preserve")
	if err != nil {
		t.Fatal(err)
	}
	if got.Name != "Renamed provider" || got.Key != original.Key || got.Proxy != original.Proxy || got.Routing != original.Routing || got.Affinity != original.Affinity {
		t.Fatalf("name-only save changed scalar fields: %#v", got)
	}
	checks := map[string]struct{ actual, want any }{
		"models":         {got.Models, original.Models},
		"headers":        {got.Headers, original.Headers},
		"extraBody":      {got.ExtraBody, original.ExtraBody},
		"keys":           {got.Keys, original.Keys},
		"accountProxies": {got.AccountProxies, original.AccountProxies},
		"accountModels":  {got.AccountModels, original.AccountModels},
		"fallback":       {got.Fallback, original.Fallback},
		"contexts":       {got.Contexts, original.Contexts},
	}
	for label, pair := range checks {
		if !reflect.DeepEqual(pair.actual, pair.want) {
			t.Fatalf("name-only save changed %s: got=%#v want=%#v", label, pair.actual, pair.want)
		}
	}

	read = nativeSharedRequest(h, "GET", "/api/providers", "", "", nil)
	explicit := nativeSharedRequest(h, "POST", "/api/provider/save", read.Header().Get("ETag"),
		`{"id":"shared-preserve","from":"shared-preserve","name":"Explicit provider","models":["explicit-model"],"headers":{},"proxy":""}`, nil)
	if explicit.Code != http.StatusOK {
		t.Fatalf("explicit save status=%d body=%s", explicit.Code, explicit.Body.String())
	}
	got, err = provider.Find("shared-preserve")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got.Models, []string{"explicit-model"}) || !reflect.DeepEqual(got.Headers, original.Headers) || got.Proxy != original.Proxy {
		t.Fatalf("explicit fields were not honored: models=%#v headers=%#v", got.Models, got.Headers)
	}
}

func TestNativeSharedCallerKeyUsesNativeActionAndBlocksLocalAPIs(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	w := nativeSharedRequest(h, "POST", "/api/caller-keys/add-key", rev, `{"name":"Synthetic caller","secret":"synthetic-caller-key-00001"}`, nil)
	if w.Code != 200 {
		t.Fatalf("native key create status=%d", w.Code)
	}
	keys := nativeSharedRequest(h, "GET", "/api/caller-keys", "", "", nil)
	if keys.Code != 200 || !strings.Contains(keys.Body.String(), "Synthetic caller") {
		t.Fatal("native key not visible")
	}
	for _, path := range []string{"/api/set", "/api/agents/rescan", "/api/backup/import", "/api/settings", "/api/plugins/add", "/api/not-a-route"} {
		w := nativeSharedRequest(h, "POST", path, keys.Header().Get("ETag"), `{}`, nil)
		if w.Code != 403 {
			t.Fatalf("unshared path %s returned %d", path, w.Code)
		}
	}
}

func TestNativeSharedCrossOriginAndBadConfigNeverReachWriter(t *testing.T) {
	h, root := nativeSharedFixture(t)
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	for _, headers := range []map[string]string{{"Origin": "https://evil.test"}, {"Sec-Fetch-Site": "cross-site"}, {"Origin": "null"}} {
		if nativeSharedRequest(h, "POST", "/api/provider/save", rev, `{}`, headers).Code != 403 {
			t.Fatal("cross origin accepted")
		}
	}
	if nativeSharedRequest(h, "GET", "/api/shared/state?k=synthetic-management-key-only", "", "", nil).Code != 400 {
		t.Fatal("credential query reached guard")
	}
	if err := os.WriteFile(filepath.Join(root, "providers.json"), []byte(`{"broken`), 0600); err != nil {
		t.Fatal(err)
	}
	if nativeSharedRequest(h, "POST", "/api/provider/save", rev, `{}`, nil).Code != 503 {
		t.Fatal("bad configuration was treated as empty")
	}
}

func TestNativeSharedOffDoesNotReplaceDesktopOrLocalWeb(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "")
	wrap, closeShared, err := nativeSharedStart()
	if err != nil {
		t.Fatal(err)
	}
	defer closeShared()
	called := false
	h := wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { called = true; w.WriteHeader(204) }))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("POST", "/api/set", nil))
	if !called || w.Code != 204 {
		t.Fatal("ordinary local mode was changed")
	}
}

func TestNativeSharedLoginStyleKeepsNativeAuthentication(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	r := httptest.NewRequest("GET", "http://example.test/", nil)
	r.Header.Set("Accept", "text/html")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 401 || !strings.Contains(w.Body.String(), "magpie · 登录管理控制台") || !strings.Contains(w.Body.String(), "/_magpie/sign-in") {
		t.Fatal("shared login page missing or unprotected")
	}
	if strings.Contains(w.Body.String(), "synthetic-management-key-only") {
		t.Fatal("management credential leaked into sign-in HTML")
	}
	r = httptest.NewRequest("POST", "http://example.test/_magpie/sign-in", strings.NewReader("key=wrong-value&back=%2F%2Funrelated.invalid"))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 401 || strings.Contains(w.Body.String(), "wrong-value") || strings.Contains(w.Body.String(), "unrelated.invalid") {
		t.Fatal("failed login reflected a credential or unsafe return URL")
	}
	w = nativeSharedRequest(h, "GET", "/", "", "", nil)
	if w.Code != 303 || w.Header().Get("Location") != "/native-admin/" {
		t.Fatal("shared page not selected")
	}
}

func TestNativeSharedWebAssetsAreIndependent(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	for _, path := range []string{"/native-admin/", "/native-admin/admin.css", "/native-admin/admin.mjs", "/native-admin/desktop-layout.mjs", "/native-admin/native-client.mjs", "/native-admin/bootstrap.mjs", "/native-admin/caller-contract.mjs", "/native-admin/native-callers.mjs", "/native-admin/routing-contract.mjs", "/native-admin/runtime-contract.mjs", "/native-admin/provider-contract.mjs"} {
		w := nativeSharedRequest(h, "GET", path, "", "", nil)
		if w.Code != 200 || w.Body.Len() == 0 || w.Header().Get("Content-Security-Policy") == "" {
			t.Fatalf("shared asset unavailable or unprotected: %s %d", path, w.Code)
		}
		if strings.HasSuffix(path, ".mjs") && !strings.Contains(w.Header().Get("Content-Type"), "javascript") {
			t.Fatalf("shared module has wrong MIME: %s", path)
		}
		if path == "/native-admin/caller-contract.mjs" && (!strings.Contains(w.Body.String(), "from './native-callers.mjs'") || strings.Contains(w.Body.String(), "../")) {
			t.Fatal("web caller contract does not import its embedded canonical module")
		}
	}
}

func TestNativeSharedRoutingGroupsUseNativeSchemaAndStorage(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	for _, id := range []string{"route-a", "route-b"} {
		if err := provider.Save(provider.Provider{ID: id, Name: id, Key: "synthetic-only", Chat: "http://127.0.0.1:1/v1", Models: []string{"probe-model"}}); err != nil {
			t.Fatal(err)
		}
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	body := `{"id":"shared-route","name":"Shared route","members":["route-a/probe-model","route-b/probe-model"]}`
	created := nativeSharedRequest(h, "POST", "/api/groups/save", rev, body, nil)
	if created.Code != 200 {
		t.Fatalf("native group save: %d", created.Code)
	}
	if stale := nativeSharedRequest(h, "POST", "/api/groups/delete", rev, `{"id":"shared-route"}`, nil); stale.Code != 412 {
		t.Fatal("stale group delete accepted")
	}
	raw, err := os.ReadFile(provider.Path())
	if err != nil {
		t.Fatal(err)
	}
	var stored struct{ Groups []provider.Group }
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, group := range stored.Groups {
		if group.ID == "shared-route" {
			found = len(group.Members) == 2
		}
	}
	if !found {
		t.Fatal("shared route did not reach authoritative native providers.json")
	}
}

package gui

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"github.com/yetone/magpie/internal/catalog"
	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/settings"
)

func nativeSharedModelFixture(t *testing.T) (http.Handler, provider.Provider) {
	t.Helper()
	h, _ := nativeSharedFixture(t)
	p := provider.Provider{ID: "model-probe", Name: "Synthetic model provider", Key: "synthetic-private-key",
		Chat: "http://127.0.0.1:1/v1", Models: []string{"vendor/a"}, Proxy: "direct",
		Headers: map[string]string{"X-Synthetic": "preserve"}, Routing: "rotate", Affinity: "session",
		Contexts: map[string]int{"*": 8000, "vendor/b": 16000}}
	if err := provider.Save(p); err != nil {
		t.Fatal(err)
	}
	if err := catalog.SaveLive(p.ID, p.Chat, []catalog.Model{{ID: "vendor/a", Name: "Model A", Context: 32000}, {ID: "vendor/b", Name: "Model B", Context: 32000}}); err != nil {
		t.Fatal(err)
	}
	return h, p
}

func nativeModelWrite(t *testing.T, h http.Handler, body string) {
	t.Helper()
	read := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil)
	w := nativeSharedRequest(h, "POST", "/api/provider/save", read.Header().Get("ETag"), body, nil)
	if w.Code != 200 {
		t.Fatalf("synthetic model write status=%d body=%s", w.Code, w.Body.String())
	}
}

func assertNativeModelProtected(t *testing.T, original provider.Provider) *provider.Provider {
	t.Helper()
	p, err := provider.Find(original.ID)
	if err != nil {
		t.Fatal(err)
	}
	if p.Key != original.Key || p.Chat != original.Chat || p.Proxy != original.Proxy || p.Name != original.Name ||
		p.Routing != original.Routing || p.Affinity != original.Affinity || !reflect.DeepEqual(p.Headers, original.Headers) {
		t.Fatal("model edit changed protected provider fields")
	}
	return p
}

func TestNativeSharedModelsSelectNoneAutoAndExplicit(t *testing.T) {
	h, original := nativeSharedModelFixture(t)
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","models":[],"noModels":true}`)
	p := assertNativeModelProtected(t, original)
	if !p.ServesNone() || len(p.Exposed()) != 0 {
		t.Fatal("select none was not persisted")
	}
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","models":[],"noModels":false}`)
	p = assertNativeModelProtected(t, original)
	if p.ServesNone() || len(p.Exposed()) != 2 {
		t.Fatal("automatic picks were confused with select none")
	}
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","models":["vendor/b"],"noModels":false}`)
	p = assertNativeModelProtected(t, original)
	if len(p.Exposed()) != 1 || p.Exposed()[0].ID != "vendor/b" || !reflect.DeepEqual(p.Contexts, original.Contexts) {
		t.Fatal("explicit picks or preserved contexts differ")
	}
}

func TestNativeSharedModelContextPreservesSiblingsAndRejectsStale(t *testing.T) {
	h, original := nativeSharedModelFixture(t)
	old := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil).Header().Get("ETag")
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","contexts":{"*":8000,"vendor/b":16000,"vendor/a":64000}}`)
	p := assertNativeModelProtected(t, original)
	if p.ContextOf("vendor/a") != 64000 || p.ContextOf("vendor/b") != 16000 {
		t.Fatal("native context changed the wrong model")
	}
	w := nativeSharedRequest(h, "POST", "/api/provider/save", old, `{"id":"model-probe","contexts":{}}`, nil)
	if w.Code != 412 {
		t.Fatalf("stale context status=%d", w.Code)
	}
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","contexts":{"*":8000,"vendor/b":16000}}`)
	p = assertNativeModelProtected(t, original)
	if p.ContextOf("vendor/a") != 8000 || !reflect.DeepEqual(p.Contexts, original.Contexts) {
		t.Fatal("reset removed wildcard or sibling context")
	}
}

func TestNativeSharedModelPricePreservesTiersAndDistinguishesFree(t *testing.T) {
	h, original := nativeSharedModelFixture(t)
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","modelPrefs":{"vendor/a":{"price":{"input":1.25,"output":2.5,"cache_read":0.1,"cache_write":1.5,"cache_write_1h":2.5,"tiers":[{"above":32000,"input":2.5,"output":5,"cache_read":0.2,"cache_write":3,"cache_write_1h":5}]}}}}`)
	pr, bad := settings.Load().ModelPrices["model-probe/vendor/a"].Price()
	if bad != "" || pr.Input != 1.25 || len(pr.Tiers) != 1 || pr.Tiers[0].CacheWrite1h != 5 {
		t.Fatal("native price or tier did not persist")
	}
	assertNativeModelProtected(t, original)
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","modelPrefs":{"vendor/a":{"price":{"input":0,"output":0,"cache_read":0,"cache_write":0}}}}`)
	pr, bad = settings.Load().ModelPrices["model-probe/vendor/a"].Price()
	if bad != "" || pr.Input != 0 || len(pr.Tiers) != 0 {
		t.Fatal("free override was confused with reset")
	}
	nativeModelWrite(t, h, `{"id":"model-probe","from":"model-probe","modelPrefs":{"vendor/a":{"ownPrice":true}}}`)
	if _, ok := settings.Load().ModelPrices["model-probe/vendor/a"]; ok {
		t.Fatal("price reset left override behind")
	}
	assertNativeModelProtected(t, original)
}

func TestNativeSharedModelSaveMayPartiallyApplyAndMustBeReadBack(t *testing.T) {
	h, original := nativeSharedModelFixture(t)
	old := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil).Header().Get("ETag")
	w := nativeSharedRequest(h, "POST", "/api/provider/save", old,
		`{"id":"model-probe","from":"model-probe","modelPrefs":{"vendor/a":{"name":"Partial alias","price":{"input":-1,"output":0,"cache_read":0,"cache_write":0}}}}`, nil)
	if w.Code == 200 {
		t.Fatal("invalid price was accepted")
	}
	read := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil)
	var data struct{ Providers []providerJSON }
	if json.Unmarshal(read.Body.Bytes(), &data) != nil || read.Header().Get("ETag") == old {
		t.Fatal("partial native write not reflected in revision")
	}
	name, set := provider.ModelName("model-probe", "vendor/a")
	if !set || name != "Partial alias" {
		t.Fatal("native partial-save semantics changed; review uncertain-result contract")
	}
	if _, ok := settings.Load().ModelPrices["model-probe/vendor/a"]; ok {
		t.Fatal("invalid price persisted")
	}
	assertNativeModelProtected(t, original)
}

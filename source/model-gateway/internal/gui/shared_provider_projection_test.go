package gui

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/provider"
)

func TestShared3354ModelHeadersProjectionDoesNotMutateSnapshot(t *testing.T) {
	model := modelJSON{ID: "fixture", Headers: map[string]string{"Authorization": "SYNTHETIC_PRIVATE_MODEL_HEADER"}}
	original := providerJSON{Models: []modelJSON{model}, BalanceFound: "https://vendor.invalid/balance?token=PRIVATE", IconFrom: "https://u:p@vendor.invalid/icon"}
	safe := nativeSharedProviderProjection(original)
	raw, err := json.Marshal(safe)
	if err != nil || strings.Contains(string(raw), "PRIVATE") || strings.Contains(string(raw), "Authorization") || !safe.Models[0].HeadersSet {
		t.Fatal("new model fields leaked private metadata")
	}
	if original.Models[0].Headers["Authorization"] != "SYNTHETIC_PRIVATE_MODEL_HEADER" || original.Models[0].HeadersSet {
		t.Fatal("projection modified the authoritative model snapshot")
	}
}

func TestNativeSharedProviderProjectionAndEmptyEditorPreservation(t *testing.T) {
	h, p, _ := sensitiveFixture(t)
	p.Chat = "https://fixture:SYNTHETIC_PROTECTED_URL@example.invalid/v1?token=SYNTHETIC_PROTECTED_QUERY"
	if err := provider.Save(p); err != nil {
		t.Fatal(err)
	}
	r := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil)
	if r.Code != 200 || strings.Contains(r.Body.String(), "SYNTHETIC_PROTECTED") || strings.Contains(r.Body.String(), `"Authorization"`) || !strings.Contains(r.Body.String(), `"sharedProtected"`) {
		t.Fatal("ordinary provider response disclosed protected fields")
	}
	w := nativeSharedRequest(h, "POST", "/api/provider/save", r.Header().Get("ETag"), `{"id":"sensitive-probe","from":"sensitive-probe","name":"Edited safely","headers":{},"extraBody":{},"proxy":"","key":"","chat":"","accountProxies":{},"clearBalanceToken":false,"clearAccessKey":false}`, nil)
	if w.Code != 200 || strings.Contains(w.Body.String(), "SYNTHETIC_PROTECTED") {
		t.Fatalf("empty editor save status=%d", w.Code)
	}
	q, err := provider.Find(p.ID)
	if err != nil || q.Name != "Edited safely" || q.Chat != p.Chat || q.Key != p.Key || q.Proxy != p.Proxy || q.BalanceToken != p.BalanceToken || !reflect.DeepEqual(q.Headers, p.Headers) || !reflect.DeepEqual(q.ExtraBody, p.ExtraBody) {
		t.Fatal("projection/default editor values changed protected state")
	}
}

func TestNativeSharedProviderProjectionRequiresExplicitSensitiveEndpoint(t *testing.T) {
	h, _, root := sensitiveFixture(t)
	before, _ := os.ReadFile(filepath.Join(root, "providers.json"))
	for _, body := range []string{`"headers":{"X-New":"attempt"}`, `"extraBody":{"new":true}`, `"key":"attempt-new-key"`, `"proxy":"http://127.0.0.1:19"`, `"clearBalanceToken":true`, `"accountProxies":{"x":"direct"}`} {
		r := nativeSharedRequest(h, "GET", "/api/providers", "", "", nil)
		w := nativeSharedRequest(h, "POST", "/api/provider/save", r.Header().Get("ETag"), `{"id":"sensitive-probe","from":"sensitive-probe",`+body+`}`, nil)
		if w.Code != http.StatusForbidden {
			t.Fatalf("sensitive ordinary edit accepted: %d", w.Code)
		}
		after, _ := os.ReadFile(filepath.Join(root, "providers.json"))
		if !reflect.DeepEqual(before, after) {
			t.Fatal("rejected edit wrote providers")
		}
	}
}

func TestNativeSharedProviderProjectionDoesNotChangeLocalResponse(t *testing.T) {
	_, p, _ := sensitiveFixture(t)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "0")
	out := providerInfo(p, nil)
	if out.Headers["Authorization"] != p.Headers["Authorization"] || out.Proxy != p.Proxy || len(out.SharedProtected) != 0 {
		t.Fatal("local native projection changed")
	}
}

func TestNativeSharedProviderProjectionRetainsVertexKindWithoutCredentialPath(t *testing.T) {
	_, p, _ := sensitiveFixture(t)
	p.Key = ""
	p.Preset = provider.VertexPreset
	p.Vertex = &provider.Vertex{Project: "fixture-project", Location: "global", Credentials: "SYNTHETIC_PROTECTED_FILE", Impersonate: "SYNTHETIC_PROTECTED_IMPERSONATE"}
	out := providerInfo(p, nil)
	if out.Vertex == nil || out.Vertex.Project != "fixture-project" || out.Vertex.Location != "global" || out.Vertex.Credentials != "" || out.Vertex.Impersonate != "" {
		t.Fatal("vertex kind/public metadata or credential boundary changed")
	}
}

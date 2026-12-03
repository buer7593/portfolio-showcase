package gui

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/settings"
)

func TestNativeSharedSignInRequiresAuthRevisionAndStrictScope(t *testing.T) {
	h, root := nativeSharedFixture(t)
	// Only this synthetic home allows discovery; no vendor requests are made.
	raw, err := os.ReadFile(settings.Path())
	if err != nil {
		t.Fatal(err)
	}
	raw = bytes.ReplaceAll(raw, []byte(`"noAccountDiscovery":true`), []byte(`"noAccountDiscovery":false`))
	if err := os.WriteFile(settings.Path(), raw, 0600); err != nil {
		t.Fatal(err)
	}
	read := nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	if read.Code != 200 || !strings.Contains(read.Body.String(), `"available":true`) {
		t.Fatalf("sign-in methods unavailable: %d", read.Code)
	}
	if w := nativeSharedRequest(h, "POST", "/api/shared/signins", read.Header().Get("ETag"), `{"operation":"http-unsupported-agent","agent":"gemini"}`, nil); w.Code != 400 {
		t.Fatal("unsupported native sign-in flow was exposed over HTTP")
	}
	for _, path := range []string{"/api/signin", "/api/signin/import", "/api/shared/signins/short/cancel"} {
		if w := nativeSharedRequest(h, "POST", path, read.Header().Get("ETag"), `{}`, nil); w.Code != 403 {
			t.Fatal("unbounded native authorization entry opened")
		}
	}
	// Even a rejected write consumes its displayed revision. Fetch the
	// current revision before testing the independent plugin body contract.
	pluginRev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	if w := nativeSharedRequest(h, "POST", "/api/plugin-signin", pluginRev, `{}`, nil); w.Code != 400 {
		t.Fatal("plugin authorization did not enforce its bounded request contract")
	}
	body := `{"operation":"http-shared-signin-001","agent":"codex"}`
	if nativeSharedRequest(h, "POST", "/api/shared/signins", "", body, nil).Code != 428 {
		t.Fatal("revision not required")
	}
	if nativeSharedRequest(h, "POST", "/api/shared/signins", read.Header().Get("ETag"), body, map[string]string{"Origin": "https://foreign.invalid"}).Code != 403 {
		t.Fatal("cross-origin start allowed")
	}
	for _, extra := range []string{`,"proxy":"direct"`, `,"site":"zai"`, `,"user":"arbitrary"`, `,"files":[]`} {
		rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
		if w := nativeSharedRequest(h, "POST", "/api/shared/signins", rev, strings.TrimSuffix(body, "}")+extra+"}", nil); w.Code != 400 {
			t.Fatal("forbidden sign-in field accepted")
		}
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	w := nativeSharedRequest(h, "POST", "/api/shared/signins", rev, body, nil)
	if w.Code != 200 {
		t.Fatalf("bounded start status %d", w.Code)
	}
	if nativeSharedRequest(h, "POST", "/api/shared/signins/http-shared-signin-001/cancel", rev, `{}`, nil).Code != 412 {
		t.Fatal("stale cancel accepted")
	}
	list := nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	if strings.Contains(list.Body.String(), "https://auth.") || strings.Contains(list.Body.String(), `"proxy"`) || !strings.Contains(list.Body.String(), "http-shared-signin-001") {
		t.Fatal("directory leaked authorization details or lost operation")
	}
	if nativeSharedRequest(h, "GET", "/api/shared/signins/http-shared-signin-001?code=not-allowed", "", "", nil).Code != 400 {
		t.Fatal("callback secrets accepted in query")
	}
	activity, err := nativeSharedActivity(root)
	if err != nil {
		t.Fatal(err)
	}
	before, err := activity(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	w = nativeSharedRequest(h, "POST", "/api/shared/signins/http-shared-signin-001/callback", list.Header().Get("ETag"), `{"url":"http://localhost:1455/auth/callback?state=wrong&code=synthetic"}`, nil)
	if w.Code != 200 {
		t.Fatal("callback not accepted for asynchronous native validation")
	}
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		st, _ := provider.SharedSignInStatus("http-shared-signin-001")
		if !st.Finishing {
			break
		}
	}
	st, _ := provider.SharedSignInStatus("http-shared-signin-001")
	if st.Finishing || !st.CallbackRejected || st.Native.State != "waiting" {
		t.Fatal("wrong callback did not settle safely")
	}
	after, err := activity(context.Background())
	if err != nil || before == after {
		t.Fatal("callback status not observable through activity invalidation")
	}
	read = nativeSharedRequest(h, "GET", "/api/shared/signins/http-shared-signin-001", "", "", nil)
	w = nativeSharedRequest(h, "POST", "/api/shared/signins/http-shared-signin-001/cancel", read.Header().Get("ETag"), `{}`, nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"state":"canceled"`) || strings.Contains(w.Body.String(), `"url"`) {
		t.Fatal("cancel response retains authorization link or wrong state")
	}
	if _, err := os.Stat(root + "/logins.json"); !os.IsNotExist(err) {
		t.Fatal("starting and canceling wrote an account")
	}
}

type nativeSharedDeviceTransport struct{}

func (nativeSharedDeviceTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Method != http.MethodPost || r.URL.String() != "https://github.com/login/device/code" {
		return nil, fmt.Errorf("unexpected synthetic device-flow request")
	}
	return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"device_code":"synthetic-private-device","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","interval":600}`)), Request: r}, nil
}

func TestNativeSharedCopilotHTTPMatchesBothClientContracts(t *testing.T) {
	h, root := nativeSharedFixture(t)
	raw, err := os.ReadFile(settings.Path())
	if err != nil {
		t.Fatal(err)
	}
	raw = bytes.ReplaceAll(raw, []byte(`"noAccountDiscovery":true`), []byte(`"noAccountDiscovery":false`))
	if err := os.WriteFile(settings.Path(), raw, 0600); err != nil {
		t.Fatal(err)
	}
	oldClient := http.DefaultClient
	http.DefaultClient = &http.Client{Transport: nativeSharedDeviceTransport{}}
	t.Cleanup(func() { provider.CloseSharedSignIns(); http.DefaultClient = oldClient })
	caps := nativeSharedRequest(h, "GET", "/api/shared/capabilities", "", "", nil)
	var capabilities struct{ Shared []string }
	if err := json.Unmarshal(caps.Body.Bytes(), &capabilities); err != nil {
		t.Fatal(err)
	}
	capable := false
	for _, capability := range capabilities.Shared {
		if capability == "account-signin-copilot" {
			capable = true
		}
	}
	if caps.Code != 200 || !capable {
		t.Fatal("Copilot capability disappeared")
	}
	list := nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	var directory struct {
		Methods []struct {
			Agent, Mode string
			Available   bool
		}
	}
	if err := json.Unmarshal(list.Body.Bytes(), &directory); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, method := range directory.Methods {
		if method.Agent == "copilot" && method.Available && method.Mode == "github-device-code" {
			found = true
		}
	}
	if !found {
		t.Fatal("Copilot device method missing from shared directory")
	}
	body := `{"operation":"http-copilot-device-contract","agent":"copilot"}`
	if w := nativeSharedRequest(h, "POST", "/api/shared/signins", "", body, nil); w.Code != 428 {
		t.Fatal("device flow bypassed revision gate")
	}
	if w := nativeSharedRequest(h, "POST", "/api/shared/signins", list.Header().Get("ETag"), body, nil); w.Code != 200 {
		t.Fatalf("device flow rejected: %d", w.Code)
	}
	path := "/api/shared/signins/http-copilot-device-contract"
	ready := false
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		detail := nativeSharedRequest(h, "GET", path, "", "", nil)
		if detail.Code == 200 && strings.Contains(detail.Body.String(), `"deviceCode":"ABCD-1234"`) {
			if !strings.Contains(detail.Body.String(), `"deviceURL":"https://github.com/login/device"`) || strings.Contains(detail.Body.String(), "synthetic-private-device") {
				t.Fatal("device detail violates safe projection")
			}
			ready = true
			break
		}
	}
	if !ready {
		t.Fatal("device code never became readable")
	}
	list = nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	if strings.Contains(list.Body.String(), "ABCD-1234") || strings.Contains(list.Body.String(), "synthetic-private-device") {
		t.Fatal("directory leaked device credentials")
	}
	if w := nativeSharedRequest(h, "POST", path+"/callback", list.Header().Get("ETag"), `{"url":"http://localhost:1455/auth/callback?code=synthetic"}`, nil); w.Code != 400 {
		t.Fatal("Copilot accepted a Codex callback")
	}
	rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	canceled := nativeSharedRequest(h, "POST", path+"/cancel", rev, `{}`, nil)
	if canceled.Code != 200 || !strings.Contains(canceled.Body.String(), `"state":"canceled"`) || strings.Contains(canceled.Body.String(), "ABCD-1234") {
		t.Fatal("device cancellation failed or retained the code")
	}
	if _, err := os.Stat(root + "/logins.json"); !os.IsNotExist(err) {
		t.Fatal("synthetic canceled flow wrote an account")
	}
}

func TestNativeSharedSignInProjectionNeverReturnsNativeSecrets(t *testing.T) {
	row := provider.SharedSignInState{Operation: "synthetic-operation-01", Native: provider.SignInState{Agent: "codex", State: "failed", URL: "https://auth.openai.com/oauth/authorize?state=synthetic-state", Code: "synthetic-device-code", Proxy: "http://synthetic:private@proxy.invalid", Error: "vendor-secret-error"}}
	for _, detail := range []bool{false, true} {
		b, _ := json.Marshal(nativeSharedSignInView(row, detail))
		for _, secret := range []string{"synthetic-state", "synthetic-device-code", "private@", "vendor-secret-error"} {
			if bytes.Contains(b, []byte(secret)) {
				t.Fatal("private native field leaked")
			}
		}
	}
	row.Native.State = "waiting"
	for _, link := range []string{"javascript:alert(1)", "https://auth.openai.com.evil.invalid/oauth/authorize", "https://u:p@auth.openai.com/oauth/authorize", "https://auth.openai.com/other"} {
		row.Native.URL = link
		if _, ok := nativeSharedSignInView(row, true)["url"]; ok {
			t.Fatal("unsafe authorization link returned")
		}
	}
}

func TestNativeSharedSignInUnavailableDoesNotEnableDiscovery(t *testing.T) {
	h, _ := nativeSharedFixture(t)
	before, _ := os.ReadFile(settings.Path())
	read := nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	if !strings.Contains(read.Body.String(), `"available":false`) {
		t.Fatal("discovery opt-out ignored")
	}
	if !strings.Contains(read.Body.String(), `"renewableAccounts":[]`) {
		t.Fatal("disabled discovery exposed renewal targets")
	}
	w := nativeSharedRequest(h, "POST", "/api/shared/signins", read.Header().Get("ETag"), `{"operation":"http-disabled-signin-001","agent":"codex"}`, nil)
	after, _ := os.ReadFile(settings.Path())
	if w.Code != http.StatusServiceUnavailable || !bytes.Equal(before, after) {
		t.Fatal("sign-in request enabled native account discovery")
	}
}

func TestNativeSharedSignInInvalidLoginShapeKeepsCancelableDirectory(t *testing.T) {
	h, root := nativeSharedFixture(t)
	raw, _ := os.ReadFile(settings.Path())
	raw = bytes.ReplaceAll(raw, []byte(`"noAccountDiscovery":true`), []byte(`"noAccountDiscovery":false`))
	if err := os.WriteFile(settings.Path(), raw, 0600); err != nil {
		t.Fatal(err)
	}
	read := nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	if !strings.Contains(read.Body.String(), `"renewableAccounts":[]`) {
		t.Fatal("empty saved login directory not represented explicitly")
	}
	w := nativeSharedRequest(h, "POST", "/api/shared/signins", read.Header().Get("ETag"), `{"operation":"http-corrupt-eligibility-001","agent":"codex"}`, nil)
	if w.Code != 200 {
		t.Fatal("synthetic operation did not start")
	}
	// A valid JSON snapshot with an invalid native login shape is distinct
	// from broken JSON, which the outer shared-state gate must reject.
	if err := os.WriteFile(root+"/logins.json", []byte(`{"notAnAccountArray":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	read = nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	if read.Code != 200 || !strings.Contains(read.Body.String(), `"renewableAccounts":null`) || !strings.Contains(read.Body.String(), `"available":false`) || !strings.Contains(read.Body.String(), "http-corrupt-eligibility-001") {
		t.Fatal("corrupt eligibility became empty or hid the pending operation")
	}
	w = nativeSharedRequest(h, "POST", "/api/shared/signins/http-corrupt-eligibility-001/cancel", read.Header().Get("ETag"), `{}`, nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"state":"canceled"`) {
		t.Fatal("corrupt eligibility prevented canceling pending flow")
	}
}

func TestNativeSharedSignInMalformedJSONCannotBypassSharedGate(t *testing.T) {
	h, root := nativeSharedFixture(t)
	read := nativeSharedRequest(h, "GET", "/api/shared/signins", "", "", nil)
	raw := []byte("{corrupt")
	if err := os.WriteFile(root+"/logins.json", raw, 0600); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"GET", "POST"} {
		w := nativeSharedRequest(h, method, "/api/shared/signins", read.Header().Get("ETag"), `{"operation":"http-broken-json-001","agent":"codex"}`, nil)
		if w.Code != http.StatusServiceUnavailable {
			t.Fatal("malformed JSON bypassed shared state gate")
		}
	}
	after, _ := os.ReadFile(root + "/logins.json")
	if !bytes.Equal(raw, after) {
		t.Fatal("failed shared gate changed malformed login file")
	}
}

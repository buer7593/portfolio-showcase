package provider

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
)

func TestIsolatedLoginSnapshotStaysUnchanged(t *testing.T) {
	home := signIn(t)
	rememberLogins(true)
	before, err := os.ReadFile(loginsPath())
	if err != nil {
		t.Fatal(err)
	}
	codexSignIn(t, home, "different@example.test", "fixture-rotated")
	t.Setenv("MAGPIE_NO_ACCOUNT_REFRESH", "1")
	rememberLogins(true)
	after, err := os.ReadFile(loginsPath())
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("isolated account snapshot was rewritten from the live agent")
	}
}

func TestIsolatedRefreshNeverContactsVendor(t *testing.T) {
	isolate(t)
	var calls atomic.Int32
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"access_token":"fixture","refresh_token":"fixture-rotated"}`))
	}))
	defer fake.Close()
	old := codexTokenURL
	codexTokenURL = fake.URL
	defer func() { codexTokenURL = old }()
	t.Setenv("MAGPIE_NO_ACCOUNT_REFRESH", "1")
	_, err := codexRefresh(context.Background(), map[string]any{"tokens": map[string]any{"refresh_token": "fixture"}}, codexRefreshExpiry)
	if err == nil || calls.Load() != 0 {
		t.Fatalf("isolated refresh contacted vendor: calls=%d, error=%v", calls.Load(), err)
	}
}

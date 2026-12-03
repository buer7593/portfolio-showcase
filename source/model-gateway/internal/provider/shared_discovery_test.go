package provider

import (
	"bytes"
	"context"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/yetone/magpie/internal/settings"
)

func TestSharedSourcesUseSavedAccountNotHostDiscovery(t *testing.T) {
	home := sharedCodexFixture(t)
	l := sharedCodexAdd(t, "shared-source")
	localPath, localBytes := sharedCodexLocal(t, home)
	writeFile(t, filepath.Join(home, ".claude", ".credentials.json"), map[string]any{
		"claudeAiOauth": map[string]any{"accessToken": "synthetic-host-claude-only", "refreshToken": "REPLACE_WITH_YOUR_VALUE",
			"expiresAt": time.Now().Add(time.Hour).UnixMilli(), "scopes": []string{"user:inference", "user:profile"}, "subscriptionType": "max"},
	})
	t.Setenv("MAGPIE_NO_ACCOUNTS", "0")
	if settings.AccountDiscoveryOff() {
		t.Fatal("fixture must leave native subscription setting on")
	}
	before, _ := os.ReadFile(loginsPath())
	if _, err := readAccountFile(localPath); err == nil {
		t.Error("shared source accepted a host credential read")
	}
	accounts := Accounts()
	if len(accounts) != 1 || accounts[0].ID != "codex" || accounts[0].Account.User != l.User {
		t.Error("shared discovery did not use only the authorized server account")
	}
	p, ok := find(All(), "codex")
	if !ok || p.AccountID() != loginID(l) {
		t.Fatal("native provider list lost the shared account")
	}
	req, _ := http.NewRequestWithContext(context.Background(), http.MethodPost, "http://127.0.0.1:1/v1/responses", nil)
	if err := p.Sign(req.Context(), req, Protocol("responses"), nil); err != nil || req.Header.Get("chatgpt-account-id") != "acct-shared-source" {
		t.Fatal("public native signer lost the authorized server identity")
	}
	after, _ := os.ReadFile(loginsPath())
	localAfter, _ := os.ReadFile(localPath)
	if !bytes.Equal(before, after) || !bytes.Equal(localBytes, localAfter) {
		t.Fatal("source discovery changed server or host credentials")
	}
}

func TestSharedSourcesKeepNativeSubscriptionOffChoice(t *testing.T) {
	sharedCodexFixture(t)
	sharedCodexAdd(t, "disabled-source")
	t.Setenv("MAGPIE_NO_ACCOUNTS", "1")
	if len(Accounts()) != 0 {
		t.Fatal("shared source ignored explicit subscription-off choice")
	}
}

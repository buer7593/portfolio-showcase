package provider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"testing"
	"time"
)

func TestSharedQuotaReadingSurvivesUnboundNativePollAndReload(t *testing.T) {
	l, _, _ := sharedQuotaFixture(t, nil)
	account := "codex/" + l.ID
	q, err := RefreshSharedQuota(context.Background(), account)
	if err != nil {
		t.Fatal(err)
	}
	// The native polling cache is keyed by username, without the shared
	// account identity. Its newer reading must not erase the explicit one.
	at := time.Now()
	keepLast(SubscriptionQuota{Provider: "codex", User: l.User, ReadAt: &at,
		Windows: []QuotaWindow{{Name: "native", Used: 91}}}, l.User)
	lastQuotas.Lock()
	lastQuotas.m, lastQuotas.loaded = nil, false
	lastQuotas.Unlock()
	rows, err := SharedQuotaReport(time.Now())
	if err != nil || len(rows) != 1 || len(rows[0].Windows) != 1 || rows[0].Windows[0].Used != q.Windows[0].Used {
		t.Fatalf("explicit reading lost after native poll/reload: %+v, %v", rows, err)
	}
	// A newly saved sign-in with the same username gets no previous identity's reading.
	l.ID = "replacement-sign-in"
	loginsMu.Lock()
	err = writeLogins([]savedLogin{l})
	loginsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	rows, err = SharedQuotaReport(time.Now())
	if err != nil || len(rows) != 1 || len(rows[0].Windows) != 0 {
		t.Fatalf("reading crossed saved-account identity: %+v, %v", rows, err)
	}
}

func TestSharedQuotaReadingCorruptionIsNotOverwritten(t *testing.T) {
	l, _, _ := sharedQuotaFixture(t, nil)
	raw := []byte(`{"invalid":`)
	if err := os.WriteFile(sharedQuotaReadingsPath(), raw, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := SharedQuotaReport(time.Now()); !errors.Is(err, ErrSharedQuotaCache) {
		t.Fatalf("corruption reported as an empty reading: %v", err)
	}
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); !errors.Is(err, ErrSharedQuotaCache) {
		t.Fatalf("refresh should preserve the unreadable cache: %v", err)
	}
	kept, err := os.ReadFile(sharedQuotaReadingsPath())
	if err != nil || !bytes.Equal(kept, raw) {
		t.Fatal("corrupt snapshot overwritten", err)
	}
}

func TestSharedQuotaReadingsAreIsolatedByProviderAndStableIdentity(t *testing.T) {
	l, _, _ := sharedQuotaFixture(t, nil)
	q, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Same username on another provider must not satisfy this account's
	// provider+stable-ID binding.
	readings, err := readSharedQuotaReadings()
	if err != nil {
		t.Fatal(err)
	}
	original := readings["codex/"+l.ID]
	decoy := original
	decoy.Provider, decoy.SharedAccount = "plugin:workbuddy-ai", "plugin:workbuddy-ai/"+l.ID
	decoy.Windows = append([]QuotaWindow(nil), original.Windows...)
	if len(decoy.Windows) != 0 {
		decoy.Windows[0].Used = 99
	}
	raw, err := json.Marshal(map[string]SubscriptionQuota{
		"codex/" + l.ID:     original,
		decoy.SharedAccount: decoy,
	})
	if err != nil || os.WriteFile(sharedQuotaReadingsPath(), raw, 0600) != nil {
		t.Fatal("write synthetic isolated snapshot", err)
	}
	rows, err := SharedQuotaReport(time.Now())
	if err != nil || len(rows) != 1 || rows[0].Account != "codex/"+l.ID || rows[0].Windows[0].Used != q.Windows[0].Used {
		t.Fatalf("provider-isolated reading not selected: %+v, %v", rows, err)
	}
	if len(readings) != 1 {
		t.Fatal("fixture expected one explicit reading")
	}
}

func TestSharedQuotaInvalidSnapshotCannotReplaceValidReading(t *testing.T) {
	l, _, _ := sharedQuotaFixture(t, nil)
	if _, err := RefreshSharedQuota(context.Background(), "codex/"+l.ID); err != nil {
		t.Fatal(err)
	}
	readings, err := readSharedQuotaReadings()
	if err != nil {
		t.Fatal(err)
	}
	valid, err := os.ReadFile(sharedQuotaReadingsPath())
	if err != nil {
		t.Fatal(err)
	}
	account := "codex/" + l.ID
	base := readings[account]
	providerMismatch := base
	providerMismatch.Provider = "copilot"
	noReadAt := base
	noReadAt.ReadAt = nil
	noUser := base
	noUser.User = ""
	badIdentity := base
	badIdentity.SharedAccount = "codex/a/b"
	for _, invalid := range []SubscriptionQuota{providerMismatch, noReadAt, noUser, badIdentity, {}} {
		if keepSharedQuotaReading(invalid) == nil {
			t.Fatalf("invalid snapshot was accepted: %+v", invalid)
		}
		after, err := os.ReadFile(sharedQuotaReadingsPath())
		if err != nil || !bytes.Equal(valid, after) {
			t.Fatal("invalid snapshot overwrote valid reading", err)
		}
	}
	rows, err := SharedQuotaReport(time.Now())
	if err != nil || len(rows) != 1 || rows[0].ReadAt == nil {
		t.Fatalf("valid snapshot not restored after invalid writes: %+v, %v", rows, err)
	}
}

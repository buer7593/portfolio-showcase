package gui

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/yetone/magpie/internal/access"
	"github.com/yetone/magpie/internal/settings"
)

const syntheticUnmigratedLANKey = "synthetic-unmigrated-lan-key-only"

func nativeSharedLegacyKeyFixture(t *testing.T) (http.Handler, string, []byte) {
	t.Helper()
	h, root := nativeSharedFixture(t)
	s := settings.Load()
	s.LAN, s.LANKey, s.LANKeyID = true, syntheticUnmigratedLANKey, ""
	if err := settings.Save(s); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(settings.Path())
	if err != nil {
		t.Fatal(err)
	}
	return h, root, raw
}

func nativeSharedSettingsUnchanged(t *testing.T, before []byte) {
	t.Helper()
	after, err := os.ReadFile(settings.Path())
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, after) {
		t.Error("shared caller-key request changed legacy LAN settings")
	}
}

func TestNativeSharedCallerKeyReadNeverMigratesLegacyLANKey(t *testing.T) {
	h, root, before := nativeSharedLegacyKeyFixture(t)
	initial := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
	for _, path := range []string{"/api/caller-keys", "/api/caller-keys/models", "/api/caller-keys"} {
		w := nativeSharedRequest(h, "GET", path, "", "", nil)
		if w.Code != http.StatusOK {
			t.Fatalf("shared key read status=%d", w.Code)
		}
		if strings.Contains(w.Body.String(), syntheticUnmigratedLANKey) {
			t.Error("shared key read disclosed a legacy secret")
		}
		if w.Header().Get("ETag") != initial {
			t.Error("shared key read changed the configuration revision")
		}
	}
	nativeSharedSettingsUnchanged(t, before)
	if _, err := os.Stat(filepath.Join(root, "caller-keys.json")); !os.IsNotExist(err) {
		t.Error("shared GET unexpectedly created caller-keys.json")
	}
	if _, ok := access.Authenticate(syntheticUnmigratedLANKey); !ok {
		t.Error("read-only management broke legacy caller authentication")
	}
}

func TestNativeSharedCallerKeyWritesDoNotMigrateUnrelatedLegacyKey(t *testing.T) {
	for _, action := range []string{"add-key", "rename-key", "missing-precondition"} {
		t.Run(action, func(t *testing.T) {
			h, root, before := nativeSharedLegacyKeyFixture(t)
			rev := nativeSharedRequest(h, "GET", "/api/shared/state", "", "", nil).Header().Get("ETag")
			path := "/api/caller-keys/" + action
			body := `{"key":"absent","name":"Requested key","secret":"synthetic-requested-caller-key-only"}`
			if action == "missing-precondition" {
				path, rev = "/api/caller-keys/add-key", ""
			}
			w := nativeSharedRequest(h, "POST", path, rev, body, nil)
			nativeSharedSettingsUnchanged(t, before)
			if action == "add-key" {
				var out struct{ Keys []keyRow }
				if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &out) != nil || len(out.Keys) != 1 {
					t.Fatal("shared add created a key other than the explicitly requested one")
				}
				if out.Keys[0].LAN || out.Keys[0].Secret != "" || out.Keys[0].Name != "Requested key" {
					t.Error("shared add adopted or exposed a legacy key")
				}
			} else {
				if w.Code < 400 || (action == "missing-precondition" && w.Code != http.StatusPreconditionRequired) {
					t.Error("invalid caller-key write was accepted")
				}
				if _, err := os.Stat(filepath.Join(root, "caller-keys.json")); !os.IsNotExist(err) {
					t.Error("rejected shared write unexpectedly created caller-keys.json")
				}
			}
			if _, ok := access.Authenticate(syntheticUnmigratedLANKey); !ok {
				t.Error("unrelated shared write broke legacy caller authentication")
			}
		})
	}
}

func TestNativeSharedCallerKeyReadDoesNotAdoptExistingMatchingKey(t *testing.T) {
	h, root, before := nativeSharedLegacyKeyFixture(t)
	if err := access.Restore([]access.Key{{ID: "synthetic-existing", Name: "Existing", Secret: syntheticUnmigratedLANKey}}); err != nil {
		t.Fatal(err)
	}
	keyPath := filepath.Join(root, "caller-keys.json")
	keyBefore, err := os.ReadFile(keyPath)
	if err != nil {
		t.Fatal(err)
	}
	w := nativeSharedRequest(h, "GET", "/api/caller-keys", "", "", nil)
	if w.Code != http.StatusOK {
		t.Fatal("shared existing-key read failed")
	}
	keyAfter, err := os.ReadFile(keyPath)
	if err != nil || !bytes.Equal(keyBefore, keyAfter) {
		t.Error("shared GET adopted an existing caller key as the LAN key")
	}
	nativeSharedSettingsUnchanged(t, before)
}

func TestNativeSharedCallerKeyGuardDoesNotChangeOrdinaryLocalMigration(t *testing.T) {
	_, root, _ := nativeSharedLegacyKeyFixture(t)
	// A shared server in this process must not change an unwrapped local route.
	mux := http.NewServeMux()
	callerKeyRoutes(mux)
	r := httptest.NewRequest("GET", "/api/caller-keys", nil)
	r.Header.Set("X-Magpie-Shared", "1")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatal("ordinary native key list failed")
	}
	if _, err := os.Stat(filepath.Join(root, "caller-keys.json")); err != nil || settings.Load().LANKeyID == "" {
		t.Error("ordinary local native migration was disabled")
	}
}

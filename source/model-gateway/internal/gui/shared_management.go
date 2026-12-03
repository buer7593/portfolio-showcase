package gui

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/settings"
	"github.com/yetone/magpie/internal/sharedstate"
)

// Opt-in on the isolated server only. The installed desktop and ordinary web
// mode keep their original handlers and do not acquire a second state store.
func nativeSharedEnabled() bool { return os.Getenv("MAGPIE_SHARED_MANAGEMENT") == "1" }

type nativeSharedRequestKey struct{}

func isNativeSharedRequest(r *http.Request) bool {
	shared, _ := r.Context().Value(nativeSharedRequestKey{}).(bool)
	return shared
}

func nativeSharedStart() (func(http.Handler) http.Handler, func(), error) {
	if !nativeSharedEnabled() {
		return func(h http.Handler) http.Handler { return h }, func() {}, nil
	}
	s, err := settings.LoadChecked()
	if err != nil {
		return nil, nil, errors.New("native shared configuration unavailable")
	}
	// The native gateway also migrates at startup. Reject before opening a
	// listener or starting that backend; preparing real credentials is separate.
	if s.LANKey != "" && s.LANKeyID == "" {
		return nil, nil, errors.New("shared management requires explicit legacy caller-key preparation; automatic migration is disabled")
	}
	return newNativeShared(settings.Dir())
}

func newNativeShared(root string) (func(http.Handler) http.Handler, func(), error) {
	snapshot, err := sharedstate.JSONFiles(root, []string{
		"providers.json", "groups.json", "settings.json", "caller-keys.json", "account-groups.json",
		"logins.json", "seats.json", "migrations.json", "plugins.json",
		"plugin-auth.json", "plugin-providers.json", "plugin-auth-operations.json", "plugin-staging.json",
	})
	if err != nil {
		return nil, nil, err
	}
	activity, err := nativeSharedActivity(root)
	if err != nil {
		return nil, nil, err
	}
	c, err := sharedstate.New(sharedstate.Config{Snapshot: snapshot, ActivitySnapshot: activity, Classify: nativeSharedAccess})
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	operations, err := newSharedPluginOperations(root, c.CommitExternal, c.Revision)
	if err != nil {
		cancel()
		c.Close()
		return nil, nil, err
	}
	pluginAuth, err := newSharedPluginAuthManager(root)
	if err != nil {
		cancel()
		c.Close()
		return nil, nil, err
	}
	if err := c.Refresh(ctx); err != nil {
		cancel()
		c.Close()
		return nil, nil, errors.New("native shared configuration unavailable")
	}
	done := make(chan struct{})
	go func() { defer close(done); c.Run(ctx) }()
	var once sync.Once
	closeShared := func() {
		once.Do(func() { operations.close(); cancel(); c.Close(); <-done; provider.CloseSharedSignIns() })
	}
	wrap := func(next http.Handler) http.Handler {
		next = nativeSharedProviderDialog(next)
		next = nativeSharedAccountPolicyHandler(next)
		next = nativeSharedProviderSensitiveHandler(next)
		next = nativeSharedPluginStaging(next)
		next = nativeSharedPluginManagement(next)
		next = nativeSharedPluginLifecycle(operations, next)
		next = nativeSharedPluginAuthHandler(pluginAuth, next)
		next = nativeSharedQuotaHandler(nativeSharedAccountHandler(nativeSharedSignInHandler(nativeSharedProviderPatch(nativeSharedRuntime(nativeSharedAssets(next), activity)))))
		page := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/shared/capabilities" {
				shared := []string{"providers", "provider-sensitive-edit", "models", "routing-groups", "caller-keys", "accounts-read", "account-manage-codex", "account-manage-saved-other", "account-policy-codex", "quotas-read", "quota-refresh-codex", "quota-refresh-copilot", "quota-refresh-plugin:workbuddy", "quota-refresh-plugin:workbuddy-ai", "usage-read", "usage-requests-read", "usage-heatmap-read", "usage-export-read", "plugins-read", "plugin-management-config"}
				shared = append(shared, "plugin-package-operations", "plugin-github-staging", "plugin-auth")
				if provider.SharedSignInAgentAvailable("codex") {
					shared = append(shared, "account-signin-codex")
				}
				if provider.SharedSignInAgentAvailable("copilot") {
					shared = append(shared, "account-signin-copilot")
				}
				writeJSON(w, map[string]any{
					"protocol": 1, "backend": "magpie-native", "nativeVersion": Version,
					"shared":        shared,
					"notYetShared":  []string{"account-signin-other", "quota-refresh-other", "plugin-git-install", "plugin-real-download", "plugin-real-auth"},
					"notifications": map[string]string{"configuration": "state", "runtime": "activity"},
					"localOnly":     []string{"agents", "sessions", "files", "desktop-settings", "backup-sync"},
				})
				return
			}
			// Shared reads and explicit key actions must not migrate unrelated keys.
			access := nativeSharedAccess(r)
			if (access == sharedstate.Write || access == sharedstate.ActivityWrite) && operations.busy() && r.URL.Path != "/api/shared/plugins/lifecycle" {
				writeSharedPluginError(w, http.StatusLocked, "plugin package operation in progress; configuration writes paused")
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), nativeSharedRequestKey{}, true))
			next.ServeHTTP(w, r)
		})
		return nativeSharedBoundary(operations.afterAdmission(c.Wrap(page)))
	}
	return wrap, closeShared, nil
}

func nativeSharedAccess(r *http.Request) sharedstate.Access {
	if r.URL.Path == "/api/shared/plugins/operations" && r.Method == http.MethodGet {
		return sharedstate.Local
	}
	if r.URL.Path == "/api/shared/plugins/manage" || r.URL.Path == "/api/shared/plugins/lifecycle" || r.URL.Path == "/api/shared/plugins/operations/acknowledge" {
		if r.Method == http.MethodPost {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if r.URL.Path == "/api/shared/plugins/stage" || r.URL.Path == "/api/shared/plugins/stages/acknowledge" ||
		r.URL.Path == "/api/shared/plugin-auth/start" || r.URL.Path == "/api/plugin-signin" || r.URL.Path == "/api/plugin-signin/prompt" {
		if r.Method == http.MethodPost {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if r.URL.Path == "/api/shared/plugins/stages" || r.URL.Path == "/api/shared/plugin-auth" {
		if r.Method == http.MethodGet {
			return sharedstate.Read
		}
		return sharedstate.Blocked
	}
	if strings.HasPrefix(r.URL.Path, "/api/shared/plugin-auth/") {
		if r.Method == http.MethodGet {
			return sharedstate.Read
		}
		if r.Method == http.MethodPost {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if strings.HasPrefix(r.URL.Path, "/api/shared/plugins/stages/") {
		if r.Method == http.MethodPost {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if r.URL.Path == "/api/shared/provider-settings" {
		if r.Method == http.MethodGet {
			return sharedstate.Read
		}
		if r.Method == http.MethodPost {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if r.URL.Path == "/api/shared/accounts/policy" {
		if r.Method == http.MethodPost {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if nativeSharedAccountAction(r.URL.Path) != "" {
		if r.Method == http.MethodPost {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if _, action, ok := nativeSharedSignInRoute(r.URL.Path); ok {
		if r.Method == http.MethodGet && (action == "list" || action == "status") {
			return sharedstate.Read
		}
		if r.Method == http.MethodPost && (action == "list" || action == "cancel" || action == "callback") {
			return sharedstate.Write
		}
		return sharedstate.Blocked
	}
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			return sharedstate.Local
		}
		return sharedstate.Blocked
	}
	if r.Method == http.MethodGet {
		if strings.HasPrefix(r.URL.Path, "/api/icons/") && provider.IconFile(strings.TrimPrefix(r.URL.Path, "/api/icons/")) != "" {
			return sharedstate.Read
		}
		switch r.URL.Path {
		case "/api/providers", "/api/groups", "/api/caller-keys", "/api/caller-keys/models", "/api/caller-keys/mcp",
			"/api/account-groups", "/api/shared/capabilities":
			return sharedstate.Read
		case "/api/shared/accounts", "/api/shared/account-policies", "/api/shared/quotas", "/api/shared/plugins", "/api/shared/usage":
			return sharedstate.Read
		case "/api/shared/usage/requests", "/api/shared/usage/heatmap", "/api/shared/usage/export":
			return sharedstate.Read
		}
	}
	if r.Method == http.MethodPost {
		switch r.URL.Path {
		case "/api/shared/quotas/refresh", "/api/provider/models", "/api/provider/test":
			return sharedstate.ActivityWrite
		case "/api/shared/provider-option", "/api/provider/save", "/api/provider/name", "/api/provider/efforts", "/api/provider/images",
			"/api/provider/route", "/api/provider/off", "/api/provider/on",
			"/api/provider/delete", "/api/providers/arrange",
			"/api/groups/save", "/api/groups/delete", "/api/groups/show", "/api/groups/copy",
			"/api/groups/share", "/api/groups/import", "/api/groups/template", "/api/groups/switch", "/api/groups/arrange",
			"/api/caller-keys/add-key", "/api/caller-keys/rename-key", "/api/caller-keys/limit-key",
			"/api/caller-keys/reset-limit-key", "/api/caller-keys/models-key", "/api/caller-keys/aliases-key",
			"/api/caller-keys/accounts-key", "/api/caller-keys/mcp-key", "/api/caller-keys/quotas-key",
			"/api/caller-keys/on-key", "/api/caller-keys/off-key", "/api/caller-keys/remove-key",
			"/api/caller-keys/copy-key", "/api/caller-keys/rotate-key", "/api/caller-keys/access-key",
			"/api/caller-keys/concurrency-key", "/api/caller-keys/tier-key", "/api/caller-keys/move-key",
			"/api/account-groups/save", "/api/account-groups/remove":
			return sharedstate.Write
		}
	}
	return sharedstate.Blocked
}

func nativeSharedBoundary(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if r.URL.Query().Has("k") || r.URL.RawPath != "" || strings.ContainsAny(r.URL.Path, `\\`) || strings.Contains(r.URL.Path, "..") {
				http.Error(w, "ambiguous shared request", http.StatusBadRequest)
				return
			}
			if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
				http.Error(w, "same-origin management required", http.StatusForbidden)
				return
			}
			if origin := r.Header.Get("Origin"); origin != "" {
				u, err := url.Parse(origin)
				if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil ||
					u.Path != "" || u.RawQuery != "" || u.Fragment != "" || !strings.EqualFold(u.Host, r.Host) {
					http.Error(w, "same-origin management required", http.StatusForbidden)
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

// A configuration revision is not a content-encoding validator. The upstream
// compressor adds -gzip to ETags, so shared API replies bypass that layer.
func nativeSharedBrowserHandler(port, key string, keep time.Duration, page http.Handler) http.Handler {
	guarded := webGuard("magpie_web_"+port, key, keep, page)
	compressed := webCompressed(guarded)
	return nativeSharedBoundary(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			guarded.ServeHTTP(w, r)
			return
		}
		compressed.ServeHTTP(w, r)
	}))
}

package gui

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/provider"
)

// Package actions never invoke provider wrappers that migrate accounts.
var sharedPluginAdd = func(ctx context.Context, spec string) error { _, err := plugin.Add(ctx, spec); return err }
var sharedPluginRemove = plugin.Remove
var sharedPluginUpgrade = func(ctx context.Context, spec string) error { return plugin.Upgrade(ctx, plugin.Name(spec)) }
var sharedPluginMigrated = func(spec string) bool { return len(provider.MovedOnto(spec)) != 0 }

type sharedPluginLifecycleInput struct {
	Action    string `json:"action"`
	Spec      string `json:"spec"`
	Confirmed bool   `json:"confirmed"`
	Operation string `json:"operation"`
}

func sharedPluginLifecycleSpec(action, spec string) bool {
	return (action == "add" || action == "remove" || action == "upgrade") && len(spec) <= 512 &&
		strings.TrimSpace(spec) == spec && (sharedPluginPackage.MatchString(spec) || sharedPluginGitHub.MatchString(spec))
}

func sharedPluginLifecyclePreflight(action, spec string) int {
	if !sharedPluginLifecycleSpec(action, spec) {
		return http.StatusUnprocessableEntity
	}
	if action == "add" && !sharedPluginPackage.MatchString(spec) {
		return http.StatusNotImplemented
	}
	if _, err := nativeSharedPlugins(); err != nil {
		return http.StatusServiceUnavailable
	}
	if plugin.SharedCheckLifecycle(spec, action == "add") != nil || sharedPluginMigrated(spec) {
		return http.StatusConflict
	}
	return 0
}

func sharedPluginLifecycleExecute(ctx context.Context, action, spec string) error {
	switch action {
	case "add":
		return sharedPluginAdd(ctx, spec)
	case "remove":
		return sharedPluginRemove(ctx, spec)
	default:
		return sharedPluginUpgrade(ctx, spec)
	}
}

func nativeSharedPluginLifecycle(o *sharedPluginOperations, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/shared/plugins/operations" && r.Method == http.MethodGet {
			o.status(w, r)
			return
		}
		if r.URL.Path == "/api/shared/plugins/operations/acknowledge" && r.Method == http.MethodPost {
			raw, err := io.ReadAll(io.LimitReader(r.Body, 8193))
			var in struct {
				Operation string `json:"operation"`
				Confirmed bool   `json:"confirmed"`
			}
			decoder := json.NewDecoder(strings.NewReader(string(raw)))
			decoder.DisallowUnknownFields()
			if err != nil || len(raw) > 8192 || sharedJSONNoDuplicate(raw) != nil || decoder.Decode(&in) != nil ||
				!in.Confirmed || !sharedPluginOperationID.MatchString(in.Operation) {
				writeSharedPluginError(w, http.StatusBadRequest, "explicit operation acknowledgement required")
				return
			}
			if status := o.acknowledge(in.Operation); status != http.StatusOK {
				writeSharedPluginError(w, status, "plugin operation acknowledgement unavailable")
				return
			}
			writeJSON(w, map[string]any{"acknowledged": true, "operation": in.Operation})
			return
		}
		if r.URL.Path != "/api/shared/plugins/lifecycle" || r.Method != http.MethodPost {
			next.ServeHTTP(w, r)
			return
		}
		raw, err := io.ReadAll(io.LimitReader(r.Body, 8193))
		var in sharedPluginLifecycleInput
		if err != nil || len(raw) > 8192 || sharedJSONNoDuplicate(raw) != nil {
			writeSharedPluginError(w, http.StatusBadRequest, "invalid plugin operation request")
			return
		}
		decoder := json.NewDecoder(strings.NewReader(string(raw)))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&in) != nil || !in.Confirmed || !sharedPluginOperationID.MatchString(in.Operation) ||
			!sharedPluginLifecycleSpec(in.Action, in.Spec) {
			writeSharedPluginError(w, http.StatusUnprocessableEntity, "explicit public plugin operation with stable identity required")
			return
		}
		job, status := o.admit(in)
		if status != http.StatusOK && status != http.StatusAccepted {
			writeSharedPluginError(w, status, "plugin operation not admitted; inspect current status before retrying")
			return
		}
		if status == http.StatusAccepted {
			ticket, _ := r.Context().Value(sharedPluginAdmissionKey{}).(*sharedPluginAdmission)
			if ticket == nil {
				o.start(job.ID, false)
				writeSharedPluginError(w, http.StatusServiceUnavailable, "plugin admission unavailable")
				return
			}
			ticket.id = job.ID
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]any{"accepted": true, "operation": job})
	})
}

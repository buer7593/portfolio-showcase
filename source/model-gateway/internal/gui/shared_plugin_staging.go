package gui

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"

	"github.com/yetone/magpie/internal/plugin"
)

type sharedPluginStageRequest struct {
	Operation string `json:"operation"`
	Spec      string `json:"spec"`
	Confirmed bool   `json:"confirmed"`
}

func nativeSharedPluginStaging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/shared/plugins/stages" && r.Method == http.MethodGet {
			stages, err := plugin.SharedGitHubStages()
			if err != nil {
				writeSharedPluginError(w, http.StatusServiceUnavailable, "plugin staging directory unavailable")
				return
			}
			writeJSON(w, map[string]any{"stages": stages, "readOnly": true, "formalInstall": false})
			return
		}
		if r.URL.Path == "/api/shared/plugins/stage" && r.Method == http.MethodPost {
			var in sharedPluginStageRequest
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&in) != nil || !in.Confirmed || !sharedPluginOperationID.MatchString(in.Operation) || !plugin.SharedGitHubSpec(in.Spec) {
				writeSharedPluginError(w, http.StatusBadRequest, "explicit GitHub staging confirmation required")
				return
			}
			var tail any
			if decoder.Decode(&tail) != io.EOF {
				writeSharedPluginError(w, http.StatusBadRequest, "invalid GitHub staging request")
				return
			}
			stage, err := plugin.SharedStageGitHub(r.Context(), in.Operation, in.Spec)
			if err != nil {
				writeSharedPluginError(w, http.StatusUnprocessableEntity, "GitHub source was not staged; formal plugin files were not changed")
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusAccepted)
			_ = json.NewEncoder(w).Encode(map[string]any{"accepted": true, "stage": stage, "formalInstall": false})
			return
		}
		if r.URL.Path == "/api/shared/plugins/stages/acknowledge" && r.Method == http.MethodPost {
			var in struct {
				Operation string `json:"operation"`
				Confirmed bool   `json:"confirmed"`
			}
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&in) != nil || !in.Confirmed || !sharedPluginOperationID.MatchString(in.Operation) {
				writeSharedPluginError(w, http.StatusBadRequest, "explicit staging acknowledgement required")
				return
			}
			stage, err := plugin.SharedAcknowledgeGitHubStage(in.Operation)
			if errors.Is(err, os.ErrNotExist) {
				writeSharedPluginError(w, http.StatusNotFound, "plugin staging operation not found")
				return
			}
			if err != nil {
				writeSharedPluginError(w, http.StatusServiceUnavailable, "plugin staging acknowledgement unavailable")
				return
			}
			writeJSON(w, map[string]any{"acknowledged": true, "stage": stage, "formalInstall": false})
			return
		}
		next.ServeHTTP(w, r)
	})
}

package gui

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"time"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/settings"
)

// Match the native editor's declared plugin switches without returning the
// desktop settings document to the browser. Admission/revisions stay shared.
func nativeSharedProviderDialog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isNativeSharedRequest(r) {
			next.ServeHTTP(w, r)
			return
		}
		if r.URL.Path == "/api/shared/provider-option" && r.Method == http.MethodPost {
			var in struct {
				Provider string `json:"provider"`
				Key      string `json:"key"`
				On       *bool  `json:"on"`
			}
			decoder := json.NewDecoder(io.LimitReader(r.Body, 4097))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&in) != nil || in.On == nil || !pluginOptionKey.MatchString(in.Key) || decoder.Decode(new(any)) != io.EOF {
				writeSharedPluginError(w, 400, "invalid provider option")
				return
			}
			declared := false
			for _, p := range plugin.Cached() {
				if p.ID == in.Provider {
					for _, o := range p.Options {
						if o.Key == in.Key {
							declared = true
						}
					}
				}
			}
			if !declared {
				writeSharedPluginError(w, 422, "option is not declared by this server plugin")
				return
			}
			s := settings.Load()
			s.PluginOptions = maps.Clone(s.PluginOptions)
			if s.PluginOptions == nil {
				s.PluginOptions = map[string]map[string]bool{}
			}
			own := maps.Clone(s.PluginOptions[in.Provider])
			if own == nil {
				own = map[string]bool{}
			}
			own[in.Key] = *in.On
			s.PluginOptions[in.Provider] = own
			if settings.Save(s) != nil {
				writeSharedPluginError(w, 503, "provider option was not saved")
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
			defer cancel()
			_ = plugin.SetProviderOptions(ctx)
			writeJSON(w, map[string]any{"saved": true, "provider": in.Provider, "key": in.Key, "on": *in.On})
			return
		}
		if r.Method == http.MethodPost && (r.URL.Path == "/api/provider/models" || r.URL.Path == "/api/provider/test") {
			var in struct {
				ID   string   `json:"id"`
				Test []string `json:"test,omitempty"`
			}
			decoder := json.NewDecoder(io.LimitReader(r.Body, 32769))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&in) != nil || decoder.Decode(new(any)) != io.EOF || len(in.Test) > 100 || in.ID == "" {
				writeSharedPluginError(w, 400, "saved provider required")
				return
			}
			if _, err := provider.Find(in.ID); err != nil {
				writeSharedPluginError(w, 404, "provider not found")
				return
			}
			// Only the saved server endpoints and credentials can be used.
			raw, _ := json.Marshal(in)
			r.Body = io.NopCloser(bytes.NewReader(raw))
			r.ContentLength = int64(len(raw))
		}
		next.ServeHTTP(w, r)
	})
}

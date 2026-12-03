package gui

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/provider"
)

const sharedPluginOptionsLimit = 256 << 10

type nativeSharedPluginMutation struct {
	Action   string          `json:"action"`
	Spec     string          `json:"spec"`
	Off      *bool           `json:"off,omitempty"`
	Options  json.RawMessage `json:"options,omitempty"`
	Provider string          `json:"provider,omitempty"`
}

// nativeSharedPluginManagement exposes only reversible native configuration
// edits. Installation, removal, update and auth remain separate because they
// can download code or move provider accounts.
func nativeSharedPluginManagement(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/shared/plugins/manage" || r.Method != http.MethodPost {
			next.ServeHTTP(w, r)
			return
		}
		var in nativeSharedPluginMutation
		body, err := io.ReadAll(io.LimitReader(r.Body, sharedPluginOptionsLimit+64<<10))
		if err != nil || len(body) == 0 || len(body) > sharedPluginOptionsLimit+64<<10 {
			writeSharedPluginError(w, http.StatusRequestEntityTooLarge, "invalid plugin management request")
			return
		}
		if err := decodeSharedPluginMutation(body, &in); err != nil {
			writeSharedPluginError(w, http.StatusBadRequest, "invalid plugin management request")
			return
		}
		in.Spec = strings.TrimSpace(in.Spec)
		if !sharedPluginPackage.MatchString(in.Spec) && !sharedPluginGitHub.MatchString(in.Spec) {
			writeSharedPluginError(w, http.StatusUnprocessableEntity, "private plugin sources are read-only in shared management")
			return
		}
		exists, err := plugin.SharedPluginExistsExact(in.Spec)
		if err != nil {
			writeSharedPluginError(w, http.StatusServiceUnavailable, "native plugin configuration unavailable")
			return
		}
		if !exists {
			writeSharedPluginError(w, http.StatusNotFound, "plugin is not available for shared management")
			return
		}

		switch in.Action {
		case "off":
			if in.Off == nil {
				writeSharedPluginError(w, http.StatusBadRequest, "plugin off state is required")
				return
			}
			// The native provider layer moves accounts back when a plugin is
			// switched off. Shared management must never do that implicitly.
			if moved := provider.MovedOnto(in.Spec); len(moved) != 0 {
				writeSharedPluginError(w, http.StatusConflict, "plugin has migrated provider accounts; explicit migration is required")
				return
			}
			err = plugin.SharedSetOffExact(in.Spec, *in.Off)
		case "options":
			opts, decodeErr := decodeSharedPluginOptions(in.Options)
			if decodeErr != nil {
				writeSharedPluginError(w, http.StatusBadRequest, "plugin options must be a JSON object")
				return
			}
			err = plugin.SharedSetOptionsExact(in.Spec, opts)
		case "prefer":
			in.Provider = strings.TrimSpace(in.Provider)
			if in.Provider == "" || len(in.Provider) > 200 || strings.ContainsAny(in.Provider, "\r\n") {
				writeSharedPluginError(w, http.StatusBadRequest, "provider is required")
				return
			}
			err = plugin.SharedPreferExact(in.Spec, in.Provider)
		default:
			writeSharedPluginError(w, http.StatusNotImplemented, "plugin action is not available in shared management")
			return
		}
		if err != nil {
			if errors.Is(err, plugin.ErrSharedPluginChanged) {
				writeSharedPluginError(w, http.StatusConflict, "native plugin configuration changed during edit")
				return
			}
			writeSharedPluginError(w, http.StatusServiceUnavailable, "native plugin configuration was not saved")
			return
		}
		rows, err := nativeSharedPlugins()
		if err != nil {
			writeSharedPluginError(w, http.StatusServiceUnavailable, "native plugin configuration unavailable")
			return
		}
		writeJSON(w, map[string]any{"saved": true, "action": in.Action, "plugins": rows, "source": "native-installed-config"})
	})
}

func decodeSharedPluginMutation(raw []byte, target *nativeSharedPluginMutation) error {
	if err := sharedJSONNoDuplicate(raw); err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return errors.New("trailing request data")
	}
	return nil
}

func decodeSharedPluginOptions(raw json.RawMessage) (map[string]any, error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, nil
	}
	if len(raw) > sharedPluginOptionsLimit || sharedJSONNoDuplicate(raw) != nil {
		return nil, errors.New("invalid options")
	}
	var options map[string]any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&options); err != nil || options == nil {
		return nil, errors.New("options are not an object")
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return nil, errors.New("trailing options data")
	}
	return options, nil
}

func writeSharedPluginError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": message, "writeMayHaveApplied": false})
}

func sharedJSONNoDuplicate(raw []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	if err := sharedJSONValue(decoder, 0); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return err
	}
	return nil
}

func sharedJSONValue(decoder *json.Decoder, depth int) error {
	if depth > 128 {
		return errors.New("json nesting is too deep")
	}
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	if delimiter, ok := token.(json.Delim); ok {
		switch delimiter {
		case '{':
			seen := map[string]struct{}{}
			for decoder.More() {
				key, err := decoder.Token()
				if err != nil {
					return err
				}
				name, ok := key.(string)
				if !ok {
					return errors.New("invalid object key")
				}
				if _, exists := seen[name]; exists {
					return errors.New("duplicate object key")
				}
				seen[name] = struct{}{}
				if err := sharedJSONValue(decoder, depth+1); err != nil {
					return err
				}
			}
			_, err = decoder.Token()
			return err
		case '[':
			for decoder.More() {
				if err := sharedJSONValue(decoder, depth+1); err != nil {
					return err
				}
			}
			_, err = decoder.Token()
			return err
		default:
			return errors.New("unexpected json delimiter")
		}
	}
	return nil
}

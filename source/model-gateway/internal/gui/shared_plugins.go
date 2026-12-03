package gui

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/yetone/magpie/internal/plugin"
	"github.com/yetone/magpie/internal/settings"
)

var errSharedPluginDirectory = errors.New("native plugin configuration unavailable")
var sharedPluginPackage = regexp.MustCompile(`^(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*(?:@[a-zA-Z0-9][a-zA-Z0-9._+-]*)?$`)
var sharedPluginGitHub = regexp.MustCompile(`^github:[a-zA-Z0-9][a-zA-Z0-9_-]*/[a-zA-Z0-9][a-zA-Z0-9._-]*(?:#[a-zA-Z0-9][a-zA-Z0-9._/-]*)?$`)

type nativeSharedPlugin struct {
	Spec              string `json:"spec"`
	Off               bool   `json:"off"`
	OptionsConfigured bool   `json:"optionsConfigured"`
	SourceRedacted    bool   `json:"sourceRedacted"`
}

// Read the current native file without Load's last-good recovery or partial
// decode semantics. A management read must not repair or disguise bad state.
func nativeSharedPlugins() ([]nativeSharedPlugin, error) {
	rows := []nativeSharedPlugin{}
	path := filepath.Join(settings.Dir(), "plugins.json")
	before, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return rows, nil
	}
	if err != nil || !before.Mode().IsRegular() || before.Size() > 16<<20 {
		return nil, errSharedPluginDirectory
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errSharedPluginDirectory
	}
	opened, statErr := f.Stat()
	raw, readErr := io.ReadAll(io.LimitReader(f, (16<<20)+1))
	closeErr := f.Close()
	after, afterErr := os.Lstat(path)
	if statErr != nil || readErr != nil || closeErr != nil || afterErr != nil ||
		!os.SameFile(before, opened) || !os.SameFile(opened, after) ||
		before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) || int64(len(raw)) != after.Size() || len(raw) > 16<<20 {
		return nil, errSharedPluginDirectory
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if !sharedPluginJSONValue(d, 0) {
		return nil, errSharedPluginDirectory
	}
	if _, err := d.Token(); err != io.EOF {
		return nil, errSharedPluginDirectory
	}
	var shape map[string]json.RawMessage
	if json.Unmarshal(raw, &shape) != nil || shape == nil {
		return nil, errSharedPluginDirectory
	}
	var entries []json.RawMessage
	if value, exists := shape["plugins"]; exists && json.Unmarshal(value, &entries) != nil {
		return nil, errSharedPluginDirectory
	}
	for _, value := range entries {
		if !bytes.HasPrefix(bytes.TrimSpace(value), []byte("{")) {
			return nil, errSharedPluginDirectory
		}
	}
	var list plugin.List
	d = json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if d.Decode(&list) != nil {
		return nil, errSharedPluginDirectory
	}
	seen := map[string]bool{}
	for i, entry := range list.Plugins {
		if entry.Spec == "" || len(entry.Spec) > 4096 || strings.TrimSpace(entry.Spec) != entry.Spec || seen[entry.Spec] {
			return nil, errSharedPluginDirectory
		}
		seen[entry.Spec] = true
		spec, redacted := entry.Spec, false
		if !sharedPluginPackage.MatchString(spec) && !sharedPluginGitHub.MatchString(spec) {
			// URLs and filesystem sources may embed credentials anywhere, including
			// the path. Never export their raw value or a guessable value digest.
			spec, redacted = fmt.Sprintf("Private plugin source (%d)", i+1), true
		}
		rows = append(rows, nativeSharedPlugin{Spec: spec, Off: entry.Off, OptionsConfigured: len(entry.Options) > 0, SourceRedacted: redacted})
	}
	return rows, nil
}

// Reject duplicate keys at every depth before decoding native typed fields.
func sharedPluginJSONValue(d *json.Decoder, depth int) bool {
	if depth > 128 {
		return false
	}
	token, err := d.Token()
	if err != nil {
		return false
	}
	delim, nested := token.(json.Delim)
	if !nested {
		return true
	}
	switch delim {
	case '{':
		seen := map[string]bool{}
		for d.More() {
			token, err := d.Token()
			key, ok := token.(string)
			if err != nil || !ok || seen[key] {
				return false
			}
			seen[key] = true
			if !sharedPluginJSONValue(d, depth+1) {
				return false
			}
		}
		end, err := d.Token()
		return err == nil && end == json.Delim('}')
	case '[':
		for d.More() {
			if !sharedPluginJSONValue(d, depth+1) {
				return false
			}
		}
		end, err := d.Token()
		return err == nil && end == json.Delim(']')
	default:
		return false
	}
}

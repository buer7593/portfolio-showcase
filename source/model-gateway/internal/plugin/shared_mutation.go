package plugin

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strings"

	"github.com/yetone/magpie/internal/lastgood"
)

var (
	ErrSharedPluginUnavailable = errors.New("native plugin configuration unavailable")
	ErrSharedPluginChanged     = errors.New("native plugin configuration changed during edit")
)

// SharedPluginExistsExact checks the current native file without resolving a
// package name to a different source. Shared callers must never mutate a
// private path or URL through a display label.
func SharedPluginExistsExact(spec string) (bool, error) {
	listMu.Lock()
	defer listMu.Unlock()
	l, _, err := sharedList()
	if err != nil {
		return false, err
	}
	for _, entry := range l.Plugins {
		if entry.Spec == spec {
			return true, nil
		}
	}
	return false, nil
}

func SharedSetOffExact(spec string, off bool) error {
	return sharedMutateExact(spec, func(entry *Entry, _ *List) { entry.Off = off })
}

func SharedSetOptionsExact(spec string, options map[string]any) error {
	return sharedMutateExact(spec, func(entry *Entry, _ *List) {
		if len(options) == 0 {
			entry.Options = nil
			return
		}
		entry.Options = options
	})
}

func SharedPreferExact(spec, providerID string) error {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		return errors.New("no provider given")
	}
	return sharedMutateExact(spec, func(entry *Entry, list *List) {
		if list.Prefer == nil {
			list.Prefer = map[string]string{}
		}
		list.Prefer[providerID] = entry.Spec
	})
}

func sharedMutateExact(spec string, mutate func(*Entry, *List)) error {
	if strings.TrimSpace(spec) == "" {
		return errors.New("no plugin given")
	}
	listMu.Lock()
	defer listMu.Unlock()
	l, before, err := sharedList()
	if err != nil {
		return err
	}
	for i := range l.Plugins {
		if l.Plugins[i].Spec != spec {
			continue
		}
		current, err := readSharedPluginBytes()
		if err != nil {
			return err
		}
		if !bytes.Equal(before, current) {
			return ErrSharedPluginChanged
		}
		mutate(&l.Plugins[i], &l)
		if err := save(l); err != nil {
			return err
		}
		Restart()
		return nil
	}
	return errors.New("plugin is not available for shared management")
}

func sharedList() (List, []byte, error) {
	raw, err := readSharedPluginBytes()
	if err != nil {
		return List{}, nil, err
	}
	if err := sharedCheckJSON(raw); err != nil {
		return List{}, nil, ErrSharedPluginUnavailable
	}
	var list List
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&list); err != nil {
		return List{}, nil, ErrSharedPluginUnavailable
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return List{}, nil, ErrSharedPluginUnavailable
	}
	return list, raw, nil
}

func readSharedPluginBytes() ([]byte, error) {
	raw, err := lastgood.Read(listPath(), lastgood.JSON)
	if err != nil {
		return nil, ErrSharedPluginUnavailable
	}
	return raw, nil
}

// sharedCheckJSON rejects duplicate keys before typed decoding. The native
// decoder historically accepted them, which is unsafe for a cross-client edit.
func sharedCheckJSON(raw []byte) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	if err := sharedCheckValue(decoder, 0); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return err
	}
	return nil
}

func sharedCheckValue(decoder *json.Decoder, depth int) error {
	if depth > 128 {
		return errors.New("json nesting is too deep")
	}
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	switch delimiter := token.(type) {
	case json.Delim:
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
					return errors.New("object key is not a string")
				}
				if _, exists := seen[name]; exists {
					return errors.New("duplicate object key")
				}
				seen[name] = struct{}{}
				if err := sharedCheckValue(decoder, depth+1); err != nil {
					return err
				}
			}
			_, err = decoder.Token()
			return err
		case '[':
			for decoder.More() {
				if err := sharedCheckValue(decoder, depth+1); err != nil {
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

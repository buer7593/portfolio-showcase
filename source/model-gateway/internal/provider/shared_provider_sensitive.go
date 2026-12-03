package provider

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"reflect"
	"slices"
	"strings"
	"unicode"

	"github.com/yetone/magpie/internal/settings"
)

var ErrSharedSensitiveInput = errors.New("invalid shared provider setting")
var ErrSharedSensitiveUnavailable = errors.New("shared provider settings unavailable")
var ErrSharedSensitiveChanged = errors.New("shared provider changed")

type SharedSensitiveField struct {
	Editable bool `json:"editable"`
	Set      bool `json:"set"`
	Count    int  `json:"count"`
}
type SharedProviderSensitive struct {
	ID     string                          `json:"id"`
	Name   string                          `json:"name"`
	Fields map[string]SharedSensitiveField `json:"fields"`
}

func sharedSensitiveOf(p Provider, account bool) SharedProviderSensitive {
	ordinary := !account && !p.IsVertex()
	vendor := AccessKeyVendor(p)
	return SharedProviderSensitive{ID: p.ID, Name: p.Name, Fields: map[string]SharedSensitiveField{
		"key":          {Editable: ordinary && vendor == "", Set: p.Key != ""},
		"headers":      {Editable: !account, Set: len(p.Headers) > 0, Count: len(p.Headers)},
		"extraBody":    {Editable: !account, Set: len(p.ExtraBody) > 0, Count: len(p.ExtraBody)},
		"proxy":        {Editable: true, Set: p.Proxy != ""},
		"balanceToken": {Editable: ordinary && TakesBalanceToken(p), Set: p.BalanceToken != ""},
		"accessKey":    {Editable: ordinary && vendor != "", Set: p.AccessKeyID != "" || p.SecretAccessKey != ""},
	}}
}

func sharedSensitiveAccounts() map[string]bool {
	ids := map[string]bool{}
	for _, p := range Accounts() {
		ids[p.ID] = true
	}
	return ids
}

func SharedProviderSensitiveDirectory() ([]SharedProviderSensitive, error) {
	if os.Getenv("MAGPIE_SHARED_MANAGEMENT") != "1" {
		return nil, ErrSharedSensitiveUnavailable
	}
	f, _, err := sharedPolicyFile()
	if err != nil {
		return nil, ErrSharedSensitiveUnavailable
	}
	accounts := sharedSensitiveAccounts()
	rows := make([]SharedProviderSensitive, 0, len(f.Providers))
	for _, p := range f.Providers {
		rows = append(rows, sharedSensitiveOf(p, accounts[p.ID]))
	}
	return rows, nil
}

func sensitiveText(s string, max int) bool {
	return len(s) <= max && strings.IndexFunc(s, unicode.IsControl) < 0
}
func sensitiveHeaders(m map[string]string) bool {
	if m == nil || len(m) > 128 {
		return false
	}
	seen := map[string]bool{}
	for k, v := range m {
		if k == "" || len(k) > 256 || !sensitiveText(v, 16384) || seen[http.CanonicalHeaderKey(k)] {
			return false
		}
		for _, r := range k {
			if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune("!#$%&'*+-.^_`|~", r)) {
				return false
			}
		}
		seen[http.CanonicalHeaderKey(k)] = true
	}
	return true
}

func ChangeSharedProviderSensitive(raw []byte) (SharedProviderSensitive, string, string, error) {
	var zero SharedProviderSensitive
	if os.Getenv("MAGPIE_SHARED_MANAGEMENT") != "1" {
		return zero, "", "", ErrSharedSensitiveUnavailable
	}
	var in struct {
		ID    string          `json:"id"`
		Field string          `json:"field"`
		Mode  string          `json:"mode"`
		Value json.RawMessage `json:"value"`
	}
	if len(raw) > 128<<10 || !sharedPolicyJSON(raw, &in) || in.ID == "" || len(in.ID) > 300 || strings.TrimSpace(in.ID) != in.ID ||
		(in.Mode != "replace" && in.Mode != "clear") || in.Mode == "clear" && len(in.Value) != 0 || in.Mode == "replace" && (len(in.Value) == 0 || bytes.Equal(bytes.TrimSpace(in.Value), []byte("null"))) {
		return zero, "", "", ErrSharedSensitiveInput
	}
	f, before, err := sharedPolicyFile()
	if err != nil {
		return zero, "", "", ErrSharedSensitiveUnavailable
	}
	i := slices.IndexFunc(f.Providers, func(p Provider) bool { return p.ID == in.ID })
	if i < 0 {
		return zero, "", "", ErrSharedSensitiveChanged
	}
	p := f.Providers[i]
	account := sharedSensitiveAccounts()[p.ID]
	meta := sharedSensitiveOf(p, account)
	field, ok := meta.Fields[in.Field]
	if !ok || !field.Editable {
		return zero, "", "", ErrSharedSensitiveInput
	}
	clear := in.Mode == "clear"
	text := ""
	if slices.Contains([]string{"key", "proxy", "balanceToken"}, in.Field) && !clear {
		if !sharedPolicyJSON(in.Value, &text) || !sensitiveText(text, 4096) || strings.TrimSpace(text) == "" {
			return zero, "", "", ErrSharedSensitiveInput
		}
	}
	switch in.Field {
	case "key":
		if !clear && (strings.IndexFunc(text, unicode.IsSpace) >= 0 || len(SplitKeys(text)) != 1) || clear && !keyOptional(p) {
			return zero, "", "", ErrSharedSensitiveInput
		}
		if p.Key != text {
			p.KeyName = ""
			p.KeyProtocol = ""
			p.KeyWeight = 0
		}
		p.Key = text
	case "proxy":
		if settings.CheckProxy(text) != nil {
			return zero, "", "", ErrSharedSensitiveInput
		}
		p.Proxy = text
	case "balanceToken":
		p.BalanceToken = text
	case "headers":
		m := map[string]string{}
		if !clear && (!sharedPolicyJSON(in.Value, &m) || !sensitiveHeaders(m)) {
			return zero, "", "", ErrSharedSensitiveInput
		}
		p.Headers = m
	case "extraBody":
		m := map[string]json.RawMessage{}
		if !clear && (!sharedPolicyJSON(in.Value, &m) || m == nil || len(m) > 128 || ExtraBodyOK(ExtraBody(m)) != "") {
			return zero, "", "", ErrSharedSensitiveInput
		}
		p.ExtraBody = ExtraBody(m)
	case "accessKey":
		var pair struct {
			ID     string `json:"id"`
			Secret string `json:"secret"`
		}
		if !clear && (!sharedPolicyJSON(in.Value, &pair) || strings.TrimSpace(pair.ID) == "" || strings.TrimSpace(pair.Secret) == "" || !sensitiveText(pair.ID, 4096) || !sensitiveText(pair.Secret, 4096)) {
			return zero, "", "", ErrSharedSensitiveInput
		}
		p.AccessKeyID, p.SecretAccessKey = pair.ID, pair.Secret
	}
	if reflect.DeepEqual(f.Providers[i], p) {
		return meta, in.Field, in.Mode, nil
	}
	_, now, err := sharedPolicyFile()
	if err != nil || !bytes.Equal(before, now) {
		return zero, "", "", ErrSharedSensitiveChanged
	}
	// Use the native catalog store, changing only this field. No normalization,
	// backup adoption, CLI reseating, model fetch or network validation is implicit.
	f.Providers[i] = p
	if err := store(f); err != nil {
		return zero, "", "", ErrSharedSensitiveUnavailable
	}
	return sharedSensitiveOf(p, account), in.Field, in.Mode, nil
}

package gui

import (
	"encoding/json"
	"net/url"
	"slices"
	"strings"
)

var nativeSharedSensitiveFields = []string{"key", "headers", "extraBody", "proxy", "accountProxies", "vertex", "accessKeyID", "secretAccessKey", "balanceToken", "clearBalanceToken", "clearAccessKey"}

func nativeSharedSafeProviderURL(s string) bool {
	if s == "" {
		return true
	}
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.User == nil && u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" && !strings.ContainsAny(s, "?#\\\r\n\t ")
}

func nativeSharedProviderProjection(p providerJSON) providerJSON {
	p.SharedProtected = append([]string(nil), nativeSharedSensitiveFields...)
	p.Headers = nil
	p.ExtraBody = nil
	p.Proxy = ""
	p.AccountProxies = nil
	p.Models = slices.Clone(p.Models)
	for i := range p.Models {
		p.Models[i].HeadersSet = len(p.Models[i].Headers) > 0
		p.Models[i].Headers = nil
	}
	p.KeyList = slices.Clone(p.KeyList)
	if p.Vertex != nil {
		copy := *p.Vertex
		copy.Credentials = ""
		copy.Impersonate = ""
		p.Vertex = &copy
	}
	p.Key.Masked = ""
	if p.AccessKey != nil {
		copy := *p.AccessKey
		copy.ID = ""
		p.AccessKey = &copy
	}
	for i := range p.KeyList {
		p.KeyList[i].Masked = ""
		p.KeyList[i].Rest = nil
	}
	for name, field := range map[string]*string{"chat": &p.Chat, "responses": &p.Responses, "anthropic": &p.Anthropic, "gemini": &p.Gemini, "decide": &p.Decide,
		"balanceURL": &p.BalanceURL, "balanceFound": &p.BalanceFound, "modelsURL": &p.ModelsURL, "catalog": &p.Catalog, "website": &p.Website, "keysUrl": &p.KeysURL, "iconFrom": &p.IconFrom} {
		if !nativeSharedSafeProviderURL(*field) {
			p.SharedProtected = append(p.SharedProtected, name)
			*field = ""
		}
	}
	return p
}

func nativeSharedEmptyProtected(field string, raw json.RawMessage) bool {
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return false
	}
	if value == nil {
		return true
	}
	switch v := value.(type) {
	case string:
		return v == ""
	case map[string]any:
		return len(v) == 0
	case bool:
		return (field == "clearAccessKey" || field == "clearBalanceToken") && !v
	}
	return false
}

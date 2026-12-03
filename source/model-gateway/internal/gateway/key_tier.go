package gateway

import (
	"bytes"
	"net/http"
	"strings"

	"github.com/yetone/magpie/internal/access"
	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/settings"
)

// keyTiered applies the service tier stored on the gateway key. "" keeps
// the tier asked by the client; the default tier removes it, and ultrafast
// falls back to priority for bare models that no account advertises as
// supporting ultrafast. Providers still decide whether they accept a tier.
func keyTiered(r *http.Request, body []byte, model string) []byte {
	set := access.Caller(r.Context()).ServiceTier
	if set == "" {
		return body
	}
	if set == "ultrafast" && !strings.Contains(model, "/") && !provider.UltraModels()[model] {
		set = "priority"
	}
	if set == settings.CodexTierStandard {
		set = ""
	}
	return withServiceTier(body, set)
}

// withServiceTier changes only the top-level service_tier member and keeps
// every other byte of a JSON object as it was.
func withServiceTier(body []byte, tier string) []byte {
	cur, found, ok := topMember(body, tierField)
	if !ok || !found && tier == "" {
		return body
	}
	want := []byte(`"` + tier + `"`)
	if found && bytes.Equal(bytes.TrimSpace(cur), want) {
		return body
	}
	b := withoutTopMember(body, tierField)
	if tier == "" {
		return b
	}
	i := bytes.IndexByte(b, '{')
	if i < 0 {
		return body
	}
	sep := ","
	if j := skipJSONSpace(b, i+1); j < len(b) && b[j] == '}' {
		sep = ""
	}
	return insertAt(b, i+1, `"`+tierField+`":`+string(want)+sep)
}

package redact

import (
	"strings"
	"testing"
)

// Addresses of articles about SK hynix were masked as sk- keys
// (innerpeacebuild on X, the reporter's search results). A key beside
// them still is, and so are keys in lower case: DeepSeek's and
// OpenRouter's.
func TestSlugIsNoKey(t *testing.T) {
	o := Options{Secrets: true}
	for _, s := range []string{
		"https://www.cnbc.com/2026/10/28/REDACTED.html",
		"https://finance.yahoo.com/markets/stocks/articles/REDACTED.html",
		"https://www.techpowerup.com/354203/REDACTED",
		"https://au.investing.com/news/stock-market-news/REDACTED",
	} {
		if out, n := Mask(s, o); n != 0 || out != s {
			t.Errorf("%q masked: %q", s, out)
		}
	}
	for _, key := range []string{
		"REDACTED",
		"sk-" + strings.Repeat("0123456789abcdef", 2),
		"sk-or-v1-" + strings.Repeat("0123456789abcdef", 4), // built, as a literal one stops GitHub's push
		"REDACTED",
		"sk-" + "1f0e3dad-9990-4b5c-8a1b-2c3d4e5f6a7b", // a UUID in lower case: no capital, no run of 16
	} {
		in := "url REDACTED key " + key
		out, n := Mask(in, o)
		if n != 1 || strings.Contains(unmarked(out), key) || !strings.Contains(out, "REDACTED") {
			t.Errorf("%q: %d masked: %q", key, n, out)
		}
	}
}

package gui

import (
	"net/http"
	"strings"
)

// Shared web has its own CPA-style application. It does not replace or restyle
// the original assets used by local desktop windows.
func nativeSharedAssets(next http.Handler) http.Handler {
	files := http.FileServer(http.FS(staticFS()))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.URL.Path == "/" || r.URL.Path == "/index.html") && r.Method == http.MethodGet {
			http.Redirect(w, r, "/native-admin/", http.StatusSeeOther)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/native-admin/") {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			files.ServeHTTP(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

package gui

import (
	"os"
	"regexp"

	"golang.org/x/crypto/bcrypt"
)

var legacyPasswordHash = regexp.MustCompile(`^\$2[aby]\$(0[4-9]|1[0-4])\$[./A-Za-z0-9]{53}$`)

// nativeSharedLegacyPassword verifies the CPA password hash already kept by
// the server. It is only a form-login credential: sessions and API requests
// continue to use the existing web key, never the password or its hash.
func nativeSharedLegacyPassword() func(string) bool {
	hash := os.Getenv("MAGIHUB_LEGACY_PASSWORD_HASH")
	if !nativeSharedEnabled() || !legacyPasswordHash.MatchString(hash) {
		return func(string) bool { return false }
	}
	// Bound the expensive bcrypt work. Requests never queue unbounded goroutines.
	slots := make(chan struct{}, 2)
	return func(password string) bool {
		if len(password) == 0 || len(password) > 72 {
			return false
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			return false
		}
		return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
	}
}

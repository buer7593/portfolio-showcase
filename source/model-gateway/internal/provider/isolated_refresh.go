package provider

import "os"

// AccountRefreshDisabled protects copied credentials during a local candidate
// switch. Manual configuration edits still use the candidate's own data.
func AccountRefreshDisabled() bool {
	return os.Getenv("MAGPIE_NO_ACCOUNT_REFRESH") == "1"
}

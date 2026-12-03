package gateway

import "os"

// A server caller key is not an upstream ChatGPT credential. Shared mode uses
// native managed routing and catalogs; local Codex passthrough stays unchanged.
func sharedCodexMode() bool { return os.Getenv("MAGPIE_SHARED_MANAGEMENT") == "1" }

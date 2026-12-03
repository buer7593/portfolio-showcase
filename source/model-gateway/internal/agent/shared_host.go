package agent

import "os"

// The shared server owns providers, not the host's connected CLI files.
// Ordinary desktop/local mode retains native migration and synchronization.
func nativeSharedHostIsolated() bool {
	return os.Getenv("MAGPIE_SHARED_MANAGEMENT") == "1"
}

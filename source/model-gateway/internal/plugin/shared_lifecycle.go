package plugin

import (
	"errors"
	"os"
	"path/filepath"
)

// Bind an operation to one exact stored source, without package-name fallback.
func SharedCheckLifecycle(spec string, adding bool) error {
	listMu.Lock()
	defer listMu.Unlock()
	var list List
	if _, err := os.Lstat(listPath()); !os.IsNotExist(err) {
		var loadErr error
		list, _, loadErr = sharedList()
		if loadErr != nil {
			return loadErr
		}
	}
	found := false
	for _, entry := range list.Plugins {
		if entry.Spec == spec {
			found = true
			if adding {
				return errors.New("plugin already exists; use its update action")
			}
			continue
		}
		if Name(entry.Spec) == Name(spec) || filepath.Clean(Target(entry.Spec)) == filepath.Clean(Target(spec)) {
			return errors.New("plugin source conflicts with an existing package")
		}
	}
	if !adding && !found {
		return errors.New("exact plugin source is no longer available")
	}
	if info, err := os.Lstat(Target(spec)); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return errors.New("linked plugin target requires local review")
	}
	return nil
}

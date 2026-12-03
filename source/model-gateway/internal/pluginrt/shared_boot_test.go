package pluginrt

import (
	"os"
	"testing"
)

func TestSharedBootDoesNotPersistImplicitPluginPreset(t *testing.T) {
	home(t)
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	for _, fresh := range []bool{true, false} {
		if wrote, err := Settle(fresh); err != nil || wrote {
			t.Error("shared startup persisted an implicit plugin preset")
		}
	}
	if _, err := os.Stat(Path()); !os.IsNotExist(err) {
		t.Error("shared startup created plugins.yml")
	}
}

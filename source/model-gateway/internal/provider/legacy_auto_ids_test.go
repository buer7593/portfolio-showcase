package provider

import "testing"

func TestLegacyAutoModelIDResolvesToAutomaticGroup(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("USERPROFILE", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", "")
	for _, id := range []string{"deepseek", "deepseek-alt"} {
		if err := Save(Provider{ID: id, Name: id, Key: "k", Chat: "http://127.0.0.1:1/v1", Models: []string{"deepseek-v4.1-flash"}}); err != nil {
			t.Fatal(err)
		}
	}
	if err := Save(Provider{ID: "unrelated", Name: "unrelated", Key: "k", Chat: "http://127.0.0.1:1/v1", Models: []string{"other"}}); err != nil {
		t.Fatal(err)
	}

	legacy := "auto/deepseek-v4.1-flash"
	if _, ok := GroupFor(legacy); !ok {
		t.Fatalf("GroupFor(%q) did not resolve", legacy)
	}
	if _, _, ok := Resolve(legacy); !ok {
		t.Fatalf("Resolve(%q) did not resolve", legacy)
	}
	var found bool
	for _, e := range Catalog() {
		if e.Group == AutoGroupID("deepseek-v4.1-flash") {
			got, ok := LegacyAutoModelID(e)
			if !ok || got != legacy {
				t.Fatalf("LegacyAutoModelID = %q %v", got, ok)
			}
			found = true
		}
	}
	if !found {
		t.Fatal("automatic group was not listed")
	}
}

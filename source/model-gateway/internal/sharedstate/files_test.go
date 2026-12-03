package sharedstate

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNamedFilesTrackNativeChangesWithoutCopyingData(t *testing.T) {
	root := t.TempDir()
	snapshot, err := JSONFiles(root, []string{"providers.json", "groups.json"})
	if err != nil {
		t.Fatal(err)
	}
	read := func() string {
		t.Helper()
		digest, err := snapshot(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		return digest
	}
	missing := read()
	if err := os.WriteFile(filepath.Join(root, "providers.json"), []byte(`{"key":"synthetic-secret"}`), 0600); err != nil {
		t.Fatal(err)
	}
	created := read()
	if missing == created || strings.Contains(created, "synthetic") {
		t.Fatal("digest did not isolate data")
	}
	if err := os.WriteFile(filepath.Join(root, "unrelated.json"), []byte(`not even JSON`), 0600); err != nil {
		t.Fatal(err)
	}
	if read() != created {
		t.Fatal("unrelated local file entered shared state")
	}
	if err := os.Remove(filepath.Join(root, "providers.json")); err != nil {
		t.Fatal(err)
	}
	if read() != missing {
		t.Fatal("absence was not observed")
	}
}

func TestMalformedOrNonFileConfigurationFailsClosed(t *testing.T) {
	root := t.TempDir()
	snapshot, _ := JSONFiles(root, []string{"providers.json"})
	path := filepath.Join(root, "providers.json")
	for _, data := range []string{"", `{"private":"unterminated`, "null\n{}"} {
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := snapshot(context.Background()); err == nil || strings.Contains(err.Error(), "private") {
			t.Fatal("invalid data accepted or leaked")
		}
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := snapshot(context.Background()); err == nil {
		t.Fatal("directory accepted as empty config")
	}
}

func TestFileSnapshotScopeIsExplicitAndCancellationIsHonored(t *testing.T) {
	root := t.TempDir()
	for _, names := range [][]string{nil, {"../outside.json"}, {"a\\b"}, {"a:a"}, {"a.json", "A.json"}} {
		if _, err := JSONFiles(root, names); err == nil {
			t.Fatal("invalid scope accepted")
		}
	}
	if _, err := JSONFiles("relative", []string{"a.json"}); err == nil {
		t.Fatal("relative root accepted")
	}
	snapshot, _ := JSONFiles(root, []string{"providers.json"})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := snapshot(ctx); err == nil {
		t.Fatal("cancelled snapshot kept reading")
	}
}

func TestFileSnapshotRejectsSymlink(t *testing.T) {
	root := t.TempDir()
	out := filepath.Join(t.TempDir(), "outside.json")
	if err := os.WriteFile(out, []byte(`{}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(out, filepath.Join(root, "providers.json")); err != nil {
		t.Skip("symlinks unavailable")
	}
	snapshot, _ := JSONFiles(root, []string{"providers.json"})
	if _, err := snapshot(context.Background()); err == nil {
		t.Fatal("followed configuration symlink")
	}
}

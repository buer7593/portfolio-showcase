package plugin

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/yetone/magpie/internal/settings"
)

func TestSharedGitHubStageIsolatedAndIdempotent(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	formal := filepath.Join(settings.Dir(), "plugins.json")
	if err := os.MkdirAll(filepath.Dir(formal), 0o700); err != nil {
		t.Fatal(err)
	}
	before := []byte(`{"plugins":[{"spec":"@fixture/kept@1","off":true}]}`)
	if err := os.WriteFile(formal, before, 0o600); err != nil {
		t.Fatal(err)
	}
	old := sharedGitHubFetch
	defer func() { sharedGitHubFetch = old }()
	calls := 0
	sharedGitHubFetch = func(ctx context.Context, spec, dir string) (sharedGitHubMeta, error) {
		calls++
		if spec != "github:fixture/plugin#main" {
			t.Fatalf("unexpected spec %q", spec)
		}
		repo := filepath.Join(dir, "repo")
		if err := os.MkdirAll(repo, 0o700); err != nil {
			return sharedGitHubMeta{}, err
		}
		if err := os.WriteFile(filepath.Join(repo, "package.json"), []byte(`{"name":"@fixture/plugin","version":"1.0.0"}`), 0o600); err != nil {
			return sharedGitHubMeta{}, err
		}
		if err := os.WriteFile(filepath.Join(repo, "index.mjs"), []byte("export default {}\n"), 0o600); err != nil {
			return sharedGitHubMeta{}, err
		}
		return sharedGitHubMeta{Commit: "0123456789012345678901234567890123456789"}, nil
	}
	stage, err := SharedStageGitHub(context.Background(), "stage-operation-0001", "github:fixture/plugin#main")
	if err != nil {
		t.Fatal(err)
	}
	if stage.State != "pending_review" || stage.Package != "@fixture/plugin" || stage.Files != 2 {
		t.Fatalf("bad stage: %+v", stage)
	}
	if calls != 1 {
		t.Fatalf("fetch calls=%d", calls)
	}
	again, err := SharedStageGitHub(context.Background(), "stage-operation-0001", "github:fixture/plugin#main")
	if err != nil || again.Operation != stage.Operation || calls != 1 {
		t.Fatalf("idempotency failed: %+v %v calls=%d", again, err, calls)
	}
	if got, err := os.ReadFile(formal); err != nil || string(got) != string(before) {
		t.Fatalf("formal plugins.json changed: %v %q", err, got)
	}
	if _, err := os.Stat(filepath.Join(settings.Dir(), "plugins", "node_modules")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("formal plugin directory was touched: %v", err)
	}
	approved, err := SharedAcknowledgeGitHubStage(stage.Operation)
	if err != nil || approved.State != "approved_for_manual_install" {
		t.Fatalf("acknowledge: %+v %v", approved, err)
	}
	if got, err := SharedGitHubStageStatus(stage.Operation); err != nil || got.State != approved.State {
		t.Fatalf("status: %+v %v", got, err)
	}
}

func TestSharedGitHubStageRejectsLinksAndCredentialValues(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	old := sharedGitHubFetch
	defer func() { sharedGitHubFetch = old }()
	tests := []struct {
		name string
		body func(string) error
	}{
		{name: "credential", body: func(repo string) error {
			if err := os.WriteFile(filepath.Join(repo, "package.json"), []byte(`{"name":"fixture","apiKey":"REPLACE_WITH_YOUR_VALUE"}`), 0o600); err != nil {
				return err
			}
			return nil
		}},
		{name: "symlink", body: func(repo string) error {
			if err := os.WriteFile(filepath.Join(repo, "package.json"), []byte(`{"name":"fixture"}`), 0o600); err != nil {
				return err
			}
			return os.Symlink(filepath.Join(repo, "package.json"), filepath.Join(repo, "linked.json"))
		}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			sharedGitHubFetch = func(ctx context.Context, spec, dir string) (sharedGitHubMeta, error) {
				repo := filepath.Join(dir, "repo")
				if err := os.MkdirAll(repo, 0o700); err != nil {
					return sharedGitHubMeta{}, err
				}
				if err := tc.body(repo); err != nil {
					return sharedGitHubMeta{}, err
				}
				return sharedGitHubMeta{}, nil
			}
			_, err := SharedStageGitHub(context.Background(), "stage-reject-0001", "github:fixture/reject")
			if err == nil {
				t.Fatal("unsafe fixture was staged")
			}
			if _, statusErr := SharedGitHubStageStatus("stage-reject-0001"); !errors.Is(statusErr, os.ErrNotExist) {
				t.Fatalf("rejected fixture left a journal record: %v", statusErr)
			}
		})
	}
}

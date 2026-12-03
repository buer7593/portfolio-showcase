package plugin

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/yetone/magpie/internal/proc"
	"github.com/yetone/magpie/internal/settings"
	"github.com/yetone/magpie/internal/steady"
)

var sharedGitHubSpec = regexp.MustCompile(`^github:[A-Za-z0-9][A-Za-z0-9_-]*/[A-Za-z0-9][A-Za-z0-9._-]*(?:#[A-Za-z0-9][A-Za-z0-9._/-]*)?$`)
var sharedStageOperation = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)
var sharedPackageName = regexp.MustCompile(`^(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$`)
var sharedCredentialValue = regexp.MustCompile(`(?i)(?:"(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)"\s*:\s*"[^"]+"|\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,})`)
var sharedUserInfoURL = regexp.MustCompile(`https?://[^/\s"'<>@]+:[^/\s"'<>@]+@`)

var (
	sharedStageMu sync.Mutex
	// Tests replace this with a local fixture writer. Production uses git and
	// never writes the formal plugin directory from this path.
	sharedGitHubFetch = fetchSharedGitHub
)

type SharedGitHubStage struct {
	Operation string `json:"operation"`
	Spec      string `json:"spec"`
	State     string `json:"state"`
	Code      string `json:"code,omitempty"`
	Package   string `json:"package,omitempty"`
	Commit    string `json:"commit,omitempty"`
	Files     int    `json:"files"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

type sharedStageStore struct {
	Stages []SharedGitHubStage `json:"stages"`
}

func SharedGitHubSpec(spec string) bool {
	return len(spec) <= 512 && strings.TrimSpace(spec) == spec && sharedGitHubSpec.MatchString(spec)
}

func sharedStagePath() string { return filepath.Join(settings.Dir(), "plugin-staging.json") }

func sharedStageRoot() string { return filepath.Join(settings.Dir(), "plugin-staging") }

func readSharedStagesLocked() (sharedStageStore, error) {
	store := sharedStageStore{Stages: []SharedGitHubStage{}}
	raw, err := os.ReadFile(sharedStagePath())
	if os.IsNotExist(err) {
		return store, nil
	}
	if err != nil || len(raw) > 2<<20 {
		return store, errors.New("plugin staging journal unavailable")
	}
	if err := json.Unmarshal(raw, &store); err != nil || len(store.Stages) > 256 {
		return sharedStageStore{}, errors.New("plugin staging journal unavailable")
	}
	seen := map[string]bool{}
	for _, stage := range store.Stages {
		if !sharedStageOperation.MatchString(stage.Operation) || !SharedGitHubSpec(stage.Spec) || seen[stage.Operation] {
			return sharedStageStore{}, errors.New("plugin staging journal unavailable")
		}
		seen[stage.Operation] = true
	}
	return store, nil
}

func saveSharedStagesLocked(store sharedStageStore) error {
	if len(store.Stages) > 256 {
		return errors.New("plugin staging journal is full")
	}
	if err := os.MkdirAll(settings.Dir(), 0o700); err != nil {
		return errors.New("plugin staging journal unavailable")
	}
	raw, err := json.MarshalIndent(store, "", "  ")
	if err != nil {
		return errors.New("plugin staging journal unavailable")
	}
	if err := steady.WriteFile(sharedStagePath(), append(raw, '\n'), 0o600); err != nil {
		return errors.New("plugin staging journal unavailable")
	}
	return nil
}

func SharedGitHubStages() ([]SharedGitHubStage, error) {
	sharedStageMu.Lock()
	defer sharedStageMu.Unlock()
	store, err := readSharedStagesLocked()
	if err != nil {
		return nil, err
	}
	return append([]SharedGitHubStage{}, store.Stages...), nil
}

func SharedGitHubStageStatus(operation string) (SharedGitHubStage, error) {
	sharedStageMu.Lock()
	defer sharedStageMu.Unlock()
	if !sharedStageOperation.MatchString(operation) {
		return SharedGitHubStage{}, errors.New("invalid plugin staging operation")
	}
	store, err := readSharedStagesLocked()
	if err != nil {
		return SharedGitHubStage{}, err
	}
	for _, stage := range store.Stages {
		if stage.Operation == operation {
			return stage, nil
		}
	}
	return SharedGitHubStage{}, os.ErrNotExist
}

func SharedStageGitHub(ctx context.Context, operation, spec string) (SharedGitHubStage, error) {
	if !sharedStageOperation.MatchString(operation) || !SharedGitHubSpec(spec) {
		return SharedGitHubStage{}, errors.New("invalid plugin staging request")
	}
	sharedStageMu.Lock()
	defer sharedStageMu.Unlock()
	store, err := readSharedStagesLocked()
	if err != nil {
		return SharedGitHubStage{}, err
	}
	for _, stage := range store.Stages {
		if stage.Operation == operation {
			if stage.Spec != spec {
				return SharedGitHubStage{}, errors.New("plugin staging operation identity changed")
			}
			return stage, nil
		}
	}
	if err := os.MkdirAll(sharedStageRoot(), 0o700); err != nil {
		return SharedGitHubStage{}, errors.New("plugin staging unavailable")
	}
	root := filepath.Join(sharedStageRoot(), operation)
	if _, err := os.Lstat(root); err == nil {
		return SharedGitHubStage{}, errors.New("plugin staging operation already exists")
	} else if !os.IsNotExist(err) {
		return SharedGitHubStage{}, errors.New("plugin staging unavailable")
	}
	tmp, err := os.MkdirTemp(sharedStageRoot(), ".stage-*")
	if err != nil {
		return SharedGitHubStage{}, errors.New("plugin staging unavailable")
	}
	defer os.RemoveAll(tmp)
	meta, err := sharedGitHubFetch(ctx, spec, tmp)
	if err != nil {
		return SharedGitHubStage{}, errors.New("github source could not be staged")
	}
	files, packageName, commit, err := validateSharedGitHubStage(tmp, meta)
	if err != nil {
		return SharedGitHubStage{}, errors.New("github source failed isolated validation")
	}
	if err := os.Rename(tmp, root); err != nil {
		return SharedGitHubStage{}, errors.New("plugin staging unavailable")
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	stage := SharedGitHubStage{Operation: operation, Spec: spec, State: "pending_review", Package: packageName, Commit: commit, Files: files, CreatedAt: now, UpdatedAt: now}
	store.Stages = append(store.Stages, stage)
	if err := saveSharedStagesLocked(store); err != nil {
		_ = os.RemoveAll(root)
		return SharedGitHubStage{}, err
	}
	return stage, nil
}

func SharedAcknowledgeGitHubStage(operation string) (SharedGitHubStage, error) {
	sharedStageMu.Lock()
	defer sharedStageMu.Unlock()
	if !sharedStageOperation.MatchString(operation) {
		return SharedGitHubStage{}, errors.New("invalid plugin staging operation")
	}
	store, err := readSharedStagesLocked()
	if err != nil {
		return SharedGitHubStage{}, err
	}
	for i := range store.Stages {
		if store.Stages[i].Operation != operation {
			continue
		}
		if store.Stages[i].State != "pending_review" {
			return store.Stages[i], nil
		}
		store.Stages[i].State = "approved_for_manual_install"
		store.Stages[i].UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		if err := saveSharedStagesLocked(store); err != nil {
			return SharedGitHubStage{}, err
		}
		return store.Stages[i], nil
	}
	return SharedGitHubStage{}, os.ErrNotExist
}

type sharedGitHubMeta struct {
	Commit string
}

func fetchSharedGitHub(ctx context.Context, spec, dir string) (sharedGitHubMeta, error) {
	parts := strings.SplitN(strings.TrimPrefix(spec, "github:"), "#", 2)
	repo := parts[0]
	args := []string{"clone", "--depth", "1", "--no-tags", "--no-checkout"}
	if len(parts) == 2 {
		args = append(args, "--branch", parts[1])
	}
	args = append(args, "https://github.com/"+repo+".git", filepath.Join(dir, "repo"))
	if err := runSharedGit(ctx, args...); err != nil {
		return sharedGitHubMeta{}, err
	}
	if err := runSharedGit(ctx, "-C", filepath.Join(dir, "repo"), "checkout", "--force", "HEAD"); err != nil {
		return sharedGitHubMeta{}, err
	}
	out, err := sharedGitOutput(ctx, "-C", filepath.Join(dir, "repo"), "rev-parse", "HEAD")
	if err != nil {
		return sharedGitHubMeta{}, err
	}
	return sharedGitHubMeta{Commit: strings.TrimSpace(out)}, nil
}

func runSharedGit(ctx context.Context, args ...string) error {
	cmd := proc.CommandContext(ctx, "git", args...)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	return cmd.Run()
}

func sharedGitOutput(ctx context.Context, args ...string) (string, error) {
	cmd := proc.CommandContext(ctx, "git", args...)
	cmd.Stderr = io.Discard
	out, err := cmd.Output()
	return string(out), err
}

func validateSharedGitHubStage(root string, meta sharedGitHubMeta) (int, string, string, error) {
	repo := filepath.Join(root, "repo")
	info, err := os.Stat(repo)
	if err != nil || !info.IsDir() {
		return 0, "", "", errors.New("staged repository missing")
	}
	packagePath := filepath.Join(repo, "package.json")
	pkgInfo, err := os.Lstat(packagePath)
	if err != nil || !pkgInfo.Mode().IsRegular() || pkgInfo.Size() > 1<<20 {
		return 0, "", "", errors.New("package manifest missing")
	}
	pkgRaw, err := os.ReadFile(packagePath)
	if err != nil || sharedCredentialValue.Match(pkgRaw) || sharedUserInfoURL.Match(pkgRaw) {
		return 0, "", "", errors.New("package manifest contains credentials")
	}
	var pkg struct {
		Name string `json:"name"`
	}
	if json.Unmarshal(pkgRaw, &pkg) != nil || !sharedPackageName.MatchString(pkg.Name) {
		return 0, "", "", errors.New("invalid package manifest")
	}
	count, total := 0, int64(0)
	err = filepath.WalkDir(repo, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(repo, path)
		if err != nil || filepath.IsAbs(rel) || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return errors.New("path escapes stage")
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return errors.New("symlink is not allowed")
		}
		if entry.IsDir() {
			return nil
		}
		st, err := entry.Info()
		if err != nil || !st.Mode().IsRegular() || st.Size() > 4<<20 {
			return errors.New("invalid staged file")
		}
		count++
		total += st.Size()
		if count > 4096 || total > 32<<20 {
			return errors.New("staged source is too large")
		}
		if st.Size() == 0 {
			return nil
		}
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		data, readErr := io.ReadAll(io.LimitReader(f, 4<<20+1))
		closeErr := f.Close()
		if readErr != nil || closeErr != nil {
			return errors.New("staged file could not be read")
		}
		if len(data) > 4<<20 {
			return errors.New("staged file is too large to inspect")
		}
		if !strings.ContainsRune(string(data), '\x00') && (sharedCredentialValue.Match(data) || sharedUserInfoURL.Match(data)) {
			return errors.New("staged source contains credentials")
		}
		return nil
	})
	if err != nil {
		return 0, "", "", err
	}
	commit := strings.TrimSpace(meta.Commit)
	if commit != "" && len(commit) != 40 {
		return 0, "", "", errors.New("invalid source revision")
	}
	return count, pkg.Name, commit, nil
}

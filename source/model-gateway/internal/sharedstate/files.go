package sharedstate

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// JSONFiles observes only named native configuration files. Missing files are
// distinct from empty JSON. It neither repairs malformed data nor exports it.
func JSONFiles(root string, names []string) (Snapshot, error) {
	if !filepath.IsAbs(root) || len(names) == 0 {
		return nil, errors.New("explicit configuration root and files are required")
	}
	names = append([]string(nil), names...)
	sort.Strings(names)
	seen := map[string]bool{}
	for _, name := range names {
		key := strings.ToLower(name)
		if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\\:`) || seen[key] {
			return nil, errors.New("invalid or duplicate configuration file")
		}
		seen[key] = true
	}
	read := func(ctx context.Context) (string, error) {
		if info, err := os.Lstat(root); err == nil {
			if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
				return "", errors.New("invalid configuration root")
			}
		} else if !os.IsNotExist(err) {
			return "", errors.New("configuration root unavailable")
		}
		hash := sha256.New()
		var total int64
		for _, name := range names {
			if err := ctx.Err(); err != nil {
				return "", err
			}
			path := filepath.Join(root, name)
			before, err := os.Lstat(path)
			if os.IsNotExist(err) {
				fmt.Fprintf(hash, "%s\x00missing\x00", name)
				continue
			}
			if err != nil || !before.Mode().IsRegular() || before.Size() > 16<<20 {
				return "", errors.New("configuration file unavailable")
			}
			file, err := os.Open(path)
			if err != nil {
				return "", errors.New("configuration file unavailable")
			}
			opened, statErr := file.Stat()
			raw, readErr := io.ReadAll(io.LimitReader(file, (16<<20)+1))
			closeErr := file.Close()
			after, afterErr := os.Lstat(path)
			if statErr != nil || readErr != nil || closeErr != nil || afterErr != nil ||
				!os.SameFile(before, opened) || !os.SameFile(opened, after) ||
				before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) ||
				int64(len(raw)) != after.Size() || len(raw) > 16<<20 || !json.Valid(raw) {
				return "", errors.New("configuration file changed or invalid")
			}
			total += int64(len(raw))
			if total > 32<<20 {
				return "", errors.New("configuration size limit")
			}
			fmt.Fprintf(hash, "%s\x00%d\x00", name, len(raw))
			_, _ = hash.Write(raw)
		}
		return hex.EncodeToString(hash.Sum(nil)), nil
	}
	return func(ctx context.Context) (string, error) {
		first, err := read(ctx)
		if err != nil {
			return "", err
		}
		second, err := read(ctx)
		if err != nil || first != second {
			return "", errors.New("configuration snapshot unstable")
		}
		return first, nil
	}, nil
}

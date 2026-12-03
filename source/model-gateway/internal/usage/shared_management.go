package usage

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/yetone/magpie/internal/catalog"
	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/settings"
)

func sharedManagementUsage() bool { return os.Getenv("MAGPIE_SHARED_MANAGEMENT") == "1" }

// Keep the native index, pricing, filtering and aggregation. Only its inputs
// differ: no host sessions, account discovery, sync imports or computer ID writes.
func sharedManagementRequestState(now time.Time) requestState {
	cfg := settings.Load()
	wires, _ := json.Marshal(cfg.ModelWires)
	meta := "shared-management|" + usagePriceCacheKey(now) + "|" + string(wires)
	snapshot := readLogSnapshot()
	key := sha256.Sum256([]byte(fmt.Sprintf("%s|%d", meta, snapshot.version)))
	return requestState{cfg: cfg, snapshot: snapshot, meta: meta, key: fmt.Sprintf("%x", key),
		root: "shared-management|" + Path() + "|" + catalog.CachePath()}
}

// An export is one immutable native log snapshot, not separately fetched pages.
// Reuse the exact native block pricer/filter/order without host session readers.
func SharedManagementExport(ctx context.Context, p Period, f Filter, now time.Time) ([]Row, error) {
	if !sharedManagementUsage() {
		return nil, errors.New("shared usage export requires server mode")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return sharedManagementExportSnapshot(ctx, p, f, now, sharedManagementRequestState(now))
}

func sharedManagementExportSnapshot(ctx context.Context, p Period, f Filter, now time.Time, st requestState) ([]Row, error) {
	since := p.Since(now)
	if !since.IsZero() {
		since = since.Add(-24 * time.Hour)
	}
	pricer := newBlockPricer(provider.UsageRenames(), st.cfg.Wires(), Pricer())
	var blocks []*rowChunk
	for _, packed := range st.snapshot.blocks {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if !since.IsZero() && packed.Latest.Before(since) {
			continue
		}
		if block := pricer.block(packed); block != nil {
			blocks = append(blocks, block)
		}
	}
	page := buildRequestBlocks(p, f, 0, int(^uint(0)>>1), now, blocks, nil, nil, nil)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return page.Rows, nil
}

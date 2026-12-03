package sharedstate

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strconv"
)

type activityNotice struct {
	token     string
	available bool
}

// Activity invalidates read-only views, never the version used by an editor.
// Called under gate; a failed observation is explicit but cannot block config.
func (c *Controller) refreshActivity(ctx context.Context) {
	if c.cfg.ActivitySnapshot == nil {
		return
	}
	digest, err := c.cfg.ActivitySnapshot(ctx)
	available := err == nil && digest != ""
	if !available {
		digest = "unavailable"
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.activityRev != "" && digest == c.activityDigest && available == c.activityAvailable {
		return
	}
	c.activityDigest, c.activityAvailable = digest, available
	c.activitySerial++
	mac := hmac.New(sha256.New, c.salt[:])
	fmt.Fprintf(mac, "activity\x00%d\x00%t\x00%s", c.activitySerial, available, digest)
	c.activityRev = hex.EncodeToString(mac.Sum(nil))
	for peer := range c.activityPeers {
		notice := activityNotice{c.activityRev, available}
		select {
		case peer <- notice:
		default:
			select {
			case <-peer:
			default:
			}
			select {
			case peer <- notice:
			default:
			}
		}
	}
}

func activityFrame(a activityNotice) string {
	return "event: activity\ndata: {\"activity\":" + strconv.Quote(a.token) + ",\"available\":" + strconv.FormatBool(a.available) + "}\n\n"
}

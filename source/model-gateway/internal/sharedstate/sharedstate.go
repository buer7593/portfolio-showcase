// Package sharedstate coordinates native management requests without owning
// provider, account, key, or route data. Authentication must wrap its handler.
package sharedstate

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Access uint8

const (
	Blocked Access = iota
	Local
	Read
	Write
	// ActivityWrite requires the displayed configuration revision, but a
	// quota-only change must not invalidate another client's edit lease.
	ActivityWrite
)

// Snapshot returns a digest of authoritative native state, never a copy of it.
// Failure means unknown state and prevents managed reads and writes.
type Snapshot func(context.Context) (string, error)

type Config struct {
	Snapshot         Snapshot
	ActivitySnapshot Snapshot
	Classify         func(*http.Request) Access
	PollInterval     time.Duration
	Heartbeat        time.Duration
	MaxBodyBytes     int64
	MaxReplyBytes    int
	MaxSubscribers   int
}

type Controller struct {
	cfg               Config
	gate              sync.Mutex
	mu                sync.Mutex
	salt              [32]byte
	digest            string
	rev               string
	serial            uint64
	peers             map[chan string]struct{}
	done              chan struct{}
	once              sync.Once
	activityDigest    string
	activityRev       string
	activitySerial    uint64
	activityAvailable bool
	activityPeers     map[chan activityNotice]struct{}
}

func New(cfg Config) (*Controller, error) {
	if cfg.Snapshot == nil || cfg.Classify == nil {
		return nil, errors.New("snapshot and classifier are required")
	}
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = time.Second
	}
	if cfg.Heartbeat <= 0 {
		cfg.Heartbeat = 15 * time.Second
	}
	if cfg.MaxBodyBytes <= 0 {
		cfg.MaxBodyBytes = 4 << 20
	}
	if cfg.MaxReplyBytes <= 0 {
		cfg.MaxReplyBytes = 32 << 20
	}
	if cfg.MaxSubscribers <= 0 {
		cfg.MaxSubscribers = 64
	}
	c := &Controller{cfg: cfg, peers: make(map[chan string]struct{}), activityPeers: make(map[chan activityNotice]struct{}), done: make(chan struct{})}
	if _, err := rand.Read(c.salt[:]); err != nil {
		return nil, err
	}
	return c, nil
}

func (c *Controller) Close() { c.once.Do(func() { close(c.done) }) }

func (c *Controller) closed() bool {
	select {
	case <-c.done:
		return true
	default:
		return false
	}
}

// Run notices native background changes (such as a completed sign-in). The
// caller owns this goroutine and waits for its exit on shutdown.
func (c *Controller) Run(ctx context.Context) {
	tick := time.NewTicker(c.cfg.PollInterval)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.done:
			return
		case <-tick.C:
			_ = c.Refresh(ctx)
		}
	}
}

func (c *Controller) Refresh(ctx context.Context) error {
	c.gate.Lock()
	defer c.gate.Unlock()
	_, err := c.refresh(ctx, false)
	if err == nil {
		c.refreshActivity(ctx)
	}
	return err
}

// CommitExternal publishes a completed native background write, including an
// upgrade that kept the same configuration spec but changed installed code.
func (c *Controller) CommitExternal(ctx context.Context) error {
	c.gate.Lock()
	defer c.gate.Unlock()
	_, err := c.refresh(ctx, true)
	return err
}

// Revision is the last published clock; status metadata may remain readable
// even when an unrelated native file cannot currently be parsed.
func (c *Controller) Revision() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.rev
}

// refresh holds gate, but does disk work before taking the subscribers' lock.
func (c *Controller) refresh(ctx context.Context, force bool) (string, error) {
	if c.closed() {
		return "", errors.New("controller closed")
	}
	digest, err := c.cfg.Snapshot(ctx)
	if err != nil || digest == "" {
		return "", errors.New("native state unavailable")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if force || digest != c.digest || c.rev == "" {
		c.digest = digest
		c.serial++
		mac := hmac.New(sha256.New, c.salt[:])
		fmt.Fprintf(mac, "%d\x00%s", c.serial, digest)
		c.rev = hex.EncodeToString(mac.Sum(nil))
		for peer := range c.peers {
			// Coalesce invalidations, not business events: each peer re-reads
			// native state. A slow browser never blocks another writer.
			select {
			case peer <- c.rev:
			default:
				select {
				case <-peer:
				default:
				}
				select {
				case peer <- c.rev:
				default:
				}
			}
		}
	}
	return c.rev, nil
}

func etag(revision string) string { return `"` + revision + `"` }

func problem(w http.ResponseWriter, status int, code string, uncertain bool) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error":               map[string]any{"code": code, "message": code},
		"writeMayHaveApplied": uncertain,
	})
}

func (c *Controller) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c.closed() {
			problem(w, http.StatusServiceUnavailable, "controller_closed", false)
			return
		}
		if r.URL.Path == "/api/shared/state" || r.URL.Path == "/api/shared/events" {
			if r.Method != http.MethodGet {
				w.Header().Set("Allow", http.MethodGet)
				problem(w, http.StatusMethodNotAllowed, "method_not_allowed", false)
				return
			}
			if r.URL.Path == "/api/shared/events" {
				c.events(w, r)
			} else {
				c.state(w, r)
			}
			return
		}
		access := c.cfg.Classify(r)
		if access == Local {
			next.ServeHTTP(w, r)
			return
		}
		if access != Read && access != Write && access != ActivityWrite {
			problem(w, http.StatusForbidden, "operation_not_shared", false)
			return
		}
		c.managed(w, r, next, access)
	})
}

func (c *Controller) state(w http.ResponseWriter, r *http.Request) {
	c.gate.Lock()
	defer c.gate.Unlock()
	rev, err := c.refresh(r.Context(), false)
	if err != nil {
		problem(w, http.StatusServiceUnavailable, "state_unavailable", false)
		return
	}
	w.Header().Set("ETag", etag(rev))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]string{"revision": rev})
}

func (c *Controller) managed(w http.ResponseWriter, r *http.Request, next http.Handler, access Access) {
	c.gate.Lock()
	defer c.gate.Unlock()
	mutation := access == Write || access == ActivityWrite
	rev, err := c.refresh(r.Context(), false)
	if err != nil {
		problem(w, http.StatusServiceUnavailable, "state_unavailable", false)
		return
	}
	w.Header().Set("ETag", etag(rev))
	w.Header().Set("Cache-Control", "no-store")
	if mutation {
		if r.Header.Get("If-Match") == "" {
			problem(w, http.StatusPreconditionRequired, "revision_required", false)
			return
		}
		if r.Header.Get("If-Match") != etag(rev) {
			problem(w, http.StatusPreconditionFailed, "revision_conflict", false)
			return
		}
		// Read the complete bounded body before allowing a native mutation.
		body, readErr := io.ReadAll(http.MaxBytesReader(w, r.Body, c.cfg.MaxBodyBytes))
		if readErr != nil {
			problem(w, http.StatusRequestEntityTooLarge, "invalid_or_large_body", false)
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		r.ContentLength = int64(len(body))
	}
	reply := &bufferedReply{header: make(http.Header), limit: c.cfg.MaxReplyBytes}
	next.ServeHTTP(reply, r)
	// Re-read even after a native error: it may have partially changed state.
	after, err := c.refresh(r.Context(), access == Write)
	if err != nil {
		w.Header().Del("ETag")
		problem(w, http.StatusServiceUnavailable, "state_unavailable", mutation)
		return
	}
	w.Header().Set("ETag", etag(after))
	if access == ActivityWrite {
		c.refreshActivity(r.Context())
	}
	if reply.overflow {
		problem(w, http.StatusBadGateway, "native_response_too_large", mutation)
		return
	}
	if access == Read && rev != after {
		problem(w, http.StatusConflict, "state_changed_during_read", false)
		return
	}
	for key, values := range reply.header {
		if strings.EqualFold(key, "ETag") || strings.EqualFold(key, "Cache-Control") || strings.EqualFold(key, "Content-Length") {
			continue
		}
		w.Header()[key] = append([]string(nil), values...)
	}
	status := reply.status
	if status == 0 {
		status = http.StatusOK
	}
	w.WriteHeader(status)
	_, _ = w.Write(reply.body.Bytes())
}

type bufferedReply struct {
	header   http.Header
	body     bytes.Buffer
	status   int
	limit    int
	overflow bool
}

func (b *bufferedReply) Header() http.Header { return b.header }
func (b *bufferedReply) WriteHeader(status int) {
	if b.status == 0 {
		b.status = status
	}
}
func (b *bufferedReply) Write(raw []byte) (int, error) {
	if b.status == 0 {
		b.status = http.StatusOK
	}
	if len(raw) > b.limit-b.body.Len() {
		b.overflow = true
		return 0, errors.New("response limit")
	}
	return b.body.Write(raw)
}

func (c *Controller) events(w http.ResponseWriter, r *http.Request) {
	if _, ok := w.(http.Flusher); !ok {
		problem(w, http.StatusNotImplemented, "streaming_unavailable", false)
		return
	}
	c.gate.Lock()
	_, err := c.refresh(r.Context(), false)
	if err != nil {
		c.gate.Unlock()
		problem(w, http.StatusServiceUnavailable, "state_unavailable", false)
		return
	}
	c.refreshActivity(r.Context())
	c.mu.Lock()
	if len(c.peers) >= c.cfg.MaxSubscribers {
		c.mu.Unlock()
		c.gate.Unlock()
		problem(w, http.StatusServiceUnavailable, "subscriber_limit", false)
		return
	}
	peer := make(chan string, 1)
	c.peers[peer] = struct{}{}
	initial := []string{stateFrame(c.rev)}
	var activityPeer chan activityNotice
	if c.cfg.ActivitySnapshot != nil {
		activityPeer = make(chan activityNotice, 1)
		c.activityPeers[activityPeer] = struct{}{}
		initial = append(initial, activityFrame(activityNotice{c.activityRev, c.activityAvailable}))
	}
	c.mu.Unlock()
	c.gate.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.peers, peer)
		delete(c.activityPeers, activityPeer)
		c.mu.Unlock()
	}()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	ticker := time.NewTicker(c.cfg.Heartbeat)
	defer ticker.Stop()
	for {
		var frame string
		if len(initial) > 0 {
			frame, initial = initial[0], initial[1:]
		} else {
			select {
			case <-r.Context().Done():
				return
			case <-c.done:
				return
			case revision := <-peer:
				frame = stateFrame(revision)
			case activity := <-activityPeer:
				frame = activityFrame(activity)
			case <-ticker.C:
				frame = ": keepalive\n\n"
			}
		}
		_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if _, err := io.WriteString(w, frame); err != nil {
			return
		}
		if err := rc.Flush(); err != nil {
			return
		}
	}
}

func stateFrame(revision string) string {
	return "id: " + revision + "\nevent: state\ndata: {\"revision\":" + strconv.Quote(revision) + "}\n\n"
}

package sharedstate

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fixture struct {
	c       *Controller
	handler http.Handler
	value   atomic.Int64
	writes  atomic.Int64
	broken  atomic.Bool
}

func setup(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{}
	c, err := New(Config{
		Snapshot: func(context.Context) (string, error) {
			if f.broken.Load() {
				return "", errors.New("synthetic private value must not leak")
			}
			return fmt.Sprint(f.value.Load()), nil
		},
		Classify: func(r *http.Request) Access {
			if r.URL.Path == "/api/providers" && r.Method == http.MethodGet {
				return Read
			}
			if r.URL.Path == "/api/provider/save" && r.Method == http.MethodPost {
				return Write
			}
			if r.URL.Path == "/local-only" {
				return Local
			}
			return Blocked
		},
		Heartbeat: time.Hour, MaxBodyBytes: 16, MaxReplyBytes: 100,
	})
	if err != nil {
		t.Fatal(err)
	}
	f.c = c
	f.handler = c.Wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			f.writes.Add(1)
			f.value.Add(1)
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"value":%d}`, f.value.Load())
	}))
	t.Cleanup(c.Close)
	return f
}

func call(h http.Handler, method, path, match, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if match != "" {
		r.Header.Set("If-Match", match)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestStaleWriteCannotOverwriteNewerNativeState(t *testing.T) {
	f := setup(t)
	read := call(f.handler, "GET", "/api/providers", "", "")
	rev := read.Header().Get("ETag")
	if read.Code != 200 || rev == "" {
		t.Fatalf("initial read: %d %q", read.Code, rev)
	}
	first := call(f.handler, "POST", "/api/provider/save", rev, "{}")
	second := call(f.handler, "POST", "/api/provider/save", rev, "{}")
	if first.Code != 200 || second.Code != 412 || f.writes.Load() != 1 || f.value.Load() != 1 {
		t.Fatalf("first=%d stale=%d writes=%d value=%d", first.Code, second.Code, f.writes.Load(), f.value.Load())
	}
	if first.Header().Get("ETag") == rev || second.Header().Get("ETag") != first.Header().Get("ETag") {
		t.Fatal("revision did not describe committed state")
	}
}

func TestMissingWildcardAndWeakPreconditionsNeverReachNative(t *testing.T) {
	f := setup(t)
	for _, match := range []string{"", "*", `W/"unknown"`, `"a", "b"`} {
		w := call(f.handler, "POST", "/api/provider/save", match, "{}")
		want := 412
		if match == "" {
			want = 428
		}
		if w.Code != want {
			t.Fatalf("precondition %q: %d", match, w.Code)
		}
	}
	if f.writes.Load() != 0 {
		t.Fatal("native handler saw rejected writes")
	}
}

func TestConcurrentEditorsOnlyOneCommits(t *testing.T) {
	f := setup(t)
	rev := call(f.handler, "GET", "/api/providers", "", "").Header().Get("ETag")
	start := make(chan struct{})
	results := make(chan int, 2)
	var workers sync.WaitGroup
	for range 2 {
		workers.Add(1)
		go func() {
			defer workers.Done()
			<-start
			results <- call(f.handler, "POST", "/api/provider/save", rev, "{}").Code
		}()
	}
	close(start)
	workers.Wait()
	close(results)
	counts := map[int]int{}
	for status := range results {
		counts[status]++
	}
	if counts[200] != 1 || counts[412] != 1 || f.writes.Load() != 1 {
		t.Fatalf("outcomes=%v writes=%d", counts, f.writes.Load())
	}
}

func TestNativeBackgroundChangeInvalidatesEditAndABA(t *testing.T) {
	f := setup(t)
	before := call(f.handler, "GET", "/api/providers", "", "").Header().Get("ETag")
	f.value.Store(1)
	if err := f.c.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	f.value.Store(0)
	after := call(f.handler, "GET", "/api/providers", "", "").Header().Get("ETag")
	if before == after {
		t.Fatal("returning to old content reused an old revision")
	}
	if w := call(f.handler, "POST", "/api/provider/save", before, "{}"); w.Code != 412 {
		t.Fatal("stale editor committed after external changes")
	}
}

func TestUnreadableStateFailsClosedAndDoesNotLeak(t *testing.T) {
	f := setup(t)
	f.broken.Store(true)
	for _, path := range []string{"/api/shared/state", "/api/shared/events", "/api/providers"} {
		w := call(f.handler, "GET", path, "", "")
		if w.Code != 503 || strings.Contains(w.Body.String(), "private") {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
	}
	if w := call(f.handler, "POST", "/api/provider/save", `"old"`, "{}"); w.Code != 503 || f.writes.Load() != 0 {
		t.Fatal("unknown state allowed mutation")
	}
}

func TestBodyLimitIsCheckedBeforeAnyNativeWrite(t *testing.T) {
	f := setup(t)
	rev := call(f.handler, "GET", "/api/providers", "", "").Header().Get("ETag")
	w := call(f.handler, "POST", "/api/provider/save", rev, strings.Repeat("x", 17))
	if w.Code != 413 || f.writes.Load() != 0 {
		t.Fatalf("oversize body: %d writes=%d", w.Code, f.writes.Load())
	}
}

func TestUnsharedRoutesDoNotWriteOrRelay(t *testing.T) {
	f := setup(t)
	for _, path := range []string{"/api/agents/connect", "/api/backup/restore", "/api/shared/events/extra", "/v1/responses"} {
		w := call(f.handler, "POST", path, `"anything"`, "{}")
		if w.Code != 403 {
			t.Fatalf("unexpected operation allowed: %s %d", path, w.Code)
		}
	}
	if f.writes.Load() != 0 {
		t.Fatal("blocked path reached native handler")
	}
}

func nextEvent(t *testing.T, reader *bufio.Reader) string {
	t.Helper()
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(line, "data: ") {
			var event struct{ Revision string }
			if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &event); err != nil {
				t.Fatal(err)
			}
			return event.Revision
		}
	}
}

func TestSSETwoClientsAndReconnectReadLatestState(t *testing.T) {
	f := setup(t)
	server := httptest.NewServer(f.handler)
	t.Cleanup(server.Close)
	t.Cleanup(f.c.Close)
	client := &http.Client{Timeout: 5 * time.Second}
	open := func(last string) (*http.Response, *bufio.Reader) {
		r, _ := http.NewRequest("GET", server.URL+"/api/shared/events", nil)
		r.Header.Set("Last-Event-ID", last)
		resp, err := client.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { resp.Body.Close() })
		if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "text/event-stream" {
			t.Fatalf("stream: %d", resp.StatusCode)
		}
		return resp, bufio.NewReader(resp.Body)
	}
	_, a := open("")
	bResponse, b := open("")
	old := nextEvent(t, a)
	if nextEvent(t, b) != old {
		t.Fatal("clients started with different state")
	}
	w := call(f.handler, "POST", "/api/provider/save", etag(old), "{}")
	if w.Code != 200 {
		t.Fatal(w.Code)
	}
	one, two := nextEvent(t, a), nextEvent(t, b)
	if one == old || one != two {
		t.Fatal("clients did not receive same committed revision")
	}
	bResponse.Body.Close()
	f.value.Add(1)
	if err := f.c.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	_, reconnected := open(old)
	if latest := nextEvent(t, reconnected); latest == one || latest != nextEvent(t, a) {
		t.Fatal("reconnect lost current state")
	}
}

func TestMutationWithUnknownCommitStateIsNeverReportedAsSuccess(t *testing.T) {
	f := setup(t)
	h := f.c.Wrap(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.value.Add(1)
		f.broken.Store(true)
		io.WriteString(w, `{"saved":true}`)
	}))
	rev := call(f.handler, "GET", "/api/providers", "", "").Header().Get("ETag")
	w := call(h, "POST", "/api/provider/save", rev, "{}")
	if w.Code != 503 || !strings.Contains(w.Body.String(), `"writeMayHaveApplied":true`) || w.Header().Get("ETag") != "" {
		t.Fatalf("uncertain commit: %d %s", w.Code, w.Body.String())
	}
}

func TestControllerShutdownReleasesStreamsAndRejectsRequests(t *testing.T) {
	f := setup(t)
	f.c.Close()
	w := call(f.handler, "GET", "/api/shared/state", "", "")
	if w.Code != 503 {
		t.Fatal("closed controller accepted request")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	f.c.Run(ctx)
}

package sharedstate

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestActivityInvalidationNeverExpiresConfigurationEdit(t *testing.T) {
	f := setup(t)
	var activity atomic.Int64
	f.c.cfg.ActivitySnapshot = func(context.Context) (string, error) { return fmt.Sprint(activity.Load()), nil }
	server := httptest.NewServer(f.handler)
	t.Cleanup(server.Close)
	t.Cleanup(f.c.Close)
	client := &http.Client{Timeout: 5 * time.Second}
	response, err := client.Get(server.URL + "/api/shared/events")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	reader := bufio.NewReader(response.Body)
	config := nextEvent(t, reader)
	next := func() string {
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				t.Fatal(err)
			}
			if strings.HasPrefix(line, "data: ") {
				return line
			}
		}
	}
	initial := next()
	if !strings.Contains(initial, `"activity":`) || !strings.Contains(initial, `"available":true`) {
		t.Fatal("missing initial activity notification")
	}
	activity.Add(1)
	if err := f.c.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	changed := next()
	if initial == changed || strings.Contains(changed, `"revision"`) {
		t.Fatal("activity must have a separate opaque token")
	}
	if w := call(f.handler, "POST", "/api/provider/save", etag(config), "{}"); w.Code != 200 {
		t.Fatalf("background usage expired an unrelated edit: %d", w.Code)
	}
}

func TestActivityFailureIsExplicitAndDoesNotBlockConfiguration(t *testing.T) {
	f := setup(t)
	f.c.cfg.ActivitySnapshot = func(context.Context) (string, error) { return "", errors.New("private failure") }
	if err := f.c.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if f.c.activityAvailable {
		t.Fatal("unknown activity was reported as available")
	}
	if strings.Contains(f.c.activityRev, "private") || f.c.activityRev == "" {
		t.Fatal("unsafe activity token")
	}
	if w := call(f.handler, "GET", "/api/providers", "", ""); w.Code != 200 {
		t.Fatal("activity failure blocked configuration")
	}
}

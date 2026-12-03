package agent

import (
	"context"
	"testing"
	"time"
)

func TestSharedBootDoesNotDetectHostAgents(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	files := sharedHostFiles(t)
	if len(Detected()) != 0 {
		t.Error("shared process exposed host agent detection")
	}
	requireSharedHostFiles(t, files)
}

func TestSharedBootDoesNotRunCodexDaemonWorker(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	sharedHostFiles(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { defer close(done); KeepCodexDaemonCurrent(ctx) }()
	select {
	case <-done:
	case <-time.After(300 * time.Millisecond):
		cancel()
		<-done
		t.Fatal("shared process started a host Codex daemon worker")
	}
}

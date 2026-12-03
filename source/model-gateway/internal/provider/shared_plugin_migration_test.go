package provider

import (
	"context"
	"testing"
	"time"
)

func TestSharedPluginMigrationLoopDoesNotStart(t *testing.T) {
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { KeepRetiringMoved(ctx); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
		cancel()
		<-done
		t.Fatal("shared mode started the native automatic plugin account migration loop")
	}
}

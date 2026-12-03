package gui

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"
)

var sharedPluginOperationID = regexp.MustCompile(`^[A-Za-z0-9_-]{16,128}$`)

type sharedPluginOperation struct {
	ID           string `json:"id"`
	Action       string `json:"action"`
	Spec         string `json:"spec"`
	State        string `json:"state"`
	Code         string `json:"code,omitempty"`
	Acknowledged bool   `json:"acknowledged,omitempty"`
	CreatedAt    string `json:"createdAt"`
	UpdatedAt    string `json:"updatedAt"`
}

type sharedPluginOperations struct {
	mu       sync.Mutex
	path     string
	jobs     []sharedPluginOperation
	active   string
	done     chan struct{}
	cancel   context.CancelFunc
	closed   bool
	commit   func(context.Context) error
	revision func() string
}

func newSharedPluginOperations(root string, commit func(context.Context) error, revision func() string) (*sharedPluginOperations, error) {
	o := &sharedPluginOperations{path: filepath.Join(root, "plugin-operations.json"), jobs: []sharedPluginOperation{}, commit: commit, revision: revision}
	info, err := os.Lstat(o.path)
	if os.IsNotExist(err) {
		return o, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
		return nil, errors.New("plugin operation journal unavailable")
	}
	raw, err := os.ReadFile(o.path)
	if err != nil || len(raw) > 1<<20 || sharedJSONNoDuplicate(raw) != nil {
		return nil, errors.New("plugin operation journal unavailable")
	}
	var stored struct {
		Version    int                     `json:"version"`
		Operations []sharedPluginOperation `json:"operations"`
	}
	if json.Unmarshal(raw, &stored) != nil || stored.Version != 1 || len(stored.Operations) > 256 {
		return nil, errors.New("plugin operation journal unavailable")
	}
	seen := map[string]bool{}
	for _, job := range stored.Operations {
		_, createdErr := time.Parse(time.RFC3339Nano, job.CreatedAt)
		_, updatedErr := time.Parse(time.RFC3339Nano, job.UpdatedAt)
		codeOK := job.Code == "" || job.Code == "server_restarted" || job.Code == "admission_not_confirmed" || job.Code == "journal_unavailable" || job.Code == "native_operation_needs_readback"
		if !sharedPluginOperationID.MatchString(job.ID) || seen[job.ID] || !sharedPluginLifecycleSpec(job.Action, job.Spec) ||
			createdErr != nil || updatedErr != nil || !codeOK || (job.State != "queued" && job.State != "running" && job.State != "succeeded" && job.State != "uncertain") {
			return nil, errors.New("plugin operation journal unavailable")
		}
		seen[job.ID] = true
		if job.State == "queued" || job.State == "running" {
			job.State, job.Code = "uncertain", "server_restarted"
		}
		o.jobs = append(o.jobs, job)
	}
	// Recovery is a projection only. A subsequent explicit admission persists
	// it; startup never executes or rewrites a previously queued operation.
	return o, nil
}

func (o *sharedPluginOperations) saveLocked() error {
	if info, err := os.Lstat(o.path); err == nil && !info.Mode().IsRegular() {
		return errors.New("plugin operation journal unavailable")
	}
	raw, err := json.Marshal(struct {
		Version    int                     `json:"version"`
		Operations []sharedPluginOperation `json:"operations"`
	}{1, o.jobs})
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(o.path), ".plugin-operations-*.tmp")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(name, o.path)
}

func (o *sharedPluginOperations) list() []sharedPluginOperation {
	o.mu.Lock()
	defer o.mu.Unlock()
	return append([]sharedPluginOperation{}, o.jobs...)
}

func (o *sharedPluginOperations) busy() bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.active != ""
}

// admit is called under the shared configuration gate. A persisted ID is
// bound to its original input and cannot cause a second native execution.
func (o *sharedPluginOperations) admit(in sharedPluginLifecycleInput) (sharedPluginOperation, int) {
	o.mu.Lock()
	defer o.mu.Unlock()
	for _, job := range o.jobs {
		if job.ID == in.Operation {
			if job.Action != in.Action || job.Spec != in.Spec {
				return sharedPluginOperation{}, http.StatusConflict
			}
			return job, http.StatusOK
		}
	}
	if o.closed {
		return sharedPluginOperation{}, http.StatusServiceUnavailable
	}
	if o.active != "" {
		return sharedPluginOperation{}, http.StatusLocked
	}
	for _, job := range o.jobs {
		if job.State == "uncertain" && !job.Acknowledged {
			return sharedPluginOperation{}, http.StatusConflict
		}
	}
	if len(o.jobs) >= 256 {
		return sharedPluginOperation{}, http.StatusInsufficientStorage
	}
	if status := sharedPluginLifecyclePreflight(in.Action, in.Spec); status != 0 {
		return sharedPluginOperation{}, status
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	job := sharedPluginOperation{ID: in.Operation, Action: in.Action, Spec: in.Spec, State: "queued", CreatedAt: now, UpdatedAt: now}
	o.jobs = append(o.jobs, job)
	if o.saveLocked() != nil {
		o.jobs = o.jobs[:len(o.jobs)-1]
		return sharedPluginOperation{}, http.StatusServiceUnavailable
	}
	o.active = job.ID
	return job, http.StatusAccepted
}

func (o *sharedPluginOperations) start(id string, admitted bool) {
	o.mu.Lock()
	if o.active != id || o.done != nil {
		o.mu.Unlock()
		return
	}
	var index int
	for i := range o.jobs {
		if o.jobs[i].ID == id {
			index = i
			break
		}
	}
	if !admitted || o.closed {
		o.jobs[index].State, o.jobs[index].Code = "uncertain", "admission_not_confirmed"
		_ = o.saveLocked()
		o.active = ""
		o.mu.Unlock()
		return
	}
	o.jobs[index].State = "running"
	if o.saveLocked() != nil {
		o.jobs[index].State, o.jobs[index].Code = "uncertain", "journal_unavailable"
		o.active = ""
		o.mu.Unlock()
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	o.cancel, o.done = cancel, make(chan struct{})
	job, done := o.jobs[index], o.done
	execute := sharedPluginAdd
	if job.Action == "remove" {
		execute = sharedPluginRemove
	}
	if job.Action == "upgrade" {
		execute = sharedPluginUpgrade
	}
	o.mu.Unlock()
	go func() {
		var nativeErr error
		func() {
			defer func() {
				if recover() != nil {
					nativeErr = errors.New("native plugin panic")
				}
			}()
			if sharedPluginLifecyclePreflight(job.Action, job.Spec) != 0 {
				nativeErr = errors.New("native plugin target changed")
				return
			}
			nativeErr = execute(ctx, job.Spec)
		}()
		if ctx.Err() != nil {
			nativeErr = ctx.Err()
		}
		cancel()
		o.mu.Lock()
		o.jobs[index].State, o.jobs[index].Code = "succeeded", ""
		if nativeErr != nil {
			o.jobs[index].State, o.jobs[index].Code = "uncertain", "native_operation_needs_readback"
		}
		o.jobs[index].UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		if o.saveLocked() != nil {
			o.jobs[index].State, o.jobs[index].Code = "uncertain", "journal_unavailable"
		}
		o.mu.Unlock()
		publish, stop := context.WithTimeout(context.Background(), 5*time.Second)
		publishErr := o.commit(publish)
		stop()
		o.mu.Lock()
		if publishErr != nil {
			o.jobs[index].State, o.jobs[index].Code = "uncertain", "native_operation_needs_readback"
			_ = o.saveLocked()
		}
		o.active, o.cancel, o.done = "", nil, nil
		o.mu.Unlock()
		close(done)
	}()
}

func (o *sharedPluginOperations) close() {
	o.mu.Lock()
	o.closed = true
	if o.cancel != nil {
		o.cancel()
	}
	done := o.done
	o.mu.Unlock()
	if done != nil {
		<-done
	}
}

func (o *sharedPluginOperations) acknowledge(id string) int {
	o.mu.Lock()
	defer o.mu.Unlock()
	for i, job := range o.jobs {
		if job.ID != id {
			continue
		}
		if job.State != "uncertain" {
			return http.StatusConflict
		}
		if job.Acknowledged {
			return http.StatusOK
		}
		o.jobs[i].Acknowledged = true
		o.jobs[i].UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		if o.saveLocked() != nil {
			o.jobs[i] = job
			return http.StatusServiceUnavailable
		}
		return http.StatusOK
	}
	return http.StatusNotFound
}

type sharedPluginAdmission struct{ id string }
type sharedPluginAdmissionKey struct{}
type sharedPluginStatusWriter struct {
	http.ResponseWriter
	status int
}

func (w *sharedPluginStatusWriter) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}
func (w *sharedPluginStatusWriter) Write(raw []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(raw)
}

// The worker starts only after the admitting controller has released its
// configuration gate. SSE handlers retain their original streaming writer.
func (o *sharedPluginOperations) afterAdmission(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/shared/plugins/lifecycle" || r.Method != http.MethodPost {
			next.ServeHTTP(w, r)
			return
		}
		ticket := &sharedPluginAdmission{}
		status := &sharedPluginStatusWriter{ResponseWriter: w}
		next.ServeHTTP(status, r.WithContext(context.WithValue(r.Context(), sharedPluginAdmissionKey{}, ticket)))
		if ticket.id != "" {
			o.start(ticket.id, status.status >= 200 && status.status < 300)
		}
	})
}

func (o *sharedPluginOperations) status(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("ETag", `"`+o.revision()+`"`)
	w.Header().Set("Cache-Control", "no-store")
	jobs := o.list()
	if id := r.URL.Query().Get("operation"); id != "" {
		if !sharedPluginOperationID.MatchString(id) {
			writeSharedPluginError(w, http.StatusBadRequest, "invalid plugin operation")
			return
		}
		for _, job := range jobs {
			if job.ID == id {
				writeJSON(w, map[string]any{"operation": job})
				return
			}
		}
		writeSharedPluginError(w, http.StatusNotFound, "plugin operation is unknown; do not replay")
		return
	}
	writeJSON(w, map[string]any{"operations": jobs})
}

var _ io.Writer = (*sharedPluginStatusWriter)(nil)

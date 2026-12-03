package provider

import (
	"context"
	"errors"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	ErrSharedSignInInput       = errors.New("shared sign-in input rejected")
	ErrSharedSignInBusy        = errors.New("a sign-in for this provider is already active")
	ErrSharedSignInUnavailable = errors.New("shared sign-in is unavailable")
	ErrSharedSignInMissing     = errors.New("shared sign-in not found")
	sharedSignInOperation      = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,80}$`)
)

// Only transient operation identity lives here. Accounts and tokens remain in
// the native login store, and each outcome comes from the native signInFlow.
type sharedSignInOperationState struct {
	mu                          sync.Mutex
	operation, account          string
	flow                        *signInFlow
	ended                       chan struct{}
	callback                    chan struct{}
	worker                      chan struct{}
	finishing, callbackRejected bool
}

var sharedSignInOps = struct {
	sync.Mutex
	rows map[string]*sharedSignInOperationState
}{rows: map[string]*sharedSignInOperationState{}}

type SharedSignInState struct {
	Operation        string
	Account          string
	Native           SignInState
	Finishing        bool
	CallbackRejected bool
}

func SharedSignInAvailable() bool {
	return sharedSignInAgentAvailable("codex")
}

// Only native saved logins can be renewed. AccountIDs can also include the
// server's CLI login, which must not become a shared renewal target.
func SharedSignInAccounts() ([]string, error) {
	ids := []string{}
	if !SharedSignInAvailable() {
		return ids, nil
	}
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedSignInLogins()
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, l := range ls {
		id := loginID(l)
		if l.Agent == "codex" && l.User != "" && id != "" && !seen["codex/"+id] {
			ids = append(ids, "codex/"+id)
			seen["codex/"+id] = true
		} else if l.Agent == "copilot" && sharedCopilotRenewable(l) && !seen["copilot/"+id] {
			ids = append(ids, "copilot/"+id)
			seen["copilot/"+id] = true
		}
	}
	sort.Strings(ids)
	return ids, nil
}

func sharedSignInPending(state string) bool { return state == "waiting" || state == "installing" }

func sharedSignInActive(agent string) bool {
	signIns.Lock()
	defer signIns.Unlock()
	for _, row := range signIns.m {
		st := row.status()
		if row.shared && st.Agent == agent && sharedSignInPending(st.State) {
			return true
		}
	}
	return false
}

// StartSharedSignIn uses the audited Codex callback or Copilot device flow.
// It never installs a CLI, takes a callback port, opens a browser, picks a proxy,
// replaces another pending sign-in, or signs a local CLI into the new account.
func StartSharedSignIn(operation, agent, account string) (SharedSignInState, error) {
	if !sharedSignInOperation.MatchString(operation) || (agent != "codex" && agent != "copilot") {
		return SharedSignInState{}, ErrSharedSignInInput
	}
	sharedSignInOps.Lock()
	defer sharedSignInOps.Unlock()
	if old := sharedSignInOps.rows[operation]; old != nil {
		if old.account != account || old.flow.status().Agent != agent {
			return SharedSignInState{}, ErrSharedSignInInput
		}
		return old.state(), nil
	}
	// Never forget an accepted operation and then accidentally replay it. A
	// full process-local ledger fails closed; a restart also changes HTTP ETags.
	if len(sharedSignInOps.rows) >= 128 || !sharedSignInAgentAvailable(agent) {
		return SharedSignInState{}, ErrSharedSignInUnavailable
	}
	user := ""
	if agent == "copilot" {
		loginsMu.Lock()
		_, err := sharedAccountLogins()
		loginsMu.Unlock()
		if err != nil {
			return SharedSignInState{}, ErrSharedSignInUnavailable
		}
	}
	if account != "" {
		loginsMu.Lock()
		ls, err := sharedSignInLogins()
		loginsMu.Unlock()
		if err != nil {
			return SharedSignInState{}, ErrSharedSignInUnavailable
		}
		for _, l := range ls {
			if l.Agent == agent && agent+"/"+loginID(l) == account {
				if agent == "copilot" && !sharedCopilotRenewable(l) {
					return SharedSignInState{}, ErrSharedSignInInput
				}
				user = l.User
				break
			}
		}
		if user == "" {
			return SharedSignInState{}, ErrSharedSignInInput
		}
	}
	signIns.Lock()
	defer signIns.Unlock()
	for _, old := range signIns.m {
		st := old.status()
		if st.Agent == agent && sharedSignInPending(st.State) {
			return SharedSignInState{}, ErrSharedSignInBusy
		}
	}
	s := &signInFlow{shared: true, sharedAccount: account, verifier: randomToken(48), state: randomToken(24), done: make(chan struct{})}
	if err := s.pickProxy(agent, SignInOptions{User: user}); err != nil {
		return SharedSignInState{}, ErrSharedSignInUnavailable
	}
	s.st = SignInState{ID: randomToken(9), Agent: agent, State: "waiting", Proxy: s.proxy}
	s.sharedContext, s.stop = context.WithCancel(context.Background())
	if agent != "copilot" {
		if err := s.begin(); err != nil {
			s.stop()
			return SharedSignInState{}, ErrSharedSignInUnavailable
		}
	}
	row := &sharedSignInOperationState{operation: operation, account: account, flow: s, ended: make(chan struct{})}
	sharedSignInOps.rows[operation] = row
	signIns.m[s.st.ID] = s
	timeout := signInTimeout
	go func() {
		defer close(row.ended)
		timer := time.NewTimer(timeout)
		defer timer.Stop()
		select {
		case <-s.done:
		case <-timer.C:
			s.finish(SignInState{State: "failed", Error: "shared sign-in timed out"})
		}
	}()
	if agent == "copilot" {
		row.worker = make(chan struct{})
		s.sharedDeviceDone = make(chan struct{})
		go func() {
			defer close(row.worker)
			if err := s.begin(); err != nil {
				s.finish(SignInState{State: "failed", Error: "shared Copilot sign-in failed"})
				return
			}
			<-s.sharedDeviceDone
		}()
	}
	return row.state(), nil
}

func (s *sharedSignInOperationState) state() SharedSignInState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return SharedSignInState{Operation: s.operation, Account: s.account, Native: s.flow.status(), Finishing: s.finishing, CallbackRejected: s.callbackRejected}
}

func SharedSignIns() []SharedSignInState {
	sharedSignInOps.Lock()
	defer sharedSignInOps.Unlock()
	rows := make([]SharedSignInState, 0, len(sharedSignInOps.rows))
	for _, row := range sharedSignInOps.rows {
		rows = append(rows, row.state())
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].Operation < rows[j].Operation })
	return rows
}

func sharedSignInFind(operation string) (*sharedSignInOperationState, error) {
	sharedSignInOps.Lock()
	defer sharedSignInOps.Unlock()
	row := sharedSignInOps.rows[operation]
	if row == nil {
		return nil, ErrSharedSignInMissing
	}
	return row, nil
}

func SharedSignInStatus(operation string) (SharedSignInState, error) {
	row, err := sharedSignInFind(operation)
	if err != nil {
		return SharedSignInState{}, err
	}
	return row.state(), nil
}

func CancelSharedSignIn(operation string) (SharedSignInState, error) {
	row, err := sharedSignInFind(operation)
	if err != nil {
		return SharedSignInState{}, err
	}
	row.flow.finish(SignInState{State: "canceled"})
	return row.state(), nil
}

func SubmitSharedSignInCallback(operation, raw string) (SharedSignInState, error) {
	row, err := sharedSignInFind(operation)
	if err != nil {
		return SharedSignInState{}, err
	}
	if row.flow.status().Agent != "codex" {
		return row.state(), ErrSharedSignInInput
	}
	if len(raw) == 0 || len(raw) > 16<<10 {
		return row.state(), ErrSharedSignInInput
	}
	row.mu.Lock()
	if row.finishing || row.flow.status().State != "waiting" {
		row.mu.Unlock()
		return row.state(), ErrSharedSignInBusy
	}
	row.finishing, row.callbackRejected = true, false
	row.callback = make(chan struct{})
	row.mu.Unlock()
	// Do not hold the shared HTTP configuration gate while exchanging a code:
	// another administrator must still be able to cancel this exact flow.
	go func() {
		err := row.flow.pastedCallback(raw)
		row.mu.Lock()
		row.finishing, row.callbackRejected = false, err != nil
		close(row.callback)
		row.mu.Unlock()
	}()
	return row.state(), nil
}

func CloseSharedSignIns() {
	sharedSignInOps.Lock()
	rows := make([]*sharedSignInOperationState, 0, len(sharedSignInOps.rows))
	for _, row := range sharedSignInOps.rows {
		rows = append(rows, row)
	}
	sharedSignInOps.Unlock()
	for _, row := range rows {
		row.flow.finish(SignInState{State: "canceled"})
		<-row.ended
		if row.worker != nil {
			<-row.worker
		}
		row.mu.Lock()
		callback := row.callback
		row.mu.Unlock()
		if callback != nil {
			<-callback
		}
	}
}

// A corrupt native file must not become an empty account list for a renewal.
// Call under loginsMu; reads and writes otherwise use the native implementation.
func sharedSignInLogins() ([]savedLogin, error) {
	raw, err := os.ReadFile(loginsPath())
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil || !validLogins(raw) {
		return nil, ErrSharedSignInUnavailable
	}
	return readLogins(), nil
}

func (s *signInFlow) addLogin(l savedLogin) (bool, error) {
	if !s.shared {
		return addLogin(l)
	}
	if l.Agent != "codex" && l.Agent != "copilot" {
		return false, ErrSharedSignInInput
	}
	stored := false
	defer func() {
		if stored {
			StaleAllowance(l.Agent, l.User)
		}
	}()
	loginsMu.Lock()
	defer loginsMu.Unlock()
	ls, err := sharedSignInLogins()
	if l.Agent == "copilot" {
		ls, err = sharedAccountLogins()
	}
	if err != nil {
		return false, err
	}
	index := -1
	for i, old := range ls {
		if sameLogin(old, l) {
			index = i
			break
		}
	}
	if s.sharedAccount == "" {
		// Adding is not renewing: an unexpected existing account is untouched.
		if index >= 0 {
			return false, ErrSharedSignInInput
		}
		if l.Agent == "codex" {
			l.User = codexName(ls, l)
		}
		// A fresh authorization must not inherit a deleted same-name account's
		// caller scopes or checkpoints. Renewal keeps the existing native ID.
		l.ID = randomToken(24)
		l.On, l.Seen = true, time.Now().UTC().Truncate(time.Second)
		ls = append(ls, l)
	} else {
		if index < 0 || l.Agent+"/"+loginID(ls[index]) != s.sharedAccount || !strings.EqualFold(ls[index].User, s.user) || (l.Agent == "copilot" && !sharedCopilotRenewable(ls[index])) {
			return false, ErrSharedSignInInput
		}
		// Keep the stable ID, order, enabled state and all per-account choices.
		old := &ls[index]
		old.Auth, old.Plan, old.AccessSKU = l.Auth, l.Plan, l.AccessSKU
		old.Lapsed, old.Refused = "", ""
		old.Seen, old.Renewed = time.Now().UTC().Truncate(time.Second), time.Time{}
	}
	if err := writeLogins(ls); err != nil {
		return false, err
	}
	stored = true
	loginsSeenAt.Store(0)
	forgetAccountCaches()
	return false, nil
}

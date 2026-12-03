package gateway

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/tidwall/gjson"
	"github.com/yetone/magpie/internal/provider"
	"github.com/yetone/magpie/internal/usage"
)

// Compact uses the native plan, signer, proxy and queue, but never a fallback
// vendor or a caller's CLI credential. It is one non-streaming upstream attempt.
func (s *Server) sharedCodexCompact(w http.ResponseWriter, r *http.Request, body []byte) {
	model := modelOf(body)
	if !json.Valid(body) || model == "" || strings.Contains(model, "/") || r.URL.RawQuery != "" || streamOf(body) {
		writeError(w, provider.Responses, 400, "Shared compact requires a bare Codex model and a non-streaming JSON request without query parameters")
		return
	}
	id := "codex/" + model
	p, _, ok := provider.Resolve(id)
	if !ok || p.Account == nil || p.Account.Agent != "codex" {
		writeError(w, provider.Responses, 403, "No enabled saved Codex account can compact this model")
		return
	}
	if msg, off := modelOff(p, model, id); off {
		writeError(w, provider.Responses, 403, msg)
		return
	}
	who, _ := keyHolds(r)
	if !modelAllowed(who, p, model) {
		writeError(w, provider.Responses, 403, keyModelError(who, id))
		return
	}
	cp, sealed, err := sharedCheckpointOf(body)
	if err != nil {
		writeError(w, provider.Responses, 400, err.Error())
		return
	}
	p.Fallback = nil
	cs, pl := s.plan(p, model, provider.Responses)
	if sealed {
		var left bool
		cs, pl, left = sharedCheckpointReaders(cs, pl, cp)
		if !left {
			writeError(w, provider.Responses, 400, checkpointError(id, cp))
			return
		}
	}
	var held bool
	cs, pl, held = allowedCandidates(who, cs, pl, nil)
	if held {
		writeError(w, provider.Responses, 403, keyAccountsError(who, id))
		return
	}
	if pin := strings.TrimSpace(r.Header.Get(AccountHeader)); pin != "" {
		var code int
		var msg string
		cs, pl, code, msg = pinTo(pin, cs, pl)
		if code != 0 {
			writeError(w, provider.Responses, code, msg)
			return
		}
	}
	if len(cs) == 0 {
		code := http.StatusForbidden
		if len(pl.capped) > 0 || len(pl.held) > 0 {
			code = http.StatusTooManyRequests
		}
		writeError(w, provider.Responses, code, "No permitted saved account is available for compact; account model and usage limits remain in force")
		return
	}
	cs, pl, affinity, stuck := affine(id, p.Affinity, p.Routing == provider.Rotate, spreadsSessions(p.Affinity, p.Routing), routingOf(p.Routing) == provider.Ordered, r.Header, provider.Responses, body, body, cs, pl)
	defer opened(stuck)
	if !sealed && p.Affinity == provider.AffinityStrict && affinity.Why == "gone" {
		writeError(w, provider.Responses, 409, "The conversation's strict account is unavailable for compact; no other account is tried in its place")
		return
	}
	c := cs[0]
	// Unlike generation, compaction must not probe a resting writer or strip
	// unreadable history and retry another account.
	if resting(c) {
		writeError(w, provider.Responses, 429, "The selected compact account is resting; no other account is tried in its place")
		return
	}
	ctx := r.Context()
	release, queued, err := s.lanes.take(ctx, c.who(), c.p.LaneLimit(), c.p.QueueLimit, time.Duration(c.p.QueueWait)*time.Second, nil)
	if err != nil {
		writeError(w, provider.Responses, 429, laneMessage(c, err, queued.Milliseconds()))
		return
	}
	defer release()
	if c.p.RPMLimit() > 0 {
		waited, err := s.rpms.wait(ctx, c.who(), c.p.RPMLimit(), rpmWait(c.p))
		if err != nil {
			writeError(w, provider.Responses, 429, laneMessage(c, err, (queued+waited).Milliseconds()))
			return
		}
		ctx = s.paidFor(ctx, c.p, c.who())
	}
	if ctx.Err() != nil {
		return
	}
	s.codexUpstreamOn(w, r.WithContext(ctx), "/responses/compact", body, &c.p)
}

// A stable ID is added to the existing native checkpoint file, not a second
// account store. Unattributed/legacy Codex seals cannot safely be assigned.
func sharedCheckpointOf(body []byte) (checkpointWriter, bool, error) {
	encs := sealedCompactions(body)
	var first checkpointWriter
	checkpoints.Lock()
	defer checkpoints.Unlock()
	for i, enc := range encs {
		cp, ok := checkpointFor(enc)
		if !ok || cp.Provider == "codex" && cp.AccountID == "" {
			return first, false, errors.New("Native compaction has no verified saved-account owner; restore its original checkpoint metadata or start a new conversation")
		}
		if i == 0 {
			first = cp
			continue
		}
		if cp.Provider != first.Provider || cp.AccountID != first.AccountID || cp.AccountID == "" && cp.Who != first.Who {
			return first, false, errors.New("Native compactions in this request belong to different accounts; they cannot be combined")
		}
	}
	return first, len(encs) > 0, nil
}

func sharedCheckpointReaders(cs []candidate, pl planned, cp checkpointWriter) ([]candidate, planned, bool) {
	if !sharedCodexMode() || cp.AccountID == "" {
		return checkpointReaders(cs, pl, cp)
	}
	return keepCandidates(cs, pl, func(c candidate) bool {
		return c.p.ID == cp.Provider && c.p.AccountID() == cp.AccountID
	})
}

func sharedCheckpointAccount(c candidate) string {
	if sharedCodexMode() {
		return c.p.AccountID()
	}
	return ""
}

// Only Codex protocol headers survive the managed relay boundary. Sign adds
// the saved account's credentials after this, on a fresh header map.
func sharedCompactHeaders(dst, src http.Header) {
	clear(dst)
	for _, name := range []string{"Accept", "Content-Type", "User-Agent", "Openai-Beta", "Originator", "Version", "Session_id", "Conversation_id", "X-Codex-Turn-State", "X-Codex-Beta-Features", "X-Openai-Internal-Codex-Responses-Lite"} {
		for _, value := range src.Values(name) {
			dst.Add(name, value)
		}
	}
}

// Read a bounded complete JSON reply before returning success or remembering
// its seals. Neither HTTP failures nor a cut-short JSON body owns a checkpoint.
func (s *Server) sharedCompactReply(w http.ResponseWriter, r *http.Request, res *http.Response, body []byte, on *provider.Provider, start time.Time) {
	defer res.Body.Close()
	b, readErr := io.ReadAll(io.LimitReader(res.Body, compactionWatchMax+1))
	status, msg := res.StatusCode, ""
	var u Usage
	var seals []string
	if readErr != nil || len(b) > compactionWatchMax {
		status, msg = 502, "Native compact reply was incomplete or exceeded the response limit"
	} else if status >= 200 && status < 300 {
		if json.Valid(b) && gjson.GetBytes(b, "object").Str == "response.compaction" {
			for _, item := range gjson.GetBytes(b, "output").Array() {
				for _, kind := range compactionKinds {
					enc := item.Get("encrypted_content").Str
					if item.Get("type").Str == kind && enc != "" && !strings.HasPrefix(enc, magpieCompaction) {
						seals = append(seals, enc)
					}
				}
			}
		}
		if len(seals) == 0 {
			status, msg = 502, "Native compact reply did not contain a complete sealed compaction"
		} else {
			sniff := newSniffer(provider.Responses, "application/json")
			sniff.write(b)
			u = sniff.usage()
		}
	}
	if msg != "" {
		writeError(w, provider.Responses, status, msg)
	} else {
		if status >= 200 && status < 300 {
			c := candidate{p: *on, model: modelOf(body), rest: on.ID}
			for _, seal := range seals {
				wroteCheckpoint(seal, c)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		if retry := res.Header.Get("Retry-After"); retry != "" {
			w.Header().Set("Retry-After", retry)
		}
		w.WriteHeader(status)
		_, _ = w.Write(b)
		if status >= 400 {
			msg = provider.APIError(b, res.Status)
		}
	}
	call := Call{Time: start, From: provider.Responses, To: provider.Responses, Provider: on.ID, Model: modelOf(body), Agent: agentOf(r), Kind: "compaction", Status: status, Millis: time.Since(start).Milliseconds(), Error: msg, Usage: u}
	s.record(call)
	rec := usage.Record{Time: start, Provider: on.ID, ProviderAccount: on.Account.User, Host: on.Where(), Model: call.Model, Requested: call.Model, Agent: call.Agent, Kind: call.Kind, Endpoint: r.URL.Path, Status: status, Millis: call.Millis, Input: u.Input, Output: u.Output, CacheRead: u.CacheRead, CacheWrite: u.CacheWrite, Session: sessionOf(r.Header)}
	failedWith(&rec, status, msg, "")
	appendUsage(r, rec)
}

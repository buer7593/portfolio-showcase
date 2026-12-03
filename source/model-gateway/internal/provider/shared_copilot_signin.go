package provider

import (
	"encoding/json"
	"log"
	"net/url"
	"regexp"

	"github.com/yetone/magpie/internal/settings"
)

var sharedCopilotCode = regexp.MustCompile(`^[A-Z0-9]{4}-[A-Z0-9]{4}$`)

func sharedSignInAgentAvailable(agent string) bool {
	if settings.AccountDiscoveryOff() || Moved(agent) {
		return false
	}
	if agent == "codex" {
		return true
	}
	return agent == "copilot" && sharedCodexMode()
}

// Shared clients use this capability probe before exposing a provider-specific
// authorization action. It does not inspect or migrate a local login.
func SharedSignInAgentAvailable(agent string) bool { return sharedSignInAgentAvailable(agent) }

func sharedCopilotRenewable(l savedLogin) bool {
	a, ok := copilotSaved(l)
	return l.Agent == "copilot" && l.Hidden == "" && l.ID != "" && ok && a.Host == ""
}

// Device codes are revealed only by a detail projection added by the client
// integration. An upstream response cannot choose a different browser target.
func (s *signInFlow) setCopilotDevice(uri, code, host string) error {
	if uri == "" {
		uri = copilotDevicePage(host)
	}
	if s.shared {
		u, err := url.Parse(uri)
		if err != nil || host != "" || u.Scheme != "https" || u.Host != "github.com" || u.Path != "/login/device" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || !sharedCopilotCode.MatchString(code) {
			return ErrSharedSignInInput
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.finished {
		return errSignInOver
	}
	s.st.URL, s.st.Code = uri, code
	return nil
}

func (s *signInFlow) copilotLog(format string, args ...any) {
	if !s.shared {
		log.Printf(format, args...)
	}
}

func copilotLoginForFlow(s *signInFlow) (copilotApp, bool) {
	if s.shared {
		return copilotApp{}, false
	}
	return copilotLogin(copilotConfigDir())
}

func (s *signInFlow) keepCopilotLogin(user, plan, token, host string) error {
	if !s.shared {
		return addCopilotLogin(user, plan, token, host)
	}
	if host != "" || user == "" || token == "" {
		return ErrSharedSignInInput
	}
	auth, err := json.Marshal(map[string]string{"oauth_token": token})
	if err != nil {
		return err
	}
	_, err = s.addLogin(savedLogin{Agent: "copilot", User: user, Plan: plan, Auth: auth})
	return err
}

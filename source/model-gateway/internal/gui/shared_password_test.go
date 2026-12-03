package gui

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

func TestSharedLegacyPasswordLogin(t *testing.T) {
	const password = "synthetic-CPA-password-only"
	const key = "synthetic-management-session-key"
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("MAGPIE_SHARED_MANAGEMENT", "1")
	t.Setenv("MAGIHUB_LEGACY_PASSWORD_HASH", string(hash))
	h := nativeSharedBrowserHandler("8788", key, webCookieAge,
		http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusTeapot)
		}))
	post := func(value string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", webSignInPath, strings.NewReader(
			url.Values{"key": {value}, "back": {"/native-admin/"}}.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		r.Header.Set("Origin", "http://example.com")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		return rec
	}
	rec := post(password)
	if rec.Code != http.StatusSeeOther {
		t.Fatalf("preserved CPA password must sign in, got %d", rec.Code)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Value != key || !cookies[0].HttpOnly {
		t.Fatal("password must issue the existing management session, never a password cookie")
	}
	r := httptest.NewRequest("GET", "/native-admin/", nil)
	r.AddCookie(cookies[0])
	session := httptest.NewRecorder()
	h.ServeHTTP(session, r)
	if session.Code != http.StatusTeapot {
		t.Fatalf("password session cannot load management page: %d", session.Code)
	}
	for _, invalid := range []string{"", "wrong-password", string(hash), strings.Repeat("x", 73)} {
		if bad := post(invalid); bad.Code != http.StatusUnauthorized || len(bad.Result().Cookies()) != 0 {
			t.Fatalf("invalid password accepted: %d", bad.Code)
		}
	}
	if existing := post(key); existing.Code != http.StatusSeeOther {
		t.Fatal("existing management key stopped working")
	}
	for _, request := range []*http.Request{
		httptest.NewRequest("GET", "/native-admin/?k="+url.QueryEscape(password), nil),
		httptest.NewRequest("GET", "/api/shared/state", nil),
	} {
		request.AddCookie(&http.Cookie{Name: "magpie_web_8788", Value: password})
		denied := httptest.NewRecorder()
		h.ServeHTTP(denied, request)
		if denied.Code != http.StatusUnauthorized {
			t.Fatalf("password accepted outside form login: %d", denied.Code)
		}
	}
}

func TestSharedLegacyPasswordIsOptInAndFailsClosed(t *testing.T) {
	const password = "synthetic-CPA-password-only"
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ shared, hash string }{
		{"", string(hash)}, {"0", string(hash)}, {"1", ""}, {"1", "bad-hash"},
		{"1", "$2a$31$" + strings.Repeat(".", 53)},
	} {
		t.Setenv("MAGPIE_SHARED_MANAGEMENT", row.shared)
		t.Setenv("MAGIHUB_LEGACY_PASSWORD_HASH", row.hash)
		h := webGuard("c", "synthetic-management-session-key", 0, http.NotFoundHandler())
		r := httptest.NewRequest("POST", webSignInPath, strings.NewReader(
			url.Values{"key": {password}}.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		if rec.Code != http.StatusUnauthorized || len(rec.Result().Cookies()) != 0 {
			t.Fatal("non-shared, missing or malformed verifier granted access")
		}
	}
}

package backend

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	wrongStatusCodeMsg = "handler returned wrong status code: got %v want %v"
	expectedStatusMsg  = "expected status %d, got %d"
	apiTestPath        = "/api/test"
)

func TestValidatePathMiddleware(t *testing.T) {
	tests := []struct {
		name           string
		path           string
		expectedStatus int
		expectNext     bool
	}{
		{
			name:           "Valid request without query params",
			path:           apiIssues,
			expectedStatus: http.StatusOK,
			expectNext:     true,
		},
		{
			name:           "Invalid request with query params",
			path:           apiIssues + "?foo=bar",
			expectedStatus: http.StatusBadRequest,
			expectNext:     false,
		},
		{
			name:           "Invalid request with empty value param",
			path:           apiIssues + "?foo=",
			expectedStatus: http.StatusBadRequest,
			expectNext:     false,
		},
		{
			name:           "Invalid request with flag param",
			path:           apiIssues + "?debug",
			expectedStatus: http.StatusBadRequest,
			expectNext:     false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			nextCalled := false
			nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				nextCalled = true
				w.WriteHeader(http.StatusOK)
				w.Write([]byte("OK"))
			})

			middleware := ValidatePathMiddleware(nextHandler)

			req := httptest.NewRequest("GET", tt.path, nil)
			w := httptest.NewRecorder()

			middleware.ServeHTTP(w, req)

			if w.Code != tt.expectedStatus {
				t.Errorf(expectedStatusMsg, tt.expectedStatus, w.Code)
			}
			if nextCalled != tt.expectNext {
				t.Errorf("expected next handler to be called: %v, got %v", tt.expectNext, nextCalled)
			}
		})
	}
}

func TestLimitBodyMiddleware(t *testing.T) {
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	})

	middleware := LimitBodyMiddleware(nextHandler)

	t.Run("Under limit", func(t *testing.T) {
		body := make([]byte, 32*1024) // Exactly 32 KB
		req := httptest.NewRequest("POST", "/", bytes.NewReader(body))
		w := httptest.NewRecorder()
		middleware.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Errorf(expectedStatusMsg, http.StatusOK, w.Code)
		}
	})

	t.Run("Over limit", func(t *testing.T) {
		body := make([]byte, 32*1024+1) // 32 KB + 1 byte
		req := httptest.NewRequest("POST", "/", bytes.NewReader(body))
		w := httptest.NewRecorder()
		middleware.ServeHTTP(w, req)

		// The middleware itself doesn't return 413, it just wraps the body.
		// The error happens when the next handler tries to read it.
		if w.Code != http.StatusInternalServerError {
			t.Errorf(expectedStatusMsg, http.StatusInternalServerError, w.Code)
		}
		if !strings.Contains(w.Body.String(), "http: request body too large") {
			t.Errorf("expected error message to contain 'too large', got %q", w.Body.String())
		}
	})
}

func TestRequireJSONMiddleware(t *testing.T) {
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	middleware := RequireJSONMiddleware(nextHandler)

	tests := []struct {
		name           string
		method         string
		contentType    string
		expectedStatus int
	}{
		{"GET No Content-Type", "GET", "", http.StatusOK},
		{"POST No Content-Type", "POST", "", http.StatusUnsupportedMediaType},
		{"POST Plain Text", "POST", "text/plain", http.StatusUnsupportedMediaType},
		{"POST JSON", "POST", contentTypeJSON, http.StatusOK},
		{"POST JSON charset", "POST", contentTypeJSON + "; charset=utf-8", http.StatusOK},
		{"PUT No Content-Type", "PUT", "", http.StatusUnsupportedMediaType},
		{"PUT JSON", "PUT", contentTypeJSON, http.StatusOK},
		{"DELETE No Content-Type", "DELETE", "", http.StatusOK},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, "/", nil)
			if tt.contentType != "" {
				req.Header.Set(headerContentType, tt.contentType)
			}
			w := httptest.NewRecorder()
			middleware.ServeHTTP(w, req)
			if w.Code != tt.expectedStatus {
				t.Errorf(expectedStatusMsg, tt.expectedStatus, w.Code)
			}
		})
	}
}

func TestSecurityHeadersMiddleware(t *testing.T) {
	nextCalled := false
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		nextCalled = true
		w.WriteHeader(http.StatusOK)
	})

	middleware := SecurityHeadersMiddleware(nextHandler)
	req := httptest.NewRequest("GET", "/", nil)
	rr := httptest.NewRecorder()

	middleware.ServeHTTP(rr, req)

	expectedCSP := "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
	if got := rr.Header().Get("Content-Security-Policy"); got != expectedCSP {
		t.Errorf("CSP header mismatch:\ngot:  %q\nwant: %q", got, expectedCSP)
	}

	if !nextCalled {
		t.Error("Expected next handler to be called")
	}
}

func TestWithLogging(t *testing.T) {
	nextCalled := false
	// Create a simple handler that returns 200 OK
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		nextCalled = true
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("OK"))
	})

	// Wrap it with the logging middleware
	loggingHandler := WithLogging(nextHandler)

	// Create a request
	req := httptest.NewRequest("GET", "/test", nil)
	rr := httptest.NewRecorder()

	// Serve the request
	loggingHandler.ServeHTTP(rr, req)

	// Verify status code
	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCodeMsg, status, http.StatusOK)
	}

	// Verify body
	if body := rr.Body.String(); body != "OK" {
		t.Errorf("handler returned unexpected body: got %v want %v", body, "OK")
	}

	if !nextCalled {
		t.Error("Expected next handler to be called")
	}

	// We can't easily verify stdout capture here without more complex setup,
	// but we've verified the middleware passes through correctly.
}

// captureLogs swaps safeLogger for one that writes JSON warnings and errors to
// a buffer, and returns the buffer plus a restore func. Used to assert that
// code emits an expected warning.
func captureLogs(t *testing.T) (*bytes.Buffer, func()) {
	t.Helper()
	return captureLogsAt(t, slog.LevelWarn)
}

// captureLogsAt is captureLogs for every line at level and above.
func captureLogsAt(t *testing.T, level slog.Level) (*bytes.Buffer, func()) {
	t.Helper()
	buf := &bytes.Buffer{}
	orig := safeLogger
	safeLogger = slog.New(slog.NewJSONHandler(buf, &slog.HandlerOptions{Level: level}))
	return buf, func() { safeLogger = orig }
}

func TestTimeoutMiddleware_HandlerCompletesInTime(t *testing.T) {
	// Handler runs synchronously and completes well within the deadline.
	// Expectations: no WARN log, ctx.Err() is nil during handler execution,
	// status 200 is propagated.
	buf, restore := captureLogs(t)
	defer restore()

	var ctxErrDuringHandler error
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctxErrDuringHandler = r.Context().Err()
		w.WriteHeader(http.StatusOK)
	})
	h := TimeoutMiddleware(100 * time.Millisecond)(next)

	req := httptest.NewRequest("GET", "/api/x", nil)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(expectedStatusMsg, http.StatusOK, rr.Code)
	}
	if ctxErrDuringHandler != nil {
		t.Errorf("expected no ctx error during handler, got %v", ctxErrDuringHandler)
	}
	if strings.Contains(buf.String(), "Request exceeded application timeout") {
		t.Errorf("did not expect a timeout WARN, got: %s", buf.String())
	}
}

func TestTimeoutMiddleware_DeadlineFires(t *testing.T) {
	// Handler sleeps past the deadline, then checks its own ctx.
	// Expectations: ctx.Err() reports DeadlineExceeded by the time the handler
	// returns, and the middleware emits a WARN log line afterwards.
	buf, restore := captureLogs(t)
	defer restore()

	var ctxErrAfterSleep error
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Sleep longer than the configured timeout so the deadline fires.
		select {
		case <-r.Context().Done():
		case <-time.After(200 * time.Millisecond):
		}
		ctxErrAfterSleep = r.Context().Err()
		w.WriteHeader(http.StatusOK)
	})
	timeout := 20 * time.Millisecond
	h := TimeoutMiddleware(timeout)(next)

	req := httptest.NewRequest("POST", "/api/slow", nil)
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)

	if !errors.Is(ctxErrAfterSleep, context.DeadlineExceeded) {
		t.Errorf("expected context.DeadlineExceeded inside handler, got %v", ctxErrAfterSleep)
	}

	// The WARN log line must be emitted with the expected fields.
	out := buf.String()
	if !strings.Contains(out, "Request exceeded application timeout") {
		t.Fatalf("expected timeout WARN log, got: %s", out)
	}
	// Spot-check that structured fields are present in the JSON record.
	// slog's JSON handler renders time.Duration as nanoseconds (int), not "20ms".
	for _, want := range []string{`"method":"POST"`, `"path":"/api/slow"`, `"timeout":20000000`} {
		if !strings.Contains(out, want) {
			t.Errorf("WARN log missing field %s, got: %s", want, out)
		}
	}
}

func TestTimeoutMiddleware_PropagatesDeadlineToContext(t *testing.T) {
	// Verify that the context handed to the handler carries a deadline derived
	// from the configured timeout — this is the behaviour DB queries rely on.
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		deadline, ok := r.Context().Deadline()
		if !ok {
			t.Error("expected context to have a deadline set")
			return
		}
		remaining := time.Until(deadline)
		if remaining <= 0 || remaining > time.Second {
			t.Errorf("deadline outside expected window: remaining=%v", remaining)
		}
	})
	h := TimeoutMiddleware(500 * time.Millisecond)(next)
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil))
}

func TestParseLogLevel(t *testing.T) {
	tests := []struct {
		input    string
		expected slog.Level
		wantErr  bool
	}{
		{"debug", slog.LevelDebug, false},
		{"DEBUG", slog.LevelDebug, false},
		{"info", slog.LevelInfo, false},
		{"warn", slog.LevelWarn, false},
		{"error", slog.LevelError, false},
		{"invalid", slog.LevelInfo, true},
	}

	for _, tt := range tests {
		got, err := parseLogLevel(tt.input)
		if (err != nil) != tt.wantErr {
			t.Errorf("parseLogLevel(%q) error = %v, wantErr %v", tt.input, err, tt.wantErr)
			continue
		}
		if !tt.wantErr && got != tt.expected {
			t.Errorf("parseLogLevel(%q) = %v, want %v", tt.input, got, tt.expected)
		}
	}
}

// serverConfig is a snapshot of the settings resolveServerConfig resolves.
type serverConfig struct {
	logLevel       string
	secureCookie   bool
	apiRateLimit   bool
	remoteIPHeader string
	trustedProxies string
}

func currentServerConfig() serverConfig {
	return serverConfig{logLevel, secureCookie, apiRateLimitEnabled, remoteIPHeader, fmt.Sprint(trustedProxies)}
}

// keep restores *p to its current value after the test.
func keep[T any](t *testing.T, p *T) {
	old := *p
	t.Cleanup(func() { *p = old })
}

// resetServerConfig clears the package-level settings as if no flag was given
// and restores them, including the logger, after the test.
func resetServerConfig(t *testing.T) {
	t.Helper()
	keep(t, &logLevel)
	keep(t, &secureCookie)
	keep(t, &secureCookieStr)
	keep(t, &apiRateLimitEnabled)
	keep(t, &apiRateLimitStr)
	keep(t, &remoteIPHeader)
	keep(t, &trustedProxies)
	keep(t, &trustedProxiesStr)
	keep(t, &safeLogger)
	logLevel, secureCookieStr, apiRateLimitStr, remoteIPHeader, trustedProxiesStr = "", "", "", "", ""
	trustedProxies = defaultTrustedProxies
}

func TestResolveServerConfig(t *testing.T) {
	defaults := serverConfig{"info", true, true, "", fmt.Sprint(defaultTrustedProxies)}
	tests := []struct {
		name        string
		env         map[string]string
		flagProxies string // value of --trusted-proxies, empty = not given
		want        serverConfig
		wantErr     bool
	}{
		{name: "Defaults", want: defaults},
		{
			name: "Environment variables",
			env: map[string]string{
				"WF_LOG_LEVEL": "debug", "WF_SECURE_COOKIE": "false", "WF_API_RATE_LIMIT": "false",
				"WF_REMOTE_IP_HEADER": "X-Forwarded-For", "WF_TRUSTED_PROXIES": "10.42.0.0/16",
			},
			want: serverConfig{"debug", false, false, "X-Forwarded-For", "[10.42.0.0/16]"},
		},
		{
			name:        "Flag beats environment for trusted proxies",
			env:         map[string]string{"WF_TRUSTED_PROXIES": "10.42.0.0/16"},
			flagProxies: "10.0.0.1",
			want:        serverConfig{"info", true, true, "", "[10.0.0.1/32]"},
		},
		{
			name:    "Invalid trusted proxy",
			env:     map[string]string{"WF_TRUSTED_PROXIES": "10.42.0.0/16, proxy.local"},
			wantErr: true,
		},
		{
			name:    "Invalid log level",
			env:     map[string]string{"WF_LOG_LEVEL": "verbose"},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resetServerConfig(t)
			for _, k := range []string{"WF_LOG_LEVEL", "WF_SECURE_COOKIE", "WF_API_RATE_LIMIT", "WF_REMOTE_IP_HEADER", "WF_TRUSTED_PROXIES"} {
				t.Setenv(k, tt.env[k])
			}
			trustedProxiesStr = tt.flagProxies

			err := resolveServerConfig()
			if (err != nil) != tt.wantErr {
				t.Fatalf("resolveServerConfig() error = %v, wantErr %v", err, tt.wantErr)
			}
			if !tt.wantErr && currentServerConfig() != tt.want {
				t.Errorf("resolveServerConfig() = %+v, want %+v", currentServerConfig(), tt.want)
			}
		})
	}
}

func TestResponseWriterWrapper(t *testing.T) {
	rr := httptest.NewRecorder()
	wrapper := &responseWriterWrapper{ResponseWriter: rr, statusCode: http.StatusOK}

	content := []byte("test content")
	n, err := wrapper.Write(content)
	if err != nil {
		t.Fatalf("Write failed: %v", err)
	}
	if n != len(content) {
		t.Errorf("Expected to write %d bytes, wrote %d", len(content), n)
	}
	if wrapper.written != int64(len(content)) {
		t.Errorf("Expected written to be %d, got %d", len(content), wrapper.written)
	}

	wrapper.WriteHeader(http.StatusCreated)
	if wrapper.statusCode != http.StatusCreated {
		t.Errorf("Expected statusCode to be %d, got %d", http.StatusCreated, wrapper.statusCode)
	}
}

// TestServerRoutes tests that the server routes are properly configured
func TestServerRoutes(t *testing.T) {
	// We can't test StartServer directly as it blocks with ListenAndServe
	// But we can test that the routes work correctly by simulating requests
	setupTestDB()
	defer teardownTestDB()

	// Create a test issue for route testing
	CreateIssue(context.Background(), &Issue{Title: "Test Issue", Status: StatusOpen})

	tests := []struct {
		name           string
		method         string
		path           string
		handler        http.HandlerFunc
		expectedStatus int
	}{
		{
			name:           "GET /api/projects/1/issues (Method Not Allowed)",
			method:         "GET",
			path:           "/api/projects/1/issues",
			handler:        nil,
			expectedStatus: http.StatusMethodNotAllowed,
		},
		{
			name:           "POST /api/projects/1/issues (Success)",
			method:         "POST",
			path:           "/api/projects/1/issues",
			handler:        nil,
			expectedStatus: http.StatusCreated,
		},
		{
			name:           "GET /api/projects/1/issues/active",
			method:         "GET",
			path:           "/api/projects/1/issues/active",
			handler:        nil,
			expectedStatus: http.StatusOK,
		},
		{
			name:           "GET /api/projects/1/issues/archived",
			method:         "GET",
			path:           "/api/projects/1/issues/archived",
			handler:        nil,
			expectedStatus: http.StatusOK,
		},
		{
			name:           "GET /api/projects/1/issues/open",
			method:         "GET",
			path:           "/api/projects/1/issues/open",
			handler:        nil,
			expectedStatus: http.StatusOK,
		},
		{
			name:           "GET /api/projects/1/labels",
			method:         "GET",
			path:           "/api/projects/1/labels",
			handler:        nil,
			expectedStatus: http.StatusOK,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var req *http.Request
			if tt.method == "POST" {
				// Need body for create
				issue := &Issue{Title: "New Issue", Status: StatusOpen}
				body, _ := json.Marshal(issue)
				req = httptest.NewRequest(tt.method, tt.path, bytes.NewBuffer(body))
			} else {
				req = httptest.NewRequest(tt.method, tt.path, nil)
			}
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

			rr := httptest.NewRecorder()

			testAPI.ServeHTTP(rr, req)

			if status := rr.Code; status != tt.expectedStatus {
				t.Errorf(wrongStatusCodeMsg,
					status, tt.expectedStatus)
			}
		})
	}
}

// TestAPIMux exercises the public APIMux() constructor (and therefore its
// commonAPI / authAPI middleware-wrapping closures) — production code paths
// that the bareAPIMux-based tests would otherwise miss.
func TestAPIMux(t *testing.T) {
	mux := APIMux("test-version")
	if mux == nil {
		t.Fatal("APIMux returned nil")
	}

	// /api/auth/me is wrapped with authAPI: missing access cookie → 401
	// (AuthMiddleware short-circuits before any handler/DB access).
	req := httptest.NewRequest("GET", "/api/auth/me", nil)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnauthorized {
		t.Errorf("authAPI route should reject missing auth with 401, got %d", rr.Code)
	}

	// /api/me/issues (My Work) is wrapped with authAPI as well
	req = httptest.NewRequest("GET", "/api/me/issues", nil)
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnauthorized {
		t.Errorf("/api/me/issues should reject missing auth with 401, got %d", rr.Code)
	}

	// commonAPI wiring: POST /api/auth/login without Content-Type → 415
	// (RequireJSONMiddleware in commonAPI rejects before handler runs).
	req = httptest.NewRequest("POST", "/api/auth/login", bytes.NewBufferString(`{}`))
	rr = httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusUnsupportedMediaType {
		t.Errorf("commonAPI should enforce JSON Content-Type with 415, got %d", rr.Code)
	}
}

func TestHandleLoginHTML(t *testing.T) {
	// Create a dummy handler that checks the path
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/login.html" {
			t.Errorf("Expected path /login.html, got %s", r.URL.Path)
		}
		w.WriteHeader(http.StatusOK)
	})

	handler := HandleLoginHTML(nextHandler)
	req := httptest.NewRequest("GET", "/login", nil)
	rr := httptest.NewRecorder()

	handler.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("handler returned wrong status code: got %v want %v", rr.Code, http.StatusOK)
	}
}

func TestHandleStaticFiles(t *testing.T) {
	InitSecretKey("testsecret")

	t.Run("Asset Path No Auth", testAssetPathNoAuth)
	t.Run("HTML No Auth", testHTMLNoAuth)
	t.Run("HTML Valid Auth", testHTMLValidAuth)
	t.Run("HTML Expired Access Valid Refresh", testHTMLExpiredAccessValidRefresh)
}

// testAssetPathNoAuth: HandleStaticFiles has no public exceptions; the build
// assets are public only through their own route (see TestStaticRoutes).
func testAssetPathNoAuth(t *testing.T) {
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("Next handler should not be called without auth")
	})
	handler := HandleStaticFiles(nextHandler)
	req := httptest.NewRequest("GET", "/assets/index-yqFe3kfx.js", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusFound {
		t.Errorf("Expected 302 Redirect without auth, got %d", rr.Code)
	}
}

func testHTMLNoAuth(t *testing.T) {
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("Next handler should not be called")
	})
	handler := HandleStaticFiles(nextHandler)
	req := httptest.NewRequest("GET", "/index.html", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusFound {
		t.Errorf("Expected 302 Redirect, got %d", rr.Code)
	}
	if loc := rr.Header().Get("Location"); loc != "/login" {
		t.Errorf("Expected redirect to /login, got %s", loc)
	}
}

func testHTMLValidAuth(t *testing.T) {
	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := HandleStaticFiles(nextHandler)
	req := httptest.NewRequest("GET", "/", nil)

	// Create valid token
	user := &User{ID: 1, Email: "test@example.com", Role: RoleAdmin, Active: true}
	token, _ := GenerateAccessToken(user)
	req.AddCookie(&http.Cookie{Name: cookieAccessToken, Value: token})

	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK for authenticated request, got %d", rr.Code)
	}
}

func testHTMLExpiredAccessValidRefresh(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	InitSecretKey("testsecret")

	// Create user
	user := &User{Email: "refresh@example.com", Role: RoleUser, Active: true}
	if err := CreateUser(context.Background(), user); err != nil {
		t.Fatalf("Failed to create user: %v", err)
	}
	// Fetch user to get ID
	u, _ := GetUserByEmail(context.Background(), "refresh@example.com")
	user.ID = u.ID // Ensure ID is set

	// Create expired access token manually
	claims := CustomClaims{
		UserID:    u.ID,
		Email:     u.Email,
		Role:      u.Role,
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(-1 * time.Minute)), // Expired 1 min ago
		Subject:   u.Email,
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	expiredAccessToken, _ := token.SignedString(jwtSecret)

	// Create Session
	sessionTok := generateSessionToken()
	validRefreshToken, tokenHash, _ := GenerateRefreshToken(sessionTok)
	session := &Session{
		UserID:       u.ID,
		SessionToken: sessionTok,
		TokenHash:    tokenHash,
		ExpiresAt:    time.Now().Add(refreshTokenDuration),
	}
	CreateSession(context.Background(), session)

	nextHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	handler := HandleStaticFiles(nextHandler)

	req := httptest.NewRequest("GET", "/", nil)
	req.AddCookie(&http.Cookie{Name: cookieAccessToken, Value: expiredAccessToken})
	req.AddCookie(&http.Cookie{Name: cookieRefreshToken, Value: validRefreshToken})

	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK (refreshed), got %d. Location: %s", rr.Code, rr.Header().Get("Location"))
	}

	// Check for new cookies (Set-Cookie header)
	cookies := rr.Result().Cookies()
	foundAccess := false
	foundRefresh := false
	for _, c := range cookies {
		if c.Name == cookieAccessToken {
			foundAccess = true
			if c.Value == expiredAccessToken {
				t.Error("Access token cookie was not updated")
			}
		}
		if c.Name == cookieRefreshToken {
			foundRefresh = true
		}
	}

	if !foundAccess {
		t.Error("Expected new access token cookie to be set")
	}
	if !foundRefresh {
		t.Error("Expected new refresh token cookie to be set")
	}
}

func dummyTestHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost || r.Method == http.MethodPut {
		var dummy map[string]any
		if err := json.NewDecoder(r.Body).Decode(&dummy); err != nil {
			if strings.Contains(err.Error(), "http: request body too large") {
				http.Error(w, "Body too large", http.StatusRequestEntityTooLarge)
				return
			}
			http.Error(w, "Invalid JSON", http.StatusBadRequest)
			return
		}
	}
	w.WriteHeader(http.StatusOK)
	w.Write([]byte("OK"))
}

func TestMiddlewareIntegration(t *testing.T) {
	// logging -> csp -> validatePath -> limitBody -> requireJSON -> handler
	stack := WithLogging(SecurityHeadersMiddleware(ValidatePathMiddleware(LimitBodyMiddleware(RequireJSONMiddleware(http.HandlerFunc(dummyTestHandler))))))

	t.Run("Body too large", func(t *testing.T) {
		body := make([]byte, 33*1024)
		req := httptest.NewRequest("POST", apiTestPath, bytes.NewReader(body))
		req.Header.Set(headerContentType, contentTypeJSON)
		w := httptest.NewRecorder()
		stack.ServeHTTP(w, req)

		if w.Code != http.StatusRequestEntityTooLarge && w.Code != http.StatusBadRequest {
			t.Errorf("Expected status 413 or 400, got %d", w.Code)
		}
	})

	t.Run("Missing Content-Type", func(t *testing.T) {
		req := httptest.NewRequest("POST", apiTestPath, strings.NewReader(`{"foo":"bar"}`))
		w := httptest.NewRecorder()
		stack.ServeHTTP(w, req)

		if w.Code != http.StatusUnsupportedMediaType {
			t.Errorf("Expected status 415, got %d", w.Code)
		}
	})

	t.Run("Forbidden query parameters", func(t *testing.T) {
		req := httptest.NewRequest("GET", apiTestPath+"?foo=bar", nil)
		w := httptest.NewRecorder()
		stack.ServeHTTP(w, req)

		if w.Code != http.StatusBadRequest {
			t.Errorf("Expected status 400, got %d", w.Code)
		}
		if !strings.Contains(w.Body.String(), "Query parameters are not allowed") {
			t.Errorf("Expected specific error message, got %q", w.Body.String())
		}
	})

	t.Run("Valid request", func(t *testing.T) {
		req := httptest.NewRequest("POST", apiTestPath, strings.NewReader(`{"foo":"bar"}`))
		req.Header.Set(headerContentType, contentTypeJSON)
		w := httptest.NewRecorder()
		stack.ServeHTTP(w, req)

		if w.Code != http.StatusOK {
			t.Errorf("Expected status 200, got %d", w.Code)
		}
	})
}

func TestUserRateLimitMiddleware(t *testing.T) {
	origLimiter := apiLimiter
	apiLimiter = newKeyedLimiter[int](apiMaxRequests, apiRateWindow, apiCleanupEvery)
	origEnabled := apiRateLimitEnabled
	apiRateLimitEnabled = true
	defer func() {
		apiLimiter = origLimiter
		apiRateLimitEnabled = origEnabled
	}()

	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	mw := UserRateLimitMiddleware(next)

	ctxWith := func(id int) *http.Request {
		req := httptest.NewRequest(http.MethodPost, apiIssues, nil)
		return req.WithContext(context.WithValue(req.Context(), contextKeyUserID, id))
	}

	t.Run("request without user ID passes through", func(t *testing.T) {
		// No userID in context (unauthenticated) — middleware defers to AuthMiddleware.
		req := httptest.NewRequest(http.MethodGet, apiIssues+"/active", nil)
		rr := httptest.NewRecorder()
		mw.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Errorf("expected 200 for request with no user ID, got %d", rr.Code)
		}
	})

	t.Run("GET bypasses rate limiter even when quota exhausted", func(t *testing.T) {
		const uid = 30
		apiLimiter.counts[uid] = &failEntry{count: apiMaxRequests + 10, windowEnd: time.Now().Add(apiRateWindow)}
		req := httptest.NewRequest(http.MethodGet, apiIssues+"/active", nil)
		req = req.WithContext(context.WithValue(req.Context(), contextKeyUserID, uid))
		rr := httptest.NewRecorder()
		mw.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Errorf("expected 200 for GET (read-only bypass), got %d", rr.Code)
		}
	})

	t.Run("POST allowed under limit", func(t *testing.T) {
		rr := httptest.NewRecorder()
		mw.ServeHTTP(rr, ctxWith(10))
		if rr.Code != http.StatusOK {
			t.Errorf("expected 200, got %d", rr.Code)
		}
	})

	t.Run("POST blocked after limit", func(t *testing.T) {
		apiLimiter.counts[20] = &failEntry{count: apiMaxRequests, windowEnd: time.Now().Add(apiRateWindow)}
		rr := httptest.NewRecorder()
		mw.ServeHTTP(rr, ctxWith(20))
		if rr.Code != http.StatusTooManyRequests {
			t.Errorf("expected 429, got %d", rr.Code)
		}
		if got := strings.TrimSpace(rr.Body.String()); got != errMsgTooManyRequests {
			t.Errorf("expected body %q, got %q", errMsgTooManyRequests, got)
		}
	})

	t.Run("zero userID passes through", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, apiIssues, nil)
		rr := httptest.NewRecorder()
		mw.ServeHTTP(rr, req) // no userID in context
		if rr.Code != http.StatusOK {
			t.Errorf("expected 200 pass-through for zero userID, got %d", rr.Code)
		}
	})

	t.Run("disabled rate limit passes through even when quota exhausted", func(t *testing.T) {
		const uid = 99
		apiLimiter.counts[uid] = &failEntry{count: apiMaxRequests + 10, windowEnd: time.Now().Add(apiRateWindow)}
		apiRateLimitEnabled = false
		defer func() { apiRateLimitEnabled = true }()
		req := httptest.NewRequest(http.MethodPost, apiIssues, nil)
		req = req.WithContext(context.WithValue(req.Context(), contextKeyUserID, uid))
		rr := httptest.NewRecorder()
		mw.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Errorf("disabled rate limit should pass through, got %d", rr.Code)
		}
	})
}

func TestComputeETags(t *testing.T) {
	fsys := fstest.MapFS{
		"index.html":         &fstest.MapFile{Data: []byte("main index")},
		"login.html":         &fstest.MapFile{Data: []byte("login")},
		"dir/index.html":     &fstest.MapFile{Data: []byte("dir index")},
		"assets/app-AbC1.js": &fstest.MapFile{Data: []byte("main index")}, // same content as index.html
	}
	etags, err := computeETags(fsys)
	if err != nil {
		t.Fatalf("computeETags: %v", err)
	}

	for _, p := range []string{"/index.html", "/login.html", "/dir/index.html", "/assets/app-AbC1.js", "/", "/dir/"} {
		etag, ok := etags[p]
		if !ok {
			t.Errorf("missing ETag for %q", p)
			continue
		}
		if len(etag) != 34 || etag[0] != '"' || etag[33] != '"' {
			t.Errorf("ETag for %q = %s, want a quoted 32-digit hex hash", p, etag)
		}
	}
	if len(etags) != 6 {
		t.Errorf("got %d ETags, want 6 (4 files + 2 directory paths)", len(etags))
	}
	if etags["/"] != etags["/index.html"] || etags["/dir/"] != etags["/dir/index.html"] {
		t.Error("a directory path must have the ETag of its index.html")
	}
	if etags["/index.html"] == etags["/login.html"] {
		t.Error("different content must give different ETags")
	}
	if etags["/index.html"] != etags["/assets/app-AbC1.js"] {
		t.Error("equal content must give equal ETags")
	}
}

// staticTestFS is a minimal build output: the two pages and one asset.
func staticTestFS() fstest.MapFS {
	return fstest.MapFS{
		"index.html":         &fstest.MapFile{Data: []byte("APP PAGE")},
		"login.html":         &fstest.MapFile{Data: []byte("LOGIN PAGE")},
		"assets/app-AbC1.js": &fstest.MapFile{Data: []byte("console.log(1)")},
	}
}

// TestStaticRoutes runs the static routes as wired up in StartServer: auth
// gate, cache headers and conditional requests.
func TestStaticRoutes(t *testing.T) {
	InitSecretKey("testsecret")
	fsys := staticTestFS()
	mux := http.NewServeMux()
	if err := registerStaticRoutes(mux, fsys); err != nil {
		t.Fatalf("registerStaticRoutes: %v", err)
	}
	etags, err := computeETags(fsys)
	if err != nil {
		t.Fatalf("computeETags: %v", err)
	}
	token, _ := GenerateAccessToken(&User{ID: 1, Email: "test@example.com", Role: RoleAdmin, Active: true})

	tests := []struct {
		name        string
		path        string
		auth        bool
		ifNoneMatch string
		wantStatus  int
		wantCache   string
		wantETag    string // "" = no ETag expected
	}{
		{"asset is public and immutable", "/assets/app-AbC1.js", false, "", http.StatusOK, immutableCacheControl, etags["/assets/app-AbC1.js"]},
		{"unchanged asset gives 304", "/assets/app-AbC1.js", false, etags["/assets/app-AbC1.js"], http.StatusNotModified, immutableCacheControl, etags["/assets/app-AbC1.js"]},
		{"login page is public and revalidated", "/login", false, "", http.StatusOK, revalidateCacheControl, etags["/login.html"]},
		{"weak If-None-Match from a compressing proxy gives 304", "/login", false, "W/" + etags["/login.html"], http.StatusNotModified, revalidateCacheControl, etags["/login.html"]},
		{"app without session redirects, uncached", "/", false, "", http.StatusFound, "", ""},
		{"app with session is revalidated", "/", true, "", http.StatusOK, revalidateCacheControl, etags["/index.html"]},
		{"unchanged app gives 304", "/", true, etags["/index.html"], http.StatusNotModified, revalidateCacheControl, etags["/index.html"]},
		{"changed app gives 200", "/", true, `"outdated"`, http.StatusOK, revalidateCacheControl, etags["/index.html"]},
		{"missing asset is not cached", "/assets/missing.js", false, "", http.StatusNotFound, "", ""},
		{"assets directory is not listed or cached", "/assets/", false, "", http.StatusNotFound, "", ""},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", tt.path, nil)
			if tt.ifNoneMatch != "" {
				req.Header.Set("If-None-Match", tt.ifNoneMatch)
			}
			if tt.auth {
				req.AddCookie(&http.Cookie{Name: cookieAccessToken, Value: token})
			}
			rr := httptest.NewRecorder()
			mux.ServeHTTP(rr, req)
			assertCacheResponse(t, rr, tt.wantStatus, tt.wantCache, tt.wantETag)
		})
	}
}

// TestStaticRoutesNoBypass: no form of a path below /assets/ may deliver the
// app page without a session. The asset route is rooted at assets/, so
// encoded ".." stays inside it (404); a literal ".." is redirected by the mux
// to the cleaned path, which then goes through the login check.
func TestStaticRoutesNoBypass(t *testing.T) {
	InitSecretKey("testsecret")
	mux := http.NewServeMux()
	if err := registerStaticRoutes(mux, staticTestFS()); err != nil {
		t.Fatalf("registerStaticRoutes: %v", err)
	}

	for _, p := range []string{
		"/assets/../index.html",
		"/assets/./../index.html",
		"/assets//../index.html",
		"/assets/%2e%2e/",
		"/assets/%2e%2e/index.html",
		"/assets/..%2findex.html",
		"/assets/%2e%2e%2findex.html",
		"/assets/%2e%2e/login.html",
	} {
		t.Run(p, func(t *testing.T) {
			rr := httptest.NewRecorder()
			mux.ServeHTTP(rr, httptest.NewRequest("GET", p, nil))
			if rr.Code == http.StatusOK || strings.Contains(rr.Body.String(), "APP PAGE") {
				t.Errorf("got %d with body %q, want no app page without a session", rr.Code, rr.Body.String())
			}
		})
	}
}

func TestIsAppPath(t *testing.T) {
	for _, p := range []string{
		"/", "/my-work", "/system-settings",
		"/projects/1/board", "/projects/1/backlog", "/projects/1/archive", "/projects/1/releases", "/projects/1/settings",
		"/issues/42", "/issues/123456789012345",
	} {
		if !isAppPath(p) {
			t.Errorf("isAppPath(%q) = false, want true", p)
		}
	}
	for _, p := range []string{
		"", "/my-work/", "/system-settings/", "/system-settings/users", "/projects", "/my-work?x=1", "/projects/1/board/", "/projects/1", "/projects/1/", "/projects/1/issues", "/projects/1/issues/",
		"/projects/0/board", "/projects/01/board", "/projects/x/board", "/projects/-1/board",
		"/projects/7/issues/42", "/issues", "/issues/", "/issues/0", "/issues/042", "/issues/1234567890123456", "/issues/42/", "/issues/42/comments",
		"/projects/1234567890123456/board", "/projects/1/Board", "/projects/1/unknown", "/projects/1/project-settings",
		"/projects/1%2Fboard", "/projects/%31/board", "/projects/١/board",
		"/index.html", "/login", "/api/projects", "/assets/app-AbC1.js", "/projects/1/assets/app-AbC1.js",
		"//evil.com", "/\\evil.com", "https://evil.com", "/projects/1/board?x=1", "/projects/1/board#x",
	} {
		if isAppPath(p) {
			t.Errorf("isAppPath(%q) = true, want false", p)
		}
	}
}

// TestStaticAppPaths: every app path gets index.html exactly like "/" (session check, cache
// headers, 304), everything else stays a 404.
func TestStaticAppPaths(t *testing.T) {
	InitSecretKey("testsecret")
	fsys := staticTestFS()
	mux := http.NewServeMux()
	if err := registerStaticRoutes(mux, fsys); err != nil {
		t.Fatalf("registerStaticRoutes: %v", err)
	}
	etags, err := computeETags(fsys)
	if err != nil {
		t.Fatalf("computeETags: %v", err)
	}
	token, _ := GenerateAccessToken(&User{ID: 1, Email: "test@example.com", Role: RoleAdmin, Active: true})
	get := func(path string, auth bool, ifNoneMatch string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", path, nil)
		if auth {
			req.AddCookie(&http.Cookie{Name: cookieAccessToken, Value: token})
		}
		if ifNoneMatch != "" {
			req.Header.Set("If-None-Match", ifNoneMatch)
		}
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, req)
		return rr
	}

	for _, p := range []string{"/my-work", "/system-settings", "/projects/1/board", "/projects/2/backlog", "/projects/2/archive", "/projects/2/releases", "/projects/2/settings", "/issues/42"} {
		t.Run(p, func(t *testing.T) { assertAppPage(t, get, p, etags["/index.html"]) })
	}

	for _, p := range []string{
		"/my-work/", "/projects/1/board/", "/projects/0/board", "/projects/x/board", "/projects/1/unknown",
		"/projects/1%2Fboard", "/api/unknown", "/projects/1/assets/app-AbC1.js", "/assets/missing.js",
	} {
		t.Run(p, func(t *testing.T) {
			assertCacheResponse(t, get(p, true, ""), http.StatusNotFound, "", "")
		})
	}
}

// assertAppPage checks that path delivers the app page like "/": with a session 200 and 304,
// without one a redirect to the login that returns to path.
func assertAppPage(t *testing.T, get func(path string, auth bool, ifNoneMatch string) *httptest.ResponseRecorder, path, etag string) {
	t.Helper()
	rr := get(path, true, "")
	assertCacheResponse(t, rr, http.StatusOK, revalidateCacheControl, etag)
	if rr.Body.String() != "APP PAGE" {
		t.Errorf("body = %q, want the app page", rr.Body.String())
	}
	assertCacheResponse(t, get(path, true, etag), http.StatusNotModified, revalidateCacheControl, etag)
	rr = get(path, false, "")
	if want := "/login?next=" + url.QueryEscape(path); rr.Code != http.StatusFound || rr.Header().Get("Location") != want {
		t.Errorf("without session: got %d with Location %q, want 302 with %q", rr.Code, rr.Header().Get("Location"), want)
	}
}

// TestLoginLocation: the login redirect asks to return only to app paths; anything else,
// in particular a path that could lead to another site, gets the plain login page.
func TestLoginLocation(t *testing.T) {
	tests := []struct{ path, want string }{
		{"/issues/5", "/login?next=%2Fissues%2F5"},
		{"/projects/2/issues/5", "/login"},
		{"/my-work", "/login?next=%2Fmy-work"},
		{"/projects/1/settings", "/login?next=%2Fprojects%2F1%2Fsettings"},
		{"/", "/login"},
		{"/index.html", "/login"},
		{"/api/projects", "/login"},
		{"/projects/1/unknown", "/login"},
		{"//evil.com", "/login"},
		{"/%2F%2Fevil.com", "/login"},
		{"/\\evil.com", "/login"},
		{"/%5Cevil.com", "/login"},
		{"/projects/1%2Fboard", "/login"},
		{"/projects/1/board%0d%0aSet-Cookie:x=1", "/login"},
	}
	for _, tt := range tests {
		if got := loginLocation(tt.path); got != tt.want {
			t.Errorf("loginLocation(%q) = %q, want %q", tt.path, got, tt.want)
		}
	}
}

// TestStaticRoutesLoginRedirect: the redirect is built from the request as it arrives, so an
// encoded path that only decodes to an app path gets no next.
func TestStaticRoutesLoginRedirect(t *testing.T) {
	InitSecretKey("testsecret")
	mux := http.NewServeMux()
	if err := registerStaticRoutes(mux, staticTestFS()); err != nil {
		t.Fatalf("registerStaticRoutes: %v", err)
	}
	for path, want := range map[string]string{
		"/projects/3/backlog":   "/login?next=%2Fprojects%2F3%2Fbacklog",
		"/projects/3%2Fbacklog": "/login",
		"/":                     "/login",
		"/unknown":              "/login",
	} {
		rr := httptest.NewRecorder()
		mux.ServeHTTP(rr, httptest.NewRequest("GET", path, nil))
		if rr.Code != http.StatusFound || rr.Header().Get("Location") != want {
			t.Errorf("GET %s: got %d with Location %q, want 302 with %q", path, rr.Code, rr.Header().Get("Location"), want)
		}
	}
}

// TestServeAppPathsKeepsRequest: the rewrite to "/" works on a copy, so the access log
// (WithLogging) still shows the path that was requested.
func TestServeAppPathsKeepsRequest(t *testing.T) {
	var served string
	handler := serveAppPaths(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { served = r.URL.Path }))
	req := httptest.NewRequest("GET", "/issues/9", nil)
	handler.ServeHTTP(httptest.NewRecorder(), req)
	if served != "/" {
		t.Errorf("served path = %q, want /", served)
	}
	if req.URL.Path != "/issues/9" {
		t.Errorf("request path changed to %q", req.URL.Path)
	}
}

// assertCacheResponse checks the status and the cache headers of a static file response.
func assertCacheResponse(t *testing.T, rr *httptest.ResponseRecorder, wantStatus int, wantCache, wantETag string) {
	t.Helper()
	if rr.Code != wantStatus {
		t.Errorf(expectedStatusMsg, wantStatus, rr.Code)
	}
	if got := rr.Header().Get("Cache-Control"); got != wantCache {
		t.Errorf("Cache-Control = %q, want %q", got, wantCache)
	}
	if got := rr.Header().Get("ETag"); got != wantETag {
		t.Errorf("ETag = %q, want %q", got, wantETag)
	}
}

func TestNeuteredFileSystem(t *testing.T) {
	fsMap := fstest.MapFS{
		"index.html":     &fstest.MapFile{Data: []byte("main index")},
		"test.txt":       &fstest.MapFile{Data: []byte("test")},
		"dir/index.html": &fstest.MapFile{Data: []byte("dir index")},
		"dir/test.txt":   &fstest.MapFile{Data: []byte("test in dir")},
		"nodir/test.txt": &fstest.MapFile{Data: []byte("no index in this dir")},
	}
	nfs := neuteredFileSystem{http.FS(fsMap)}

	tests := []struct {
		name    string
		path    string
		wantErr bool
	}{
		{"File exists", "test.txt", false},
		{"Directory with index", "dir", false},
		{"Directory without index", "nodir", true},
		{"File inside directory without index", "nodir/test.txt", false},
		{"Non-existent file", "nonexistent.txt", true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f, err := nfs.Open(tt.path)
			if (err != nil) != tt.wantErr {
				t.Errorf("neuteredFileSystem.Open(%q) error = %v, wantErr %v", tt.path, err, tt.wantErr)
			}
			if f != nil {
				f.Close()
			}
		})
	}
}

// recordingMux registers routes on a real mux and remembers their patterns.
type recordingMux struct {
	*http.ServeMux
	patterns []string
}

func (m *recordingMux) Handle(pattern string, h http.Handler) {
	m.patterns = append(m.patterns, pattern)
	m.ServeMux.Handle(pattern, h)
}

// swaggerOperation is the part of a docs/swagger.json operation the route tests read.
type swaggerOperation struct {
	Security     *[]json.RawMessage `json:"security"` // set and empty = public
	RequiredRole UserRole           `json:"x-required-role"`
}

// requiredRank is the rank of x-required-role (roleRank in models.go). Without the field every role may.
func (op swaggerOperation) requiredRank() int {
	if op.RequiredRole == "" {
		return roleRank(RoleUser)
	}
	return roleRank(op.RequiredRole)
}

// loadSwaggerOperations returns the operations of docs/swagger.json, keyed like a mux pattern ("GET /api/version").
func loadSwaggerOperations(t *testing.T) map[string]swaggerOperation {
	t.Helper()
	data, err := os.ReadFile("../docs/swagger.json")
	if err != nil {
		t.Fatalf("read swagger.json: %v", err)
	}
	var doc struct {
		Paths map[string]map[string]json.RawMessage `json:"paths"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		t.Fatalf("parse swagger.json: %v", err)
	}
	ops := map[string]swaggerOperation{}
	for path, items := range doc.Paths {
		for _, method := range []string{"get", "post", "put", "delete"} {
			raw, ok := items[method]
			if !ok {
				continue
			}
			var op swaggerOperation
			if err := json.Unmarshal(raw, &op); err != nil {
				t.Fatalf("parse %s %s: %v", method, path, err)
			}
			if op.requiredRank() < 0 {
				t.Errorf("%s %s: unknown x-required-role %q", method, path, op.RequiredRole)
			}
			ops[strings.ToUpper(method)+" /api"+path] = op
		}
	}
	return ops
}

// routeRequest builds a request for a mux pattern with made-up IDs and an empty JSON body.
func routeRequest(pattern string) *http.Request {
	method, path, _ := strings.Cut(pattern, " ")
	path = regexp.MustCompile(`\{[^}]+\}`).ReplaceAllString(path, "999")
	req := httptest.NewRequest(method, path, strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	return req
}

// TestRouteRoleMatrix checks every registered API route against docs/swagger.json:
// the route lists must match, and a role below x-required-role must get 403, any
// other role not. Can() runs in the route wrappers before any lookup, so made-up
// IDs are enough: an allowed request ends with 404 or 400.
func TestRouteRoleMatrix(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	ops := loadSwaggerOperations(t)
	identity := func(h http.Handler) http.Handler { return h }
	rec := &recordingMux{ServeMux: http.NewServeMux()}
	registerAPIRoutes(rec, "test", identity, identity)

	registered := map[string]bool{}
	for _, p := range rec.patterns {
		registered[p] = true
		if _, ok := ops[p]; !ok {
			t.Errorf("route %q is missing in swagger.json", p)
		}
	}
	for p := range ops {
		if !registered[p] {
			t.Errorf("swagger.json operation %q is not registered", p)
		}
	}

	api := withTestRole(rec)
	for _, pattern := range rec.patterns {
		op := ops[pattern]
		for _, role := range []UserRole{RoleUser, RoleAdmin, RoleSysAdmin} {
			t.Run(pattern+"/"+string(role), func(t *testing.T) {
				req := routeRequest(pattern)
				req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, role))
				rr := httptest.NewRecorder()
				api.ServeHTTP(rr, req)
				wantForbidden := roleRank(role) < op.requiredRank()
				if (rr.Code == http.StatusForbidden) != wantForbidden {
					t.Errorf("got %d, want 403 = %v (x-required-role %q)", rr.Code, wantForbidden, op.RequiredRole)
				}
			})
		}
	}
}

// TestRouteLoginRequired: every operation swagger.json does not mark as public
// (security: []) must answer 401 without a session in the production middleware chain.
func TestRouteLoginRequired(t *testing.T) {
	mux := APIMux("test")
	for pattern, op := range loadSwaggerOperations(t) {
		if op.Security != nil && len(*op.Security) == 0 {
			continue
		}
		t.Run(pattern, func(t *testing.T) {
			rr := httptest.NewRecorder()
			mux.ServeHTTP(rr, routeRequest(pattern))
			if rr.Code != http.StatusUnauthorized {
				t.Errorf("got %d without a session, want 401", rr.Code)
			}
		})
	}
}

// TestRouteRequiresJSON: every registered POST and PUT route must answer 415 without a
// JSON content type in the production middleware chain (CSRF protection).
func TestRouteRequiresJSON(t *testing.T) {
	identity := func(h http.Handler) http.Handler { return h }
	rec := &recordingMux{ServeMux: http.NewServeMux()}
	registerAPIRoutes(rec, "test", identity, identity)

	mux := APIMux("test")
	for _, pattern := range rec.patterns {
		method, _, _ := strings.Cut(pattern, " ")
		if method != http.MethodPost && method != http.MethodPut {
			continue
		}
		for _, contentType := range []string{"", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data"} {
			t.Run(pattern+"/"+contentType, func(t *testing.T) {
				req := routeRequest(pattern)
				req.Header.Del(headerContentType)
				if contentType != "" {
					req.Header.Set(headerContentType, contentType)
				}
				rr := httptest.NewRecorder()
				mux.ServeHTTP(rr, req)
				if rr.Code != http.StatusUnsupportedMediaType {
					t.Errorf("got %d with content type %q, want 415", rr.Code, contentType)
				}
			})
		}
	}
}

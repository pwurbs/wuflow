package backend

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

const (
	apiIssues                  = "/api/projects/1/issues"
	apiIssueBase               = "/api/issues/"
	apiIssues1                 = apiIssueBase + "1"
	archiveSuffix              = "/archive"
	unarchiveSuffix            = "/unarchive"
	apiIssues1Archive          = apiIssues1 + archiveSuffix
	apiIssues1Unarchive        = apiIssues1 + unarchiveSuffix
	apiIssues1Move             = apiIssues1 + "/move"
	invalidIssuePath           = apiIssueBase + "999"
	apiTasks                   = "/api/issues/1/tasks"
	apiTasksBase               = "/api/issues/1/tasks/"
	apiTasks1                  = apiTasksBase + "1"
	apiLabels                  = "/api/projects/1/labels"
	apiLabelsBase              = "/api/projects/1/labels/"
	apiLabels1                 = apiLabelsBase + "1"
	apiProjects                = "/api/projects"
	apiProjectsBase            = "/api/projects/"
	apiProjects1               = apiProjectsBase + "1"
	apiProjects1IssuesActive   = apiProjectsBase + "1/issues/active"
	apiProjects1IssuesArchived = apiProjectsBase + "1/issues/archived"
	apiProjects1IssuesOpen     = apiProjectsBase + "1/issues/open"
	invalidJSON                = "invalid json"
	wrongStatusCode            = "handler returned wrong status code: got %v want %v"
	toDelete                   = "To Delete"
	expectedTitleUpdated       = "expected title 'Updated', got '%s'"
	testDBPath                 = ":memory:"
	testIssueTitleNew          = "New Issue"
	testTaskTitleNew           = "New Task"
	testAssigneeEmail          = "user@example.com"
	expectedFalseDBError       = "expected false on DB error"
	dropIssuesTable            = "DROP TABLE issues"
	dropProjectsTable          = "DROP TABLE projects"
	expectedResMsg             = "expected %v, got %v"
	expectedCodeMsg            = "expected code %v, got %v"
)

func TestHandleHealth(t *testing.T) {
	req := httptest.NewRequest("GET", "/api/health", nil)
	rr := httptest.NewRecorder()
	HandleHealth(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	if ct := rr.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("expected Content-Type application/json, got %q", ct)
	}
}

func TestHandleActiveIssuesGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	CreateIssue(context.Background(), &Issue{Title: "Issue 1", Status: StatusTodo, ProjectID: 1})

	req, err := http.NewRequest("GET", apiProjects1IssuesActive, nil)
	if err != nil {
		t.Fatal(err)
	}

	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode,
			status, http.StatusOK)
	}

	var issues []Issue
	if err := json.NewDecoder(rr.Body).Decode(&issues); err != nil {
		t.Fatal(err)
	}

	if len(issues) != 1 {
		t.Errorf("expected 1 issue, got %d", len(issues))
	}
}

func TestHandleCreateIssuePost(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1}
	body, _ := json.Marshal(issue)

	req, err := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}

	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusCreated {
		t.Errorf(wrongStatusCode,
			status, http.StatusCreated)
	}

	var createdIssue Issue
	if err := json.NewDecoder(rr.Body).Decode(&createdIssue); err != nil {
		t.Fatal(err)
	}

	if createdIssue.Title != testIssueTitleNew {
		t.Errorf("expected title 'New Issue', got '%s'", createdIssue.Title)
	}
}

func TestHandleCreateIssueInvalidAssignee(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	invalidAssigneeID := 999
	issue := &Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1, AssigneeID: &invalidAssigneeID}
	body, _ := json.Marshal(issue)

	req, err := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}

	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
}

func TestHandleCreateIssueInvalidLabel(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1, Label: &LabelRef{ID: 999}}
	body, _ := json.Marshal(issue)

	req, err := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}

	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
}

func TestHandleCreateIssueInvalidPosition(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1, Position: -1}
	body, _ := json.Marshal(issue)

	req, err := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}

	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
}

func TestHandleCreateIssueInvalidDeadline(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	invalidDeadline := CalendarDate("9999-01-01")
	issue := &Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1, Deadline: &invalidDeadline}
	body, _ := json.Marshal(issue)

	req, err := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}

	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
}

func TestHandleIssuePut(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Original", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	issue.Title = "Updated"
	body, _ := json.Marshal(issue)

	// URL path is needed for ID extraction in handler
	req, err := http.NewRequest("PUT", apiIssues1, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode,
			status, http.StatusOK)
	}

	issues, err := GetAllActiveIssues()
	if err != nil {
		t.Fatalf("Failed to get all issues: %v", err)
	}
	if len(issues) == 0 {
		t.Fatalf("Expected at least one issue")
	}
	if issues[0].Title != "Updated" {
		t.Errorf(expectedTitleUpdated, issues[0].Title)
	}
}

func TestHandleIssueDelete(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: toDelete, Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req, err := http.NewRequest("DELETE", apiIssues1, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = makeAdminCtx(req)

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNoContent {
		t.Errorf(wrongStatusCode,
			status, http.StatusNoContent)
	}

	issues, _ := GetAllActiveIssues()
	if len(issues) != 0 {
		t.Errorf("expected 0 issues, got %d", len(issues))
	}
}

func TestHandleIssueDeleteRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: toDelete, Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	// No admin_password: rejected, issue not deleted
	req := httptest.NewRequest("DELETE", apiIssues1, nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if issues, _ := GetAllActiveIssues(); len(issues) != 1 {
		t.Errorf("expected 1 issue to remain without admin_password, got %d", len(issues))
	}

	// Wrong admin_password: rejected
	body, _ := json.Marshal(map[string]string{"admin_password": "WrongPassword123!"})
	req = httptest.NewRequest("DELETE", apiIssues1, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request with wrong admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// Correct admin_password: succeeds
	body, _ = json.Marshal(map[string]string{"admin_password": testPassword})
	req = httptest.NewRequest("DELETE", apiIssues1, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNoContent {
		t.Errorf("Expected 204 No Content with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if issues, _ := GetAllActiveIssues(); len(issues) != 0 {
		t.Errorf("expected 0 issues after admin_password confirmation, got %d", len(issues))
	}
}

func TestHandleIssueGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Test Issue", Status: StatusOpen, ProjectID: 1, Description: "Test Description"}
	CreateIssue(context.Background(), issue)

	req, err := http.NewRequest("GET", apiIssues1, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode, status, http.StatusOK)
	}

	// Check ETag header is present
	etag := rr.Header().Get("ETag")
	if etag == "" {
		t.Error("expected ETag header to be set")
	}

	var fetchedIssue Issue
	if err := json.NewDecoder(rr.Body).Decode(&fetchedIssue); err != nil {
		t.Fatal(err)
	}

	if fetchedIssue.Title != "Test Issue" {
		t.Errorf("expected title 'Test Issue', got '%s'", fetchedIssue.Title)
	}
}

func TestHandleIssueGetNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("GET", invalidIssuePath, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNotFound {
		t.Errorf(wrongStatusCode, status, http.StatusNotFound)
	}
}

func TestHandleIssuePutConflict(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Original", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	// Simulate a stale ETag (old timestamp)
	staleEtag := `"2020-01-01T00:00:00Z"`

	issue.Title = "Updated"
	body, _ := json.Marshal(issue)

	req, err := http.NewRequest("PUT", apiIssues1, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("If-Match", staleEtag)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusConflict {
		t.Errorf(wrongStatusCode, status, http.StatusConflict)
	}
}

func TestHandleIssuePutWithValidEtag(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Original", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	// Get the current issue to obtain valid ETag
	getReq, _ := http.NewRequest("GET", apiIssues1, nil)
	getReq = getReq.WithContext(context.WithValue(getReq.Context(), contextKeyRole, RoleAdmin))
	getRr := httptest.NewRecorder()
	testAPI.ServeHTTP(getRr, getReq)
	validEtag := getRr.Header().Get("ETag")

	// Now update with valid ETag
	issue.Title = "Updated"
	body, _ := json.Marshal(issue)

	req, err := http.NewRequest("PUT", apiIssues1, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("If-Match", validEtag)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode, status, http.StatusOK)
	}

	// Verify the update was applied
	issues, _ := GetAllActiveIssues()
	if issues[0].Title != "Updated" {
		t.Errorf(expectedTitleUpdated, issues[0].Title)
	}
}

func TestHandleCreateTaskPost(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	task := &Task{Title: testTaskTitleNew, IssueID: issue.ID}
	body, _ := json.Marshal(task)

	// URL path structure: /api/issues/{iId}/tasks
	req, err := http.NewRequest("POST", apiTasks, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusCreated {
		t.Errorf(wrongStatusCode,
			status, http.StatusCreated)
	}

	tasks, _ := GetTasksByIssueID(context.Background(), issue.ID)
	if len(tasks) != 1 {
		t.Errorf("expected 1 task, got %d", len(tasks))
	}
}

func TestHandleTaskPut(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	task := &Task{IssueID: issue.ID, Title: "Original"}
	CreateTask(context.Background(), task)

	task.Title = "Updated"
	body, _ := json.Marshal(task)

	req, err := http.NewRequest("PUT", apiTasks1, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode,
			status, http.StatusOK)
	}

	tasks, _ := GetTasksByIssueID(context.Background(), issue.ID)
	if tasks[0].Title != "Updated" {
		t.Errorf(expectedTitleUpdated, tasks[0].Title)
	}
}

func TestHandleTaskDelete(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	task := &Task{IssueID: issue.ID, Title: toDelete}
	CreateTask(context.Background(), task)

	req, err := http.NewRequest("DELETE", apiTasks1, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNoContent {
		t.Errorf(wrongStatusCode,
			status, http.StatusNoContent)
	}

	tasks, _ := GetTasksByIssueID(context.Background(), issue.ID)
	if len(tasks) != 0 {
		t.Errorf("expected 0 tasks, got %d", len(tasks))
	}
}

func TestHandleActiveIssuesPostInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("POST", apiIssues, bytes.NewBufferString(invalidJSON))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode,
			status, http.StatusBadRequest)
	}
}

func TestHandleIssueInvalidID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("GET", apiIssueBase+"invalid", nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode,
			status, http.StatusBadRequest)
	}
}

func TestHandleIssuePutInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create a dummy issue to avoid 404 before JSON decode
	CreateIssue(context.Background(), &Issue{Title: "Dummy", ProjectID: 1})

	req, err := http.NewRequest("PUT", apiIssues1, bytes.NewBufferString(invalidJSON))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode,
			status, http.StatusBadRequest)
	}
}

func TestHandleCreateTaskPostInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	CreateIssue(context.Background(), &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1})

	req, err := http.NewRequest("POST", apiTasks, bytes.NewBufferString(invalidJSON))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode,
			status, http.StatusBadRequest)
	}
}

func TestHandleTaskInvalidID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	CreateIssue(context.Background(), &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1})

	req, err := http.NewRequest("PUT", apiTasksBase+"invalid", nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode,
			status, http.StatusBadRequest)
	}
}

func TestHandleTaskPutInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	issue := &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	CreateTask(context.Background(), &Task{IssueID: issue.ID, Title: "T"})

	req, err := http.NewRequest("PUT", apiTasks1, bytes.NewBufferString(invalidJSON))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode,
			status, http.StatusBadRequest)
	}
}

func TestHandleActiveIssuesMethodNotAllowed(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// PATCH is not registered for any route under /api/projects/{pId}/issues/active,
	// so the mux returns 405. (DELETE would fall through to the wildcard /{id}
	// route and produce 400 instead.)
	req, err := http.NewRequest("PATCH", apiProjects1IssuesActive, nil)
	if err != nil {
		t.Fatal(err)
	}

	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode,
			status, http.StatusMethodNotAllowed)
	}
}

func TestHandleIssueMethodNotAllowed(t *testing.T) {
	req, err := http.NewRequest("POST", apiIssues1, nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode,
			status, http.StatusMethodNotAllowed)
	}
}

func TestHandleCreateTaskMethodNotAllowed(t *testing.T) {
	req, err := http.NewRequest("GET", apiTasks, nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode,
			status, http.StatusMethodNotAllowed)
	}
}

func TestHandleTaskMethodNotAllowed(t *testing.T) {
	req, err := http.NewRequest("POST", apiTasks1, nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode,
			status, http.StatusMethodNotAllowed)
	}
}

// Label Handler Tests

func TestHandleLabelsGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	CreateLabel(context.Background(), &Label{Name: "Bug", Color: "#FF0000", ProjectID: 1})
	CreateLabel(context.Background(), &Label{Name: "Feature", Color: "#00FF00", ProjectID: 1})

	req, err := http.NewRequest("GET", apiLabels, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode, status, http.StatusOK)
	}

	var labels []Label
	if err := json.NewDecoder(rr.Body).Decode(&labels); err != nil {
		t.Fatal(err)
	}

	if len(labels) != 2 {
		t.Errorf("expected 2 labels, got %d", len(labels))
	}
}

func TestHandleProjectPost(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	label := &Label{Name: "Enhancement", Color: "#0000FF"}
	body, _ := json.Marshal(label)

	req, err := http.NewRequest("POST", apiLabels, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusCreated {
		t.Errorf(wrongStatusCode, status, http.StatusCreated)
	}

	var createdLabel Label
	if err := json.NewDecoder(rr.Body).Decode(&createdLabel); err != nil {
		t.Fatal(err)
	}

	if createdLabel.Name != "Enhancement" {
		t.Errorf("expected name 'Enhancement', got '%s'", createdLabel.Name)
	}
}

func TestHandleProjectPostAdmin(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	label := &Label{Name: "AdminLabel", Color: "#123456"}
	body, _ := json.Marshal(label)

	req, err := http.NewRequest("POST", apiLabels, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusCreated {
		t.Errorf(wrongStatusCode, status, http.StatusCreated)
	}
}

func TestHandleProjectPostInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("POST", apiLabels, bytes.NewBufferString(invalidJSON))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
}

func TestHandleLabelsMethodNotAllowed(t *testing.T) {
	req, err := http.NewRequest("DELETE", apiLabels, nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, status, http.StatusMethodNotAllowed)
	}
}

func TestHandleLabelDelete(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	label := &Label{Name: toDelete, Color: "#FF00FF", ProjectID: 1}
	CreateLabel(context.Background(), label)

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req, err := http.NewRequest("DELETE", apiLabels1, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNoContent {
		t.Errorf(wrongStatusCode, status, http.StatusNoContent)
	}

	labels, _ := GetLabelsByProject(context.Background(), 1)
	if len(labels) != 0 {
		t.Errorf("expected 0 labels, got %d", len(labels))
	}
}

func TestHandleLabelDeleteRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	label := &Label{Name: toDelete, Color: "#FF00FF", ProjectID: 1}
	CreateLabel(context.Background(), label)

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	// No admin_password: rejected, label not deleted
	req := httptest.NewRequest("DELETE", apiLabels1, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if labels, _ := GetLabelsByProject(context.Background(), 1); len(labels) != 1 {
		t.Errorf("expected 1 label to remain without admin_password, got %d", len(labels))
	}

	// Wrong admin_password: rejected
	body, _ := json.Marshal(map[string]string{"admin_password": "WrongPassword123!"})
	req = httptest.NewRequest("DELETE", apiLabels1, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request with wrong admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// Correct admin_password: succeeds
	body, _ = json.Marshal(map[string]string{"admin_password": testPassword})
	req = httptest.NewRequest("DELETE", apiLabels1, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNoContent {
		t.Errorf("Expected 204 No Content with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if labels, _ := GetLabelsByProject(context.Background(), 1); len(labels) != 0 {
		t.Errorf("expected 0 labels after admin_password confirmation, got %d", len(labels))
	}
}

func TestHandleLabelInvalidID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("DELETE", "/api/projects/1/labels/invalid", nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
}

func TestHandleLabelMethodNotAllowed(t *testing.T) {
	req, err := http.NewRequest("POST", apiLabels1, nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, status, http.StatusMethodNotAllowed)
	}
}

// Additional error path tests for better coverage

// TestHandlersDBError tests handlers when the database is unavailable.
func TestHandlersDBError(t *testing.T) {
	// Save the original DB
	oldDB := DB

	// Create a closed DB to force errors
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()

	// Swap global DB
	DB = closedDB

	// Restore on exit
	defer func() {
		DB = oldDB
	}()

	issueBody, _ := json.Marshal(&Issue{Title: "Test", Status: StatusOpen, ProjectID: 1})
	taskBody, _ := json.Marshal(&Task{Title: "Test", IssueID: 1})
	labelBody, _ := json.Marshal(&Label{Name: "Test", Color: "#000000"})

	tests := []struct {
		name    string
		method  string
		url     string
		body    []byte
		handler http.HandlerFunc
	}{
		{"HandleActiveIssues_GET", "GET", apiProjects1IssuesActive, nil, nil},
		{"HandleActiveIssues_POST", "POST", apiIssues, issueBody, nil},
		{"HandleIssue_PUT", "PUT", apiIssues1, issueBody, nil},
		{"HandleIssue_DELETE", "DELETE", apiIssues1, nil, nil},
		{"HandleCreateTask_POST", "POST", apiTasks, taskBody, nil},
		{"HandleTask_PUT", "PUT", apiTasks1, taskBody, nil},
		{"HandleTask_DELETE", "DELETE", apiTasks1, nil, nil},
		{"HandleProject_GET", "GET", apiLabels, nil, nil},
		{"HandleProject_POST", "POST", apiLabels, labelBody, nil},
		{"HandleProject_DELETE", "DELETE", apiLabels1, nil, nil},
	}

	for _, tt := range tests {
		t.Run(tt.name+"_Error", func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.url, bytes.NewBuffer(tt.body))
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)
			if rr.Code != http.StatusInternalServerError {
				t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
			}
		})
	}
}

func TestHandleIssueRefOnNonExistentID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// 1. PUT non-existent issue
	issue := &Issue{Title: "Updated Title", Status: StatusOpen, ProjectID: 1}
	body, _ := json.Marshal(issue)
	req, _ := http.NewRequest("PUT", invalidIssuePath, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNotFound {
		t.Errorf("PUT %s: "+wrongStatusCode,
			invalidIssuePath, status, http.StatusNotFound)
	}

	// 2. DELETE non-existent issue
	req, _ = http.NewRequest("DELETE", invalidIssuePath, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNotFound {
		t.Errorf("DELETE %s: "+wrongStatusCode,
			invalidIssuePath, status, http.StatusNotFound)
	}
}

func TestHandleCreateIssueInvalidInput(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	tests := []struct {
		name  string
		issue Issue
	}{
		{"EmptyTitle", Issue{Title: "", Status: StatusOpen, ProjectID: 1}},
		{"InvalidStatus", Issue{Title: "Valid", Status: "InvalidStatus", ProjectID: 1}},
		{"InvalidPriority", Issue{Title: "Valid", Status: StatusOpen, Priority: "Critical", ProjectID: 1}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			body, _ := json.Marshal(tt.issue)
			req, _ := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)
			if rr.Code != http.StatusBadRequest {
				t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
			}
		})
	}
}

func TestHandleTaskInvalidInput(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	CreateIssue(context.Background(), &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1})

	// Empty Title
	task := Task{Title: ""}
	body, _ := json.Marshal(task)
	req, _ := http.NewRequest("POST", apiTasks, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleProjectInvalidInput(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	tests := []struct {
		name  string
		label Label
	}{
		{"EmptyName", Label{Name: "", Color: "#000000"}},
		{"EmptyColor", Label{Name: "Name", Color: "   "}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			body, _ := json.Marshal(tt.label)
			req, _ := http.NewRequest("POST", apiLabels, bytes.NewBuffer(body))
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)
			if rr.Code != http.StatusBadRequest {
				t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
			}
		})
	}
}

func TestHandleTaskRefOnNonExistentID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	CreateIssue(context.Background(), &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1})

	// 1. PUT non-existent task
	task := &Task{Title: "Updated Task", Done: true}
	body, _ := json.Marshal(task)
	req, _ := http.NewRequest("PUT", apiTasksBase+"999", bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNotFound {
		t.Errorf("PUT "+apiTasksBase+"999: "+wrongStatusCode,
			status, http.StatusNotFound)
	}

	// 2. DELETE non-existent task
	req, _ = http.NewRequest("DELETE", apiTasksBase+"999", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNotFound {
		t.Errorf("DELETE "+apiTasksBase+"999: "+wrongStatusCode,
			status, http.StatusNotFound)
	}
}

func TestCreateTask_URLIsSourceOfTruth(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	// Body claims issue_id=999 (which does not exist); URL pins iId=issue.ID.
	body, _ := json.Marshal(&Task{Title: "Task", IssueID: 999})
	url := fmt.Sprintf("/api/issues/%d/tasks", issue.ID)
	req, _ := http.NewRequest("POST", url, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusCreated {
		t.Fatalf("POST %s: %v, want %v", url, rr.Code, http.StatusCreated)
	}

	tasks, _ := GetTasksByIssueID(context.Background(), issue.ID)
	if len(tasks) != 1 {
		t.Fatalf("expected 1 task on issue %d, got %d", issue.ID, len(tasks))
	}
	if tasks[0].IssueID != issue.ID {
		t.Errorf("persisted IssueID = %d, want %d (URL must override body)", tasks[0].IssueID, issue.ID)
	}
}

func TestTaskOwnership_404(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Project 1 with issue A and a task, project 2 with issue B (no tasks): a task
	// addressed via an issue of another project is not found either.
	CreateProject(context.Background(), &Project{Name: "P2"})
	issueA := &Issue{Title: "A", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issueA)
	issueB := &Issue{Title: "B", Status: StatusOpen, ProjectID: 2}
	CreateIssue(context.Background(), issueB)
	task := &Task{IssueID: issueA.ID, Title: "T"}
	CreateTask(context.Background(), task)

	body, _ := json.Marshal(&Task{Title: "Mutated"})

	cases := []struct {
		name string
		url  string
	}{
		// Task belongs to issueA; addressed via issueB → UPDATE/DELETE filters by (id, issue_id), zero rows → 404.
		{"cross_issue", fmt.Sprintf("/api/issues/%d/tasks/%d", issueB.ID, task.ID)},
		// Nonexistent iId in the project.
		{"missing_issue", fmt.Sprintf("/api/issues/999/tasks/%d", task.ID)},
	}

	for _, tc := range cases {
		t.Run(tc.name+"_PUT", func(t *testing.T) {
			req, _ := http.NewRequest("PUT", tc.url, bytes.NewBuffer(body))
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)
			if rr.Code != http.StatusNotFound {
				t.Errorf("PUT %s: got %v, want 404", tc.url, rr.Code)
			}
		})
		t.Run(tc.name+"_DELETE", func(t *testing.T) {
			req, _ := http.NewRequest("DELETE", tc.url, nil)
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)
			if rr.Code != http.StatusNotFound {
				t.Errorf("DELETE %s: got %v, want 404", tc.url, rr.Code)
			}
		})
	}
}

func TestMethodNotAllowed_Tasks(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, _ := http.NewRequest("GET", "/api/issues/1/tasks", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET /api/issues/1/tasks: got %v, want 405", rr.Code)
	}
}

func TestHandleDeleteLabelWithNonExistentID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	// DELETE non-existent label
	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req, _ := http.NewRequest("DELETE", "/api/projects/1/labels/999", bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusNotFound {
		t.Errorf("DELETE /api/projects/1/labels/999: "+wrongStatusCode,
			status, http.StatusNotFound)
	}
}

func TestHandleArchivedIssueBlocking(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// 1. Create an archived issue
	archivedIssue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), archivedIssue)
	archivedIssuePath := apiIssueBase + strconv.Itoa(archivedIssue.ID)

	// 2. Try to update the archived issue (blocked)
	archivedIssue.Title = "Mutated"
	body, _ := json.Marshal(archivedIssue)
	req, _ := http.NewRequest("PUT", archivedIssuePath, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Errorf("PUT %s: expected 403 Forbidden, got %v", archivedIssuePath, rr.Code)
	}

	// 3. Try to unarchive the issue via dedicated endpoint (allowed for admin)
	unarchivePath := archivedIssuePath + unarchiveSuffix
	req, _ = http.NewRequest("POST", unarchivePath, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Errorf("POST %s: expected 200 OK, got %v", unarchivePath, rr.Code)
	}

	// 4. Create another archived issue for task tests
	archivedIssue2 := &Issue{Title: "Archived with Tasks", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), archivedIssue2)
	task := &Task{IssueID: archivedIssue2.ID, Title: "Task"}
	// Bypass nil to create a task for an archived issue for testing
	CreateTask(context.Background(), task)
	tasksOnIssue := fmt.Sprintf("/api/issues/%d/tasks", archivedIssue2.ID)
	taskPath := fmt.Sprintf("%s/%d", tasksOnIssue, task.ID)

	// 5. Try to add a task to archived issue (blocked)
	newTask := &Task{Title: testTaskTitleNew}
	body, _ = json.Marshal(newTask)
	req, _ = http.NewRequest("POST", tasksOnIssue, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Errorf("POST %s: expected 403 Forbidden, got %v", tasksOnIssue, rr.Code)
	}

	// 6. Try to update task of archived issue (blocked)
	task.Title = "Mutated Task"
	body, _ = json.Marshal(task)
	req, _ = http.NewRequest("PUT", taskPath, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Errorf("PUT %s: expected 403 Forbidden, got %v", taskPath, rr.Code)
	}

	// 7. Try to delete task of archived issue (blocked)
	req, _ = http.NewRequest("DELETE", taskPath, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Errorf("DELETE %s: expected 403 Forbidden, got %v", taskPath, rr.Code)
	}

	// 8. Try to bypass by omitting status on a *new* archived issue (blocked)
	archivedIssue3 := &Issue{Title: "Archived 3", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), archivedIssue3)
	archivedIssue3Path := apiIssueBase + strconv.Itoa(archivedIssue3.ID)

	req, _ = http.NewRequest("PUT", archivedIssue3Path, bytes.NewBufferString(`{"title":"Bypass"}`))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	// 9. Try to delete archived issue (blocked even for admin — business rule in handler)
	archivedIssue4 := &Issue{Title: "Archived 4", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), archivedIssue4)
	archivedDeletePath := apiIssueBase + strconv.Itoa(archivedIssue4.ID)

	req, _ = http.NewRequest("DELETE", archivedDeletePath, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Errorf("DELETE %s: expected 403 Forbidden, got %v", archivedDeletePath, rr.Code)
	}
}

func TestHandlersDBErrors(t *testing.T) {
	// Save original DB
	oldDB := DB
	defer func() {
		DB = oldDB
	}()

	// Create a closed DB to force errors
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB

	validIssue := `{"title":"Issue","status":"Open","project_id":1}`
	validTask := `{"title":"Task","issue_id":1}`
	validLabel := `{"name":"Label","color":"#000000"}`
	validTaskUpdate := `{"title":"Task","done":true}`

	tests := []struct {
		name    string
		method  string
		url     string
		body    string
		handler http.HandlerFunc
	}{
		{"HandleActiveIssues", "GET", apiProjects1IssuesActive, "", nil},
		{"nil", "POST", apiIssues, validIssue, nil},
		{"HandleArchivedIssues", "GET", apiProjects1IssuesArchived, "", nil},
		{"HandleIssue_GET", "GET", apiIssues1, "", nil},
		{"HandleIssue_PUT", "PUT", apiIssues1, validIssue, nil},
		{"HandleIssue_DELETE", "DELETE", apiIssues1, "", nil},
		{"HandleIssue_archive", "POST", apiIssues1Archive, "", nil},
		{"HandleIssue_unarchive", "POST", apiIssues1Unarchive, "", nil},
		{"HandleIssue_move", "POST", apiIssues1Move, `{"new_project_id":2}`, nil},
		{"nil", "POST", apiTasks, validTask, nil},
		{"HandleTask_PUT", "PUT", apiTasks1, validTaskUpdate, nil},
		{"HandleTask_DELETE", "DELETE", apiTasks1, "", nil},
		{"HandleProject_GET", "GET", apiLabels, "", nil},
		{"HandleProject_POST", "POST", apiLabels, validLabel, nil},
		{"HandleProject_DELETE", "DELETE", apiLabels1, "", nil},
		{"HandleListReleases", "GET", apiProjectReleases, "", nil},
		{"HandleCreateRelease", "POST", apiProjectReleases, `{"name":"R1"}`, nil},
		{"HandleGetRelease", "GET", apiReleases + "1", "", nil},
		{"HandlePutRelease", "PUT", apiReleases + "1", `{"name":"R1"}`, nil},
		{"HandleDeleteRelease", "DELETE", apiReleases + "1", "", nil},
		{"HandleTriggerRelease", "POST", apiReleases + "1/release", `{"archive_done":false}`, nil},
		{"HandleReopenRelease", "POST", apiReleases + "1/reopen", "", nil},
		{"HandleGetStatusConfig", "GET", apiStatusConfig, "", nil},
		{"HandleUpdateStatusConfig", "PUT", apiStatusConfig, `{"stage1_name":"Pending","stage2_name":"Working","stage3_name":"","stage4_name":""}`, nil},
		{"HandleUpdateProject", "PUT", apiProjects1, `{"name":"P1"}`, nil},
		{"HandleDeleteProject", "DELETE", apiProjectsBase + "2", "", nil},
		{"HandleListUsers", "GET", apiUsers, "", nil},
		{"HandleGetUser", "GET", apiUsers1, "", nil},
		{"HandleDeleteUser", "DELETE", apiUsersBase + "2", `{"admin_password":"x"}`, nil},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var req *http.Request
			var err error
			if tt.body != "" {
				req, err = http.NewRequest(tt.method, tt.url, bytes.NewBufferString(tt.body))
			} else {
				req, err = http.NewRequest(tt.method, tt.url, nil)
			}
			if err != nil {
				t.Fatalf("Failed to create request: %v", err)
			}
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))

			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)

			if rr.Code != http.StatusInternalServerError {
				t.Errorf("%s: handler returned wrong status code: got %v want %v",
					tt.name, rr.Code, http.StatusInternalServerError)
			}
		})
	}
}

func TestUpdateUserPassword(t *testing.T) {
	InitSecretKey("testsecret")

	user := &User{Email: "test@example.com"}

	// 1. Empty password -> No change, no error
	err := updateUserPassword(user, "")
	if err != nil {
		t.Errorf("Expected nil error for empty password, got %v", err)
	}
	if user.PasswordHash != "" {
		t.Error("Expected password hash to remain empty")
	}

	// 2. Invalid password (too short)
	err = updateUserPassword(user, "short")
	if err == nil {
		t.Error("Expected error for short password, got nil")
	}

	// 3. Valid password
	err = updateUserPassword(user, testPassword)
	if err != nil {
		t.Errorf("Expected success for valid password, got %v", err)
	}
	if user.PasswordHash == "" {
		t.Error("Expected password hash to be set")
	}
	if !CheckPassword(user.PasswordHash, testPassword) {
		t.Error("Hash validation failed")
	}
}

func TestCheckIfMatchConflict(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create issue
	issue := &Issue{Title: "Orignal", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	originalEtag := `"` + issue.UpdatedAt.UTC().Format(time.RFC3339Nano) + `"`

	// 1. No Conflict (Match)
	rr := httptest.NewRecorder()
	conflict := checkIfMatchConflict(rr, issue, originalEtag)
	if conflict {
		t.Error("Expected no conflict, got true")
	}

	// 2. Conflict (Mismatch)
	rr = httptest.NewRecorder()
	conflict = checkIfMatchConflict(rr, issue, "\"old-etag\"")
	if !conflict {
		t.Error("Expected conflict, got false")
	}
	if rr.Code != http.StatusConflict {
		t.Errorf("Expected 409 Conflict, got %d", rr.Code)
	}

	// 3. No Conflict (Match with weak ETag): a compressing reverse proxy (e.g. Traefik's
	// compress middleware) turns the ETag into W/"..." and the client sends that back.
	rr = httptest.NewRecorder()
	if checkIfMatchConflict(rr, issue, "W/"+originalEtag) {
		t.Error("Expected no conflict for weak ETag of the current version, got true")
	}

	// 4. Conflict (Mismatch with weak ETag)
	rr = httptest.NewRecorder()
	if !checkIfMatchConflict(rr, issue, `W/"old-etag"`) {
		t.Error("Expected conflict for stale weak ETag, got false")
	}
}

func TestHandlePutIssueReadOnlyArchived(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create archived issue
	issue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	path := apiIssueBase + strconv.Itoa(issue.ID)

	// Try to update title (not allowed)
	updateBody := map[string]any{
		"title":    "Updated Title",
		"status":   "Archive",
		"priority": "Normal",
	}
	body, _ := json.Marshal(updateBody)
	req := httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf("Expected 403 Forbidden for editing archived issue, got %d", rr.Code)
	}
}

func TestHandleArchiveIssue(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Active", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	path := apiIssueBase + strconv.Itoa(issue.ID) + archiveSuffix

	req := httptest.NewRequest("POST", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK for archiving issue, got %d", rr.Code)
	}
	var updated Issue
	if err := json.NewDecoder(rr.Body).Decode(&updated); err != nil {
		t.Fatal(err)
	}
	if updated.Status != StatusArchive {
		t.Errorf("Expected status %s, got %s", StatusArchive, updated.Status)
	}
}

func TestHandleArchiveIssueNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("POST", invalidIssuePath+archiveSuffix, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf("Expected 404 for archiving non-existent issue, got %d", rr.Code)
	}
}

func TestHandleArchiveIssueAlready(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Already Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	path := apiIssueBase + strconv.Itoa(issue.ID) + archiveSuffix

	req := httptest.NewRequest("POST", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 for archiving already-archived issue, got %d", rr.Code)
	}
}

func TestHandleUnarchiveIssue(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	path := apiIssueBase + strconv.Itoa(issue.ID) + unarchiveSuffix

	req := httptest.NewRequest("POST", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK for unarchiving issue, got %d", rr.Code)
	}
	var updated Issue
	if err := json.NewDecoder(rr.Body).Decode(&updated); err != nil {
		t.Fatal(err)
	}
	if updated.Status != StatusDone {
		t.Errorf("Expected status %s, got %s", StatusDone, updated.Status)
	}
}

func TestHandleUnarchiveIssueNotArchived(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Active", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	path := apiIssueBase + strconv.Itoa(issue.ID) + unarchiveSuffix

	req := httptest.NewRequest("POST", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 for unarchiving non-archived issue, got %d", rr.Code)
	}
}

func TestHandleDeleteIssueArchived(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	path := apiIssueBase + strconv.Itoa(issue.ID)

	// Archived issues cannot be deleted regardless of role (business rule in handler)
	req := httptest.NewRequest("DELETE", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf("Expected 403 Forbidden for deleting archived issue, got %d", rr.Code)
	}
}

func TestHandleUpdateUserLastSysAdminProtection(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create single sysadmin
	hash, _ := HashPassword(testPassword)
	user := &User{Email: "admin@local", Role: RoleSysAdmin, Active: true, PasswordHash: hash}
	CreateUser(context.Background(), user)
	path := apiUsersBase + strconv.Itoa(user.ID)

	// Try to demote the only sysadmin
	updateBody := map[string]any{
		"email":      "admin@local",
		"first_name": "Admin",
		"last_name":  "User",
		"role":       "user", // Demoting
		"active":     true,
	}
	body, _ := json.Marshal(updateBody)
	req := httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request for last sysadmin demotion, got %d", rr.Code)
	}
}

func TestHandlePutTaskArchivedIssue(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	task := &Task{Title: "Task", IssueID: issue.ID, Done: false}
	CreateTask(context.Background(), task)
	path := apiTasksBase + strconv.Itoa(task.ID)

	updateBody := map[string]any{
		"title":    "Updated Task",
		"issue_id": issue.ID,
		"done":     true,
	}
	body, _ := json.Marshal(updateBody)
	req := httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf("Expected 403 Forbidden for updating task of archived issue, got %d", rr.Code)
	}
}

func TestHandleDeleteTaskArchivedIssue(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	task := &Task{Title: "Task", IssueID: issue.ID, Done: false}
	CreateTask(context.Background(), task)
	path := apiTasksBase + strconv.Itoa(task.ID)

	req := httptest.NewRequest("DELETE", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf("Expected 403 Forbidden for deleting task of archived issue, got %d", rr.Code)
	}
}

func TestHandlePutIssueUnarchive(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create archived issue
	issue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	path := apiIssueBase + strconv.Itoa(issue.ID) + unarchiveSuffix

	// Unarchive via dedicated endpoint — requires admin
	req := httptest.NewRequest("POST", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK for unarchiving issue, got %d. Body: %s", rr.Code, rr.Body.String())
	}

	updated, err := GetIssueByID(context.Background(), issue.ID)
	if err != nil {
		t.Fatalf("Failed to get updated issue: %v", err)
	}
	if updated == nil {
		t.Fatal("Updated issue is nil")
	}
	if updated.Status != StatusDone {
		t.Errorf("Expected status Done, got %s", updated.Status)
	}
}

func TestHandleUpdateUserPasswordSuccess(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	const adminPass = "AdminPassword123!"
	adminHash, _ := HashPassword(adminPass)
	admin := &User{Email: "admin@t.com", PasswordHash: adminHash, Active: true, Role: RoleSysAdmin}
	CreateUser(context.Background(), admin)

	hash, _ := HashPassword("oldpass")
	user := &User{Email: "t@t.com", PasswordHash: hash, Active: true, Role: RoleUser}
	CreateUser(context.Background(), user)
	path := apiUsersBase + strconv.Itoa(user.ID)

	// Update with new password, including admin_password for confirmation
	updateBody := map[string]any{
		"email":          "t@t.com",
		"first_name":     "Test",
		"last_name":      "User",
		"password":       testPassword,
		"admin_password": adminPass,
		"role":           "user",
		"active":         true,
	}
	body, _ := json.Marshal(updateBody)
	req := httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	ctx := context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin)
	ctx = context.WithValue(ctx, contextKeyEmail, admin.Email)
	req = req.WithContext(ctx)
	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK, got %d: %s", rr.Code, rr.Body.String())
	}

	updated, _ := GetUserByID(context.Background(), user.ID)
	if !CheckPassword(updated.PasswordHash, testPassword) {
		t.Error("Password was not updated correctly")
	}
}

func TestHandleUpdateUserDeactivateRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	const adminPass = "AdminPassword123!"
	adminHash, _ := HashPassword(adminPass)
	admin := &User{Email: "admin@t.com", PasswordHash: adminHash, Active: true, Role: RoleSysAdmin}
	CreateUser(context.Background(), admin)

	hash, _ := HashPassword("oldpass")
	user := &User{Email: "t@t.com", PasswordHash: hash, Active: true, Role: RoleUser}
	CreateUser(context.Background(), user)
	path := apiUsersBase + strconv.Itoa(user.ID)

	baseBody := map[string]any{
		"email":      "t@t.com",
		"first_name": "Test",
		"last_name":  "User",
		"role":       "user",
		"active":     false, // deactivating
	}

	// Without admin_password: rejected
	body, _ := json.Marshal(baseBody)
	req := httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	ctx := context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin)
	ctx = context.WithValue(ctx, contextKeyEmail, admin.Email)
	req = req.WithContext(ctx)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	stillActive, _ := GetUserByID(context.Background(), user.ID)
	if !stillActive.Active {
		t.Error("User should not have been deactivated without admin_password confirmation")
	}

	// With wrong admin_password: rejected
	wrongBody := map[string]any{}
	maps.Copy(wrongBody, baseBody)
	wrongBody["admin_password"] = "WrongPassword123!"
	body, _ = json.Marshal(wrongBody)
	req = httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	req = req.WithContext(ctx)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request with wrong admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// With correct admin_password: succeeds
	correctBody := map[string]any{}
	maps.Copy(correctBody, baseBody)
	correctBody["admin_password"] = adminPass
	body, _ = json.Marshal(correctBody)
	req = httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	req = req.WithContext(ctx)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	deactivated, _ := GetUserByID(context.Background(), user.ID)
	if deactivated.Active {
		t.Error("User should have been deactivated after admin_password confirmation")
	}
}

func TestHandleUpdateUserReactivateRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	const adminPass = "AdminPassword123!"
	adminHash, _ := HashPassword(adminPass)
	admin := &User{Email: "admin@t.com", PasswordHash: adminHash, Active: true, Role: RoleSysAdmin}
	CreateUser(context.Background(), admin)

	hash, _ := HashPassword("oldpass")
	user := &User{Email: "t@t.com", PasswordHash: hash, Active: false, Role: RoleUser}
	CreateUser(context.Background(), user)
	path := apiUsersBase + strconv.Itoa(user.ID)

	// Without admin_password: rejected
	updateBody := map[string]any{
		"email":      "t@t.com",
		"first_name": "Test",
		"last_name":  "User",
		"role":       "user",
		"active":     true, // reactivating
	}
	body, _ := json.Marshal(updateBody)
	req := httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	ctx := context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin)
	ctx = context.WithValue(ctx, contextKeyEmail, admin.Email)
	req = req.WithContext(ctx)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// With correct admin_password: succeeds
	updateBody["admin_password"] = adminPass
	body, _ = json.Marshal(updateBody)
	req = httptest.NewRequest("PUT", path, bytes.NewBuffer(body))
	req = req.WithContext(ctx)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	reactivated, _ := GetUserByID(context.Background(), user.ID)
	if !reactivated.Active {
		t.Error("User should have been reactivated after admin_password confirmation")
	}
}

func TestHandleUpdateUserEmailChangeRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	const adminPass = "AdminPassword123!"
	adminHash, _ := HashPassword(adminPass)
	admin := &User{Email: "admin@t.com", PasswordHash: adminHash, Active: true, Role: RoleSysAdmin}
	CreateUser(context.Background(), admin)

	hash, _ := HashPassword("oldpass")
	user := &User{Email: "t@t.com", PasswordHash: hash, Active: true, Role: RoleUser}
	CreateUser(context.Background(), user)
	session, _, _, _ := CreateUserSession(context.Background(), user)
	path := apiUsersBase + strconv.Itoa(user.ID)

	put := func(body map[string]any) *httptest.ResponseRecorder {
		b, _ := json.Marshal(body)
		req := httptest.NewRequest("PUT", path, bytes.NewBuffer(b))
		ctx := context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin)
		ctx = context.WithValue(ctx, contextKeyEmail, admin.Email)
		rr := httptest.NewRecorder()
		testAPI.ServeHTTP(rr, req.WithContext(ctx))
		return rr
	}

	// Name-only change: no admin_password needed, session kept
	rr := put(map[string]any{"email": "t@t.com", "first_name": "Renamed", "last_name": "User", "role": "user", "active": true})
	if rr.Code != http.StatusOK {
		t.Fatalf("Expected 200 OK for name-only change, got %d: %s", rr.Code, rr.Body.String())
	}
	if s, _ := GetSessionByID(context.Background(), session.ID); s == nil {
		t.Fatal("Session should not be revoked on a name-only change")
	}

	baseBody := map[string]any{
		"email":      "new@t.com",
		"first_name": "Renamed",
		"last_name":  "User",
		"role":       "user",
		"active":     true,
	}

	// Without admin_password: rejected
	rr = put(baseBody)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// With wrong admin_password: rejected
	wrongBody := map[string]any{}
	maps.Copy(wrongBody, baseBody)
	wrongBody["admin_password"] = "WrongPassword123!"
	rr = put(wrongBody)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request with wrong admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// Case-only change is a login change too (emails are compared case-sensitively)
	caseBody := map[string]any{}
	maps.Copy(caseBody, baseBody)
	caseBody["email"] = "T@t.com"
	rr = put(caseBody)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request for case-only email change without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	unchanged, _ := GetUserByID(context.Background(), user.ID)
	if unchanged.Email != "t@t.com" {
		t.Errorf("Email should not have changed without admin_password confirmation, got %q", unchanged.Email)
	}

	// With correct admin_password: succeeds and revokes sessions
	correctBody := map[string]any{}
	maps.Copy(correctBody, baseBody)
	correctBody["admin_password"] = adminPass
	rr = put(correctBody)
	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	updated, _ := GetUserByID(context.Background(), user.ID)
	if updated.Email != "new@t.com" {
		t.Errorf("Email should have been updated after admin_password confirmation, got %q", updated.Email)
	}
	if s, _ := GetSessionByID(context.Background(), session.ID); s != nil {
		t.Error("Session should be revoked after an email change")
	}
}

func TestHandleUpdateSelf(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	const oldPass = "OldPassword123!"
	oldHash, _ := HashPassword(oldPass)

	// Create a user
	user := &User{
		Email:        "self@example.com",
		FirstName:    "Self",
		LastName:     "Updater",
		PasswordHash: oldHash,
		Role:         RoleUser,
		Active:       true,
	}
	CreateUser(context.Background(), user)

	// Prepare update request (change password, including current_password)
	updateData := map[string]string{
		"password":         "CorrectHorseBatteryStaple!2026",
		"current_password": oldPass,
	}
	body, _ := json.Marshal(updateData)

	req, err := http.NewRequest("PUT", apiAuthMe, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}

	// Mock context with user ID
	ctx := context.WithValue(req.Context(), contextKeyUserID, user.ID)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()

	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode, status, http.StatusOK)
	}

	// Verify password hash changed
	updatedUser, _ := GetUserByID(context.Background(), user.ID)
	if updatedUser.PasswordHash == "oldhash" {
		t.Error("expected password hash to change")
	}

	// Verify we can't change role or active status via self-update
	maliciousUpdate := map[string]any{
		"role":   RoleAdmin,
		"active": false,
	}
	body, _ = json.Marshal(maliciousUpdate)
	req, _ = http.NewRequest("PUT", apiAuthMe, bytes.NewBuffer(body))
	req = req.WithContext(ctx)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	updatedUser, _ = GetUserByID(context.Background(), user.ID)
	if updatedUser.Role != RoleUser {
		t.Error("expected role to remain User")
	}
	if !updatedUser.Active {
		t.Error("expected user to remain active")
	}
}

func TestHandleCurrentUserUnauthorized(t *testing.T) {
	req := httptest.NewRequest("GET", apiAuthMe, nil)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusUnauthorized {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusUnauthorized)
	}
}

func TestHandleUpdateSelfUserNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("PUT", apiAuthMe, bytes.NewBufferString(`{"password":"NewPassword123!"}`))
	ctx := context.WithValue(req.Context(), contextKeyUserID, 999)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req.WithContext(ctx))

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestIssueContentHash(t *testing.T) {
	deadline := CalendarDate("2025-01-15")
	assigneeID := 7
	issue := &Issue{
		Title:        "Title",
		Description:  "Desc",
		Status:       StatusOpen,
		Priority:     PriorityNormal,
		Label:        &LabelRef{ID: 42},
		AssigneeID:   &assigneeID,
		Deadline:     &deadline,
		PlannedDates: []CalendarDate{"2025-01-01"},
		ProjectID:    1,
	}

	h := issueContentHash(issue)

	// Deterministic
	if issueContentHash(issue) != h {
		t.Error("hash should be deterministic")
	}
	// Label change → different hash (covers label != nil branch)
	i2 := *issue
	i2.Label = &LabelRef{ID: 99}
	if issueContentHash(&i2) == h {
		t.Error("expected different hash when label changes")
	}
	// Deadline removal → different hash (covers deadline != nil branch)
	i3 := *issue
	i3.Deadline = nil
	if issueContentHash(&i3) == h {
		t.Error("expected different hash when deadline is removed")
	}
	// Position change → same hash (position is excluded by design)
	i4 := *issue
	i4.Position = issue.Position + 10
	if issueContentHash(&i4) != h {
		t.Error("expected same hash when only position changes")
	}
}

func TestPersistIssueUpdatePositionOnlyNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Non-existent ID → UpdateIssuePosition returns ErrIssueNotFound
	current := &Issue{ID: 9999, Title: "Test", Status: StatusOpen, ProjectID: 1}
	modified := *current
	modified.Position = current.Position + 1

	rr := httptest.NewRecorder()
	if persistIssueUpdate(context.Background(), rr, &modified, current, "test@example.com") {
		t.Error("expected false for not-found position update")
	}
	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestPersistIssueUpdatePositionOnlyDBError(t *testing.T) {
	setupTestDB()
	issue := &Issue{Title: "Test", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	oldDB := DB
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB
	defer func() { DB = oldDB }()

	modified := *issue
	modified.Position = issue.Position + 1

	rr := httptest.NewRecorder()
	if persistIssueUpdate(context.Background(), rr, &modified, issue, "test@example.com") {
		t.Error(expectedFalseDBError)
	}
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestPersistIssueUpdateContentNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Non-existent ID → UpdateIssue returns ErrIssueNotFound
	current := &Issue{ID: 9999, Title: "Test", Status: StatusOpen, ProjectID: 1}
	modified := *current
	modified.Title = "Changed"

	rr := httptest.NewRecorder()
	if persistIssueUpdate(context.Background(), rr, &modified, current, "test@example.com") {
		t.Error("expected false for not-found content update")
	}
	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestPersistIssueUpdateContentDBError(t *testing.T) {
	setupTestDB()
	issue := &Issue{Title: "Test", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	oldDB := DB
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB
	defer func() { DB = oldDB }()

	modified := *issue
	modified.Title = "Changed"

	rr := httptest.NewRecorder()
	if persistIssueUpdate(context.Background(), rr, &modified, issue, "test@example.com") {
		t.Error(expectedFalseDBError)
	}
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleUpdateSelfInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	user := &User{Email: testEmail, Role: RoleUser, Active: true}
	CreateUser(context.Background(), user)

	req := httptest.NewRequest("PUT", apiAuthMe, bytes.NewBufferString(`{invalid json}`))
	ctx := context.WithValue(req.Context(), contextKeyUserID, user.ID)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req.WithContext(ctx))

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleUpdateSelfValidationFailure(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	const currentPass = "CurrentPassword123!"
	hash, _ := HashPassword(currentPass)
	user := &User{Email: testEmail, Role: RoleUser, Active: true, PasswordHash: hash}
	CreateUser(context.Background(), user)

	// "password12345" is a common password in the blacklist; current_password is correct
	body := `{"password":"password12345","current_password":"` + currentPass + `"}`
	req := httptest.NewRequest("PUT", apiAuthMe, bytes.NewBufferString(body))
	ctx := context.WithValue(req.Context(), contextKeyUserID, user.ID)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req.WithContext(ctx))

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleUpdateSelfDBError(t *testing.T) {
	setupTestDB()
	user := &User{Email: testEmail, Role: RoleUser, Active: true}
	CreateUser(context.Background(), user)

	oldDB := DB
	defer func() { DB = oldDB }()

	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB

	req := httptest.NewRequest("PUT", apiAuthMe, bytes.NewBufferString(`{"password":"ValidPassword123!"}`))
	ctx := context.WithValue(req.Context(), contextKeyUserID, user.ID)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req.WithContext(ctx))

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleUpdateSelfNoPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	user := &User{Email: testEmail, Role: RoleUser, Active: true}
	CreateUser(context.Background(), user)

	// Empty update (no password)
	req := httptest.NewRequest("PUT", apiAuthMe, bytes.NewBufferString(`{}`))
	ctx := context.WithValue(req.Context(), contextKeyUserID, user.ID)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req.WithContext(ctx))

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
}

// --- User Assignment Handler Tests ---

func TestHandleCreateIssueSetsCreator(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	InitSecretKey("secret")

	// Create user
	user := &User{Email: "creator@test.com", FirstName: "C", LastName: "U", Role: RoleUser, Active: true}
	CreateUser(context.Background(), user)

	issue := &Issue{Title: "My Issue", Status: StatusOpen, ProjectID: 1}
	body, _ := json.Marshal(issue)

	req, _ := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	rr := httptest.NewRecorder()

	// Inject UserID and role into context (simulating AuthMiddleware)
	ctx := context.WithValue(req.Context(), contextKeyUserID, user.ID)
	ctx = context.WithValue(ctx, contextKeyRole, RoleAdmin)
	testAPI.ServeHTTP(rr, req.WithContext(ctx))

	if rr.Code != http.StatusCreated {
		t.Errorf("Expected 201 Created, got %d", rr.Code)
	}

	var created Issue
	json.NewDecoder(rr.Body).Decode(&created)

	if created.CreatorID != user.ID {
		t.Errorf("Expected CreatorID %d, got %d", user.ID, created.CreatorID)
	}
}

func TestHandleIssueUpdateAssignee(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create users
	creator := &User{Email: "c@test.com", FirstName: "C", LastName: "U", Role: RoleUser, Active: true}
	assignee := &User{Email: "a@test.com", FirstName: "A", LastName: "U", Role: RoleUser, Active: true}
	CreateUser(context.Background(), creator)
	CreateUser(context.Background(), assignee)

	issue := &Issue{Title: "Issue", Status: StatusOpen, CreatorID: creator.ID, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	// Request to assign
	issue.AssigneeID = &assignee.ID
	body, _ := json.Marshal(issue)

	req, _ := http.NewRequest("PUT", apiIssueBase+strconv.Itoa(issue.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK, got %d", rr.Code)
	}

	updated, _ := GetIssueByID(context.Background(), issue.ID)
	if updated.AssigneeID == nil || *updated.AssigneeID != assignee.ID {
		t.Errorf("Expected AssigneeID %d, got %v", assignee.ID, updated.AssigneeID)
	}
}

func TestHandleIssueCreatorReadOnly(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	creator := &User{Email: "c@test.com", FirstName: "C", LastName: "U", Role: RoleUser}
	imposter := &User{Email: "i@test.com", FirstName: "I", LastName: "U", Role: RoleUser}
	CreateUser(context.Background(), creator)
	CreateUser(context.Background(), imposter)

	issue := &Issue{Title: "Issue", Status: StatusOpen, CreatorID: creator.ID, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	// Try to change creator
	issue.CreatorID = imposter.ID
	body, _ := json.Marshal(issue)

	req, _ := http.NewRequest("PUT", apiIssueBase+strconv.Itoa(issue.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	updated, _ := GetIssueByID(context.Background(), issue.ID)
	if updated.CreatorID != creator.ID {
		t.Errorf("Expected CreatorID to remain %d, but it was changed to %d", creator.ID, updated.CreatorID)
	}
}

// TestHandlersForbidden verifies that every Can() check in handlers.go returns 403
// when the caller lacks the required role. No DB setup needed — Can() is evaluated
// before any database access in all cases.
func TestHandlersForbidden(t *testing.T) {
	tests := []struct {
		name    string
		method  string
		url     string
		role    UserRole // empty = no role in context
		handler http.HandlerFunc
	}{
		// Admin+Sysadmin actions: RoleUser must be denied
		{"DeleteIssue/user", "DELETE", apiIssues1, RoleUser, nil},
		{"ArchiveIssue/user", "POST", apiIssues1Archive, RoleUser, nil},
		{"UnarchiveIssue/user", "POST", apiIssues1Unarchive, RoleUser, nil},

		// Admin-only actions: RoleUser must be denied
		{"CreateLabel/user", "POST", apiLabels, RoleUser, nil},
		{"DeleteLabel/user", "DELETE", apiLabels1, RoleUser, nil},
		{"CreateUser/user", "POST", apiUsers, RoleUser, nil},
		{"UpdateUser/user", "PUT", apiUsers1, RoleUser, nil},
		{"DeleteUser/user", "DELETE", apiUsers1, RoleUser, nil},

		// Sysadmin-only actions: RoleAdmin must also be denied
		{"CreateUser/admin", "POST", apiUsers, RoleAdmin, nil},
		{"UpdateUser/admin", "PUT", apiUsers1, RoleAdmin, nil},
		{"DeleteUser/admin", "DELETE", apiUsers1, RoleAdmin, nil},

		// All role-gated actions: no role must be denied
		{"ListIssues/noRole", "GET", apiProjects1IssuesActive, "", nil},
		{"ListArchivedIssues/noRole", "GET", apiProjects1IssuesArchived, "", nil},
		{"GetIssue/noRole", "GET", apiIssues1, "", nil},
		{"UpdateIssue/noRole", "PUT", apiIssues1, "", nil},
		{"DeleteIssue/noRole", "DELETE", apiIssues1, "", nil},
		{"ArchiveIssue/noRole", "POST", apiIssues1Archive, "", nil},
		{"UnarchiveIssue/noRole", "POST", apiIssues1Unarchive, "", nil},
		{"CreateIssue/noRole", "POST", apiIssues, "", nil},
		{"CreateTask/noRole", "POST", apiTasks, "", nil},
		{"UpdateTask/noRole", "PUT", apiTasks1, "", nil},
		{"DeleteTask/noRole", "DELETE", apiTasks1, "", nil},
		{"ListLabels/noRole", "GET", apiLabels, "", nil},
		{"CreateLabel/noRole", "POST", apiLabels, "", nil},
		{"DeleteLabel/noRole", "DELETE", apiLabels1, "", nil},
		{"ListUsers/noRole", "GET", apiUsers, "", nil},
		{"CreateUser/noRole", "POST", apiUsers, "", nil},
		{"GetUser/noRole", "GET", apiUsers1, "", nil},
		{"UpdateUser/noRole", "PUT", apiUsers1, "", nil},
		{"DeleteUser/noRole", "DELETE", apiUsers1, "", nil},

		// Sysadmin-only project mutations: RoleUser must be denied
		{"CreateProject/user", "POST", apiProjects, RoleUser, nil},
		{"UpdateProject/user", "PUT", apiProjects1, RoleUser, nil},
		{"DeleteProject/user", "DELETE", apiProjects1, RoleUser, nil},

		// Sysadmin-only project mutations: RoleAdmin must also be denied
		{"CreateProject/admin", "POST", apiProjects, RoleAdmin, nil},
		{"UpdateProject/admin", "PUT", apiProjects1, RoleAdmin, nil},
		{"DeleteProject/admin", "DELETE", apiProjects1, RoleAdmin, nil},

		// Project actions: no role must deny everything
		{"ListProjects/noRole", "GET", apiProjects, "", nil},
		{"CreateProject/noRole", "POST", apiProjects, "", nil},
		{"UpdateProject/noRole", "PUT", apiProjects1, "", nil},
		{"DeleteProject/noRole", "DELETE", apiProjects1, "", nil},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.url, nil)
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, tt.role))
			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)
			if rr.Code != http.StatusForbidden {
				t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
			}
		})
	}
}

// failWriter simulates a http.ResponseWriter that fails on Write.
// This allows us to test the error handling paths where json.Encode fails due to write errors.
type failWriter struct {
	http.ResponseWriter
}

func (fw *failWriter) Write(p []byte) (n int, err error) {
	return 0, errors.New("simulated write failure")
}

func TestHandlersJSONEncodingErrors(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Helper to create admin context
	adminCtx := func(bg context.Context) context.Context {
		// We need a user in DB for context lookups often
		return context.WithValue(bg, contextKeyRole, RoleSysAdmin)
	}

	// Create dummy data for tests
	issue := &Issue{Title: "Issue 1", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)
	archivedIssue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), archivedIssue)

	task := &Task{Title: "Task 1", IssueID: issue.ID}
	CreateTask(context.Background(), task)

	label := &Label{Name: "Label 1", Color: "#000", ProjectID: 1}
	CreateLabel(context.Background(), label)

	// Create Admin User
	adminEmail := "admin@test.local"
	hash, _ := HashPassword("password")
	admin := &User{Email: adminEmail, FirstName: "Admin", LastName: "User", PasswordHash: hash, Role: RoleAdmin, Active: true}
	CreateUser(context.Background(), admin)

	// Create Session for Auth tests
	_, accessToken, refreshToken, _ := CreateUserSession(context.Background(), admin)

	// Common body payloads
	issueBody, _ := json.Marshal(&Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1})
	taskBody, _ := json.Marshal(&Task{Title: testTaskTitleNew, IssueID: issue.ID})
	labelBody, _ := json.Marshal(&Label{Name: "New Label", Color: "#FFF"})
	loginBody, _ := json.Marshal(loginRequest{Email: adminEmail, Password: "password"})
	userBody, _ := json.Marshal(userRequest{Email: "new@test.local", FirstName: "N", LastName: "U", Role: RoleUser, Active: true, Password: "pass"})
	updateSelfBody, _ := json.Marshal(userRequest{Password: "newpass"}) // Only password for self update

	tests := []struct {
		name    string
		method  string
		url     string
		body    []byte
		handler http.HandlerFunc
		setup   func(r *http.Request) *http.Request
	}{
		// --- Issue Handlers ---
		{
			name:    "nil",
			method:  "POST",
			url:     apiIssues,
			body:    issueBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				// We need UserID in context for creator
				ctx := context.WithValue(r.Context(), contextKeyRole, RoleAdmin)
				ctx = context.WithValue(ctx, contextKeyUserID, admin.ID)
				return r.WithContext(ctx)
			},
		},
		{
			name:    "HandleActiveIssues",
			method:  "GET",
			url:     apiProjects1IssuesActive,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleArchivedIssues",
			method:  "GET",
			url:     apiProjects1IssuesArchived,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleIssue_GET",
			method:  "GET",
			url:     fmt.Sprintf("/api/issues/%d", issue.ID),
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleIssue_PUT",
			method:  "PUT",
			url:     fmt.Sprintf("/api/issues/%d", issue.ID),
			body:    issueBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				ctx := context.WithValue(r.Context(), contextKeyRole, RoleAdmin)
				ctx = context.WithValue(ctx, contextKeyUserID, admin.ID) // For updater ID
				return r.WithContext(ctx)
			},
		},
		{
			name:    "HandleIssue_Archive",
			method:  "POST",
			url:     fmt.Sprintf("/api/issues/%d/archive", issue.ID),
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleIssue_Unarchive",
			method:  "POST",
			url:     fmt.Sprintf("/api/issues/%d/unarchive", archivedIssue.ID),
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},

		// --- Task Handlers ---
		{
			name:    "nil",
			method:  "POST",
			url:     "/api/tasks",
			body:    taskBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleTask_PUT",
			method:  "PUT",
			url:     fmt.Sprintf("/api/tasks/%d", task.ID),
			body:    taskBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},

		// --- Label Handlers ---
		{
			name:    "HandleProject_GET",
			method:  "GET",
			url:     apiLabels,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleProject_POST",
			method:  "POST",
			url:     apiLabels,
			body:    labelBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},

		// --- Auth Handlers ---
		{
			name:    "HandleLogin",
			method:  "POST",
			url:     "/api/auth/login",
			body:    loginBody,
			handler: HandleLogin,
		},
		{
			name:    "HandleLogout",
			method:  "POST",
			url:     "/api/auth/logout",
			handler: HandleLogout,
			setup: func(r *http.Request) *http.Request {
				// Add cookies
				r.AddCookie(&http.Cookie{Name: cookieAccessToken, Value: accessToken})
				r.AddCookie(&http.Cookie{Name: cookieRefreshToken, Value: refreshToken})
				return r
			},
		},
		{
			name:    "HandleRefresh",
			method:  "POST",
			url:     "/api/auth/refresh",
			handler: HandleRefresh,
			setup: func(r *http.Request) *http.Request {
				// Add refresh cookie
				r.AddCookie(&http.Cookie{Name: cookieRefreshToken, Value: refreshToken})
				return r
			},
		},
		{
			name:    "HandleCurrentUser_GET",
			method:  "GET",
			url:     apiAuthMe,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(context.WithValue(r.Context(), contextKeyUserID, admin.ID))
			},
		},
		{
			name:    "HandleCurrentUser_PUT",
			method:  "PUT",
			url:     apiAuthMe,
			body:    updateSelfBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(context.WithValue(r.Context(), contextKeyUserID, admin.ID))
			},
		},

		// --- User Management Handlers ---
		{
			name:    "HandleUsers_GET",
			method:  "GET",
			url:     "/api/users",
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleUsers_POST",
			method:  "POST",
			url:     "/api/users",
			body:    userBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleUser_GET",
			method:  "GET",
			url:     fmt.Sprintf("/api/users/%d", admin.ID),
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
		{
			name:    "HandleUser_PUT",
			method:  "PUT",
			url:     fmt.Sprintf("/api/users/%d", admin.ID),
			body:    userBody,
			handler: nil,
			setup: func(r *http.Request) *http.Request {
				return r.WithContext(adminCtx(r.Context()))
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var req *http.Request
			var err error
			if tt.body != nil {
				req, err = http.NewRequest(tt.method, tt.url, bytes.NewBuffer(tt.body))
			} else {
				req, err = http.NewRequest(tt.method, tt.url, nil)
			}
			if err != nil {
				t.Fatal(err)
			}

			if tt.setup != nil {
				req = tt.setup(req)
			}

			rr := httptest.NewRecorder()
			// Wrap the recorder with our failWriter to intercept Write and return error
			fw := &failWriter{ResponseWriter: rr}

			testAPI.ServeHTTP(fw, req)

			// We expect the handler to have tried to write the JSON response, failed, and logged an error.
			// Since we mock Write returning error, we check if the code completed without panic.
			// Ideally we would check logs, but standard test logger capture is sufficient coverage.
			// The handler effectively swallows the write error (logging it), so it won't crash.
		})
	}
}

func TestCheckAssignee(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create an active user
	activeUser := &User{Email: "active@example.com", Active: true}
	if err := CreateUser(context.Background(), activeUser); err != nil {
		t.Fatalf("Failed to create active user: %v", err)
	}

	// Create an inactive user
	inactiveUser := &User{Email: "inactive@example.com", Active: false}
	if err := CreateUser(context.Background(), inactiveUser); err != nil {
		t.Fatalf("Failed to create inactive user: %v", err)
	}

	tests := []struct {
		name         string
		issue        *Issue
		current      *Issue
		expectedRes  bool
		expectedCode int
	}{
		{
			name:         "Nil AssigneeID",
			issue:        &Issue{AssigneeID: nil},
			current:      nil,
			expectedRes:  true,
			expectedCode: http.StatusOK,
		},
		{
			name:         "New Active Assignee",
			issue:        &Issue{AssigneeID: &activeUser.ID},
			current:      nil,
			expectedRes:  true,
			expectedCode: http.StatusOK,
		},
		{
			name:         "New Inactive Assignee",
			issue:        &Issue{AssigneeID: &inactiveUser.ID},
			current:      nil,
			expectedRes:  false,
			expectedCode: http.StatusBadRequest,
		},
		{
			name:         "Non-existent Assignee",
			issue:        &Issue{AssigneeID: new(999)},
			current:      nil,
			expectedRes:  false,
			expectedCode: http.StatusBadRequest,
		},
		{
			name:         "Same Assignee (now inactive)",
			issue:        &Issue{AssigneeID: &inactiveUser.ID},
			current:      &Issue{AssigneeID: &inactiveUser.ID},
			expectedRes:  true,
			expectedCode: http.StatusOK,
		},
		{
			name:         "Same Assignee (now active)",
			issue:        &Issue{AssigneeID: &activeUser.ID},
			current:      &Issue{AssigneeID: &activeUser.ID},
			expectedRes:  true,
			expectedCode: http.StatusOK,
		},
		{
			name:         "Changed to Active Assignee",
			issue:        &Issue{AssigneeID: &activeUser.ID},
			current:      &Issue{AssigneeID: &inactiveUser.ID},
			expectedRes:  true,
			expectedCode: http.StatusOK,
		},
		{
			name:         "Changed to Inactive Assignee",
			issue:        &Issue{AssigneeID: &inactiveUser.ID},
			current:      &Issue{AssigneeID: &activeUser.ID},
			expectedRes:  false,
			expectedCode: http.StatusBadRequest,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := httptest.NewRecorder()
			res := checkAssignee(context.Background(), rr, tt.issue, tt.current, testAssigneeEmail)
			if res != tt.expectedRes {
				t.Errorf(expectedResMsg, tt.expectedRes, res)
			}
			if !tt.expectedRes && rr.Code != tt.expectedCode {
				t.Errorf(expectedCodeMsg, tt.expectedCode, rr.Code)
			}
		})
	}
}

func TestCheckAssigneeDBError(t *testing.T) {
	oldDB := DB
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB
	defer func() { DB = oldDB }()

	id := 1
	issue := &Issue{AssigneeID: &id}
	rr := httptest.NewRecorder()
	res := checkAssignee(context.Background(), rr, issue, nil, testAssigneeEmail)
	if res {
		t.Error(expectedFalseDBError)
	}
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}

	// Test Same Assignee error case
	rr = httptest.NewRecorder()
	res = checkAssignee(context.Background(), rr, issue, &Issue{AssigneeID: &id}, testAssigneeEmail)
	if res {
		t.Error(expectedFalseDBError)
	}
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestCheckLabel(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	label := &Label{Name: "Bug", Color: "#FF0000", ProjectID: 1}
	if err := CreateLabel(context.Background(), label); err != nil {
		t.Fatalf("Failed to create label: %v", err)
	}

	tests := []struct {
		name         string
		issue        *Issue
		expectedRes  bool
		expectedCode int
	}{
		{
			name:         "Nil Label",
			issue:        &Issue{Label: nil},
			expectedRes:  true,
			expectedCode: http.StatusOK,
		},
		{
			name:         "Existent Label",
			issue:        &Issue{Label: &LabelRef{ID: label.ID}, ProjectID: 1},
			expectedRes:  true,
			expectedCode: http.StatusOK,
		},
		{
			name:         "Non-existent Label",
			issue:        &Issue{Label: &LabelRef{ID: 999}},
			expectedRes:  false,
			expectedCode: http.StatusBadRequest,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := httptest.NewRecorder()
			res := checkLabel(context.Background(), rr, tt.issue, testAssigneeEmail)
			if res != tt.expectedRes {
				t.Errorf(expectedResMsg, tt.expectedRes, res)
			}
			if !tt.expectedRes && rr.Code != tt.expectedCode {
				t.Errorf(expectedCodeMsg, tt.expectedCode, rr.Code)
			}
		})
	}
}

func TestCheckLabelDBError(t *testing.T) {
	oldDB := DB
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB
	defer func() { DB = oldDB }()

	issue := &Issue{Label: &LabelRef{ID: 1}}
	rr := httptest.NewRecorder()
	res := checkLabel(context.Background(), rr, issue, testAssigneeEmail)
	if res {
		t.Error(expectedFalseDBError)
	}
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleListProjects(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	CreateProject(context.Background(), &Project{Name: "Proj 1"})

	req, _ := http.NewRequest("GET", apiProjects, nil)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode, status, http.StatusOK)
	}

	var projects []Project
	json.NewDecoder(rr.Body).Decode(&projects)
	// Seed 1 (default) + ours
	if len(projects) != 2 {
		t.Errorf("expected 2 projects, got %d", len(projects))
	}
}

func TestHandleCreateProject(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p := Project{Name: "New Proj"}
	body, _ := json.Marshal(p)

	req, _ := http.NewRequest("POST", apiProjects, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusCreated {
		t.Errorf(wrongStatusCode, status, http.StatusCreated)
	}

	var created Project
	json.NewDecoder(rr.Body).Decode(&created)
	if created.Name != "new proj" {
		t.Errorf("expected 'new proj', got '%s'", created.Name)
	}
}

func TestHandleProjectUpdate(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p := &Project{Name: "Old"}
	CreateProject(context.Background(), p)

	p.Name = "New"
	body, _ := json.Marshal(p)

	path := apiProjectsBase + strconv.Itoa(p.ID)
	req, _ := http.NewRequest("PUT", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode, status, http.StatusOK)
	}
}

func TestHandleProjectDelete(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	p := &Project{Name: toDelete}
	CreateProject(context.Background(), p)

	path := apiProjectsBase + strconv.Itoa(p.ID)
	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req, _ := http.NewRequest("DELETE", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf(wrongStatusCode, status, http.StatusOK)
	}

	// Verify it's gone
	p2, _ := GetProjectByID(context.Background(), p.ID)
	if p2 != nil {
		t.Error("expected project to be deleted")
	}
}

func TestHandleProjectDeleteDefaultBlocked(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, _ := http.NewRequest("DELETE", apiProjects1, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
	if body := strings.TrimSpace(rr.Body.String()); body != errMsgDefaultProject {
		t.Errorf("body = %q, want %q", body, errMsgDefaultProject)
	}
}

// Only deleting the default project is blocked; renaming it is allowed.
func TestHandleProjectUpdateDefaultAllowed(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(&Project{ID: DefaultProjectID, Name: "renamed"})
	req, _ := http.NewRequest("PUT", apiProjects1, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Fatalf(wrongStatusCode, status, http.StatusOK)
	}
	p, err := GetProjectByID(context.Background(), DefaultProjectID)
	if err != nil || p.Name != "renamed" {
		t.Errorf("default project = %+v, %v; want name renamed", p, err)
	}
}

func TestHandleProjectDeleteWithIssuesBlocked(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	p := &Project{Name: "Has Issues"}
	CreateProject(context.Background(), p)
	CreateIssue(context.Background(), &Issue{Title: "I1", ProjectID: p.ID})

	path := apiProjectsBase + strconv.Itoa(p.ID)
	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req, _ := http.NewRequest("DELETE", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, status, http.StatusBadRequest)
	}
}

func TestHandleProjectsMethodNotAllowed(t *testing.T) {
	req := httptest.NewRequest("PATCH", apiProjects, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestHandleProjectMethodNotAllowed(t *testing.T) {
	req := httptest.NewRequest("GET", apiProjects1, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestHandleProjectInvalidID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("PUT", apiProjectsBase+"abc", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleCreateProjectInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("POST", apiProjects, bytes.NewBufferString(invalidJSON))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	handleCreateProject(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleCreateProjectValidationFailure(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(Project{Name: ""})
	req := httptest.NewRequest("POST", apiProjects, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	handleCreateProject(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleCreateProjectDuplicateName(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	CreateProject(context.Background(), &Project{Name: "dupe"})

	body, _ := json.Marshal(Project{Name: "Dupe"})
	req := httptest.NewRequest("POST", apiProjects, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	handleCreateProject(rr, req)
	if rr.Code != http.StatusConflict {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusConflict)
	}
}

func TestHandleUpdateProjectInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p := &Project{Name: "Upd"}
	CreateProject(context.Background(), p)

	req := httptest.NewRequest("PUT", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBufferString(invalidJSON))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleUpdateProjectValidationFailure(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p := &Project{Name: "Upd"}
	CreateProject(context.Background(), p)

	body, _ := json.Marshal(Project{Name: ""})
	req := httptest.NewRequest("PUT", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleUpdateProjectNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(Project{Name: "Ghost"})
	req := httptest.NewRequest("PUT", apiProjectsBase+"999", bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleUpdateProjectDuplicateName(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	CreateProject(context.Background(), &Project{Name: "existing"})
	p := &Project{Name: "torename"}
	CreateProject(context.Background(), p)

	body, _ := json.Marshal(Project{Name: "Existing"})
	req := httptest.NewRequest("PUT", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusConflict {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusConflict)
	}
}

func TestHandleDeleteProjectRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	p := &Project{Name: "ToDeleteProtected"}
	CreateProject(context.Background(), p)
	path := apiProjectsBase + strconv.Itoa(p.ID)

	// No admin_password: rejected, project not deleted
	req := httptest.NewRequest("DELETE", path, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if p2, _ := GetProjectByID(context.Background(), p.ID); p2 == nil {
		t.Error("Project should not have been deleted without admin_password confirmation")
	}

	// Wrong admin_password: rejected
	body, _ := json.Marshal(map[string]string{"admin_password": "WrongPassword123!"})
	req = httptest.NewRequest("DELETE", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request with wrong admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// Correct admin_password: succeeds
	body, _ = json.Marshal(map[string]string{"admin_password": testPassword})
	req = httptest.NewRequest("DELETE", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if p2, _ := GetProjectByID(context.Background(), p.ID); p2 != nil {
		t.Error("Project should have been deleted after admin_password confirmation")
	}
}

func TestHandleDeleteProjectNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	p := &Project{Name: "GoneProject"}
	CreateProject(context.Background(), p)
	path := apiProjectsBase + strconv.Itoa(p.ID)
	DeleteProject(context.Background(), p.ID) // pre-delete so the handler hits ErrProjectNotFound

	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req := httptest.NewRequest("DELETE", path, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

// ── Project-scoped issue endpoint tests ─────────────────────────────────────

func TestHandleProjectActiveIssuesGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	CreateIssue(context.Background(), &Issue{Title: "Active Issue", Status: StatusTodo, ProjectID: 1})

	req := httptest.NewRequest("GET", apiProjects1IssuesActive, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var issues []Issue
	if err := json.NewDecoder(rr.Body).Decode(&issues); err != nil {
		t.Fatal(err)
	}
	if len(issues) != 1 {
		t.Errorf("expected 1 issue, got %d", len(issues))
	}
}

func TestHandleProjectArchivedIssuesGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	i := &Issue{Title: "Archived Issue", Status: StatusArchive, ProjectID: 1}
	CreateIssue(context.Background(), i)

	req := httptest.NewRequest("GET", apiProjects1IssuesArchived, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var issues []Issue
	if err := json.NewDecoder(rr.Body).Decode(&issues); err != nil {
		t.Fatal(err)
	}
	if len(issues) != 1 {
		t.Errorf("expected 1 archived issue, got %d", len(issues))
	}
}

func TestHandleProjectIssuesInvalidID(t *testing.T) {
	req := httptest.NewRequest("GET", "/api/projects/abc/issues/active", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleProjectIssuesNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("GET", "/api/projects/999/issues/active", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleProjectIssuesActiveMethodNotAllowed(t *testing.T) {
	req := httptest.NewRequest("POST", apiProjects1IssuesActive, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestHandleProjectIssuesForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("GET", apiProjects1IssuesActive, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, ""))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

// ── line 367: checkProject failure path in handlePutIssue ────────────────────

// PUT /api/issues/{iId} with another project_id in the body keeps the issue in
// its project: only POST .../move moves an issue.
func TestHandleUpdateIssueBodyCannotChangeProject(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p2 := &Project{Name: "P2"}
	if err := CreateProject(context.Background(), p2); err != nil {
		t.Fatalf("CreateProject: %v", err)
	}
	issue := &Issue{Title: "Test", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	body, _ := json.Marshal(&Issue{Title: "Updated", Status: StatusOpen, ProjectID: p2.ID})
	req := httptest.NewRequest("PUT", apiIssueBase+strconv.Itoa(issue.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	persisted, _ := GetIssueByID(context.Background(), issue.ID)
	if persisted.ProjectID != 1 || persisted.Title != "Updated" {
		t.Errorf("got project %d and title %q, want project 1 and the new title", persisted.ProjectID, persisted.Title)
	}
}

// ── lines 1347, 1353: nil dispatcher success paths ────────────────

func TestHandleProjectsGetDispatch(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("GET", apiProjects, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
}

func TestHandleProjectsPostDispatch(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(Project{Name: "Dispatched"})
	req := httptest.NewRequest("POST", apiProjects, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusCreated {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusCreated)
	}
}

// ── lines 1361-1366: handleListProjects DB error ─────────────────────────────

func TestHandleListProjectsDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	oldDB := DB
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB
	defer func() { DB = oldDB }()

	req := httptest.NewRequest("GET", apiProjects, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	handleListProjects(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── lines 1369-1371: handleListProjects json encode error ────────────────────

func TestHandleListProjectsEncodeError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("GET", apiProjects, nil)
	handleListProjects(&failWriter{ResponseWriter: httptest.NewRecorder()}, req)
	// no panic is the assertion; error branch executes the slog.Error
}

// ── lines 1388-1390: handleCreateProject generic DB error ────────────────────

func TestHandleCreateProjectDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	oldDB := DB
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()
	DB = closedDB
	defer func() { DB = oldDB }()

	body, _ := json.Marshal(Project{Name: "Fail"})
	req := httptest.NewRequest("POST", apiProjects, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	handleCreateProject(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── lines 1396-1398: handleCreateProject json encode error ───────────────────

func TestHandleCreateProjectEncodeError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(Project{Name: "EncodeErr"})
	req := httptest.NewRequest("POST", apiProjects, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	handleCreateProject(&failWriter{ResponseWriter: httptest.NewRecorder()}, req)
}

// ── lines 1425-1426: nil unknown sub-resource ──────────────────────

func TestHandleProjectUnknownSubResource(t *testing.T) {
	req := httptest.NewRequest("GET", apiProjectsBase+"1/unknown", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

// ── lines 1478-1482: handleProjectActiveIssues DB error from GetActiveIssuesByProject

func TestHandleProjectActiveIssuesDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Drop issues table so projectExists (queries projects) succeeds
	// but GetActiveIssuesByProject (queries issues) fails.
	if _, err := DB.Exec(dropIssuesTable); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest("GET", apiProjects1IssuesActive, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── lines 1491-1494: handleProjectArchivedIssues method not allowed ──────────

func TestHandleProjectArchivedIssuesMethodNotAllowed(t *testing.T) {
	req := httptest.NewRequest("POST", apiProjects1IssuesArchived, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

// ── lines 1504-1507: handleProjectArchivedIssues project not found ───────────

func TestHandleProjectArchivedIssuesNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("GET", "/api/projects/999/issues/archived", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

// ── lines 1510-1514: handleProjectArchivedIssues DB error from GetArchivedIssuesByProject

func TestHandleProjectArchivedIssuesDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Drop issues table so projectExists succeeds but GetArchivedIssuesByProject fails.
	if _, err := DB.Exec(dropIssuesTable); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest("GET", apiProjects1IssuesArchived, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── handleProjectOpenIssues tests ────────────────────────────────────────────

func TestHandleProjectOpenIssuesSuccess(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	project := &Project{Name: "Test Project"}
	CreateProject(context.Background(), project)
	open := &Issue{Title: "Open Issue", Status: StatusOpen, ProjectID: project.ID}
	active := &Issue{Title: "Todo Issue", Status: StatusTodo, ProjectID: project.ID}
	CreateIssue(context.Background(), open)
	CreateIssue(context.Background(), active)

	req := httptest.NewRequest("GET", apiProjectsBase+strconv.Itoa(project.ID)+"/issues/open", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var issues []Issue
	if err := json.NewDecoder(rr.Body).Decode(&issues); err != nil {
		t.Fatal(err)
	}
	if len(issues) != 1 {
		t.Errorf("expected 1 open issue, got %d", len(issues))
	}
	if issues[0].Status != StatusOpen {
		t.Errorf("expected status Open, got %s", issues[0].Status)
	}
}

func TestHandleProjectOpenIssuesMethodNotAllowed(t *testing.T) {
	req := httptest.NewRequest("POST", apiProjects1IssuesOpen, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestHandleProjectOpenIssuesForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("GET", apiProjects1IssuesOpen, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, ""))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

func TestHandleProjectOpenIssuesNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req := httptest.NewRequest("GET", "/api/projects/999/issues/open", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleProjectOpenIssuesDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	if _, err := DB.Exec(dropIssuesTable); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest("GET", apiProjects1IssuesOpen, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleProjectOpenIssuesProjectExistsDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Drop projects table so projectExists fails with a DB error.
	if _, err := DB.Exec(dropProjectsTable); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest("GET", apiProjects1IssuesOpen, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleProjectOpenIssuesTasksDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Create an open issue so the query returns rows, then drop the tasks table
	// so getTasksForIssues fails inside GetOpenIssuesByProject.
	CreateIssue(context.Background(), &Issue{Title: "Open Issue", Status: StatusOpen, ProjectID: 1})
	if _, err := DB.Exec("DROP TABLE tasks"); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest("GET", apiProjects1IssuesOpen, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── TestGetActiveIssuesByProject excludes Open status ────────────────────────

func TestGetActiveIssuesByProjectExcludesOpen(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	project := &Project{Name: "Test Project"}
	CreateProject(context.Background(), project)
	openIssue := &Issue{Title: "Open Issue", Status: StatusOpen, ProjectID: project.ID}
	todoIssue := &Issue{Title: "Todo Issue", Status: StatusTodo, ProjectID: project.ID}
	CreateIssue(context.Background(), openIssue)
	CreateIssue(context.Background(), todoIssue)

	issues, err := GetActiveIssuesByProject(context.Background(), project.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, i := range issues {
		if i.Status == StatusOpen {
			t.Errorf("GetActiveIssuesByProject returned an Open issue (id=%d)", i.ID)
		}
	}
	if len(issues) != 1 {
		t.Errorf("expected 1 active issue, got %d", len(issues))
	}
}

// ── lines 1542-1544: handleUpdateProject generic DB error ────────────────────

func TestHandleUpdateProjectDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p := &Project{Name: "ToCorrupt"}
	CreateProject(context.Background(), p)

	// Drop projects table so UpdateProject fails with a generic DB error
	// (not ErrProjectNotFound or ErrDuplicateProjectName).
	if _, err := DB.Exec(dropProjectsTable); err != nil {
		t.Fatal(err)
	}

	body, _ := json.Marshal(Project{Name: "NewName"})
	req := httptest.NewRequest("PUT", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── lines 1549-1551: handleUpdateProject json encode error ───────────────────

func TestHandleUpdateProjectEncodeError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p := &Project{Name: "EncodeErrUpd"}
	CreateProject(context.Background(), p)

	body, _ := json.Marshal(Project{Name: "EncodeErrUpd2"})
	req := httptest.NewRequest("PUT", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	handleUpdateProject(&failWriter{ResponseWriter: httptest.NewRecorder()}, req, p.ID)
}

// ── lines 1566-1570: handleDeleteProject CountIssuesByProject DB error ───────

func TestHandleDeleteProjectCountDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	p := &Project{Name: "CountFail"}
	CreateProject(context.Background(), p)

	// Drop issues table so CountIssuesByProject fails.
	if _, err := DB.Exec(dropIssuesTable); err != nil {
		t.Fatal(err)
	}

	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req := httptest.NewRequest("DELETE", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── lines 1583-1585: handleDeleteProject generic DeleteProject DB error ───────

func TestHandleDeleteProjectGenericDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	p := &Project{Name: "DeleteFail"}
	CreateProject(context.Background(), p)

	// Drop projects table so DeleteProject fails with a generic error.
	// CountIssuesByProject still works because it queries the issues table.
	if _, err := DB.Exec(dropProjectsTable); err != nil {
		t.Fatal(err)
	}

	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req := httptest.NewRequest("DELETE", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// ── lines 1591-1593: handleDeleteProject json encode error ───────────────────

func TestHandleDeleteProjectEncodeError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleSysAdmin})

	p := &Project{Name: "EncodeErrDel"}
	CreateProject(context.Background(), p)

	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req := httptest.NewRequest("DELETE", apiProjectsBase+strconv.Itoa(p.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	handleDeleteProject(&failWriter{ResponseWriter: httptest.NewRecorder()}, req, p.ID)
}

func TestProjectNameCaseNormalisation(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	// Creating "Default" should be stored as "default" (id=1 seeded at startup)
	p := Project{Name: "MyProject"}
	body, _ := json.Marshal(p)
	req := httptest.NewRequest("POST", apiProjects, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyEmail, testAssigneeEmail))
	rr := httptest.NewRecorder()
	handleCreateProject(rr, req)
	if rr.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d", rr.Code)
	}
	var created Project
	json.NewDecoder(rr.Body).Decode(&created)
	if created.Name != "myproject" {
		t.Errorf("expected name 'myproject', got '%s'", created.Name)
	}

	// Creating "MYPROJECT" (same in lowercase) should return 409
	body2, _ := json.Marshal(Project{Name: "MYPROJECT"})
	req2 := httptest.NewRequest("POST", apiProjects, bytes.NewBuffer(body2))
	req2 = req2.WithContext(context.WithValue(req2.Context(), contextKeyEmail, testAssigneeEmail))
	rr2 := httptest.NewRecorder()
	handleCreateProject(rr2, req2)
	if rr2.Code != http.StatusConflict {
		t.Errorf("expected 409 for duplicate name, got %d", rr2.Code)
	}
}

// ---------------------------------------------------------------------------
// handleProjectStatusConfig
// ---------------------------------------------------------------------------

const apiStatusConfig = "/api/projects/1/statusconfig"

func TestHandleProjectStatusConfigGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("GET", apiStatusConfig, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var cfg StatusConfig
	if err := json.NewDecoder(rr.Body).Decode(&cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Stage1Name != "Pending" || cfg.Stage2Name != "Working" {
		t.Errorf("expected default config, got %+v", cfg)
	}
}

func TestHandleProjectStatusConfigGetCustomValues(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	UpsertStatusConfig(context.Background(), &StatusConfig{ProjectID: 1, Stage1Name: "Review", Stage2Name: "QA", Stage3Name: "Staging"})

	req, err := http.NewRequest("GET", apiStatusConfig, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var cfg StatusConfig
	if err := json.NewDecoder(rr.Body).Decode(&cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Stage1Name != "Review" || cfg.Stage2Name != "QA" || cfg.Stage3Name != "Staging" {
		t.Errorf("unexpected config: %+v", cfg)
	}
}

func TestHandleProjectStatusConfigGetForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("GET", apiStatusConfig, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Empty UserRole → no permissions → 403
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, UserRole("")))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

func TestHandleProjectStatusConfigGetDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE project_status_config")

	req, err := http.NewRequest("GET", apiStatusConfig, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleProjectStatusConfigPut(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	payload := StatusConfig{Stage1Name: "Review", Stage2Name: "QA", Stage3Name: "", Stage4Name: ""}
	body, _ := json.Marshal(payload)

	req, err := http.NewRequest("PUT", apiStatusConfig, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin)
	ctx = context.WithValue(ctx, contextKeyEmail, testAssigneeEmail)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var resp StatusConfig
	if err := json.NewDecoder(rr.Body).Decode(&resp); err != nil {
		t.Fatal(err)
	}
	if resp.Stage1Name != "Review" || resp.Stage2Name != "QA" {
		t.Errorf("unexpected response config: %+v", resp)
	}
	if resp.ProjectID != 1 {
		t.Errorf("expected ProjectID 1 in response, got %d", resp.ProjectID)
	}
}

func TestHandleProjectStatusConfigPutForbiddenUser(t *testing.T) {
	payload := StatusConfig{Stage1Name: "Review"}
	body, _ := json.Marshal(payload)

	req, err := http.NewRequest("PUT", apiStatusConfig, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

func TestHandleProjectStatusConfigPutInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, err := http.NewRequest("PUT", apiStatusConfig, bytes.NewBufferString(invalidJSON))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleProjectStatusConfigPutValidationFails(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	payload := StatusConfig{Stage1Name: "Bad!Name"}
	body, _ := json.Marshal(payload)

	req, err := http.NewRequest("PUT", apiStatusConfig, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleProjectStatusConfigPutDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE project_status_config")

	payload := StatusConfig{Stage1Name: "Review", Stage2Name: "Working"}
	body, _ := json.Marshal(payload)

	req, err := http.NewRequest("PUT", apiStatusConfig, bytes.NewBuffer(body))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin)
	ctx = context.WithValue(ctx, contextKeyEmail, testAssigneeEmail)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleProjectStatusConfigMethodNotAllowed(t *testing.T) {
	req, err := http.NewRequest("DELETE", apiStatusConfig, nil)
	if err != nil {
		t.Fatal(err)
	}
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

// ---------------------------------------------------------------------------
// Release handlers
// ---------------------------------------------------------------------------

const (
	apiReleases        = "/api/projects/1/releases/"
	apiProjectReleases = "/api/projects/1/releases"
)

func makeAdminCtx(r *http.Request) *http.Request {
	ctx := context.WithValue(r.Context(), contextKeyRole, RoleAdmin)
	ctx = context.WithValue(ctx, contextKeyEmail, testAssigneeEmail)
	return r.WithContext(ctx)
}

func TestHandleProjectReleasesGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	if err := CreateRelease(context.Background(), &Release{ProjectID: 1, Name: "v1.0"}); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("GET", apiProjectReleases, nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var releases []Release
	if err := json.NewDecoder(rr.Body).Decode(&releases); err != nil {
		t.Fatal(err)
	}
	if len(releases) != 1 {
		t.Errorf("expected 1 release, got %d", len(releases))
	}
}

func TestHandleProjectReleasesPost(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(Release{Name: "v2.0"})
	req, _ := http.NewRequest("POST", apiProjectReleases, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusCreated {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusCreated)
	}
	var rel Release
	if err := json.NewDecoder(rr.Body).Decode(&rel); err != nil {
		t.Fatal(err)
	}
	if rel.Name != "v2.0" {
		t.Errorf("expected name 'v2.0', got '%s'", rel.Name)
	}
}

func TestHandleProjectReleasesPostDuplicate(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	if err := CreateRelease(context.Background(), &Release{ProjectID: 1, Name: "v1.0"}); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}
	body, _ := json.Marshal(Release{Name: "v1.0"})
	req, _ := http.NewRequest("POST", apiProjectReleases, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusConflict {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusConflict)
	}
}

func TestHandleProjectReleasesPostForbidden(t *testing.T) {
	body, _ := json.Marshal(Release{Name: "v1.0"})
	req, _ := http.NewRequest("POST", apiProjectReleases, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

func TestHandleProjectReleasesMethodNotAllowed(t *testing.T) {
	req, _ := http.NewRequest("DELETE", apiProjectReleases, nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestHandleReleaseGet(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("GET", apiReleases+strconv.Itoa(rel.ID), nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var got Release
	if err := json.NewDecoder(rr.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if got.Name != "v1.0" {
		t.Errorf("expected name 'v1.0', got '%s'", got.Name)
	}
}

func TestHandleReleaseGetNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, _ := http.NewRequest("GET", apiReleases+"9999", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleReleaseGetInvalidID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, _ := http.NewRequest("GET", apiReleases+"abc", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleReleasePut(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	rel.Name = "v1.1"
	body, _ := json.Marshal(rel)
	req, _ := http.NewRequest("PUT", apiReleases+strconv.Itoa(rel.ID), bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var got Release
	if err := json.NewDecoder(rr.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if got.Name != "v1.1" {
		t.Errorf("expected name 'v1.1', got '%s'", got.Name)
	}
}

func TestHandleReleasePutNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(Release{Name: "ghost"})
	req, _ := http.NewRequest("PUT", apiReleases+"9999", bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleReleasePutClosedForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}
	if err := TriggerRelease(context.Background(), rel.ID, false); err != nil {
		t.Fatalf("TriggerRelease failed: %v", err)
	}

	rel.Name = "changed"
	body, _ := json.Marshal(rel)
	req, _ := http.NewRequest("PUT", apiReleases+strconv.Itoa(rel.ID), bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

func TestHandleReleaseDelete(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	body, _ := json.Marshal(map[string]string{"admin_password": testPassword})
	req, _ := http.NewRequest("DELETE", apiReleases+strconv.Itoa(rel.ID), bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNoContent {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNoContent)
	}
}

func TestHandleReleaseDeleteRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})
	path := apiReleases + strconv.Itoa(rel.ID)

	// No admin_password: rejected, release not deleted
	req := httptest.NewRequest("DELETE", path, nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if r2, _ := GetReleaseByID(context.Background(), rel.ID); r2 == nil {
		t.Error("Release should not have been deleted without admin_password confirmation")
	}

	// Wrong admin_password: rejected
	body, _ := json.Marshal(map[string]string{"admin_password": "WrongPassword123!"})
	req = httptest.NewRequest("DELETE", path, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request with wrong admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// Correct admin_password: succeeds
	body, _ = json.Marshal(map[string]string{"admin_password": testPassword})
	req = httptest.NewRequest("DELETE", path, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNoContent {
		t.Errorf("Expected 204 No Content with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if r2, _ := GetReleaseByID(context.Background(), rel.ID); r2 != nil {
		t.Error("Release should have been deleted after admin_password confirmation")
	}
}

func TestHandleReleaseDeleteNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, _ := http.NewRequest("DELETE", apiReleases+"9999", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleReleaseTrigger(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	body, _ := json.Marshal(map[string]bool{"archive_done": false})
	req, _ := http.NewRequest("POST", apiReleases+strconv.Itoa(rel.ID)+"/release", bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var got Release
	if err := json.NewDecoder(rr.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if got.Status != ReleaseStatusClosed {
		t.Errorf("expected status closed, got %s", got.Status)
	}
}

func TestHandleReleaseTriggerNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(map[string]bool{"archive_done": false})
	req, _ := http.NewRequest("POST", apiReleases+"9999/release", bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleReleaseTriggerInvalidBody(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("POST", apiReleases+strconv.Itoa(rel.ID)+"/release", bytes.NewBufferString("not-json"))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleReleaseReopen(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}
	if err := TriggerRelease(context.Background(), rel.ID, false); err != nil {
		t.Fatalf("TriggerRelease failed: %v", err)
	}

	req, _ := http.NewRequest("POST", apiReleases+strconv.Itoa(rel.ID)+"/reopen", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var got Release
	if err := json.NewDecoder(rr.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if got.Status != ReleaseStatusOpen {
		t.Errorf("expected status open, got %s", got.Status)
	}
}

func TestHandleReleaseReopenNotFound(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, _ := http.NewRequest("POST", apiReleases+"9999/reopen", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleReleaseSubpathMethodNotAllowed(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("GET", apiReleases+strconv.Itoa(rel.ID)+"/release", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestHandleReleaseSubpathUnknown(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	// Unknown sub-action on a release path doesn't match any route → mux 404.
	req, _ := http.NewRequest("POST", apiReleases+strconv.Itoa(rel.ID)+"/unknown", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusNotFound {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
}

func TestHandleReleaseMethodNotAllowed(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("PATCH", apiReleases+strconv.Itoa(rel.ID), nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestCheckReleaseInvalidRelease(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	releaseID := 9999
	issue := &Issue{ProjectID: 1, ReleaseID: &releaseID}
	rr := httptest.NewRecorder()

	result := checkRelease(context.Background(), rr, issue, testAssigneeEmail)
	if result {
		t.Error("expected checkRelease to return false for non-existent release")
	}
	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleCreateIssueWithValidRelease(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}
	issue := &Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1, ReleaseID: &rel.ID}
	body, _ := json.Marshal(issue)

	req, _ := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusCreated {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusCreated)
	}
}

func TestHandleCreateIssueWithInvalidRelease(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	invalidReleaseID := 9999
	issue := &Issue{Title: testIssueTitleNew, Status: StatusOpen, ProjectID: 1, ReleaseID: &invalidReleaseID}
	body, _ := json.Marshal(issue)

	req, _ := http.NewRequest("POST", apiIssues, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

// ---------------------------------------------------------------------------
// Release handler error and forbidden paths
// ---------------------------------------------------------------------------

// unknownRole is a UserRole value that has no permissions in the policy table.
// A var, not a const: the exhaustive linter would count a const as a UserRole enum member.
var unknownRole = UserRole("unknown")

// --- checkRelease DB error (lines 123-127) ---

func TestCheckReleaseDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	releaseID := 1
	issue := &Issue{ProjectID: 1, ReleaseID: &releaseID}
	rr := httptest.NewRecorder()

	result := checkRelease(context.Background(), rr, issue, testAssigneeEmail)
	if result {
		t.Error("expected checkRelease to return false on DB error")
	}
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- issueContentHash with ReleaseID (lines 371-373) ---

func TestHandleIssuePutWithReleaseID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}
	issue := &Issue{Title: "Issue", Status: StatusOpen, ProjectID: 1, ReleaseID: &rel.ID}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatalf("CreateIssue failed: %v", err)
	}

	issue.Title = "Updated"
	body, _ := json.Marshal(issue)
	req, _ := http.NewRequest("PUT", apiIssueBase+strconv.Itoa(issue.ID), bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusOK)
	}
}

// --- handleProjectReleasesGet forbidden (lines 1637-1640) ---

func TestHandleProjectReleasesGetUnknownRoleForbidden(t *testing.T) {
	req, _ := http.NewRequest("GET", apiProjectReleases, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, unknownRole))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

// --- handleProjectReleasesGet DB error (lines 1642-1646) ---

func TestHandleProjectReleasesGetDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	req, _ := http.NewRequest("GET", apiProjectReleases, nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- handleProjectReleasesPost invalid JSON (lines 1659-1661) ---

func TestHandleProjectReleasesPostInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	req, _ := http.NewRequest("POST", apiProjectReleases, bytes.NewBufferString(invalidJSON))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

// --- handleProjectReleasesPost DB error (lines 1669-1671) ---

func TestHandleProjectReleasesPostDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	body, _ := json.Marshal(Release{Name: "v1.0"})
	req, _ := http.NewRequest("POST", apiProjectReleases, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- nil sub-path forbidden (lines 1702-1705) ---

func TestHandleReleaseTriggerForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	body, _ := json.Marshal(map[string]bool{"archive_done": false})
	req, _ := http.NewRequest("POST", apiReleases+strconv.Itoa(rel.ID)+"/release", bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

// --- nil GET forbidden (lines 1719-1722) ---

func TestHandleReleaseGetForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("GET", apiReleases+strconv.Itoa(rel.ID), nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, unknownRole))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

// --- nil PUT forbidden (lines 1725-1728) ---

func TestHandleReleasePutForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	rel.Name = "v1.1"
	body, _ := json.Marshal(rel)
	req, _ := http.NewRequest("PUT", apiReleases+strconv.Itoa(rel.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

// --- nil DELETE forbidden (lines 1731-1734) ---

func TestHandleReleaseDeleteForbidden(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("DELETE", apiReleases+strconv.Itoa(rel.ID), nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

// --- handleGetRelease DB error (lines 1743-1747) ---

func TestHandleReleaseGetDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	req, _ := http.NewRequest("GET", apiReleases+"1", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- handlePutRelease invalid JSON (lines 1760-1762) ---

func TestHandleReleasePutInvalidJSON(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	req, _ := http.NewRequest("PUT", apiReleases+strconv.Itoa(rel.ID), bytes.NewBufferString(invalidJSON))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

// --- handlePutRelease GetReleaseByID DB error (lines 1766-1770) ---

func TestHandleReleasePutGetDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	body, _ := json.Marshal(Release{Name: "v1.0"})
	req, _ := http.NewRequest("PUT", apiReleases+"1", bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- handlePutRelease UpdateRelease duplicate name (lines 1785-1787) ---

func TestHandleReleasePutDuplicateName(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	if err := CreateRelease(context.Background(), &Release{ProjectID: 1, Name: "v1.0"}); err != nil {
		t.Fatalf("CreateRelease r1 failed: %v", err)
	}
	r2 := &Release{ProjectID: 1, Name: "v2.0"}
	if err := CreateRelease(context.Background(), r2); err != nil {
		t.Fatalf("CreateRelease r2 failed: %v", err)
	}

	r2.Name = "v1.0"
	body, _ := json.Marshal(r2)
	req, _ := http.NewRequest("PUT", apiReleases+strconv.Itoa(r2.ID), bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusConflict {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusConflict)
	}
}

// --- handlePutRelease UpdateRelease internal DB error (lines 1789-1791) ---

func TestHandleReleasePutUpdateDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease failed: %v", err)
	}

	DB.Exec("DROP TABLE releases")

	rel.Name = "v1.1"
	body, _ := json.Marshal(rel)
	req, _ := http.NewRequest("PUT", apiReleases+strconv.Itoa(rel.ID), bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- handleDeleteRelease internal DB error (lines 1812-1814) ---

func TestHandleReleaseDeleteDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	req, _ := http.NewRequest("DELETE", apiReleases+"1", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- handleTriggerRelease internal DB error (lines 1835-1837) ---

func TestHandleReleaseTriggerDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	body, _ := json.Marshal(map[string]bool{"archive_done": false})
	req, _ := http.NewRequest("POST", apiReleases+"1/release", bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// --- handleReopenRelease internal DB error (lines 1858-1860) ---

func TestHandleReleaseReopenDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	DB.Exec("DROP TABLE releases")

	req, _ := http.NewRequest("POST", apiReleases+"1/reopen", nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

// -----------------------------------------------------------------------------
// Project-scoped routing: factory + ownership tests
// -----------------------------------------------------------------------------

// TestCheckProjectAccess covers the helper's three exit paths via the mux:
// invalid pId → 400, unknown project → 404, valid project → handler runs.
func TestCheckProjectAccess(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	tests := []struct {
		name       string
		pId        string
		wantStatus int
	}{
		{"invalid pId", "abc", http.StatusBadRequest},
		{"unknown project", "9999", http.StatusNotFound},
		{"valid project", "1", http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest("GET", "/api/projects/"+tt.pId+"/issues/active", nil)
			req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
			rr := httptest.NewRecorder()
			testAPI.ServeHTTP(rr, req)
			if rr.Code != tt.wantStatus {
				t.Errorf("status: got %d want %d", rr.Code, tt.wantStatus)
			}
		})
	}
}

// TestReleaseCrossProject404 ensures a release in project A is 404 when
// requested under project B's URL.
func TestReleaseCrossProject404(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	p2 := &Project{Name: "P2"}
	if err := CreateProject(context.Background(), p2); err != nil {
		t.Fatalf("CreateProject: %v", err)
	}
	rel := &Release{ProjectID: 1, Name: "v1.0"}
	if err := CreateRelease(context.Background(), rel); err != nil {
		t.Fatalf("CreateRelease: %v", err)
	}

	url := "/api/projects/" + strconv.Itoa(p2.ID) + "/releases/" + strconv.Itoa(rel.ID)
	req := httptest.NewRequest("GET", url, nil)
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusNotFound {
		t.Errorf("status: got %d want %d", rr.Code, http.StatusNotFound)
	}
}

// TestMethodNotAllowedFromMux exercises Go 1.22's automatic 405 dispatch:
// PATCH on /api/issues/1 has no matching method registration.
func TestMethodNotAllowedFromMux(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	CreateIssue(context.Background(), &Issue{Title: "T", Status: StatusOpen, ProjectID: 1})

	req := httptest.NewRequest("PATCH", "/api/issues/1", nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusMethodNotAllowed {
		t.Errorf("status: got %d want %d", rr.Code, http.StatusMethodNotAllowed)
	}
}

func TestHandleMoveIssueHappyPath(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	proj2 := &Project{Name: "project2", Description: "second"}
	if err := CreateProject(context.Background(), proj2); err != nil {
		t.Fatal(err)
	}

	issue := &Issue{Title: "ToMove", Status: StatusTodo, ProjectID: 1}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	body, _ := json.Marshal(moveIssueRequest{NewProjectID: proj2.ID, AdminPassword: testPassword})
	req := httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf(wrongStatusCode, rr.Code, http.StatusOK)
	}

	var got Issue
	if err := json.NewDecoder(rr.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if got.ProjectID != proj2.ID {
		t.Errorf("project_id: got %d want %d", got.ProjectID, proj2.ID)
	}
	if got.Label != nil {
		t.Errorf("expected label nil after move, got %v", got.Label)
	}
	if got.ReleaseID != nil {
		t.Errorf("expected release_id nil after move, got %v", got.ReleaseID)
	}
	if got.Status != StatusOpen {
		t.Errorf("expected status Open after move, got %s", got.Status)
	}

	// Verify persistence
	persisted, _ := GetIssueByID(context.Background(), issue.ID)
	if persisted.ProjectID != proj2.ID {
		t.Errorf("DB project_id: got %d want %d", persisted.ProjectID, proj2.ID)
	}
}

func TestHandleMoveIssueArchivedIssue(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	proj2 := &Project{Name: "project2", Description: "second"}
	if err := CreateProject(context.Background(), proj2); err != nil {
		t.Fatal(err)
	}

	issue := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	body, _ := json.Marshal(moveIssueRequest{NewProjectID: proj2.ID, AdminPassword: testPassword})
	req := httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected 403 moving an archived issue, got %d (%s)", rr.Code, rr.Body.String())
	}
	persisted, _ := GetIssueByID(context.Background(), issue.ID)
	if persisted.ProjectID != 1 {
		t.Errorf("archived issue should not have moved, got project_id %d", persisted.ProjectID)
	}
}

func TestHandleMoveIssueRequiresAdminPassword(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	proj2 := &Project{Name: "project2", Description: "second"}
	if err := CreateProject(context.Background(), proj2); err != nil {
		t.Fatal(err)
	}

	issue := &Issue{Title: "ToMove", Status: StatusTodo, ProjectID: 1}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	// No admin_password: rejected, issue not moved
	body, _ := json.Marshal(moveIssueRequest{NewProjectID: proj2.ID})
	req := httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request without admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if persisted, _ := GetIssueByID(context.Background(), issue.ID); persisted.ProjectID != 1 {
		t.Errorf("issue should not have moved without admin_password, got project_id %d", persisted.ProjectID)
	}

	// Wrong admin_password: rejected
	body, _ = json.Marshal(moveIssueRequest{NewProjectID: proj2.ID, AdminPassword: "WrongPassword123!"})
	req = httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request with wrong admin_password, got %d: %s", rr.Code, rr.Body.String())
	}

	// Correct admin_password: succeeds
	body, _ = json.Marshal(moveIssueRequest{NewProjectID: proj2.ID, AdminPassword: testPassword})
	req = httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Errorf("Expected 200 OK with correct admin_password, got %d: %s", rr.Code, rr.Body.String())
	}
	if persisted, _ := GetIssueByID(context.Background(), issue.ID); persisted.ProjectID != proj2.ID {
		t.Errorf("issue should have moved after admin_password confirmation, got project_id %d", persisted.ProjectID)
	}
}

// An issue keeps its URL when it moves: after a move, the same path serves it
// from its new project, and so do its sub-resources.
func TestIssueURLSurvivesMove(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	proj2 := &Project{Name: "project2"}
	if err := CreateProject(context.Background(), proj2); err != nil {
		t.Fatal(err)
	}
	issue := &Issue{Title: "ToMove", Status: StatusTodo, ProjectID: 1}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}
	path := apiIssueBase + strconv.Itoa(issue.ID)
	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	body, _ := json.Marshal(moveIssueRequest{NewProjectID: proj2.ID, AdminPassword: testPassword})
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, makeAdminCtx(httptest.NewRequest("POST", path+"/move", bytes.NewBuffer(body))))
	if rr.Code != http.StatusOK {
		t.Fatalf("move: "+wrongStatusCode, rr.Code, http.StatusOK)
	}

	rr = httptest.NewRecorder()
	testAPI.ServeHTTP(rr, httptest.NewRequest("GET", path, nil))
	var got Issue
	if rr.Code != http.StatusOK || json.NewDecoder(rr.Body).Decode(&got) != nil || got.ProjectID != proj2.ID {
		t.Fatalf("GET %s after the move: status %d, project %d, want 200 and project %d", path, rr.Code, got.ProjectID, proj2.ID)
	}
	for _, sub := range []string{"/comments", "/history"} {
		rr = httptest.NewRecorder()
		testAPI.ServeHTTP(rr, httptest.NewRequest("GET", path+sub, nil))
		if rr.Code != http.StatusOK {
			t.Errorf("GET %s%s after the move: "+wrongStatusCode, path, sub, rr.Code, http.StatusOK)
		}
	}
}

// The obvious way around the access check: address an issue of a project the user may
// not see directly by its ID. Every issue route must answer 404, as for a missing issue.
func TestIssueRoutesHideInaccessibleIssue(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	id := strconv.Itoa(createIssueOutsideAccessibleProjects(t))
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/issues/" + id},
		{"PUT", "/api/issues/" + id},
		{"DELETE", "/api/issues/" + id},
		{"POST", "/api/issues/" + id + "/archive"},
		{"POST", "/api/issues/" + id + "/move"},
		{"POST", "/api/issues/" + id + "/tasks"},
		{"PUT", "/api/issues/" + id + "/tasks/1"},
		{"GET", "/api/issues/" + id + "/history"},
		{"GET", "/api/issues/" + id + "/comments"},
		{"DELETE", "/api/issues/" + id + "/comments/1"},
	} {
		req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{"title":"X","status":"Todo","body":"x"}`))
		rr := httptest.NewRecorder()
		testAPI.ServeHTTP(rr, req)
		if rr.Code != http.StatusNotFound || !strings.Contains(rr.Body.String(), errMsgIssueNotFound) {
			t.Errorf("%s %s: got %d %q, want 404 %q", tc.method, tc.path, rr.Code, rr.Body.String(), errMsgIssueNotFound)
		}
	}
}

// The paths of single issues no longer contain a project: the old project-scoped
// ones are not registered any more and answer 404, also for an existing issue.
func TestRemovedProjectScopedIssuePaths(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	if err := CreateIssue(context.Background(), &Issue{Title: "T", Status: StatusOpen, ProjectID: 1}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/projects/1/issues/1"},
		{"PUT", "/api/projects/1/issues/1"},
		{"DELETE", "/api/projects/1/issues/1"},
		{"POST", "/api/projects/1/issues/1/move"},
		{"POST", "/api/projects/1/issues/1/tasks"},
		{"GET", "/api/projects/1/issues/1/comments"},
		{"GET", "/api/projects/1/issues/1/history"},
	} {
		req := httptest.NewRequest(tc.method, tc.path, strings.NewReader("{}"))
		req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
		rr := httptest.NewRecorder()
		testAPI.ServeHTTP(rr, req)
		if rr.Code != http.StatusNotFound {
			t.Errorf("%s %s: got %d, want 404", tc.method, tc.path, rr.Code)
		}
	}
}

func TestHandleMoveIssueSameProject(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "T", Status: StatusOpen, ProjectID: 1}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}

	body, _ := json.Marshal(moveIssueRequest{NewProjectID: 1})
	req := httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleMoveIssueUnknownTarget(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "T", Status: StatusOpen, ProjectID: 1}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}

	adminHash, _ := HashPassword(testPassword)
	CreateUser(context.Background(), &User{Email: testAssigneeEmail, PasswordHash: adminHash, Active: true, Role: RoleAdmin})

	body, _ := json.Marshal(moveIssueRequest{NewProjectID: 999, AdminPassword: testPassword})
	req := httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = makeAdminCtx(req)
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

func TestHandleMoveIssueInsufficientRole(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body, _ := json.Marshal(moveIssueRequest{NewProjectID: 2})
	req := httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleUser))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusForbidden {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusForbidden)
	}
}

func TestHandleMoveIssueZeroProjectID(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	issue := &Issue{Title: "T", Status: StatusOpen, ProjectID: 1}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}

	body, _ := json.Marshal(moveIssueRequest{NewProjectID: 0})
	req := httptest.NewRequest("POST", apiIssues1Move, bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
	}
}

// --- Positions requests (one request per reorder) ----------------------------

const apiIssuePositions = apiIssues + "/positions"

func taskPositionsPath(issueID int) string {
	return apiIssueBase + strconv.Itoa(issueID) + "/tasks/positions"
}

func putPositions(path string, body any, role UserRole) *httptest.ResponseRecorder {
	var buf []byte
	if s, ok := body.(string); ok {
		buf = []byte(s)
	} else {
		buf, _ = json.Marshal(body)
	}
	req := httptest.NewRequest("PUT", path, bytes.NewBuffer(buf))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, role))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	return rr
}

func TestHandlePutIssuePositions(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	ctx := context.Background()

	var issues []*Issue
	for _, title := range []string{"A", "B", "C"} {
		i := &Issue{Title: title, Status: StatusOpen, ProjectID: 1}
		if err := CreateIssue(ctx, i); err != nil {
			t.Fatalf(failedToCreateIssueError, err)
		}
		issues = append(issues, i)
	}
	before, _ := GetIssueByID(ctx, issues[0].ID)

	rr := putPositions(apiIssuePositions, []PositionUpdate{
		{ID: issues[2].ID, Position: 0},
		{ID: issues[0].ID, Position: 1},
		{ID: issues[1].ID, Position: 2},
	}, RoleUser)
	if rr.Code != http.StatusNoContent {
		t.Fatalf(wrongStatusCode, rr.Code, http.StatusNoContent)
	}

	for want, i := range []*Issue{issues[2], issues[0], issues[1]} {
		got, _ := GetIssueByID(ctx, i.ID)
		if got.Position != want {
			t.Errorf("issue %d: position %d, want %d", i.ID, got.Position, want)
		}
	}
	// Position is display order only: no updated_at/ETag bump and no history entry.
	after, _ := GetIssueByID(ctx, issues[0].ID)
	if !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Errorf("updated_at changed from %v to %v", before.UpdatedAt, after.UpdatedAt)
	}
	if h, _ := GetHistoryByIssueID(ctx, issues[0].ID); len(h) != 0 {
		t.Errorf("expected no history entries, got %d", len(h))
	}
}

func TestHandlePutIssuePositionsNotFoundRollsBack(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	ctx := context.Background()

	open := &Issue{Title: "Open", Status: StatusOpen, ProjectID: 1}
	archived := &Issue{Title: "Archived", Status: StatusArchive, ProjectID: 1}
	p2 := &Project{Name: "P2"}
	if err := CreateProject(ctx, p2); err != nil {
		t.Fatalf("CreateProject: %v", err)
	}
	other := &Issue{Title: "Other project", Status: StatusOpen, ProjectID: p2.ID}
	for _, i := range []*Issue{open, archived, other} {
		if err := CreateIssue(ctx, i); err != nil {
			t.Fatalf(failedToCreateIssueError, err)
		}
	}

	tests := []struct {
		name  string
		badID int
	}{
		{"issue of another project", other.ID},
		{"archived issue", archived.ID},
		{"unknown issue", 99999},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := putPositions(apiIssuePositions, []PositionUpdate{
				{ID: open.ID, Position: 42},
				{ID: tt.badID, Position: 0},
			}, RoleUser)
			if rr.Code != http.StatusNotFound {
				t.Fatalf(wrongStatusCode, rr.Code, http.StatusNotFound)
			}
			got, _ := GetIssueByID(ctx, open.ID)
			if got.Position != open.Position {
				t.Errorf("position of the valid issue changed to %d; the whole request must be rolled back", got.Position)
			}
		})
	}
}

func TestHandlePutPositionsInvalidBody(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	tooMany := make([]PositionUpdate, MaxPositionUpdates+1)
	for i := range tooMany {
		tooMany[i] = PositionUpdate{ID: i + 1, Position: i}
	}
	tests := []struct {
		name string
		body any
	}{
		{"not json", invalidJSON},
		{"empty", []PositionUpdate{}},
		{"zero id", []PositionUpdate{{ID: 0, Position: 0}}},
		{"negative position", []PositionUpdate{{ID: 1, Position: -1}}},
		{"duplicate id", []PositionUpdate{{ID: 1, Position: 0}, {ID: 1, Position: 1}}},
		{"too many", tooMany},
	}
	// The task route loads its parent issue before decoding the body.
	parent := &Issue{Title: "Parent", Status: StatusOpen, ProjectID: 1}
	if err := CreateIssue(context.Background(), parent); err != nil {
		t.Fatalf(failedToCreateIssueError, err)
	}
	for _, path := range []string{apiIssuePositions, taskPositionsPath(parent.ID)} {
		for _, tt := range tests {
			t.Run(path+"/"+tt.name, func(t *testing.T) {
				if rr := putPositions(path, tt.body, RoleUser); rr.Code != http.StatusBadRequest {
					t.Errorf(wrongStatusCode, rr.Code, http.StatusBadRequest)
				}
			})
		}
	}
}

func TestHandlePutPositionsForbiddenWithoutRole(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	body := []PositionUpdate{{ID: 1, Position: 0}}
	for _, path := range []string{apiIssuePositions, taskPositionsPath(1)} {
		if rr := putPositions(path, body, UserRole("")); rr.Code != http.StatusForbidden {
			t.Errorf("%s: "+wrongStatusCode, path, rr.Code, http.StatusForbidden)
		}
	}
}

func TestHandlePutIssuePositionsDBError(t *testing.T) {
	setupTestDB()
	issue := &Issue{Title: "Test", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	// Swap the DB only for the update: checkProjectAccess needs the real one.
	oldDB := DB
	defer func() { DB = oldDB }()
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()

	rr := httptest.NewRecorder()
	body, _ := json.Marshal([]PositionUpdate{{ID: issue.ID, Position: 3}})
	req := httptest.NewRequest("PUT", apiIssuePositions, bytes.NewBuffer(body))
	DB = closedDB
	handlePutIssuePositions(rr, req, 1)
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandlePutTaskPositionsDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	issue := &Issue{Title: "Parent", Status: StatusOpen, ProjectID: 1}
	CreateIssue(context.Background(), issue)

	// Call the handler directly: withIssue needs the real DB to load the issue.
	oldDB := DB
	defer func() { DB = oldDB }()
	closedDB, _ := sql.Open("sqlite3", testDBPath)
	closedDB.Close()

	rr := httptest.NewRecorder()
	body, _ := json.Marshal([]PositionUpdate{{ID: 1, Position: 0}})
	req := httptest.NewRequest("PUT", taskPositionsPath(issue.ID), bytes.NewBuffer(body))
	DB = closedDB
	handlePutTaskPositions(rr, req, issue)
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
}

func TestHandleUpdateUserDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	ctx := context.Background()

	hash, _ := HashPassword("oldpass")
	user := &User{Email: "t@t.com", FirstName: "Old", LastName: "Name", PasswordHash: hash, Active: true, Role: RoleUser}
	if err := CreateUser(ctx, user); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	// Any write to users fails with an error other than a UNIQUE violation → 500, not 409.
	if _, err := DB.ExecContext(ctx, "CREATE TRIGGER fail_user_update BEFORE UPDATE ON users BEGIN SELECT RAISE(ABORT, 'forced failure'); END"); err != nil {
		t.Fatalf("create trigger: %v", err)
	}

	// Name-only change: needs no admin password, so the request reaches UpdateUser.
	body, _ := json.Marshal(map[string]any{
		"email":      user.Email,
		"first_name": "New",
		"last_name":  "Name",
		"role":       "user",
		"active":     true,
	})
	req := httptest.NewRequest("PUT", apiUsersBase+strconv.Itoa(user.ID), bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleSysAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf("Expected 500, got %d: %s", rr.Code, rr.Body.String())
	}
}

// createIssueWithTasks creates an issue in the default project with one task per title.
func createIssueWithTasks(t *testing.T, status IssueStatus, titles ...string) (*Issue, []*Task) {
	t.Helper()
	ctx := context.Background()
	issue := &Issue{Title: "Parent", Status: status, ProjectID: 1}
	if err := CreateIssue(ctx, issue); err != nil {
		t.Fatalf(failedToCreateIssueError, err)
	}
	var tasks []*Task
	for _, title := range titles {
		task := &Task{Title: title, IssueID: issue.ID}
		if err := CreateTask(ctx, task); err != nil {
			t.Fatalf("CreateTask: %v", err)
		}
		tasks = append(tasks, task)
	}
	return issue, tasks
}

func TestHandlePutTaskPositions(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	ctx := context.Background()
	issue, tasks := createIssueWithTasks(t, StatusOpen, "T1", "T2")
	t1, t2 := tasks[0], tasks[1]

	rr := putPositions(taskPositionsPath(issue.ID), []PositionUpdate{{ID: t2.ID, Position: 0}, {ID: t1.ID, Position: 1}}, RoleUser)
	if rr.Code != http.StatusNoContent {
		t.Fatalf(wrongStatusCode, rr.Code, http.StatusNoContent)
	}
	got, _ := GetTasksByIssueID(ctx, issue.ID)
	if len(got) != 2 || got[0].ID != t2.ID || got[1].ID != t1.ID {
		t.Errorf("unexpected task order after reorder: %+v", got)
	}
	if h, _ := GetHistoryByIssueID(ctx, issue.ID); len(h) != 0 {
		t.Errorf("expected no history entries, got %d", len(h))
	}
}

func TestHandlePutTaskPositionsForeignTaskRollsBack(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	ctx := context.Background()
	issue, tasks := createIssueWithTasks(t, StatusOpen, "T1")
	_, foreign := createIssueWithTasks(t, StatusOpen, "Foreign")

	rr := putPositions(taskPositionsPath(issue.ID), []PositionUpdate{{ID: tasks[0].ID, Position: 7}, {ID: foreign[0].ID, Position: 0}}, RoleUser)
	if rr.Code != http.StatusNotFound {
		t.Fatalf(wrongStatusCode, rr.Code, http.StatusNotFound)
	}
	got, _ := GetTasksByIssueID(ctx, issue.ID)
	for _, task := range got {
		if task.Position == 7 {
			t.Error("valid task position was saved; the whole request must be rolled back")
		}
	}
}

func TestHandlePutTaskPositionsInvalidParent(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	_, openTasks := createIssueWithTasks(t, StatusOpen, "T")
	archived, archivedTasks := createIssueWithTasks(t, StatusArchive, "T")

	tests := []struct {
		name    string
		issueID int
		taskID  int
		want    int
	}{
		{"archived parent", archived.ID, archivedTasks[0].ID, http.StatusForbidden},
		{"unknown parent issue", 99999, openTasks[0].ID, http.StatusNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := putPositions(taskPositionsPath(tt.issueID), []PositionUpdate{{ID: tt.taskID, Position: 0}}, RoleUser)
			if rr.Code != tt.want {
				t.Errorf(wrongStatusCode, rr.Code, tt.want)
			}
		})
	}
}

// Hash failures are internal (500, generic message); validation errors keep their message (400).
func TestWriteUserUpdateError(t *testing.T) {
	cases := []struct {
		name     string
		err      error
		wantCode int
		wantBody string
	}{
		{"hash failure", fmt.Errorf("%w: %w", errPasswordHash, errors.New("rand failed")), http.StatusInternalServerError, errMsgInternalServerError},
		{"admin check DB", errAdminCheckDB, http.StatusInternalServerError, errMsgInternalServerError},
		{"validation", ErrPasswordTooLong, http.StatusBadRequest, ErrPasswordTooLong.Error()},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rr := httptest.NewRecorder()
			writeUserUpdateError(context.Background(), rr, "UpdateUser", tc.err)
			if rr.Code != tc.wantCode {
				t.Errorf(wrongStatusCode, rr.Code, tc.wantCode)
			}
			if got := strings.TrimSpace(rr.Body.String()); got != tc.wantBody {
				t.Errorf("body = %q, want %q", got, tc.wantBody)
			}
		})
	}
}

const apiMyIssues = "/api/me/issues"

func getMyIssues(t *testing.T, userID int, url string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest("GET", url, nil)
	req = req.WithContext(context.WithValue(req.Context(), contextKeyUserID, userID))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	return rr
}

func TestHandleListMyIssuesUsesOnlyTheSessionUser(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	me, other := seedMyWork(t)

	// An assignee parameter must not select another user's issues.
	rr := getMyIssues(t, me, apiMyIssues+"?assignee="+strconv.Itoa(other)+"&assignee_id="+strconv.Itoa(other))

	if rr.Code != http.StatusOK {
		t.Fatalf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	var issues []MyIssue
	if err := json.NewDecoder(rr.Body).Decode(&issues); err != nil {
		t.Fatal(err)
	}
	if len(issues) != 5 {
		t.Fatalf("expected my 5 active issues, got %d", len(issues))
	}
	projects := map[int]bool{}
	for _, i := range issues {
		if i.AssigneeID == nil || *i.AssigneeID != me {
			t.Errorf("issue %q is not assigned to the session user", i.Title)
		}
		if i.StatusName == "" {
			t.Errorf("issue %q has no status_name", i.Title)
		}
		projects[i.ProjectID] = true
	}
	if len(projects) != 2 {
		t.Errorf("expected issues from 2 projects, got %v", projects)
	}
}

func TestHandleListMyIssuesEmptyListIsJSONArray(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	me := createMyWorkUser(t, "me@example.com")

	rr := getMyIssues(t, me, apiMyIssues)

	if rr.Code != http.StatusOK {
		t.Fatalf(wrongStatusCode, rr.Code, http.StatusOK)
	}
	if body := rr.Body.String(); body != "[]\n" {
		t.Errorf("expected an empty JSON array, got %q", body)
	}
}

func TestHandleListMyIssuesDBError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	me, _ := seedMyWork(t)
	if _, err := DB.Exec("DROP TABLE project_status_config"); err != nil {
		t.Fatalf("drop table: %v", err)
	}

	rr := getMyIssues(t, me, apiMyIssues)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
	if body := rr.Body.String(); body != errMsgInternalServerError+"\n" {
		t.Errorf("expected the generic error message, got %q", body)
	}
}

// --- Error logging: each failure logged once, client aborts not as errors ---

const testFailure = "boom"

// logEntries parses the captured JSON log lines.
func logEntries(t *testing.T, buf *bytes.Buffer) []map[string]any {
	t.Helper()
	var entries []map[string]any
	for line := range strings.SplitSeq(strings.TrimSpace(buf.String()), "\n") {
		if line == "" {
			continue
		}
		var e map[string]any
		if err := json.Unmarshal([]byte(line), &e); err != nil {
			t.Fatalf("log line is not JSON: %q", line)
		}
		entries = append(entries, e)
	}
	return entries
}

// An aborted request logs at DEBUG and sets 499, a timeout stays an error.
func TestWriteInternalError(t *testing.T) {
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	expired, cancelExpired := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancelExpired()
	cases := []struct {
		name      string
		ctx       context.Context
		wantCode  int
		wantLevel string
		wantBody  string
	}{
		{"server error", context.Background(), http.StatusInternalServerError, "ERROR", errMsgInternalServerError},
		{"client closed request", canceled, statusClientClosedRequest, "DEBUG", ""},
		{"request timeout", expired, http.StatusInternalServerError, "ERROR", errMsgInternalServerError},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			buf, restore := captureLogsAt(t, slog.LevelDebug)
			defer restore()
			rr := httptest.NewRecorder()
			writeInternalError(tc.ctx, rr, "op failed", errors.New(testFailure), "id", 7)
			if rr.Code != tc.wantCode {
				t.Errorf(wrongStatusCode, rr.Code, tc.wantCode)
			}
			if got := strings.TrimSpace(rr.Body.String()); got != tc.wantBody {
				t.Errorf("body = %q, want %q", got, tc.wantBody)
			}
			entries := logEntries(t, buf)
			if len(entries) != 1 {
				t.Fatalf("want one log line, got %d: %s", len(entries), buf)
			}
			if e := entries[0]; e["level"] != tc.wantLevel || e["error"] != testFailure || e["id"] != float64(7) {
				t.Errorf("want one %s line with error and id, got %v", tc.wantLevel, e)
			}
		})
	}
}

// A DB failure appears once in the log: from the handler, with the DB function's context.
func TestDBFailureLoggedOnce(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	if _, err := DB.Exec("DROP TABLE labels"); err != nil {
		t.Fatal(err)
	}
	buf, restore := captureLogsAt(t, slog.LevelDebug)
	defer restore()

	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, httptest.NewRequest("GET", "/api/projects/1/labels", nil))

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
	entries := logEntries(t, buf)
	if len(entries) != 1 || entries[0]["level"] != "ERROR" || entries[0]["msg"] != "GetLabelsByProject failed" ||
		!strings.Contains(fmt.Sprint(entries[0]["error"]), "GetLabelsByProject: ") {
		t.Errorf("want one ERROR line from the handler with the DB context, got %s", buf)
	}
}

// A request the client closed is no error: no WARN or ERROR line, and the access log shows 499.
func TestClientClosedRequestNotLoggedAsError(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	buf, restore := captureLogsAt(t, slog.LevelDebug)
	defer restore()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	rr := httptest.NewRecorder()
	WithLogging(testAPI).ServeHTTP(rr, httptest.NewRequest("GET", "/api/projects/1/issues/active", nil).WithContext(ctx))

	if rr.Code != statusClientClosedRequest {
		t.Errorf(wrongStatusCode, rr.Code, statusClientClosedRequest)
	}
	var access map[string]any
	for _, e := range logEntries(t, buf) {
		if e["level"] == "WARN" || e["level"] == "ERROR" {
			t.Errorf("unexpected %s line: %v", e["level"], e)
		}
		if e["msg"] == "HTTP Request" {
			access = e
		}
	}
	if access == nil || access["status"] != float64(statusClientClosedRequest) {
		t.Errorf("want the access log with status 499, got %s", buf)
	}
}

// The re-fetch after a release write used to answer 500 without any log line.
func TestRespondWithUpdatedReleaseLogsFailure(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	buf, restore := captureLogs(t)
	defer restore()

	rr := httptest.NewRecorder()
	respondWithUpdatedRelease(context.Background(), rr, 999, "handlePutRelease", testEmail)

	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
	entries := logEntries(t, buf)
	if len(entries) != 1 || entries[0]["level"] != "ERROR" || entries[0]["error"] != ErrReleaseNotFound.Error() {
		t.Errorf("want one ERROR line naming the missing release, got %s", buf)
	}
}

// swapClosedDB replaces DB with a closed one until the test ends.
func swapClosedDB(t *testing.T) {
	t.Helper()
	oldDB := DB
	t.Cleanup(func() { DB = oldDB })
	closedDB, err := sql.Open("sqlite3", sqliteMemoryDSN)
	if err != nil {
		t.Fatal(err)
	}
	closedDB.Close()
	DB = closedDB
}

// The admin lookup failure keeps its cause in the one ERROR line.
func TestVerifyAdminPasswordLogsDBCause(t *testing.T) {
	swapClosedDB(t)
	buf, restore := captureLogs(t)
	defer restore()

	rr := httptest.NewRecorder()
	if verifyAdminPasswordOrRespond(rr, httptest.NewRequest("DELETE", apiIssues1, nil), testEmail, testPassword, "DeleteIssue") {
		t.Fatal("want false on a DB failure")
	}
	if rr.Code != http.StatusInternalServerError {
		t.Errorf(wrongStatusCode, rr.Code, http.StatusInternalServerError)
	}
	entries := logEntries(t, buf)
	if len(entries) != 1 || entries[0]["level"] != "ERROR" ||
		!strings.Contains(fmt.Sprint(entries[0]["error"]), errAdminCheckDB.Error()+": GetUserByEmail: ") {
		t.Errorf("want one ERROR line with the DB cause, got %s", buf)
	}
}

// Logout is best-effort, but a failed session lookup is no longer silent.
func TestLogoutLogsSessionLookupFailure(t *testing.T) {
	token, _, err := GenerateRefreshToken("session-token")
	if err != nil {
		t.Fatal(err)
	}
	swapClosedDB(t)
	buf, restore := captureLogs(t)
	defer restore()

	req := httptest.NewRequest("POST", apiAuthLogout, nil)
	req.AddCookie(&http.Cookie{Name: cookieRefreshToken, Value: token})
	revokeSessionFromCookie(req)

	entries := logEntries(t, buf)
	if len(entries) != 1 || entries[0]["level"] != "WARN" || entries[0]["msg"] != "Logout: failed to look up session" {
		t.Errorf("want one WARN line for the lookup failure, got %s", buf)
	}
}

func TestCalendarDateStoredAndServedAsDate(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()

	old := CalendarDate("2026-11-01")
	issue := &Issue{Title: "Dated", Status: StatusOpen, Priority: PriorityNormal, ProjectID: 1, Deadline: &old}
	if err := CreateIssue(context.Background(), issue); err != nil {
		t.Fatal(err)
	}

	// An older client sends a timestamp: its date as written counts.
	body := []byte(`{"title":"Dated","status":"Open","priority":"Normal","deadline":"2026-11-20T12:00:00+13:00"}`)
	req := httptest.NewRequest("PUT", "/api/issues/1", bytes.NewBuffer(body))
	req = req.WithContext(context.WithValue(req.Context(), contextKeyRole, RoleAdmin))
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d (%s)", rr.Code, rr.Body.String())
	}

	var got struct {
		Deadline *string `json:"deadline"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Deadline == nil || *got.Deadline != "2026-11-20" {
		t.Errorf("response deadline = %v, want 2026-11-20", got.Deadline)
	}
	if raw := rawText(t, "SELECT deadline || '' FROM issues WHERE id = ?", issue.ID); raw != "2026-11-20" {
		t.Errorf("stored deadline = %q, want 2026-11-20", raw)
	}
	// Read back through the driver's DATETIME parsing, the date stays the same.
	fetched, err := GetIssueByID(context.Background(), issue.ID)
	if err != nil || fetched == nil || fetched.Deadline == nil || *fetched.Deadline != "2026-11-20" {
		t.Errorf("GetIssueByID deadline = %+v, err %v", fetched, err)
	}

	var entry *ChangeData
	for _, e := range historyEvents(t, issue.ID) {
		if e.Event == EventUpdated && e.Data.Field == "deadline" {
			entry = &e.Data
		}
	}
	if entry == nil || entry.From != "2026-11-01" || entry.To != "2026-11-20" {
		t.Errorf("deadline history entry = %+v, want 2026-11-01 → 2026-11-20", entry)
	}
}

// getJSONAs sends a GET as the given user and decodes the JSON response into a generic value.
func getJSONAs(t *testing.T, path string, role UserRole, userID int) any {
	t.Helper()
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, ctxUser(httptest.NewRequest("GET", path, nil), role, userID))
	if rr.Code != http.StatusOK {
		t.Fatalf("GET %s: status %d (%s)", path, rr.Code, rr.Body.String())
	}
	var v any
	if err := json.Unmarshal(rr.Body.Bytes(), &v); err != nil {
		t.Fatalf("GET %s: decode: %v", path, err)
	}
	return v
}

// assertKeys fails unless obj is a JSON object with exactly the given keys.
func assertKeys(t *testing.T, what string, obj any, want ...string) {
	t.Helper()
	m, ok := obj.(map[string]any)
	if !ok {
		t.Errorf("%s: want a JSON object, got %v", what, obj)
		return
	}
	slices.Sort(want)
	if got := slices.Sorted(maps.Keys(m)); !slices.Equal(got, want) {
		t.Errorf("%s: keys %v, want %v", what, got, want)
	}
}

// An object embedded in another one carries only the fields its query fills, so no field
// shows a wrong zero value. The full resources keep all their fields.
func TestEmbeddedReferencesHaveOnlyFilledFields(t *testing.T) {
	setupTestDB()
	defer teardownTestDB()
	ctx := context.Background()
	issueID, authorID, _ := seedIssueAndUsers(t)
	label := &Label{Name: "Bug", Color: "#ff0000", ProjectID: 1}
	if err := CreateLabel(ctx, label); err != nil {
		t.Fatalf("CreateLabel: %v", err)
	}
	release := &Release{ProjectID: 1, Name: "R1", OwnerID: &authorID}
	if err := CreateRelease(ctx, release); err != nil {
		t.Fatalf("CreateRelease: %v", err)
	}
	if _, err := DB.ExecContext(ctx, "UPDATE issues SET label_id = ?, release_id = ?, assignee_id = ? WHERE id = ?",
		label.ID, release.ID, authorID, issueID); err != nil {
		t.Fatalf("assign: %v", err)
	}
	if err := CreateHistoryEntry(ctx, &HistoryEntry{IssueID: issueID, UserID: &authorID, Event: EventCreated}); err != nil {
		t.Fatalf("CreateHistoryEntry: %v", err)
	}
	userRefKeys := []string{"id", "email", "first_name", "last_name"}
	issuePath := apiIssueBase + strconv.Itoa(issueID)

	body, _ := json.Marshal(Comment{Body: "Hi"})
	rr := httptest.NewRecorder()
	testAPI.ServeHTTP(rr, ctxUser(httptest.NewRequest("POST", issuePath+"/comments", bytes.NewBuffer(body)), RoleUser, authorID))
	var created map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &created); rr.Code != http.StatusCreated || err != nil {
		t.Fatalf("POST comment: status %d (%s)", rr.Code, rr.Body.String())
	}
	assertKeys(t, "created comment user", created["user"], userRefKeys...)

	issue, _ := getJSONAs(t, issuePath, RoleUser, authorID).(map[string]any)
	assertKeys(t, "issue assignee", issue["assignee"], userRefKeys...)
	assertKeys(t, "issue label", issue["label"], "id", "name", "color")
	assertKeys(t, "issue release", issue["release"], "id", "name", "status", "release_date")

	releases, _ := getJSONAs(t, apiProjectReleases, RoleUser, authorID).([]any)
	if len(releases) != 1 {
		t.Fatalf("want 1 release, got %v", releases)
	}
	rel, _ := releases[0].(map[string]any)
	assertKeys(t, "release owner", rel["owner"], userRefKeys...)
	assertKeys(t, "release", rel, "id", "project_id", "name", "description", "start_date", "release_date",
		"closed_at", "status", "owner_id", "owner", "created_at", "updated_at")

	for _, sub := range []string{"/comments", "/history"} {
		list, _ := getJSONAs(t, issuePath+sub, RoleUser, authorID).([]any)
		if len(list) != 1 {
			t.Fatalf("GET %s: want 1 entry, got %v", sub, list)
		}
		entry, _ := list[0].(map[string]any)
		assertKeys(t, sub+" user", entry["user"], userRefKeys...)
	}

	user := getJSONAs(t, "/api/users/"+strconv.Itoa(authorID), RoleSysAdmin, authorID)
	assertKeys(t, "full user", user, "id", "email", "first_name", "last_name", "role", "active",
		"created_at", "updated_at", "last_login")
}

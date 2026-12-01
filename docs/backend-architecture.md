# Backend Architecture

A quick map of how routing, handlers, and DB access fit together in `backend/`. Read this before adding a new endpoint or changing one — the layering looks ordinary at a glance but a few constraints are load-bearing.

## Layers

| File | Role |
| :--- | :--- |
| [server.go](../backend/server.go) | Declarative route table. Every endpoint is one line: `method`, `path`, factory-wrapped handler. The mux dispatches by method+path (Go 1.22), so there is no `switch r.Method` anywhere. |
| [handlers.go](../backend/handlers.go) | Two things: the four **factories** (`withRole`, `withResource`, `withProject`, `withProjectResource`) and the **inner handlers** that contain business logic. Inner handlers never re-check permissions or re-parse path variables — that's the factory's job. |
| [db.go](../backend/db.go) | All SQL. Handlers call these by name, no DB code outside this file. Project-scoped reads/mutations are expressed as queries filtered by both `id` and `project_id` (`GetReleaseByIDInProject`, `DeleteLabel(id, projectID)`), issues by `id` and the projects the user may access (`GetAccessibleIssue`) — see *Resource ownership* below. |
| [permissions.go](../backend/permissions.go) | `Action` enum + `Can(role, action)` table. Permission rules in one place. |
| [auth.go](../backend/auth.go) | `AuthMiddleware` (cookie → context: userID, role, email) and JWT/session handling. |
| [validation.go](../backend/validation.go) | Pure validators called by `decodeAndValidate` inside handlers. Don't put DB-touching checks here. |

## Routing

`server.go` reads top-to-bottom as the public API. Patterns to know:

- **Method+path routing** — `mux.Handle("PUT /api/issues/{iId}", …)`. The mux returns `405` automatically when the path matches but the method doesn't. Don't reintroduce per-handler method switches.
- **Literal-before-wildcard** is handled by the mux: `/tasks/positions` always wins over `/tasks/{id}` when both match. Registration order doesn't matter.
- **A path names only parents that never change.** A collection hangs under its parent: the issue lists, creating and reordering issues under `/api/projects/{pId}/issues…`, the tasks, comments and history of an issue under `/api/issues/{iId}/…`. A single issue is `/api/issues/{iId}`, without its project: a move changes the project, and the URL of an issue (API and app) must stay valid. Tasks and comments never change their issue, releases and labels never change their project, so they stay under their parent. IDs are unique across the instance.
- **`APIMux`** is the production entry point — full middleware chain (auth, rate limit, JSON-content-type, etc.). Tests use a parallel test-only mux (`bareAPIMux` in `testhelpers_test.go`) with no middleware and inject context manually.
- **Static routes** — `registerStaticRoutes` serves the frontend: the build assets, the login page and the app's `index.html` for every app path (`isAppPath`, a copy of the URL scheme in `static/js/routes.ts`). See [Frontend → Delivery](frontend.md#delivery) and [Routing](frontend.md#routing).

## Anatomy of a route line

A typical row in the route table looks like:

```go
hf("GET", "/api/users", withRole(ActionListUsers, handleListUsers), authAPI)
```

Four slots, left to right:

| Slot | Example | Role |
| :--- | :--- | :--- |
| `method` | `"GET"` | HTTP verb. The mux dispatches on this and returns `405` if a request arrives with the wrong method. |
| `pattern` | `"/api/users"` | URL path. Can contain placeholders like `{pId}` / `{id}` — extracted via `r.PathValue(...)`. Literal segments (`/issues/active`) win over wildcards (`/issues/{id}`) automatically. |
| `handler` | `withRole(ActionListUsers, handleListUsers)` | The factory wraps an inner handler with permission + path-var + ownership checks. See the [Factories](#factories) section. |
| `wrap` | `authAPI` | The outer middleware chain. Use `authAPI` for protected routes, `commonAPI` for the three public auth endpoints. |

`hf` is a tiny helper in `registerAPIRoutes` that just calls `mux.Handle(method+" "+pattern, wrap(handler))`. So at runtime a request travels through the layers in this order (outside → in):

```
authAPI:  Logging → CSP → ValidatePath → LimitBody → RequireJSON → Auth → UserRateLimit
                        ↓
factory:  Can(role, action)? → parse path vars? → project exists? → ownership? 
                        ↓
inner handler:  business logic + DB call + response
```

Each layer either passes the request through or writes an HTTP error and returns. The inner handler only runs once everything above it has succeeded.

## Factories

Every protected route flows through one of six factories. They all start with the same role-based permission check; what differs is which URL slots they parse and pass to the handler.

| Factory | Use it for | Steps it runs (in order) | Handler signature |
| :--- | :--- | :--- | :--- |
| `withRole(action, h)` | Routes with no path vars (`POST /api/users`, `GET /api/projects`). | role check → handler | `(w, r)` |
| `withResource(action, h)` | Routes with `{id}` but no project (`PUT /api/users/{id}`). | role check → parse `{id}` → handler | `(w, r, id)` |
| `withProject(action, h)` | Routes with `{pId}` but no resource id (`POST /api/projects/{pId}/issues`, list endpoints). | role check → `checkProjectAccess` (parse `{pId}` + project exists) → handler | `(w, r, projectID)` |
| `withProjectResource(action, h)` | Routes with `{pId}` AND `{id}` (`PUT /api/projects/{pId}/releases/{id}`, `DELETE /api/projects/{pId}/labels/{id}`). | role check → `checkProjectAccess` → parse `{id}` → handler | `(w, r, projectID, id)` |
| `withIssue(action, h)` | Routes of an issue or one of its collections (`PUT /api/issues/{iId}`, `POST /api/issues/{iId}/tasks`, `PUT /api/issues/{iId}/tasks/positions`). | role check → parse `{iId}` → `GetAccessibleIssue` (nil → 404, checks the project access too) → handler | `(w, r, *Issue)` |
| `withIssueResource(action, h)` | Routes scoped to an issue with an additional `{id}` (`PUT /api/issues/{iId}/tasks/{id}`). | role check → parse `{iId}` → `GetAccessibleIssue` → parse `{id}` → handler | `(w, r, *Issue, id)` |

In all six, the role check fires first and short-circuits with `403` before any path parsing or DB query.

**On `withIssue` / `withIssueResource`**: these factories are intentionally generic. Tasks were the first issue-nested resource; History and Comments (`backend/activity.go`, `issue_history` / `issue_comments` tables) reuse the same factories with no changes — only new route lines and DB helpers were needed (comment mutations follow the task pattern: `AND issue_id = ?` in the WHERE clause, so the ownership-in-SQL discipline below extends one level deeper; comment edit/delete additionally take an optional author filter so a regular user is scoped to their own comment while an Admin/Sysadmin may act on any). Attachments remain a planned future child of an issue.

The two project factories run `checkProjectAccess`. The two issue factories run `GetAccessibleIssue` instead: it checks the access to the issue's project in its query and hands the loaded issue to the handler (which is how the handlers run the archive check, the `ETag` check or a move without a second DB query). The split exists so the handler signature declares what URL slots it consumes — without the split, every handler would start with a duplicate `resourceIDFromPath(...)` call and a duplicate issue lookup.

**Why role check first**: tests that assert `403 Forbidden` set a `RoleUser` (or empty) context but do **not** call `setupTestDB()`. If the role check ran after a DB query, those tests would panic on `nil DB`. Keep the order.

### Resource ownership: encoded in the SQL query, not in a separate check

`withProjectResource` does **not** verify that `{id}` belongs to `{pId}` — and neither does the handler, with a Go-level comparison. Instead, the DB helpers handlers use (`GetReleaseByIDInProject`, `DeleteLabel`, …) filter by **both** `id` and `project_id` in their `WHERE` clause. A wrong-project row is simply not returned, so:

- on a SELECT (`GetXByIDInProject`): the helper returns `nil` → handler responds `404`;
- on a DELETE (`DeleteLabel`): zero rows affected → helper returns `ErrXNotFound` → handler responds `404`.

```go
func handleGetRelease(w, r, projectID, id int) {
    rel, err := GetReleaseByIDInProject(ctx, id, projectID)
    if err != nil { /* 500 */ }
    if rel == nil { /* 404 — no such release in this project */ }
    // ... business logic ...
}
```

Issues follow the same rule without a project in the path: `GetAccessibleIssue` filters by `id` and `project_id IN (accessibleProjects)`, so an issue of a project the user may not access is not returned either (`404`).

Why this shape rather than a factory-level COUNT pre-check:

- **One query, not two.** The handler already loads the row for business logic (archived status, current values). Folding `AND project_id = ?` into that `WHERE` is free.
- **No separate "ownership check" to forget.** The scoping is a SQL predicate; the handler can't accidentally bypass it without writing different SQL.
- **No callback plumbing.** The factory stays generic — no `belongs` adapter per resource type.
- **No information leak.** "Wrong project" is indistinguishable from "doesn't exist" at the API level.

**The discipline**: in any handler with the `(w, r, projectID, id)` signature, the **first DB call MUST be the `*InProject` variant** (or a mutating helper like `DeleteLabel(id, projectID)` that filters on both columns internally). A missed `*InProject` call reopens the cross-project hole. When introducing a new project-scoped resource, add a `GetXByIDInProject` to `db.go` whose query filters by both `id` and `project_id` — same shape as `GetReleaseByIDInProject`.

## `checkProjectAccess` — the future-membership hook

```go
func checkProjectAccess(w, r) (int, bool) {
    // parse pId → 400 on bad input
    // ProjectAccessible(userID, pID) → 404 on an unknown or inaccessible project
    return pID, true
}
```

This helper sits at the single chokepoint reached by the project factories (`withProject`, `withProjectResource`). Which projects a user may access is defined once, in `accessibleProjects(userID)` (`db.go`): a subquery of the allowed project IDs, today all projects. Three paths use it:

- `ProjectAccessible`, called by `checkProjectAccess` for every project-scoped route.
- `GetAccessibleIssue`, called by the issue factories (`withIssue`, `withIssueResource`) for every route under `/api/issues/{iId}`.
- `GetMyActiveIssues` (`GET /api/me/issues`), which lists issues across projects and filters them by the same subquery.

When the `project_users` table lands, the membership rule goes into `accessibleProjects` (marked `TODO(per-project-membership)`) and applies to all three.

Two paths do not use it yet and must be switched to it then: `GET /api/projects` (`GetAllProjects`) and the target project of a move (`POST …/move`, checked only with `GetProjectByID`). Today this changes nothing, because all users may access all projects.

## Inner handler conventions

Every inner handler conforms to one of five signatures (see `handlers.go`):

```go
type resourceHandler    func(w, r, id int)                    // /api/users/{id}
type projectHandler     func(w, r, projectID int)             // /api/projects/{pId}/...
type projectResHandler  func(w, r, projectID, resourceID int) // /api/projects/{pId}/.../{id}
type issueHandler       func(w, r, issue *Issue)              // /api/issues/{iId}, /api/issues/{iId}/...
type issueResHandler    func(w, r, issue *Issue, resourceID int) // /api/issues/{iId}/.../{id}
```

Conventions:

- **Trust the factory.** Inner handlers do not re-check permissions, re-parse path values, or re-verify the project/resource exists. If you find yourself wanting to, the factory is the wrong shape — fix the factory.
- **The body never sets the project.** On create, set `model.ProjectID = projectID` from the URL after decoding the body. On update, take it from the stored issue (`current.ProjectID`). The body's `project_id` is ignored either way, only `POST /api/issues/{iId}/move` moves an issue.
- **Validators are pure.** Use `decodeAndValidate(w, r, &v, validateFoo)` for JSON validation. DB-touching pre-checks (`checkAssignee`, `checkLabel`, `checkRelease`) are separate helpers and run after permission check.
- **404 vs 403.** If the resource exists in *another* project, return `404` (matches the ownership check in `withProjectResource`) — never `403`. Existence is what's being denied, not authority.

## Database access

- All queries go through helpers in `db.go`. No `DB.Query(...)` calls in handlers.
- Ownership-check helpers follow the pattern `XBelongsToProject(projectID, xID) (bool, error)` (named `XExistsInProject` for historical reasons). When adding a new project-scoped resource, add one.
- Use `existsQuery(ctx, "SELECT COUNT(*) FROM … WHERE …", args...)` for boolean existence checks; it already handles the count/error pattern.

## Errors and logging

Each error is logged once, where it ends, that is where it is no longer returned:

| Nr | Case | How |
|----|------|-----|
| 1 | The caller can handle the error (`db.go`, `auth.go`) | Return it wrapped with `%w` and the context only this level knows: function, step, IDs the caller lacks, e.g. `fmt.Errorf("%s id=%d: %w", caller, u.ID, err)`. Don't log. |
| 2 | The error ends in a 500 response | `writeInternalError(ctx, w, msg, err, args...)` in `handlers.go`. It logs the one ERROR line and sends `errMsgInternalServerError`. |
| 3 | The error ends without a 500: response already sent, best-effort writes (history, `last_login`), startup | `LogError` directly. |
| 4 | Expected failures (4xx) | `LogWarn`. |

`%w` keeps `errors.Is` working for `sql.ErrNoRows`, the `Err…` sentinels and `context.Canceled`. The wrapped text goes only to the log, never to the client.

**Client aborts.** If the client closed the request (`ctx.Err()` is `context.Canceled`), `writeInternalError` logs at DEBUG and sets status 499 (as nginx does). Nobody receives that response, so the access log shows the abort as 499 instead of 500. A request that hits the timeout of `TimeoutMiddleware` (`context.DeadlineExceeded`) stays an ERROR with 500.

## Context propagation

Every DB helper in `db.go` takes `ctx context.Context` as its first parameter and uses the `*Context` variants of `database/sql` (`QueryRowContext`, `QueryContext`, `ExecContext`, `BeginTx`). Handlers pass `r.Context()` down; startup-time callers (`InitDB`, `EnsureInitialAdmin`, `DeleteExpiredSessions` in `server.go`) pass `context.Background()`.

What this buys:

- **Client disconnect cancellation** — `net/http` cancels `r.Context()` when the client connection drops; the in-flight DB query stops immediately instead of running to completion.
- **Per-request timeout** — `TimeoutMiddleware` (in `server.go`, wired into both `commonAPI` and `authAPI` after `AuthMiddleware`) attaches a 5 s `context.WithTimeout` to every request. This is the application-layer deadline that actually reaches DB calls, distinct from the server's `ReadTimeout`/`WriteTimeout` which only close the TCP socket.
- **Graceful shutdown** — `StartServer` blocks on `SIGINT`/`SIGTERM`, then calls `srv.Shutdown(ctx)` with a 15 s drain window so in-flight requests finish before the process exits. Required for cloud orchestrators (Kubernetes, Docker, etc.) that rely on graceful container drain during rolling deploys.

**The discipline**: when adding a DB helper or a handler-side helper that calls one, take `ctx context.Context` as the first parameter and thread it through. Helpers without `r` (e.g. `respondWithUpdatedIssue`, `checkAssignee`, `persistIssueUpdate`) follow the same convention.

> **Multi-statement transactions:** when a context is cancelled mid-transaction, individual `ExecContext` calls return an error but the transaction stays open until rolled back. Defer `tx.Rollback()` immediately after `BeginTx`: it undoes all writes when the function returns early, and changes nothing after a successful `Commit`. The positions requests (`UpdateIssuePositions` / `UpdateTaskPositions` via `applyPositionUpdates` in `db.go`) are the reference: one transaction containing only `UPDATE` statements, rolled back as a whole when any statement matches no row. All other handlers are single-statement.

## Adding a new endpoint — checklist

1. Add the route to `server.go`. Pick the right factory.
2. Write the inner handler in `handlers.go` with the matching signature. Take `ctx` from `r.Context()` and pass it to every DB call.
3. If it's project-scoped with a resource ID, add an `XBelongsToProject` helper in `db.go` (first parameter `ctx context.Context`, SQL via `*Context` variants).
4. If the role-based permission is new, add the `Action` constant and policy row in `permissions.go`.
5. Tests: invoke via `testAPI.ServeHTTP(rr, req)` so the factory chain runs. Add an ownership-404 test for any new project-scoped resource.
6. Update [api.md](api.md) (handler-mapping table + per-endpoint section) and [swagger.json](swagger.json). In swagger.json, a route limited to admin or sysadmin needs `x-required-role`, a public one `"security": []`. `TestRouteRoleMatrix` and `TestRouteLoginRequired` (`server_test.go`) fail if a registered route is missing there or its role or login requirement differs from swagger.json.

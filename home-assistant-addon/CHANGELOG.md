
# 1.6.0

- Views, projects and issues now have their own URL, so bookmarks, reloads, shared links and the browser's Back and Forward work
- After the login, wuFlow now returns to the page that was opened
- The context menu of a card can now copy a link to the issue
- In My Work, the project name of a lane now opens the project's board
- In My Work, projects with issues due within the next 10 days now come before the other projects without high priority issues, and deadlines further away no longer affect the order
- Cards on the board, in My Work and in the backlog now show the earliest deadline of the issue and its open tasks, the hover hint of a deadline, also in the planning sidebar, says whether it belongs to the issue or a task, and the task list of a card shows late task deadlines in red
- `#123` in a description or comment now links to issue 123 and shows the issue's title when you point at it, and a pasted issue link shows as `#123`
- Hover hints are now consistent and appear right away, and in narrow windows the toolbar filters shrink instead of making the page wider than the window
- A view or project switch now keeps the page on screen, greyed out if loading takes longer, until the new view can show its current data, so outdated content no longer flashes
- Breaking: the API now addresses a single issue and its tasks, comments and history under `/api/issues/{id}`, without the project, so an issue keeps its address when it moves to another project. Scripts that call `/api/projects/{id}/issues/{id}…` must switch to the new paths
- Breaking: users, labels and releases embedded in API responses now contain only their filled fields. Scripts that need more must load the full object
- Bumped marked to 18.4.0
- Bumped Go package dependency jwt/v5 to 5.4.0

# 1.5.1

- Board column names may now contain umlauts, accented letters and hyphens
- My Work now lists projects with high priority issues first, the one with the nearest deadline at the top, and shows the cards in the order of the project's board
- Each backend error now appears only once in the log, and requests closed by the browser show as 499 in the access log instead of as errors
- Paragraphs, lists, code blocks and tables in descriptions and comments are now followed by a full line of space, so a blank line shows as one
- Buttons, comments, menus, badges and the planning sidebar now have consistently rounded corners
- Task rows and the row to add a task in the issue dialog are now as high as the comment field
- Fixed: deadlines, planned dates and release dates now show the picked day in every time zone (west of UTC they showed the day before), and a release no longer counts as overdue on its release date
- The API now returns deadlines and release start and release dates as `YYYY-MM-DD` instead of timestamps, and requests may still send timestamps. Existing dates are converted on upgrade: a deadline set in the app from UTC+13 or further east may move to the day before
- A date with a mistyped year (outside 2000–2100) is now reported before saving, and planned dates are checked for it too, like deadlines and release dates. Existing planned dates with such a year are removed on upgrade
- Fixed: on a slow or interrupted connection, switching the project can no longer mix up the projects' columns, labels and releases, overwrite the column names in Project Settings or give a new issue the release of another issue
- Fixed: data that cannot be loaded is now reported instead of appearing as empty lists, a deleted issue, another selected project or a failed save, and text typed in the issue dialog is no longer lost
- Fixed: a short database failure while renewing the session no longer deletes the login cookies
- Fixed: the issue dialog no longer treats done tasks as late, and marks late tasks correctly right after the release is changed
- Bumped marked to 18.3.0 and DOMPurify to 3.5.0

# 1.5.0

- Added the My Work view: all active issues assigned to you across all projects, in project lanes sorted by progress and urgency, with your personal planning
- The header toolbar is now one bar across the full width, set apart from the board by a line, without empty spaces in My Work and the settings views
- Dropdown lists (filters, project selector, issue dialog, release owner) are now sorted alphabetically, with numbers by value, and long names end in "…" instead of wrapping
- The text filter is wider, says what it matches (number, title, description)
- The main menu is now grouped into three sections: My Work, the selected project and System
- Added "Unassign" to the card's right-click menu for issues assigned to you
- Fixed: choosing another project in the issue dialog (for a new issue or a move) no longer shows that project's columns and releases on the board behind the dialog
- Fixed: users without System Settings no longer see a separator line at the bottom of the main menu
- Fixed: opening a dropdown in the toolbar now closes the one that is open
- Fixed: an issue archived by dragging it into the Archive section now appears under the current month right away
- Fixed: the planning sidebar now also marks a deadline red when it is later than the release date, like the card does
- Bumped marked to 18.2.1 and DOMPurify to 3.4.18
- Bumped Go to 1.27.4
- Bumped direct Go package dependencies go-sqlite3 and x/crypto
- Bumped the Docker base images to Node 24.22.3 and Alpine 3.24.4

# 1.4.6

- Frontend code converted from JavaScript to TypeScript with strict type checking, including types for all API data and a type check in the test suites and in the build
- Bumped marked to 18.1.3
- Fixed: cancelling a project move in the issue dialog no longer leaves the other project's labels, releases and statuses in the dropdowns
- Fixed: a failed drop onto a release lane in the backlog now shows an error

# 1.4.5

- Docs: Redesign of Readme and doc files
- Changed the look of the app: softer colors, rounder corners, the Figtree and Gabarito fonts and plain icons instead of emoji on cards, dates and tasks
- Added a "scroll to top" button to the issue dialog
- Fixed: the issue dialog now opens at the top instead of where the previous issue was scrolled
- Frontend refactoring for a consistent look and behavior of all fields: one saving look, the same keys and questions in every editor, one inactive look (also for archived issues) and one set of color variables
- Fixed: false "Conflict Detected" messages after a quick reopen or a project move, the description staying in edit mode for the next issue, and the leave-page warning missing unsaved comments and new tasks
- Sysadmins can now delete users. Their issues become unassigned, and each issue's history shows this
- Bumped marked to 18.1.2
- Bumped the Docker base images to Node 24.22.2 and Alpine 3.24.3

# 1.4.4

- Added Claude Code setup: CLAUDE.md with project instructions, shared permissions in .claude/settings.json and a doc-sync subagent
- Added a `/sonar` Claude Code skill: runs the SonarCloud analysis, reads the issues, hotspots and quality gate, and sorts the issues for fixing
- The "Sonar Scanner" VS Code task now waits for the quality gate and fails if it fails
- Added a `/release` Claude Code skill that prepares and publishes a release step by step. Some scripts adapted.
- Docs: new Security Guidelines page with the general security rules and the accepted risks
- Security: the client IP header (`WF_REMOTE_IP_HEADER`) is now used only if the request comes from a trusted proxy, and it is read from the right, so IPs a client forges in `X-Forwarded-For` no longer bypass the login rate limits or appear in the logs
- New setting Trusted Proxies (`WF_TRUSTED_PROXIES`, default: loopback and private ranges)
- Helm chart: added optional value `wuflow.trustedProxies`; `wuflow.remoteIpHeader` is now explained
- Docs: the reverse proxy section now describes the client IP settings per setup, including Cloudflare
- Security: passwords are limited to 72 bytes (bcrypt's limit) instead of 128 characters to fix a login timing leak that revealed whether an account exists and an error when saving longer passwords
- Security: Markdown can no longer use the app's CSS classes, e.g. to fake a dialog
- Security: login and refresh rate limits count IPv6 clients now per /64
- Bumped Go to 1.27.3

# 1.4.3

- Bumped marked to 18.1.1
- Bumped dompurify to 3.4.17
- Major upgrade of vitest to 5.x.x
- Frontend is now bundled with Vite: much faster page loads, especially on slow connections
- Building from source now requires Node.js; the Dockerfile builds the frontend in a new Node.js stage
- Helm chart: added optional value `hostUsers` to run the pod in its own Linux user namespace
- Helm chart: the container's root filesystem is now read-only
- Helm chart: added an ephemeral storage limit
- Helm chart: added optional value `ingress.compress` to send responses compressed via Traefik
- Changing a user's email now requires the admin password and signs the user out of all active sessions
- Reordering issues and tasks now saves the whole new order in one request instead of one request per moved item, so quick reorders no longer hit the API rate limit or leave the order half-saved, and they no longer overwrite other users' recent edits to the moved issues
- Card and task moves that fail to save, e.g. while offline, now always return to their old place: reorders on the Board, Backlog and Archive, Move to top/bottom, task reorders, and drops on a Backlog or Archive section including archiving by drag 
- Faster on slow connections: refreshing a view (e.g. after closing an issue) now sends all its requests at once, the Releases view reuses issues the Backlog or Archive already loaded, and System Settings loads its project and user lists at once
- Docs: the reverse proxy section now recommends enabling compression on the reverse proxy, which makes the app considerably faster on slow connections
- Docs: new Frontend doc page covering build, delivery and data loading, containing all frontend aspects
- Fix: Changing several fields of an issue in quick succession, e.g. on a slow connection, no longer shows a false "modified by another user" conflict
- Fix: A conflict dialog answered with "Reload" no longer reloads the issue twice when two conflicts occurred at the same time
- Fix: Moving a card in the Backlog view by dropping it on the "Board (Todo)" or "Backlog (Open)" title no longer removes its planned dates
- Fix: The API and session refresh rate limits now answer with "Too many requests" instead of the misleading "Too many login attempts"
- Fix: Clicking or pressing Enter again while something is still being saved, e.g. on a slow connection, no longer saves it twice (duplicate comments, tasks, issues or labels, or a protected action run twice after the admin password confirmation); the save button is now greyed out and the text field read-only until the save completes

# 1.4.2

- Bumped container base image to alpine:3.24.2
- Bumped Go to 1.27.2 including some related adjustments for linter tools, scripts and code
- Bumped direct Go package dependencies go-sqlite3 and x/crypto
- Bumped marked to 18.1.0
- Bumped dompurify to 3.4.16
- Bumped vitest and playwright packages
- Added race detection to the Go fuzz testing task
- Issue details now open instantly from the already loaded board data instead of waiting for several API requests
- Unsaved changes are no longer lost on session expiry or network errors
- Network errors are now displayed in a notification toast
- Changes that failed to save no longer look saved, e.g. a card moved while offline returns to its old column
- Helm chart: several improvements, see [chart/CHANGELOG.md](chart/CHANGELOG.md)
- Added release script to generate and push the Helm package, removed deploy folder and scripts
- Removed database migration code from v.1.3.2 (see migration notes)

# 1.4.1

- The new comment field now only shows its confirm/cancel buttons once editing starts, and is scrolled fully into view when opened
- The issue modal's scroll indicator is now clickable and jumps to the end of the main column
- Removed the misleading "View on board" link for closed releases
- Added golangci-lint (also replaces the deprecated Go report card)
- Bumped Go to 1.25.13
- Bumped dompurify to 3.4.13
- Bumped marked to 18.0.9
- Bumped vitest and playwright packages
- Bumped direct Go package dependencies go-sqlite3 and x/crypto

# 1.4.0

- Added an Activity area to each issue, including a Comments and a History tab (see usage guide for more details)
- Fixed the card context menu occasionally closing itself right after opening on a card that needed scrolling into view
- Removed the now obsolete Created/Updated timestamp block and optimized scrolling behavior in the issue details view
- Added a scroll indicator to the issue modal's main column to hint when there is more content below the fold
- Extended the admin password legitimation step to Delete Issue, Delete Release, Delete Label and Move Issue, and improved the confirmation dialogs
- Bumped marked to 18.0.6
- Bumped Go to 1.25.12
- Bumped direct Go package dependency x/crypto

# 1.3.3

- Switched build and runtime base images from Debian to Alpine to reduce container vulnerabilities and image size
- Reduced redundant API calls fired after issue, release, project and filter actions across the app
- Harmonized typography across the app with a shared font-size/weight system, and fixed inconsistent font rendering
- Added a "Confirm New Password" field to the self-service change password dialog to prevent unintended passwords from typos

# 1.3.2

- Added Helm Chart and deploy script
- Now built and pushed a multi-platform image (linux/amd64,linux/arm64)
- Added API health endpoint
- Fixed Refresh Token DoS attack surface
- Fixed the issue when reverse proxies like Traefik manipulate ETags which caused false issue edit conflict detection
- Removed database migration code from v1.2.0 and v.1.3.0 (see migration notes)
- Bumped dompurify to 3.4.11
- Bumped direct Go package dependencies go-sqlite3 and x/crypto
- Bumped vitest and playwright packages
- Fixed: GetClientIP now handles comma-separated X-Forwarded-For headers and updated reverse proxy documentation
- Added last login information to the users list and aligned items in users and projcts list
- Added an admin password legitimation step for a project deletion attempt
- Added an admin password legitimation step when an admin wants to activate or deactive a user
- Added Fable security audit report
- Added a "API Consumers & Trust Boundary" section in markdown-security.md
- Added dedicated favicon files

# 1.3.1

- Bumped Go to 1.25.11
- Bumped direct Go package dependencies go-sqlite3 and x/crypto
- Bumped dompurify to 3.4.8
- Bumped marked to 18.0.5
- Bumped vitest and playwright packages
- Bumped base image to debian:13.5
- Fixed the issue that a closed release is still shown in the dropdown for releases in the board filter and the issuer modal
- Allow single spaces in configurable column/status names
- Added issue description confirmation also for new issues as for editing issues
- Added a confirmation dialog before changing a project of an issue to explain the consequences (reset labels, status and release)
- Fixed the issue that the ETag response header was discarded when moving an issue to another project which caused a wrong concurrent edit warning in the issue edit modal

# 1.3.0

- Improved styles of fonts and buttons
- Added Release feature
- Improved backlog management by adding release cards to allow easy assigning isssues to releases and filter for releases
- Bumped Go to 1.25.10 (fixing high security issue in net package)
- Fixed missing project_id constraint in labels database table and added migration code for existing databases
- Added a clean reset of project-scoped fields label, release and status, when changing the issue project
- Bumped golang.org/x/crypto to v0.51.0
- Added a script to create a database containing demo data
- Improved due date checking for consistency (overdue, issue violates release date, task violates issue deadline) and added appropriate style / notication
- Removed edit button for users and projects in system settings, edit dialog is now opened by clicking the card
- Issue id is now covered by the text-based search filter
- General refactor in frontend and backend: eliminate duplicate patterns, fix inefficiencies, and replace stringly-typed code with existing constants
- Improved handling of session revocation failure on refresh token mismatch
- Added a password legitimation step when user with admin role wants to change password or promote the role of another user
- User must now enter the current password when setting a new own password
- Complete API refactoring: Change API endpoints for project-scoped resources to project-scoped endpoints, use Go ServeMux to register routes including method, simplify and standardize handler functions
- Centralized and changed log to JSON format to allow better process in log analyses like Loki and satisfy gosec (G706)
- Allowed horizontal rule in issue description
- Harmonized SQL queries in db.go (Removed useless DB.prepare)
- Fixed errors in API spec, ensured consistency over all endpoints and against swagger.json
- Fixed missing notication toast when tasks is set to done or not-done
- Added context propagation to all database operations, added server timeout to trigger context termination and added graceful shutdown
- Added dedicated API endpoint to move issues to another project, only admin roles have permission
- Bumped marked to 18.0.4
- Bumped dompurify to 3.4.5


# 1.2.1

- Added issue card right mouse click context menu for move up/down, self-assign and prio toggle
- Added possibility to create tables in issue description
- Bumped go-sqlite3
- Bumped dompurify to 3.4.2
- Bumped marked to 18.0.3
- Refactored the global definition of fixed values in frontend (priority, status)
- Added "npm audit" to the dependency check script
- Bumped vitest and jsdom to current versions to solve minor security issues

# 1.2.0

- Removed tainting issues from some logging and improved cookie setting code (solved gosec issues)
- Added gosec report to sonar-scanner
- Refactored the central definition of frontend validation rules
- Fixed a bug that search filters were not editable in toolbar when used right after viewing an archived issue
- Fixed a bug that fields were not editable in new issue modal when creation occurs right after viewing an archived issue
- Added feature to configure board columns
- Excluded pure position changes from issue change timestamp
- Redesigned Backlog and Archive cards: compact single-line layout with aligned columns
- Removed move-to-top/bottom arrows from Backlog cards (to be later replaced by a context menu)
- Improved deployment guidelines for reverse proxy configuration to clarify security implications
- Removed database migration code from v1.1.0 (see migration note)
- Labels can now be defined per project (see migration note)
- Fixed buggy filter for "My Issues"
- Further improved layzy loading by adding another API endpoint for only OPEN issues and adapted backlog rendering
- Implemented caching renderMarkdown output to eliminate DOMPurify cold-start delay
- Accelerated Playwright tests by scheduling over 5 parallel instances
- Bumped dompurify to 3.4.0
- Bumped marked to 18.0.2

# 1.1.1

- Introduced a visual "done" style" for any planned DONE issue in the planning panel
- Auto-increment numbered list when editing description
- Fixed wrong time zone when create session
- Bumped marked dependency, major upgrade to 18.0.0
- Bumped Go and Go package dependencies go-sqlite3 and crypto
- Bumped Debian base image
- Improved container image tag management
- Improved Readme

# 1.1.0

- Added projects feature
- Improved toolbar UX
- Notication toasts are now shown at the bottom of the page
- Introduced a new sysadmin role
- Fixed a race condition during archiving
- Force logout on changing own user in setup
- Avoid autofill in edit user password field
- Fixed a bug in description sanitization
- Improved user list in Edit issue modal

# 1.0.0

- Initial public release

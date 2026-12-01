# Frontend

## Overview

The frontend is TypeScript (ES modules) and CSS, without a UI framework. It consists of two pages:

| Page | Source | Script entry point | Styles |
|------|--------|--------------------|--------|
| Login | `static/login.html` | `static/js/login.ts` | `static/styles/pages/login.css` and the shared base styles |
| App | `static/index.html` | `static/js/app.ts` | `static/styles/main.css`, which imports all style files of the app (see [Style Structure](#style-structure)) |

The only libraries shipped to the browser are marked and DOMPurify (npm packages, pinned in `static/js/package-lock.json`), used to render Markdown safely (see [markdown-security.md](./markdown-security.md)).

Scripts and styles are split into many small files to organize the source code. Vite bundles each page into one script and one stylesheet (see [Build](#build)), so the number of source files costs nothing at runtime.

### Module Structure

Each file in `static/js/` is an ES module. Paths relative to `static/js/`:

- **`app.ts`**: Entry point of the app page: loads the data, sets up the views and refreshes them
- **`login.ts`**: Entry point of the login page
- **`components/`**: One module per view or UI part: My Work, Board, Backlog, Archive, Releases, planning panel, system and project settings, issue modal (with `tasks.ts`, `activity.ts`, `editor-toolbar.ts`, `issue-dropdowns.ts`, `planned-dates.ts` and `issue-link-titles.ts`), card, toolbar, quick tooltip
- **`my-work-order.ts`**: Pure functions of the My Work view: project lanes, status categories and the order within a cell
- **`routes.ts`**, **`router.ts`**: URL scheme as pure functions, and its browser history (see [Routing](#routing))
- **`state.ts`**: Core client-side state management
- **`models.ts`**: Types of the API resources (issue, release, user, …); mirror of the structs in `backend/models.go`
- **`issue-lists.ts`**: Shared cache that loads the open/archived issue lists on demand and merges them into the issue state (see [Data Loading](#data-loading))
- **`api.ts`**: Backend API interaction, with the types of the request bodies
- **`session.ts`**: Re-login dialog, session check on return to the tab, connection banner
- **`filters.ts`**: Pure functions for filtering and sorting issues (extracted for testability)
- **`list-utils.ts`**: List actions shared by Board, Backlog and Archive (move to top/bottom, priority, assign to me or unassign, saving the order after drag and drop)
- **`drag.ts`**: Shared drag state for cards and tasks, drop position calculation
- **`context-menu.ts`**: Context menu of the cards
- **`permissions.ts`**: Mirror of the backend policy, used only to show or hide UI elements (the backend enforces authorization)
- **`status-config.ts`**: Status constants and accessors for the configurable board columns
- **`domain-constants.ts`**, **`validation-config.ts`**: Mirrors of backend constants (priorities, release statuses, roles, default project ID, input limits); keep them in sync with the backend
- **`markdown.ts`**: Markdown rendering with marked and DOMPurify (npm packages, bundled by Vite)
- **`utils.ts`**: Helper functions (HTML escaping, notifications, confirm dialogs, character counters, etc.). Calendar dates (deadlines, planned and release dates) stay `YYYY-MM-DD` strings as the API sends them (type `CalendarDate` in `models.ts`): they are compared as strings and computed or shown only via `todayISO`, `addDaysISO`, `parseISODate` and `formatISODate`, never via `new Date('YYYY-MM-DD')`, which reads midnight UTC and shows the day before west of UTC.
- **`tests/`**: Vitest unit tests, one file per module

### Style Structure

The styles in `static/styles/` follow the 7-1 pattern known from Sass, reduced to the five folders the app needs (no `vendors/`, no `themes/`) and written in plain CSS:

| Folder | Contents |
|--------|----------|
| `abstracts/` | `variables.css`: CSS custom properties (colors, sizes); produces no CSS rules |
| `base/` | Reset, typography, utility classes |
| `layout/` | Page frame: layout and sidebar |
| `components/` | Reusable UI parts: buttons, cards, forms, modals, menus, toasts, etc. |
| `pages/` | Styles of a single view: Board, Backlog/Archive, planning panel, Releases, settings, login |

- **Import order**: `main.css` imports all files of the app page, in the order of the table. This order is the cascade order: a page style can adapt a component, not the other way round.
- **Login page**: `login.html` does not use `main.css`. It links only `variables.css`, `reset.css`, `typography.css` and `pages/login.css`.
- **Spacing**: padding and gaps of new rules use the spacing scale `--space-*` in `abstracts/variables.css` (steps of 4px; add a step when needed). Older files still use literal values. Border widths stay literal.
- **Radius**: corner radii use the custom properties `--radius-*` in `abstracts/variables.css`, chosen by purpose, not by value: two purposes may share a value today. Circles (`50%`), resets to `0` and drawn symbols stay literal. Some older rules still use other literal values.
- **Tooltips**: information needed to use the app, such as what a click does, gets the quick tooltip: the element's `data-tooltip`, shown after `--tooltip-delay` by `components/tooltip.ts` in one element on the page body (styled in `components/tooltips.css`), above the element or below it at the top edge. It follows the mouse only, a tap shows nothing, and a click or key hides it. Being on the body, it is never clipped by a scrolling area such as the description. Details that are only nice to know, such as full names or label names, use the `title` attribute, which the browser shows after its own longer delay. Inactive elements get no tooltip. A button with only an icon also gets an `aria-label`, because `data-tooltip` gives it no name. A `<template>` child gives the tooltip structured content, such as the open tasks of a card. The main menu keeps its own tooltip beside the button, with an arrow, which suits the vertical bar.
- **Typography**: font sizes and weights are collected in `base/typography.css`. Before adding them to a component or page file, check whether a selector group there already covers the element.
- **Fonts**: Figtree (text, `--font-sans`) and Gabarito (headings, `--font-display`) are self-hosted in `static/fonts/` under the SIL Open Font License (see `CREDITS.md`), so the browser makes no third-party request. Markdown written by users (description, comments) always uses the text font.
- **Colors**: all colors, including tints and shadows, come from the custom properties in `abstracts/variables.css`. Only label colors are set inline, because users pick them. Blue exists in two variables: `--accent-blue` (text, icons, borders and tints) and `--fill-blue` (fills behind white text, e.g. primary buttons, avatars, ticked checkboxes). Red text uses `--danger-text`, red fills `--danger-color`. White text on a fill uses `--text-on-fill`, and the fills dark enough for it are `--fill-blue`, `--fill-green`, `--fill-red` and `--fill-amber`.

---

## Editing Fields

All inline editors of the issue modal follow one behaviour:

| Editor | Enter | Cmd/Ctrl+Enter | Escape / ✕ | Tab | Done with unsaved text |
|--------|-------|----------------|------------|-----|------------------------|
| Title, task title | Saves | Saves | Discards | Saves (on blur) | Saves |
| Description | Continues a list | Saves | Discards, asks "Discard changes?" if changed | Indents | Asks "Save description?" |
| New comment, comment edit | Continues a list | Saves | Discards, asks "Discard changes?" if changed | Moves focus | Asks "Save comment?" |
| New task | Adds the task | Adds the task | – | Moves focus | Asks "Add task?" |

- **Buttons**: ✓ and ✕ react to `click`. The Markdown toolbar buttons block `mousedown`, so the text selection stays in the editor.
- **Saving**: while a save is in flight, the field's frame, including its ✓ and ✕, is dimmed, shows the normal border instead of the blue edit border, cannot be clicked, and ignores typing and keys other than Tab. Modal forms (new issue, release, project, user, password) are dimmed as a whole. `markBusy` in `utils.ts` does this by setting `aria-busy="true"` on the field, and `guardSubmit` / `onGuardedSubmit` use it so that a second click or Enter during the save does nothing.
- **Sidebar fields** of the issue modal (status, planned dates, deadline, assignee, priority, label, release) save on change. The changed field, label included, is dimmed until its save is done. The other fields stay usable, and further changes are saved one after another.
- **Inactive means greyed out, greyed out means inactive**: everything that cannot be used right now is shown at `--inactive-opacity`, and nothing else is. One rule in `base/utilities.css` styles the three markers: `:disabled` (native controls), `[aria-disabled="true"]` (other elements, also not clickable) and `[aria-busy="true"]` (saving, or the view on screen while the next one loads its data, see [Data Loading](#data-loading)). An archived issue is greyed out as a whole: title, description, comments, dropdowns and dates. Links in greyed-out text still open.
- **Leaving the page**: while any editor holds unsaved text, the browser asks before a reload or navigation (`beforeunload`).
- **Options of the issue's project**: status names, labels and releases in the sidebar belong to the project of the open issue (for a new issue: the project chosen in the modal), held in `dialogProject` in `modal.ts`. For the selected project they come from the cache `refreshApp()` filled (`cachedProjectOptions`), for any other project (an issue opened from My Work, the target of a move) from `fetchProjectOptions` (both in `issue-dropdowns.ts`). Until they have arrived, status, label and release stay disabled, also if loading fails. The modal never writes them to `state`, so the views behind it keep the selected project's options. The History tab gets the same status names via `setActivityStatusNames`.

---

## My Work

`components/my-work.ts` renders the My Work view from one request, `GET /api/me/issues` ([api.md](./api.md)).

- **Reuse instead of own components**: cards come from `createCardElement` with `CardOptions` (`showAssignee`, `showRelease`, `stageName`, `draggable`), the planning from `buildPlanningList` in `planning.ts` with `readOnly` and `itemSubline`. Without these options both produce the Board's card and planning, so My Work changes nothing on the Board.
- **Layout**: one grid in `styles/pages/my-work.css`. Each of the three bands is a fixed track (padding, border, card gap) plus a `2fr` track for its two card lanes, so all six card lanes are equally wide. The sizes come from the Board's custom properties (`--board-column-*`, `--card-gap`). The category headers sit in one sticky subgrid row (`.my-work-head`), whose lower edge is the line above the first lane. The project name is a pill (`.my-work-lane-pill`) positioned on the line above its lane; the cell padding is derived from the pill height (`--my-work-pill-height`), so it never touches the cards.
- **No IDs or Board classes**: the My Work planning list renders without element IDs, and the grid does not use `.column` or `[data-status]`, because the Board queries these document-wide.
- **Toolbar filters**: label, priority, user and release share one single-select dropdown (`createFilterDropdown` in `toolbar.ts`). Each `update…FilterOptions` only builds the option list, a new filter needs its markup (`<name>-filter-wrapper/-btn/-options`) and one such function. All toolbar dropdowns open and close via `bindDropdown`. The search fields clear with the same × (`bindSearchClear`) instead of the browser's own button. In a narrow window the filters shrink like the board columns, the search field first, down to `--toolbar-filter-min-width` and `--issue-filter-input-min-width`. Below that the page scrolls sideways. A filter with a chosen value is as wide as its list (`--dropdown-options-max-width`), longer values end in "…".
- **Toolbar**: `filters: 'my-work'` in `VIEW_CONFIG` (`app.ts`). My Work applies only `filter.search` and `filter.priority` via `filterIssues`, the other filters belong to the selected project.
- **Data**: the list lives in the module, not in `state.issues` (the selected project's issues). `refreshApp()` reloads it while the view is visible, and `rerenderAfterIssueChange` merges edits from the issue dialog.

---

## Routing

Views, projects and issues have their own URL, so bookmarks, reloads, shared links and the browser's Back and Forward work. wuFlow stays a single page with one `index.html`: the server delivers it for every app path (see [Delivery](#delivery)), and the app reads the view from the URL. Filters are not part of the URL.

| Path | Shows |
|------|-------|
| `/` | Board of the project selected last (stored in the browser), shown as `/projects/{id}/board` |
| `/my-work` | My Work |
| `/system-settings` | System Settings (role sysadmin) |
| `/projects/{id}/board`, `…/backlog`, `…/archive`, `…/releases`, `…/settings` | The view of that project |
| `/issues/{id}` | The issue dialog over a view (see below). No project in the path: the link stays valid when the issue moves to another project |

- **One scheme, two copies**: `routes.ts` turns paths into routes and back with pure functions. `isAppPath` in `backend/server.go` uses the same regular expression and the same list of views without a project. Change both together. IDs have at most 15 digits.
- **The URL decides**: a project in the URL is selected and stored as the last one, for an issue's URL the issue's project. Without one, the stored project is used. Choosing a project in the toolbar changes the URL.
- **History entries**: switching the view or the project adds an entry (`pushState`), Back and Forward show the entry's view without adding one. When the app corrects the URL itself (another project than the URL named, `/`), it replaces the entry (`replaceState`).
- **Dialogs without a URL** (release, project, user, password and the confirm dialogs) are closed by Back and Forward like their Cancel button. New Issue has no URL either, but is closed like an issue (below).
- **Issue dialog**: opening an issue in the app adds an entry with the issue's URL, the view behind stays (also My Work, also an issue of another project). Cards stay plain elements, not links, because of drag and drop.
  - **Closing** (Done, Cancel, delete, archive, deleted elsewhere) goes back to the view's entry. If the app was loaded with the issue's URL, there is no such entry: closing replaces the URL with the view's, so Back does not return to the issue. Moving the issue to another project keeps its URL.
  - **Back and Forward** close the dialog. They cannot be cancelled, so if an editor holds changed text (as Done checks it: an editor only opened does not count) or a title or description was typed into a new issue, the app restores the dialog's entry, asks "Discard changes?" and closes only on Discard. While Done is saving or asking, Back only restores the entry. Forward to an issue's entry opens the issue again.
  - **Loaded with an issue's URL** (reload, bookmark, shared link): the app loads the issue first. The view behind is the one it was opened from, which the entry keeps across a reload (`history.state`). A link opened elsewhere has no such entry and shows the view that lists the issue's status (`viewForIssueStatus`): the Backlog for an open issue, the Archive for an archived one, the Board for all others.
- **Nav links**: the nav entries are links (`<a href>`), so a new tab, a middle click and "Copy link" work. `router.ts` keeps their `href` up to date when the project changes and handles a plain left click in the page. A click with a modifier key or another mouse button is left to the browser. Only New Issue stays a button, it has no URL. Like every link, the entries respond to Enter, not to Space. The project names of the My Work lanes are such links to the project's Board, which select that project.
- **Copy issue link** in the context menu of a card copies the issue's full URL. Like "Copy issue ID", it needs the browser's clipboard API, which works only over HTTPS and on localhost: over plain HTTP it reports "Failed to copy to clipboard".
- **Errors**: a project that does not exist or that the user may not see (the API answers both with 404) falls back to another project with the message "Project not found". An issue that was deleted or may not be seen shows the Board of the stored project with the message "Issue not found". A view the role may not open (`canOpenView` in `permissions.ts`, today Project Settings for the role user and System Settings for every role but sysadmin) falls back to the Board with a message. The URL grants nothing: the server delivers `index.html` without checking project or role, the API checks every request.

---

## Build

Vite (`static/js/vite.config.ts`) bundles both pages for production:

- **One script and one stylesheet per page**, plus one small script that both pages share: `routes.ts` (the URL scheme, which the login page needs for `next`). Vite puts shared code into its own file, and each page names it as `modulepreload`, so the browser fetches it together with the page's script, without waiting for it. Images, favicons and fonts are copied. All files go to `static/dist/app/assets/` with a content hash in their name (e.g. `index-yqFe3kfx.js`), and the built HTML pages reference these names.
- **Why**: unbundled, the first load of the app took about 60 requests, which dominated the load time on slow connections. The content hashes make long-term caching safe without versioning code of our own (see [Delivery](#delivery)).
- **License comments** of the bundled libraries are kept. The modulepreload polyfill is disabled, because every current browser supports modulepreload natively.

The Go binary embeds the build output (`//go:embed all:static/dist` in `main.go`), not the source files in `static/`. `static/dist/app` is not committed; the committed placeholder `static/dist/README.md` keeps `go:embed` valid before the first build. Without a build, the server refuses to start ("Frontend not built").

The build runs before every start of the app: in the "Run locally" task, the Playwright global setup, the Dockerfile (Node.js stage) and `scripts/run_wapiti_scan.sh`. The commands are listed in [static/js/README.md](../static/js/README.md).

### Type Checking

Vite removes the types when it builds and does not check them, so `npm run build` first checks the app with `tsc -p tsconfig.app.json`: a type error in the app stops every build, the image build included. `npm run typecheck` (`tsc -b`) checks all three configs below, the tests included, as one of the required test suites. `static/js/tsconfig.json` only references one config per environment:

| Config | Files | Environment |
|--------|-------|-------------|
| `tsconfig.app.json` | the modules in `static/js/` and `components/` | browser (DOM types) |
| `tsconfig.test.json` | `tests/` | like the app, plus Node types and `Promise.withResolvers` (ES2024) |
| `tsconfig.node.json` | `vite.config.ts`, `vitest.config.ts` | Node |

`strict` is on in all three configs: every parameter needs a type, a value that can be `null` or `undefined` must be checked before it is used, and a caught error is `unknown` (read its text with `errorMessage(err)` from `utils.ts`). Constants such as statuses and roles are declared `as const`, and their union types (`IssueStatus`, `Role`, `Priority`, …) are derived from them, so each value has one source.

Where the types live:

- **API resources** (issue, release, user, …) in `models.ts`, as the backend sends them. An object embedded in another one is only partly filled, so it has its own type: `UserRef` (assignee, owner, comment author), `LabelRef` and `ReleaseRef` (label and release of an issue).
- **Request bodies** (`IssueWrite`, `UserWrite`, …) in `api.ts`, next to the functions that send them.
- **Client state and filters** (`State`, `Filter`) in `state.ts`.

Elements that are always on the page are read with `byId(id, HTMLInputElement)` or `bySelector(root, selector, HTMLInputElement)` from `utils.ts` (the type defaults to `HTMLElement`) instead of a cast or a null check: they return the element typed and throw if it is missing or has another type. The types are gone once the code is built, so this check is the one that still runs in the browser: a cast only silences the compiler, and a wrong id or a changed element would go unnoticed until a property is missing. An element that may be missing is read with `document.getElementById` and checked with `?.`, or with `instanceof` where a specific type is needed. Data from the server is not checked against its types at runtime. The backend validates everything it receives. Imports name the `.ts` file (`import { state } from './state.ts'`).

---

## Delivery

`registerStaticRoutes` in `backend/server.go` (called by `StartServer`, like `APIMux` for the API routes) serves the build output on three routes:

| Path | Authentication | `Cache-Control` |
|------|----------------|-----------------|
| `/assets/*` — bundled scripts, styles, images, favicons | None | `public, max-age=31536000, immutable` |
| `/login` — login page | None | `no-cache` + `ETag` |
| Everything else: the app paths of [Routing](#routing) (`/`, `/my-work`, `/projects/…`) get the app's `index.html`, any other path `404` | Valid session, otherwise `302` to `/login` | `no-cache` + `ETag` |

- **App paths**: `serveAppPaths` delivers `index.html` for every path `isAppPath` accepts, after the session check, with the same `ETag` as `/`. A trailing slash, an unknown view or an encoded slash (`%2F`) is no app path. The build references its files with absolute paths (`base: '/'` in `vite.config.ts`), so they load under any app path.

- **Public assets**: the file names under `/assets/` contain content hashes and change with every build, so they cannot be allowlisted individually. The login page needs some of them before a session exists. They contain only the open-source frontend code, never API data or user content.
- **Separate asset route**: `/assets/` has its own file server, rooted at the `assets` directory of the build (`fs.Sub`). No request path, however encoded (e.g. `/assets/%2e%2e/`), can reach a file outside that directory, such as the app's `index.html`. A literal `..` in the path is redirected by Go's `ServeMux` to the cleaned path, which then goes through the login check.
- **Immutable assets**: a changed file gets a new name, so browsers and CDNs can keep assets for a year without revalidation.
- **Revalidated HTML**: `no-cache` makes browsers check the HTML pages on every load, so after an upgrade they get the new page, and with it the new asset names, at once. The `ETag` is a content hash computed at startup (embedded files have no modification time), so an unchanged page costs only a `304 Not Modified`. For `/`, the session is checked before the `304`.
- **Errors are not cached**: `http.FileServer` removes `Cache-Control` and `ETag` from error responses, e.g. a `404` for an unknown asset.

### Directory Listing Protection

The application uses a `neuteredFileSystem` wrapper for static files. This prevents browsers from listing the contents of directories (e.g., `/assets/`) by returning a 404 error if an `index.html` file is not present in the requested path.

---

## Data Loading

To optimize performance and reduce server load, not all issues are loaded at once.

Issues are split into three project-scoped API endpoints:
1.  **`/api/projects/{projectId}/issues/active`**: Fetches issues for the selected project with statuses *Todo, Pending, Working, Done* (excludes *Open* and *Archive*).
2.  **`/api/projects/{projectId}/issues/open`**: Fetches only issues with status *Open* for the selected project.
3.  **`/api/projects/{projectId}/issues/archived`**: Fetches only issues with status *Archive* for the selected project.

The application initializes by fetching **only active issues**. Open and archived issues are loaded lazily, only by the views that show them: the Backlog needs the open issues, the Archive the archived ones, and the Releases view both (release progress counts every issue of the project).

All three views share one cache (`static/js/issue-lists.ts`). Every list it loads is merged into the client-side issue state, so a list is fetched at most once per refresh, whichever view asks for it first:

-   **Refresh**: `refreshApp()` (initial load, view switch to Board/Backlog/Archive, closing the issue modal, project switch) reloads the active issues and drops the cached open/archived lists. The lists the current view needs (during a switch: the view switched to) are fetched **in the same parallel wave** as the active issues, the status config, labels, releases, users and projects. Lists of other views are **not** fetched, so background refreshes do not trigger unnecessary heavy payloads.
-   **Superseded refresh**: a refresh stores issues, status config, labels, releases, users and projects together once everything has arrived, and only if no newer refresh (e.g. after a project switch) has started meanwhile. Until then the previous project's data stays on screen.
-   **Content while loading**: on a view switch (nav link, Back/Forward, a link in a view) or project switch, the nav link turns active and the URL changes at once, and the data loaded is that of the view switched to (`currentView` in `app.ts`). The view on screen (`shownView`) stays until the next one has been drawn hidden with its new data, then `showView` replaces it in one step, so content of the last visit does not show. A failed load replaces it too, so the error shows in the view switched to. Until then `loadView` marks the view on screen busy with `markBusy`: it cannot be used, and it greys out only after `--view-busy-delay`, so a fast load changes nothing visible. A newer switch supersedes the one still loading. The toolbar, the sidebar and the issue dialog stay usable: a filter changed meanwhile applies to the next view, if that view has it. Background refreshes, e.g. after closing the issue dialog, are not marked.
-   **Accepted limitation**: something done in them during a switch can show before the next view has loaded:
    -   A refresh started there, e.g. by closing the issue dialog or by a failed save in the planning panel, can show the view switched to with its content of the last visit until that refresh has drawn.
    -   The project selector of the view on screen stays usable also when the next view has none (My Work, System Settings): a project chosen there is selected and stored.
    -   The user filter of the view on screen switches to the mode of the next view, e.g. from Assignee to Owner on a switch to Releases.

    Why accepted: each needs an action within the load time, usually well under a second, and the screen is right again once the last refresh has drawn. Revisit if loads often take seconds.
-   **Failed refresh**: if any of these requests fails, nothing is stored, and the issue lists loaded before stay usable. A failed project switch returns to the project on screen (`state.loadedProjectId`). Two requests may fail alone: without the status config the board keeps the column names loaded for this project, else it shows the default columns, and without My Work that view keeps its last list, or says that the issues are not loaded. If the selected project was deleted elsewhere, its requests answer 404 and the app selects another project. Until the first refresh has succeeded, and if the project on screen was deleted and the next one cannot be loaded, a dialog asks to try again.
-   **Data of the selected project**: Project Settings show the column names, and the issue dialog uses the cached options, only if `state.statusConfig.project_id` is the selected project. Otherwise Project Settings show no form, so another project's names or the defaults cannot be saved, and the dialog fetches the options.
-   **View Switch to Backlog / Archive**: these views trigger a refresh, which already includes their list.
-   **View Switch to Releases**: does not trigger a refresh. It fetches only the lists that are not cached yet (e.g. only the archived issues when coming from the Backlog) and costs no request at all when both are cached.
-   **Concurrent requests**: a view that asks for a list while it is still being fetched (e.g. switching to Releases while a refresh is in flight) joins that request instead of fetching the list again.
-   **Release delete / trigger**: these change issues server-side (release assignment cleared, Done issues archived), so the Releases view reloads the active, open and archived issues in one parallel wave. During a project switch it leaves that to the refresh of the switch.
-   **Release create**: the Releases view reloads the releases and stores them only if their project is still on screen (`state.loadedProjectId`).

**Rationale for splitting Open issues:** The Board view already excludes *Open* issues client-side (they are only shown in the Backlog). Backlogs tend to accumulate many items over time, making them a prime candidate for deferral.

**Why one parallel wave:** the server answers these requests in a few milliseconds, so on slow or mobile connections the cost is the number of *sequential* round trips, each of which can take hundreds of milliseconds. Browsers open at most 6 connections per host over HTTP/1.1, so with latency the 7th request of a wave (My Work, Backlog, Archive) costs an extra round trip. [HTTP/2 on the reverse proxy](deployment.md#http2) avoids it.

**Why hidden views are redrawn:** `refreshApp()` and the re-render functions in `app.ts` also redraw the Board and its planning panel while another view is visible. This is deliberate: it costs only a few milliseconds (measured with a few hundred issues), and the Board is up to date when the user switches back.

---

## Errors

Each API error is shown once, where it ends, that is where it is no longer thrown. This is the frontend counterpart of [backend-architecture.md](./backend-architecture.md#errors-and-logging).

| Nr | Case | How |
|----|------|-----|
| 1 | The caller can handle the error (`api.ts`, `issue-lists.ts`) | Throw. An expected status (401, 404, 409) may be a return value. |
| 2 | A save ends | `showNotification(errorMessage(err), 'error')`, or in place in the open dialog or form. |
| 3 | A load ends | `showLoadFailure(what, err)`, or `showListLoadFailure` in place of the list. |
| 4 | A reload after a successful save ends | The save is reported as saved: `showNotification(loadFailureMessage('Release created, but the releases', err), 'error')`, or success if the list shows the failure in place. |
| 5 | The error concerns nobody: a superseded load, the session check, the version, logout | Drop it, with a comment saying why. |

There is one toast, so `showLoadFailure` leaves an error on screen in place: it may be a failed save, and several loads failing together give one message. The connection banner does not replace the message, because the next request that succeeds hides it.

---

## Related Topics

The frontend parts of these topics are described with the topic itself:

- [Client Security](./client-security.md): authentication cookies, security headers, Content Security Policy
- [Markdown Security](./markdown-security.md): rendering user content with marked and DOMPurify
- [Input Validation → Frontend](./input-validation.md#frontend): escaping and plain-text previews
- [Concurrency Control → Frontend](./concurrency-control.md#frontend): `ETag` handling and conflict dialog in the issue modal
- [User Management → Session Expiry in the Browser](./user-management.md#session-expiry-in-the-browser): re-login dialog and connection errors
- [Testing → Frontend Unit Testing](./testing.md#frontend-unit-testing): Vitest unit tests

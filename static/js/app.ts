import { fetchLabelsByProject, fetchVersion, fetchCurrentUser, fetchUsers, fetchProjects, fetchStatusConfig, fetchReleases, fetchIssueById } from './api.ts';
import { renderMarkdown } from './markdown.ts';
import { state, setFilterSearch, setCurrentUser, setStatusConfig, setReleases, setLabels, setUsers, setProjects, setLoadedProject, setFilterRelease, setFilterReleaseOwner, setFilterReleaseSearch } from './state.ts';
import { renderBoard, setupBoardView } from './components/board.ts';
import { renderBacklog, setupBacklogView } from './components/backlog.ts';
import { renderPlanningPanel, setupPlanningPanel } from './components/planning.ts';
import { renderArchive, setupArchiveView } from './components/archive.ts';
import { setupSystemSettingsView, renderSystemSettingsView } from './components/system-settings.ts';
import { setupProjectSettingsView, renderProjectSettingsView } from './components/project-settings.ts';
import { setupReleasesView, renderReleasesView, renderReleaseOwnerOptions } from './components/releases.ts';
import { setupModal, openModal, closeFromHistory, hasUnsavedText, isIssueModalOpen } from './components/modal.ts';
import { setupMyWorkView, loadMyIssues, renderMyWork, mergeMyIssue } from './components/my-work.ts';
import { setupSession } from './session.ts';
import { setupTooltips } from './components/tooltip.ts';
import { loadIssues, VIEW_ISSUE_LISTS } from './issue-lists.ts';
import type { Issue, Project, User } from './models.ts';
import { viewForIssueStatus } from './status-config.ts';
import { byId, bySelector, debounce, errorMessage, markBusy, showConfirm, showLoadFailure, showNotification } from './utils.ts';
import { initToolbarFilters, bindSearchClear, updateLabelFilterOptions, updatePriorityFilterOptions, updateUserFilterOptions, updateReleaseFilterOptions, setupUserMenu, initProjectSelector, selectProject, updateProjectSelectorOptions } from './components/toolbar.ts';
import { issueIdOfPath, issuePath, isGlobalView, loginUrl, parseRoute, routePath, type Route, type View } from './routes.ts';
import { bindNavLink, closeAction, entryState, onHistoryChange, pushEntry, refreshNavHrefs, replaceEntry, type EntryState } from './router.ts';
import { canOpenView } from './permissions.ts';

// DOM Elements
const navBoard = byId('nav-board', HTMLAnchorElement);
const navArchive = byId('nav-archive', HTMLAnchorElement);
const navBacklog = byId('nav-backlog', HTMLAnchorElement);
const navSystemSettings = byId('nav-system-settings', HTMLAnchorElement);
const navProjectSettings = byId('nav-project-settings', HTMLAnchorElement);
const navReleases = byId('nav-releases', HTMLAnchorElement);
const navMyWork = byId('nav-my-work', HTMLAnchorElement);
const boardView = bySelector(document, '.board');
const myWorkView = byId('my-work-view');
const archiveView = byId('archive-view');
const backlogView = byId('backlog-view');
const releasesView = byId('releases-view');
const systemSettingsView = byId('system-settings-view');
const projectSettingsView = byId('project-settings-view');
const sidebar = bySelector(boardView, '.sidebar'); // the board's planning panel (My Work has its own)
const filterContainer = byId('filter-container');
const projectSelectorContainer = byId('project-selector-container');
const searchInput = byId('search-input', HTMLInputElement);
const releaseSearchInput = byId('release-search-input', HTMLInputElement);
let syncReleaseSearchClear = () => {}; // set in setupEventListeners


document.addEventListener('DOMContentLoaded', () => {
    void init();
});

async function init() {
    // Check authentication before anything else
    const user = await loadCurrentUser();
    if (!user) {
        globalThis.location.href = loginUrl(location.pathname);
        return;
    }
    setCurrentUser(user);
    // Installed only after the initial auth check: an expired session at page load
    // still redirects to /login, later expiries open the re-login dialog instead.
    setupSession();
    // Hide the settings the user may not open (System Settings with the separator above it)
    if (!canOpenView(user, 'system-settings')) {
        navSystemSettings.classList.add('hidden');
        byId('system-menu-separator').classList.add('hidden');
    }
    if (!canOpenView(user, 'project-settings')) {
        navProjectSettings.classList.add('hidden');
    }

    setupEventListeners();
    setupTooltips();
    initToolbarFilters(rerenderActiveView);
    initProjectSelector(onProjectChange);
    setupBoardView(refreshApp, openModal, rerenderActiveView);
    setupBacklogView(refreshApp, openModal, rerenderActiveView);
    setupArchiveView(refreshApp, openModal, rerenderActiveView);
    setupPlanningPanel(refreshApp, openModal, rerenderActiveView);
    setupMyWorkView(openModal, openRoute);
    setupSystemSettingsView();
    setupProjectSettingsView();
    setupReleasesView();
    setupModal(refreshApp, rerenderAfterIssueChange, { onShow: onIssueShown, onClose: onIssueClosed });
    setupUserMenu(user);

    // Fetch and display version
    void fetchVersion().then(version => {
        byId('app-version').textContent = 'v' + version;
    });

    onHistoryChange(applyHistoryEntry);
    const route = parseRoute(location.pathname);
    // The issue first: its status decides the view behind it, and with it the lists to load.
    const loaded = route?.view === 'issue' ? await loadIssueOfUrl(route) : null;
    showInitialRoute(route, loaded?.issue ?? null);
    await refreshApp();
    // The refresh renders every view except System Settings, which loads its own data.
    if (currentView === 'system-settings') void VIEW_CONFIG['system-settings'].onEnter();
    if (loaded && route && location.pathname === routePath(route)) openModal(loaded.issue, loaded.etag);

    // Pre-warm marked + DOMPurify: the modal renders the description synchronously on
    // click, so move their one-time init cost off that path. Deferred via setTimeout
    // so the initial page paint is not delayed.
    setTimeout(() => renderMarkdown('a'), 0);
}

async function loadCurrentUser(): Promise<User | null> {
    try {
        return await fetchCurrentUser();
    } catch (err) {
        await askToTryAgain(err);
        return loadCurrentUser();
    }
}

// For a load the app cannot start without: a toast would leave an empty page behind.
async function askToTryAgain(err: unknown) {
    await showConfirm('wuFlow could not be loaded', errorMessage(err), 'Try again', null, 'primary');
}

// Single source of truth for which view the data is for (currentView), shared by refreshApp() and
// rerenderActiveView() so they can't drift out of sync.
function getCurrentViews() {
    return {
        backlog: currentView === 'backlog',
        archive: currentView === 'archive',
        projectSettings: currentView === 'project-settings',
        releases: currentView === 'releases',
        myWork: currentView === 'my-work',
    };
}

// A load that may fail without stopping the refresh: value is missing then, and report()
// shows the error, unless the refresh was superseded meanwhile.
async function loadOptional<T>(what: string, load: Promise<T>): Promise<{ value?: T; report?: () => void }> {
    try {
        return { value: await load };
    } catch (err) {
        return { report: () => showLoadFailure(what, err) };
    }
}

// The open/archived issue lists the given view needs on top of the active issues.
function issueListsFor(views: ReturnType<typeof getCurrentViews>) {
    if (views.releases) return VIEW_ISSUE_LISTS.releases;
    if (views.backlog) return VIEW_ISSUE_LISTS.backlog;
    if (views.archive) return VIEW_ISSUE_LISTS.archive;
    return [];
}

// Bumped by every refreshApp(), so the results of a superseded refresh are discarded.
let refreshSeq = 0;

async function refreshApp(): Promise<void> {
    const seq = ++refreshSeq;
    const projectId = state.selectedProjectId;
    const views = getCurrentViews();
    // Everything is requested in one parallel wave and stored together: nothing renders
    // before all of it has arrived.
    const projectsLoad = fetchProjects();
    const myWorkLoad = views.myWork ? loadOptional('My Work', loadMyIssues()) : null;
    const projectDataLoad = Promise.all([
        loadOptional('Column names', projectId ? fetchStatusConfig(projectId) : Promise.resolve(null)),
        projectId ? fetchLabelsByProject(projectId) : Promise.resolve([]),
        projectId ? fetchReleases(projectId) : Promise.resolve([]),
        fetchUsers(),
        projectsLoad,
    ]);
    let projectData;
    try {
        await loadIssues(issueListsFor(views), projectDataLoad);
        projectData = await projectDataLoad;
    } catch (err) {
        if (seq === refreshSeq) await handleFailedRefresh(err, seq, projectsLoad);
        if (seq === refreshSeq) syncLocation();
        await showMyWork(myWorkLoad, seq);
        return;
    }
    if (seq !== refreshSeq) return; // a newer refresh started meanwhile, e.g. a project switch

    const [statusConfig, labels, releases, users, projects] = projectData;
    setLoadedProject(projectId);
    if (projectId === urlProjectId) urlProjectId = null;
    // Names that cannot be loaded again stay, the default columns would hide cards.
    const knownConfig = state.statusConfig?.project_id === projectId ? state.statusConfig : null;
    setStatusConfig(statusConfig.value ?? knownConfig);
    statusConfig.report?.();
    setLabels(labels, projectId);
    updateLabelFilterOptions(labels);
    setReleases(releases);
    updateReleaseFilterOptions(releases);
    setUsers(users);
    setProjects(projects);
    await renderRefreshedViews();
    if (seq === refreshSeq) syncLocation();
    await showMyWork(myWorkLoad, seq);
}

// My Work does not depend on the selected project, so it is shown after a failed refresh too.
async function showMyWork(load: ReturnType<typeof loadOptional> | null, seq: number) {
    const myWork = await load;
    if (!myWork || seq !== refreshSeq) return;
    myWork.report?.();
    renderMyWork();
}

async function renderRefreshedViews() {
    const views = getCurrentViews();
    updateUserFilterOptions(state.users, views.releases ? 'releases' : 'issues');
    if (views.releases) renderReleaseOwnerOptions(state.users);
    updateProjectSelectorOptions(state.projects);

    // Priority filter options are static/local so we might not strictly need to call update here unless we want to ensure sync,
    // but let's do it to be safe if we add dynamic priorities later or reset logic.
    updatePriorityFilterOptions();

    renderBoard(refreshApp, openModal, rerenderActiveView);
    if (views.backlog) {
        await renderBacklog(refreshApp, openModal, rerenderActiveView);
    }
    if (views.archive) {
        await renderArchive(refreshApp, openModal, rerenderActiveView);
    }
    if (views.projectSettings) {
        await renderProjectSettingsView();
    }
    if (views.releases) {
        await renderReleasesView();
    }
    renderPlanningPanel();
}

// Nothing of a failed refresh was stored, so a failed project switch goes back to the project
// whose data is on screen.
async function handleFailedRefresh(err: unknown, seq: number, projectsLoad: Promise<Project[]>) {
    // A deleted project is nothing to go back to: its data must not stay usable.
    if (!state.projects.some(p => p.id === state.loadedProjectId)) setLoadedProject(null);
    // Before anything is awaited: a view drawn meanwhile would load the other project's lists.
    if (state.loadedProjectId !== null && state.selectedProjectId !== state.loadedProjectId) {
        selectProject(state.loadedProjectId);
        updateProjectSelectorOptions(state.projects);
    }
    // If the projects failed too, err already stands for the refresh.
    const projects = await projectsLoad.catch(() => null);
    if (seq !== refreshSeq) return;
    if (projects) {
        setProjects(projects);
        // Selects another project and refreshes again if the selected one was deleted elsewhere.
        updateProjectSelectorOptions(projects);
        if (seq !== refreshSeq) return;
    }
    if (state.loadedProjectId === null) {
        await askToTryAgain(err);
        if (seq === refreshSeq) await refreshApp();
        return;
    }
    showLoadFailure('Project data', err);
    await renderRefreshedViews();
}

// Re-renders the current view from already-loaded state, with zero API calls.
function rerenderActiveView() {
    // The label/user/release filter buttons only rebuild their "selected + clear icon"
    // display as a side effect of these calls, so a filter change must still trigger them —
    // just reusing already-cached data instead of re-fetching it.
    updateLabelFilterOptions(state.labels);
    updateReleaseFilterOptions(state.releases);
    const views = getCurrentViews();
    updateUserFilterOptions(state.users, views.releases ? 'releases' : 'issues');

    renderBoard();
    if (views.backlog) {
        void renderBacklog();
    }
    if (views.archive) {
        void renderArchive();
    }
    if (views.projectSettings) {
        void renderProjectSettingsView();
    }
    if (views.releases) {
        void renderReleasesView();
    }
    if (views.myWork) {
        renderMyWork();
    }
    renderPlanningPanel();
}

// Used by the issue modal: state.currentIssue is a separate object from its state.issues
// entry (fetched independently), so field/task edits made in the modal must be merged back
// before the board/planning panel behind the modal re-render.
function rerenderAfterIssueChange() {
    if (state.currentIssue) {
        const current = state.currentIssue;
        const idx = state.issues.findIndex(i => i.id === current.id);
        if (idx !== -1) state.issues[idx] = { ...state.issues[idx], ...current };
        mergeMyIssue(current);
    }
    renderBoard();
    renderPlanningPanel();
    if (getCurrentViews().myWork) renderMyWork();
}

function setupEventListeners() {
    // Navigation
    // Object.keys() types keys as string, but those of VIEW_CONFIG are exactly View (satisfies Record<View, …>).
    for (const view of Object.keys(VIEW_CONFIG) as View[]) {
        bindNavLink(VIEW_CONFIG[view].nav, () => routeOfView(view), () => navigateTo(view));
    }

    // New Issue Btn
    byId('add-issue-btn').addEventListener('click', () => openModal(null));

    // Issue search
    searchInput.addEventListener('input', debounce(() => {
        setFilterSearch(searchInput.value);
        rerenderActiveView();
    }, 300));

    // Release search
    releaseSearchInput.addEventListener('input', debounce(() => {
        setFilterReleaseSearch(releaseSearchInput.value);
        void renderReleasesView();
    }, 300));

    bindSearchClear(searchInput, byId('search-clear'));
    syncReleaseSearchClear = bindSearchClear(releaseSearchInput, byId('release-search-clear'));

    // Custom Events
    document.addEventListener('nav-to-release', (e) => {
        if (!(e instanceof CustomEvent)) return;
        setFilterRelease(e.detail.releaseId);
        navigateTo('board');
    });
}

// The toolbar's filter fields by name. On the releases view the user filter is the owner filter.
const FILTER_WRAPPERS = {
    label: 'label-filter-wrapper',
    priority: 'priority-filter-wrapper',
    release: 'release-filter-wrapper',
    user: 'user-filter-wrapper',
    search: 'search-filter-wrapper',
    releaseSearch: 'release-search-wrapper',
} as const;
type FilterWrapper = keyof typeof FILTER_WRAPPERS;

const ISSUE_FILTERS = ['label', 'priority', 'release', 'user', 'search'] as const;

// filters: the filter fields the view shows; none hides the filter bar.
const VIEW_CONFIG = {
    'my-work':         { el: myWorkView,           nav: navMyWork,          hideSidebar: true,  hideProjectSelector: true,  filters: ['priority', 'search'],     onEnter: () => refreshApp() },
    'board':           { el: boardView,           nav: navBoard,           hideSidebar: false, hideProjectSelector: false, filters: ISSUE_FILTERS,              onEnter: () => refreshApp() },
    'backlog':         { el: backlogView,          nav: navBacklog,         hideSidebar: true,  hideProjectSelector: false, filters: ISSUE_FILTERS,              onEnter: () => refreshApp() },
    'archive':         { el: archiveView,          nav: navArchive,         hideSidebar: true,  hideProjectSelector: false, filters: ISSUE_FILTERS,              onEnter: () => refreshApp() },
    'releases':        { el: releasesView,         nav: navReleases,        hideSidebar: true,  hideProjectSelector: false, filters: ['user', 'releaseSearch'],  onEnter: () => renderReleasesView() },
    'project-settings':{ el: projectSettingsView,  nav: navProjectSettings, hideSidebar: true,  hideProjectSelector: false, filters: [],                         onEnter: () => renderProjectSettingsView() },
    'system-settings': { el: systemSettingsView,   nav: navSystemSettings,  hideSidebar: true,  hideProjectSelector: true,  filters: [],                         onEnter: () => renderSystemSettingsView() },
} as const satisfies Record<View, object>;

// The view the user switched to: the URL, the active nav link and the data follow it at once.
let currentView: View = 'board';
// The view on screen. It differs from currentView while a switch loads its data (loadView).
let shownView: View = 'board';

function applyFilterVisibility(shown: readonly FilterWrapper[]) {
    filterContainer.classList.toggle('hidden', shown.length === 0);
    const visible = new Set<string>(shown);
    for (const [name, id] of Object.entries(FILTER_WRAPPERS)) {
        byId(id).classList.toggle('hidden', !visible.has(name));
    }
}

// ─── Routing (docs/frontend.md "Routing") ─────────────────────────────────────

type IssueRoute = Extract<Route, { view: 'issue' }>;

// The view and project a route leads to. Its problem says why it is not the one the route asked for.
interface Target { view: View; projectId: number | null; problem?: string }

// The route of a view, for the selected project.
function routeOfView(view: View): Route {
    if (isGlobalView(view)) return { view };
    const projectId = state.selectedProjectId;
    return projectId === null ? { view: 'root' } : { view, projectId };
}

// The URL of the view switched to.
function viewPath() {
    return routePath(routeOfView(currentView));
}

function isIssueUrl() {
    return issueIdOfPath(location.pathname) !== null;
}

// The entry of an issue opened in the app, over the view on screen.
function issueEntry(): EntryState {
    return { issue: true, background: viewPath() };
}

// A view switch by the user (nav, release chip): a new history entry, then the view and its data.
function navigateTo(view: View) {
    pushEntry(routePath(routeOfView(view)));
    selectView(view);
    loadView(VIEW_CONFIG[view].onEnter);
}

// Bumped by every loadView(), so only the newest one shows its view.
let viewLoadSeq = 0;
// Ends the busy state of the previous loadView.
let supersedeViewLoad = () => {};

// Loads the data of currentView, which draws hidden, then shows it, also if loading failed, so the
// error shows in it. Until then shownView is busy: greyed out after a delay, and it cannot be used.
function loadView(load: () => Promise<unknown>) {
    supersedeViewLoad();
    const seq = ++viewLoadSeq;
    const view = currentView;
    const superseded = new Promise<void>(resolve => { supersedeViewLoad = resolve; });
    void markBusy(VIEW_CONFIG[shownView].el, () => Promise.race([load(), superseded]).finally(() => {
        if (seq === viewLoadSeq && view !== shownView) showView(view);
    }));
}

// The view and project a route asks for. A view the user may not open falls back to the Board.
function targetOf(route: Route | null): Target {
    if (route === null) return { view: 'board', projectId: null, problem: 'Page not found' };
    if (route.view === 'root' || route.view === 'issue') return { view: 'board', projectId: null };
    const projectId = 'projectId' in route ? route.projectId : null;
    if (!canOpenView(state.currentUser, route.view)) {
        const name = VIEW_CONFIG[route.view].nav.getAttribute('aria-label');
        return { view: 'board', projectId, problem: `${name} is not available for your role` };
    }
    return { view: route.view, projectId };
}

// The project the URL asked for, until it has loaded: a fallback away from it is reported (onProjectChange).
let urlProjectId: number | null = null;

function selectProjectOfUrl(projectId: number | null) {
    if (projectId === null || projectId === state.selectedProjectId) return false;
    urlProjectId = projectId;
    selectProject(projectId);
    return true;
}

// Shows the view of the URL the app was loaded with. The refresh that follows loads its data
// and corrects the URL if needed (syncLocation). The project of the URL overrides the stored one.
// issue: the issue of an issue URL, null if there is none or it could not be loaded.
function showInitialRoute(route: Route | null, issue: Issue | null) {
    const target = issue ? issueBackground(issue, entryState()) : targetOf(route);
    if (route?.view === 'issue' && !issue) replaceEntry(routePath({ view: 'root' }), null);
    selectProjectOfUrl(target.projectId);
    selectView(target.view);
    showView(target.view);
    if (target.problem) showNotification(target.problem, 'error');
}

// The view behind an issue loaded with its URL: the view it was opened from, which its entry
// keeps across a reload, else the view that lists issues of its status.
function issueBackground(issue: Issue, entry: EntryState | null): Target {
    const from = entry?.background ? parseRoute(entry.background) : null;
    if (from && from.view !== 'issue') return targetOf(from);
    return { view: viewForIssueStatus(issue.status), projectId: issue.project_id };
}

// The issue of an issue URL with its ETag, or null after saying why it cannot be shown (deleted,
// another project, no access: the API answers 404 to all of them).
async function loadIssueOfUrl(route: IssueRoute): Promise<{ issue: Issue; etag: string | null } | null> {
    try {
        const { issue, etag } = await fetchIssueById(route.issueId);
        if (!issue) showNotification('Issue not found', 'error');
        return issue ? { issue, etag } : null;
    } catch (err) {
        showLoadFailure('The issue', err);
        return null;
    }
}

// Forward onto an issue's entry: opens the issue over the view on screen.
async function openIssueOfHistory(route: IssueRoute) {
    const loaded = await loadIssueOfUrl(route);
    if (location.pathname !== routePath(route) || isIssueModalOpen()) return; // the user moved on meanwhile
    if (loaded) openModal(loaded.issue, loaded.etag);
    else replaceEntry(viewPath(), null);
}

// The issue dialog shows an issue: its URL gets an entry of its own, so Back closes the dialog.
// An entry that has an issue's URL already (loaded with it, Forward) is corrected instead.
function onIssueShown(issue: Issue) {
    if (isIssueUrl()) {
        replaceEntry(issuePath(issue.id));
    } else {
        pushEntry(issuePath(issue.id), issueEntry());
    }
}

// The dialog is being closed by Back or Forward, which handle the history themselves.
let closingByHistory = false;

function onIssueClosed() {
    if (closingByHistory || !isIssueUrl()) return;
    const action = closeAction(entryState(), viewPath());
    if (action === 'back') history.back();
    else replaceEntry(action.replace, null);
}

// The entry of the open dialog: the issue's URL, or the view's for a new issue (no URL).
function dialogEntry(): { path: string; entry: EntryState | null } {
    const issue = state.currentIssue;
    if (issue) return { path: issuePath(issue.id), entry: issueEntry() };
    return { path: viewPath(), entry: null };
}

// Back or Forward while the issue dialog is open. The browser shows the other entry already:
// the dialog closes, after asking if text would be lost. If it stays open, its entry is restored.
async function leaveIssueDialog(route: Route | null) {
    const own = dialogEntry();
    // A question of the dialog (e.g. the password to delete the issue) is answered first.
    if (URLLESS_DIALOGS.some(([dialog]) => !byId(dialog).classList.contains('hidden'))) {
        pushEntry(own.path, own.entry);
        return;
    }
    const asks = hasUnsavedText();
    if (asks) pushEntry(own.path, own.entry); // the URL matches the dialog while it asks
    closingByHistory = true;
    let closed: boolean;
    try {
        closed = await closeFromHistory();
    } finally {
        closingByHistory = false;
    }
    if (!closed) {
        pushEntry(own.path, own.entry); // a second Back answered the question, or Done is closing
    } else if (asks) {
        history.back(); // to the entry the user asked for: its popstate shows it
    } else {
        applyHistoryEntry(route);
    }
}

// Dialogs without a URL of their own, by their Cancel button: Back and Forward close them like Cancel.
const URLLESS_DIALOGS = [
    ['confirm-modal', 'confirm-cancel-btn'],
    ['admin-confirm-modal', 'admin-confirm-cancel-btn'],
    ['release-modal-overlay', 'release-modal-cancel'],
    ['project-modal-overlay', 'project-modal-cancel'],
    ['user-modal-overlay', 'user-modal-cancel'],
    ['password-modal', 'password-cancel-btn'],
] as const;

function cancelUrllessDialogs() {
    for (const [dialog, cancel] of URLLESS_DIALOGS) {
        if (!byId(dialog).classList.contains('hidden')) byId(cancel).click();
    }
}

// Back and Forward: shows the entry's view without adding an entry.
function applyHistoryEntry(route: Route | null) {
    if (closingByHistory) {
        cancelUrllessDialogs(); // Back while "Discard changes?" is open answers it with Keep editing
        return;
    }
    if (isIssueModalOpen()) {
        void leaveIssueDialog(route);
        return;
    }
    cancelUrllessDialogs();
    if (route?.view === 'issue') {
        void openIssueOfHistory(route);
        return;
    }
    showRoute(route);
}

// A link in a view to another view or project (My Work's project names): a new entry, then the
// same as Back or Forward to it.
function openRoute(route: Route) {
    pushEntry(routePath(route));
    showRoute(route);
}

// Shows the view and project of a route (not an issue), with the message if it falls back.
function showRoute(route: Route | null) {
    const target = targetOf(route);
    const projectChanged = selectProjectOfUrl(target.projectId);
    if (target.problem) showNotification(target.problem, 'error');
    // E.g. Back from the issue dialog: its view is on screen and was refreshed when it closed.
    // A view still loading keeps loading.
    if (target.view === currentView && !projectChanged) return;
    selectView(target.view);
    loadView(projectChanged ? refreshApp : VIEW_CONFIG[target.view].onEnter);
}

function onProjectChange(reason: 'chosen' | 'fallback', previousId: number | null) {
    if (reason === 'chosen') {
        urlProjectId = null;
        if (!canOpenView(state.currentUser, currentView)) selectView('board');
        pushEntry(viewPath());
        refreshNavHrefs();
    } else if (previousId !== null && previousId === urlProjectId) {
        urlProjectId = null;
        showNotification('Project not found', 'error');
    }
    loadView(refreshApp);
}

// Puts the URL of the view switched to into the address bar without adding an entry, e.g. after the
// app chose another project than the URL named, and updates the hrefs of the nav links.
function syncLocation() {
    refreshNavHrefs();
    if (isIssueUrl()) return; // the dialog's URL: corrected when it closes (onIssueClosed)
    replaceEntry(viewPath());
}

// Makes the view currentView, with its nav link active.
function selectView(view: View) {
    currentView = view;
    for (const c of Object.values(VIEW_CONFIG)) c.nav.classList.toggle('active', c === VIEW_CONFIG[view]);
}

// Puts the view on screen with its toolbar, without loading anything (see VIEW_CONFIG onEnter).
function showView(view: View) {
    const cfg = VIEW_CONFIG[view];
    shownView = view;

    for (const c of Object.values(VIEW_CONFIG)) c.el.classList.toggle('hidden', c !== cfg);
    sidebar.classList.toggle('hidden', cfg.hideSidebar);
    projectSelectorContainer.classList.toggle('hidden', cfg.hideProjectSelector);
    applyFilterVisibility(cfg.filters);

    const isReleases = view === 'releases';
    updateUserFilterOptions(state.users, isReleases ? 'releases' : 'issues');
    if (isReleases) renderReleaseOwnerOptions(state.users);

    // Reset release filters when leaving releases view
    if (!isReleases) {
        setFilterReleaseOwner(null);
        setFilterReleaseSearch('');
        releaseSearchInput.value = '';
        syncReleaseSearchClear();
    }
}

// URL scheme of the app (docs/frontend.md "Routing"): pure functions between a path and a route.
// No imports: login.ts uses it too, and its bundle stays this small.
// APP_PATH and GLOBAL_VIEWS mirror appPathPattern and appGlobalPaths in backend/server.go:
// change both together.

// Views with a URL inside a project; 'project-settings' has the URL segment 'settings'.
export type ProjectView = 'board' | 'backlog' | 'archive' | 'releases' | 'project-settings';
// Views without a project: their URL is their name.
export type GlobalView = 'my-work' | 'system-settings';
// Every view of the app.
export type View = GlobalView | ProjectView;

export type Route =
  | { view: 'root' }
  | { view: GlobalView }
  | { view: ProjectView; projectId: number }
  | { view: 'issue'; projectId: number; issueId: number };

const SEGMENTS = {
  board: 'board',
  backlog: 'backlog',
  archive: 'archive',
  releases: 'releases',
  'project-settings': 'settings',
} as const satisfies Record<ProjectView, string>;

// IDs have at most 15 digits, so every one of them is a safe integer.
// \d is ASCII only here (no u flag), as in Go. The view segment must also be one of SEGMENTS.
const APP_PATH = /^\/(?:projects\/([1-9]\d{0,14})\/(?:issues\/([1-9]\d{0,14})|([a-z]+)))?$/;

const GLOBAL_VIEWS: readonly GlobalView[] = ['my-work', 'system-settings'];

const PROJECT_VIEWS: readonly ProjectView[] = ['board', 'backlog', 'archive', 'releases', 'project-settings'];

function viewOfSegment(segment: string): ProjectView | null {
  return PROJECT_VIEWS.find(view => SEGMENTS[view] === segment) ?? null;
}

// The route of an app path, or null for anything else (query, fragment, encoded or unknown parts).
export function parseRoute(pathname: string): Route | null {
  const globalView = GLOBAL_VIEWS.find(view => pathname === `/${view}`);
  if (globalView) return { view: globalView };
  const match = APP_PATH.exec(pathname);
  if (!match) return null;
  const [, projectId, issueId, segment] = match;
  if (projectId === undefined) return { view: 'root' };
  if (issueId !== undefined) return { view: 'issue', projectId: Number(projectId), issueId: Number(issueId) };
  const view = viewOfSegment(segment);
  return view ? { view, projectId: Number(projectId) } : null;
}

export function routePath(route: Route): string {
  switch (route.view) {
    case 'root': return '/';
    case 'my-work':
    case 'system-settings': return `/${route.view}`;
    case 'issue': return `/projects/${route.projectId}/issues/${route.issueId}`;
    default: return `/projects/${route.projectId}/${SEGMENTS[route.view]}`;
  }
}

export function isAppPath(pathname: string): boolean {
  return parseRoute(pathname) !== null;
}

// The login page, asked to return to pathname afterwards if it is an app path other than "/".
export function loginUrl(pathname: string): string {
  return pathname !== '/' && isAppPath(pathname) ? `/login?next=${encodeURIComponent(pathname)}` : '/login';
}

// Where the login page goes after a successful login: the "next" parameter of its query if it
// is an app path, else "/". Only an app path can pass, so "next" can never lead to another site.
export function nextTarget(search: string): string {
  const next = new URLSearchParams(search).get('next');
  return next !== null && isAppPath(next) ? next : '/';
}

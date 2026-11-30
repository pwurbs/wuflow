// Browser history for the routes of routes.ts (docs/frontend.md "Routing"): entries, nav links and
// Back/Forward. Which view a route shows is decided by app.ts.
import { parseRoute, routePath, type Route } from './routes.ts';

// history.state of the entries the app adds; null on entries the browser created (a loaded URL).
export interface EntryState {
  issue?: true;        // an issue opened in the app: the entry before it is the view it was opened from
  background?: string; // path of that view, shown again behind the issue after a reload
}

export function entryState(): EntryState | null {
  const value: unknown = history.state;
  return typeof value === 'object' && value !== null ? value : null;
}

// Adds an entry, unless it would repeat the current one.
export function pushEntry(path: string, entry: EntryState | null = null) {
  if (path === location.pathname && JSON.stringify(entry) === JSON.stringify(entryState())) return;
  history.pushState(entry, '', path);
}

// Corrects the URL of the current entry without adding one.
export function replaceEntry(path: string, entry: EntryState | null = entryState()) {
  if (path !== location.pathname) history.replaceState(entry, '', path);
}

// How closing the issue dialog leaves the issue's URL: back to the entry it was opened from, or,
// if the app was loaded with that URL (no entry of the app before it), by replacing it with the
// URL of the view behind. Back would otherwise leave the app.
export function closeAction(entry: EntryState | null, viewPath: string): 'back' | { replace: string } {
  return entry?.issue ? 'back' : { replace: viewPath };
}

// Back and Forward: handler gets the route of the URL (null if it is none) and the entry's state.
export function onHistoryChange(handler: (route: Route | null, entry: EntryState | null) => void) {
  globalThis.addEventListener('popstate', () => handler(parseRoute(location.pathname), entryState()));
}

type ClickModifiers = Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'>;

// A click the page handles itself. Clicks with a modifier key (new tab, new window, download) and
// other buttons are left to the browser.
export function isPlainLeftClick(e: ClickModifiers): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented;
}

const navLinks: { link: HTMLAnchorElement; route: () => Route }[] = [];

// Makes link a navigation link: its href always names where it leads (new tab, copy link), and a
// plain left click calls onNavigate instead of loading the page.
export function bindNavLink(link: HTMLAnchorElement, route: () => Route, onNavigate: () => void) {
  navLinks.push({ link, route });
  link.setAttribute('href', routePath(route()));
  handlePlainClicks(link, onNavigate);
}

// A plain left click on link calls onNavigate instead of loading the page. For links whose target
// does not change with the project, so bindNavLink need not keep track of them.
export function handlePlainClicks(link: HTMLAnchorElement, onNavigate: () => void) {
  link.addEventListener('click', (e) => {
    if (!isPlainLeftClick(e)) return;
    e.preventDefault();
    onNavigate();
  });
}

// Updates the hrefs of the nav links, e.g. after a project switch.
export function refreshNavHrefs() {
  for (const { link, route } of navLinks) link.setAttribute('href', routePath(route()));
}

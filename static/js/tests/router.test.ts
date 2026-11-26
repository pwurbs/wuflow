import { describe, it, expect, beforeEach, vi } from 'vitest';
import { bindNavLink, closeAction, entryState, isPlainLeftClick, onHistoryChange, pushEntry, refreshNavHrefs, replaceEntry } from '../router.ts';
import type { Route } from '../routes.ts';

const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };

describe('isPlainLeftClick', () => {
  it('is true for a left click without modifier keys', () => {
    expect(isPlainLeftClick(click)).toBe(true);
  });

  it.each([
    ['Ctrl (new tab)', { ctrlKey: true }],
    ['Cmd (new tab)', { metaKey: true }],
    ['Shift (new window)', { shiftKey: true }],
    ['Alt (download)', { altKey: true }],
    ['middle button', { button: 1 }],
    ['right button', { button: 2 }],
    ['handled elsewhere', { defaultPrevented: true }],
  ])('leaves a click with %s to the browser', (_, change) => {
    expect(isPlainLeftClick({ ...click, ...change })).toBe(false);
  });
});

describe('history entries', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/projects/1/board');
  });

  it('pushes an entry for another path', () => {
    const length = history.length;
    pushEntry('/projects/1/backlog');
    expect(location.pathname).toBe('/projects/1/backlog');
    expect(history).toHaveLength(length + 1);
  });

  it('does not repeat the current entry', () => {
    const length = history.length;
    pushEntry('/projects/1/board');
    expect(history).toHaveLength(length);
  });

  it('pushes an entry with the same path but another state, and not the same one twice', () => {
    const issueEntry = { issue: true, background: '/projects/1/board' } as const;
    history.replaceState(null, '', '/projects/1/issues/3');
    const length = history.length;
    pushEntry('/projects/1/issues/3', issueEntry);
    expect(history).toHaveLength(length + 1);
    expect(entryState()).toEqual(issueEntry);
    pushEntry('/projects/1/issues/3', issueEntry);
    expect(history).toHaveLength(length + 1);
  });

  it('replaces the path of the current entry and keeps its state', () => {
    history.replaceState({ issue: true }, '', '/projects/1/issues/3');
    const length = history.length;
    replaceEntry('/projects/2/issues/3');
    expect(location.pathname).toBe('/projects/2/issues/3');
    expect(entryState()).toEqual({ issue: true });
    expect(history).toHaveLength(length);
  });

  it('replaces the state too when asked', () => {
    history.replaceState({ issue: true }, '', '/projects/1/issues/3');
    replaceEntry('/projects/1/board', null);
    expect(entryState()).toBeNull();
  });

  it('reads entries the browser created as having no state', () => {
    expect(entryState()).toBeNull();
  });

  it('passes the route and the state of the entry to the history handler', () => {
    const handler = vi.fn();
    onHistoryChange(handler);
    history.replaceState({ issue: true }, '', '/projects/4/issues/8');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(handler).toHaveBeenCalledWith({ view: 'issue', projectId: 4, issueId: 8 }, { issue: true });
  });
});

describe('closeAction', () => {
  it('goes back to the view when the app added the issue entry', () => {
    expect(closeAction({ issue: true, background: '/my-work' }, '/my-work')).toBe('back');
  });

  it('replaces the issue URL with the view URL when the app was loaded with it', () => {
    expect(closeAction(null, '/projects/2/backlog')).toEqual({ replace: '/projects/2/backlog' });
    expect(closeAction({}, '/projects/2/board')).toEqual({ replace: '/projects/2/board' });
  });
});

describe('nav links', () => {
  let projectId: number;
  let link: HTMLAnchorElement;
  let onNavigate: () => void;

  beforeEach(() => {
    projectId = 1;
    link = document.createElement('a');
    document.body.replaceChildren(link);
    onNavigate = vi.fn();
    const route = (): Route => ({ view: 'backlog', projectId });
    bindNavLink(link, route, onNavigate);
  });

  it('names the target in the href', () => {
    expect(link.getAttribute('href')).toBe('/projects/1/backlog');
  });

  it('updates the href after a project switch', () => {
    projectId = 5;
    refreshNavHrefs();
    expect(link.getAttribute('href')).toBe('/projects/5/backlog');
  });

  it('handles a plain left click in the page', () => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
    ['Shift', { shiftKey: true }],
  ])('leaves a %s click to the browser', (_, modifiers) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...modifiers });
    link.dispatchEvent(event);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

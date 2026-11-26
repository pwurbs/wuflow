import { describe, it, expect } from 'vitest';
import { parseRoute, routePath, isAppPath, loginUrl, nextTarget, type Route } from '../routes.ts';

// Same cases as TestIsAppPath in backend/server_test.go: both sides must agree.
const APP_PATHS = [
  '/', '/my-work', '/system-settings',
  '/projects/1/board', '/projects/1/backlog', '/projects/1/archive', '/projects/1/releases', '/projects/1/settings',
  '/projects/7/issues/42', '/projects/123456789012345/issues/123456789012345',
];
const OTHER_PATHS = [
  '', '/my-work/', '/system-settings/', '/system-settings/users', '/projects', '/my-work?x=1', '/projects/1/board/', '/projects/1', '/projects/1/', '/projects/1/issues', '/projects/1/issues/',
  '/projects/0/board', '/projects/01/board', '/projects/x/board', '/projects/-1/board', '/projects/1/issues/0',
  '/projects/1234567890123456/board', '/projects/1/Board', '/projects/1/unknown', '/projects/1/project-settings',
  '/projects/1%2Fboard', '/projects/%31/board', '/projects/١/board',
  '/index.html', '/login', '/api/projects', '/assets/app-AbC1.js', '/projects/1/assets/app-AbC1.js',
  '//evil.com', '/\\evil.com', 'https://evil.com', '/projects/1/board?x=1', '/projects/1/board#x',
];

describe('parseRoute', () => {
  it.each<[string, Route]>([
    ['/', { view: 'root' }],
    ['/my-work', { view: 'my-work' }],
    ['/system-settings', { view: 'system-settings' }],
    ['/projects/3/board', { view: 'board', projectId: 3 }],
    ['/projects/3/backlog', { view: 'backlog', projectId: 3 }],
    ['/projects/3/archive', { view: 'archive', projectId: 3 }],
    ['/projects/3/releases', { view: 'releases', projectId: 3 }],
    ['/projects/3/settings', { view: 'project-settings', projectId: 3 }],
    ['/projects/3/issues/17', { view: 'issue', projectId: 3, issueId: 17 }],
  ])('reads %s', (path, route) => {
    expect(parseRoute(path)).toEqual(route);
  });

  it.each(APP_PATHS)('accepts the app path %s and builds it again', (path) => {
    const route = parseRoute(path);
    expect(route).not.toBeNull();
    if (route) expect(routePath(route)).toBe(path);
  });

  it.each(OTHER_PATHS)('rejects %s', (path) => {
    expect(parseRoute(path)).toBeNull();
    expect(isAppPath(path)).toBe(false);
  });

  it('reads the largest ID exactly', () => {
    expect(parseRoute('/projects/999999999999999/issues/1')).toEqual({ view: 'issue', projectId: 999999999999999, issueId: 1 });
  });
});

describe('loginUrl', () => {
  it('asks the login page to return to an app path', () => {
    expect(loginUrl('/projects/2/issues/5')).toBe('/login?next=%2Fprojects%2F2%2Fissues%2F5');
    expect(loginUrl('/my-work')).toBe('/login?next=%2Fmy-work');
  });

  it.each(['/', '/unknown', '/api/projects', '//evil.com'])('adds no next for %s', (path) => {
    expect(loginUrl(path)).toBe('/login');
  });
});

describe('nextTarget', () => {
  it('returns an app path', () => {
    expect(nextTarget('?next=%2Fprojects%2F2%2Fissues%2F5')).toBe('/projects/2/issues/5');
    expect(nextTarget('?next=/my-work')).toBe('/my-work');
  });

  it.each([
    '', '?', '?next=', '?other=/my-work',
    '?next=//evil.com', '?next=%2F%2Fevil.com', '?next=/%2Fevil.com', '?next=/\\evil.com', '?next=%2F%5Cevil.com',
    '?next=https://evil.com', '?next=https%3A%2F%2Fevil.com%2Fprojects%2F1%2Fboard', '?next=javascript:alert(1)',
    '?next=evil.com', '?next=/projects/1/board?x=1', '?next=/projects/1/board%23x', '?next=/projects/1/board%0a',
    '?next=/login', '?next=/api/auth/logout', '?next=/projects/1/unknown',
  ])('falls back to / for %s', (search) => {
    expect(nextTarget(search)).toBe('/');
  });

  it('uses only the first next parameter', () => {
    expect(nextTarget('?next=//evil.com&next=/my-work')).toBe('/');
    expect(nextTarget('?next=/my-work&next=//evil.com')).toBe('/my-work');
  });
});

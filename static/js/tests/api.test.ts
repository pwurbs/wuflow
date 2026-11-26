import { describe, it, expect, vi, beforeEach, afterEach, assert } from 'vitest';
import {
  fetchActiveIssuesByProject,
  fetchArchivedIssuesByProject,
  fetchOpenIssuesByProject,
  fetchIssueById,
  createIssue,
  updateIssue,
  archiveIssue,
  unarchiveIssue,
  deleteIssue,
  moveIssue,
  fetchVersion,
  fetchCurrentUser,
  logout,
  fetchProjects,
  createProject,
  updateProject,
  deleteProject,
  fetchUsers,
  createUser,
  updateUser,
  deleteUser,
  fetchStatusConfig,
  updateStatusConfig,
  deleteLabel,
  fetchReleases,
  fetchMyIssues,
  createRelease,
  updateRelease,
  deleteRelease,
  reopenRelease,
  triggerRelease,
  fetchHistory,
  fetchComments,
  createComment,
  updateComment,
  deleteComment,
  NetworkError,
  updateTask,
  updateIssuePositions,
  updateTaskPositions,
  setSessionExpiredHandler,
  setConnectionListener,
  hasValidSession,
  reauthenticate,
} from '../api.ts';
import type { ReleaseWrite, UserWrite } from '../api.ts';
import { makeIssue, makeStatusConfig, makeTask, makeUser } from './fixtures.ts';

function makeResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  const bodyInit = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(bodyInit, {
    status,
    headers: new Headers({ 'Content-Type': 'application/json', ...headers }),
  });
}

describe('api', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('location', { href: '' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setSessionExpiredHandler(null);
    setConnectionListener(null);
  });

  // --- authFetch core behaviour ---

  describe('authFetch - 429', () => {
    it('returns rate-limit error message without retrying', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(429, 'ignored'));
      await expect(createIssue(1, makeIssue({ title: 'x' }))).rejects.toThrow('Too many requests');
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('authFetch - 401 handling', () => {
    it('refreshes token and retries original request on 401', async () => {
      const data = [{ id: 1, title: 'Issue' }];
      vi.mocked(fetch)
        .mockResolvedValueOnce(makeResponse(401, ''))
        .mockResolvedValueOnce(makeResponse(200, {}))
        .mockResolvedValueOnce(makeResponse(200, data));

      const result = await fetchActiveIssuesByProject(1);

      expect(fetch).toHaveBeenCalledTimes(3);
      expect(vi.mocked(fetch).mock.calls[1][0]).toContain('/auth/refresh');
      expect(result).toEqual(data);
    });

    it('redirects to /login when token refresh fails', async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(makeResponse(401, ''))
        .mockResolvedValueOnce(makeResponse(401, ''));

      await expect(fetchActiveIssuesByProject(1)).rejects.toThrow();

      expect(location.href).toBe('/login');
    });

    it('asks the login page to return to the app path on screen', async () => {
      vi.stubGlobal('location', { href: '', pathname: '/projects/2/issues/9' });
      vi.mocked(fetch)
        .mockResolvedValueOnce(makeResponse(401, ''))
        .mockResolvedValueOnce(makeResponse(401, ''));

      await expect(fetchActiveIssuesByProject(1)).rejects.toThrow();

      expect(location.href).toBe('/login?next=%2Fprojects%2F2%2Fissues%2F9');
    });

    it('issues only one refresh request for concurrent 401s (mutex)', async () => {
      const { promise: deferredRefresh, resolve: resolveRefresh } = Promise.withResolvers<void>();

      vi.mocked(fetch).mockImplementation((url) => {
        if (String(url).includes('/issues/active')) return Promise.resolve(makeResponse(401, ''));
        if (String(url).includes('/refresh')) return deferredRefresh.then(() => makeResponse(200, {}));
        return Promise.resolve(makeResponse(200, []));
      });

      const p1 = fetchActiveIssuesByProject(1);
      const p2 = fetchActiveIssuesByProject(2);

      await Promise.resolve(); // let both requests hit 401 and queue refresh
      await Promise.resolve();
      resolveRefresh();

      await Promise.allSettled([p1, p2]); // the replayed requests get a 401 again

      const refreshCalls = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/refresh'));
      expect(refreshCalls).toHaveLength(1);
    });
  });

  describe('authFetch - session expired handler', () => {
    it('waits for re-login and replays the request instead of redirecting', async () => {
      const handler = vi.fn().mockResolvedValue(undefined);
      setSessionExpiredHandler(handler);
      vi.mocked(fetch)
        .mockResolvedValueOnce(makeResponse(401, ''))           // original PUT
        .mockResolvedValueOnce(makeResponse(401, ''))           // refresh fails
        .mockResolvedValueOnce(makeResponse(200, { id: 3 }));   // replayed PUT

      const result = await updateTask(1, 2, makeTask({ id: 3, title: 'x' }));

      expect(handler).toHaveBeenCalledTimes(1);
      expect(location.href).toBe('');
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(vi.mocked(fetch).mock.calls[2][0]).toBe('/api/projects/1/issues/2/tasks/3');
      expect(vi.mocked(fetch).mock.calls[2][1]?.method).toBe('PUT');
      expect(result).toEqual({ id: 3 });
    });

    it('opens the re-login handler only once for concurrent 401s', async () => {
      const { promise: pendingLogin, resolve: resolveLogin } = Promise.withResolvers<void>();
      const handler = vi.fn(() => pendingLogin);
      setSessionExpiredHandler(handler);
      let reloggedIn = false;
      vi.mocked(fetch).mockImplementation((url) => {
        if (String(url).includes('/refresh')) return Promise.resolve(makeResponse(401, ''));
        return Promise.resolve(reloggedIn ? makeResponse(200, { ok: url }) : makeResponse(401, ''));
      });

      const p1 = updateTask(1, 2, makeTask({ id: 3 }));
      const p2 = updateTask(1, 2, makeTask({ id: 4 }));
      await vi.waitFor(() => expect(handler).toHaveBeenCalled());
      reloggedIn = true;
      resolveLogin();

      await expect(Promise.all([p1, p2])).resolves.toHaveLength(2);
      expect(handler).toHaveBeenCalledTimes(1);
    });
  });

  describe('authFetch - network errors', () => {
    it('throws NetworkError without redirect when the refresh request fails', async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(makeResponse(401, ''))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'));

      await expect(updateTask(1, 2, makeTask({ id: 3 }))).rejects.toBeInstanceOf(NetworkError);
      expect(location.href).toBe('');
    });

    it('retries a GET once on network error', async () => {
      vi.mocked(fetch)
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(makeResponse(200, [{ id: 1 }]));

      expect(await fetchHistory(1, 2)).toEqual([{ id: 1 }]);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('never retries a non-GET request and keeps the error for the caller', async () => {
      vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(createComment(1, 2, 'hello')).rejects.toThrow('Connection to the server failed');
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('says that the change was not saved only for non-GET requests', async () => {
      vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
      await expect(createComment(1, 2, 'hello')).rejects.toThrow(/^Connection to the server failed\. The change was not saved\.$/);
      await expect(fetchHistory(1, 2)).rejects.toThrow(/^Connection to the server failed\.$/);
    });

    it('says so too when the session renewal for a non-GET request fails', async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(makeResponse(401, ''))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(createComment(1, 2, 'hello')).rejects.toThrow('The change was not saved.');
    });

    it('treats gateway errors as NetworkError', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(502, '<html>Bad Gateway</html>'));

      await expect(updateTask(1, 2, makeTask({ id: 3 }))).rejects.toBeInstanceOf(NetworkError);
    });

    it('aborts a request after the timeout with NetworkError', async () => {
      vi.useFakeTimers();
      try {
        vi.mocked(fetch).mockImplementation((_url, opts) => new Promise((_res, rej) => {
          assert(opts?.signal);
          opts.signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')));
        }));
        const p = updateTask(1, 2, makeTask({ id: 3 }));
        const assertion = expect(p).rejects.toBeInstanceOf(NetworkError);
        await vi.advanceTimersByTimeAsync(20000);
        await assertion;
      } finally {
        vi.useRealTimers();
      }
    });

    it('sends the refresh request without a timeout signal', async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(makeResponse(401, ''))
        .mockResolvedValueOnce(makeResponse(200, {}))
        .mockResolvedValueOnce(makeResponse(200, []));

      await fetchHistory(1, 2);

      expect(vi.mocked(fetch).mock.calls[1][0]).toContain('/auth/refresh');
      expect(vi.mocked(fetch).mock.calls[1][1]?.signal).toBeUndefined();
    });

    it('reports connection state to the listener', async () => {
      const listener = vi.fn();
      setConnectionListener(listener);
      vi.mocked(fetch)
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(makeResponse(200, []));

      await fetchHistory(1, 2);

      expect(listener.mock.calls).toEqual([[false], [true]]);
    });
  });

  describe('hasValidSession', () => {
    it('checks /auth/me without refreshing', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(401, ''));
      expect(await hasValidSession()).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('returns true for a valid session', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, { id: 1 }));
      expect(await hasValidSession()).toBe(true);
    });
  });

  describe('reauthenticate', () => {
    it('returns null on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, {}));
      expect(await reauthenticate('a@b.c', 'pw')).toBeNull();
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ email: 'a@b.c', password: 'pw' });
    });

    it('returns the server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(401, 'Invalid credentials'));
      expect(await reauthenticate('a@b.c', 'bad')).toBe('Invalid credentials');
    });

    it('returns a rate-limit message on 429', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(429, ''));
      expect(await reauthenticate('a@b.c', 'pw')).toContain('Too many login attempts');
    });

    it('returns the network error message when the server is unreachable', async () => {
      vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await reauthenticate('a@b.c', 'pw')).toBe('Connection to the server failed.');
    });
  });

  // --- Issue fetchers ---

  describe('fetchActiveIssuesByProject', () => {
    it('returns issues on success', async () => {
      const issues = [{ id: 1 }, { id: 2 }];
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, issues));
      expect(await fetchActiveIssuesByProject(42)).toEqual(issues);
      expect(fetch).toHaveBeenCalledWith('/api/projects/42/issues/active', { signal: expect.any(AbortSignal) });
    });

  });

  describe.each([
    ['fetchActiveIssuesByProject', () => fetchActiveIssuesByProject(1)],
    ['fetchOpenIssuesByProject', () => fetchOpenIssuesByProject(1)],
    ['fetchArchivedIssuesByProject', () => fetchArchivedIssuesByProject(1)],
    ['fetchProjects', () => fetchProjects()],
  ])('%s: a failure never looks like an empty list', (_name, fetchList) => {
    it('throws on network error', async () => {
      vi.mocked(fetch).mockRejectedValue(new Error('network'));
      await expect(fetchList()).rejects.toBeInstanceOf(NetworkError);
    });

    it('throws with the server message on a non-ok response', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Internal server error'));
      await expect(fetchList()).rejects.toThrow('Internal server error');
    });

    it('throws on a non-ok response even if its body is JSON', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, []));
      await expect(fetchList()).rejects.toThrow();
    });

    it('returns an empty list for null, as the backend sends it', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, null));
      expect(await fetchList()).toEqual([]);
    });
  });

  describe('fetchArchivedIssuesByProject', () => {
    it('returns archived issues on success', async () => {
      const issues = [{ id: 3 }];
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, issues));
      expect(await fetchArchivedIssuesByProject(5)).toEqual(issues);
    });
  });

  describe('fetchOpenIssuesByProject', () => {
    it('returns open issues on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, [{ id: 7 }]));
      expect(await fetchOpenIssuesByProject(3)).toEqual([{ id: 7 }]);
    });
  });

  describe('fetchIssueById', () => {
    it('returns issue and etag on success', async () => {
      const issue = { id: 10, title: 'Bug' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, issue, { ETag: '"abc123"' }));
      const result = await fetchIssueById(1, 10);
      expect(result.issue).toEqual(issue);
      expect(result.etag).toBe('"abc123"');
    });

    it('returns null issue on 404', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(404, ''));
      expect(await fetchIssueById(1, 99)).toEqual({ issue: null, etag: null });
    });

    it('throws on any other non-ok response', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Internal server error'));
      await expect(fetchIssueById(1, 1)).rejects.toThrow('Internal server error');
    });

    it('throws on network error', async () => {
      vi.mocked(fetch).mockRejectedValue(new Error('fail'));
      await expect(fetchIssueById(1, 1)).rejects.toBeInstanceOf(NetworkError);
    });
  });

  describe('createIssue', () => {
    it('posts issue and returns created data', async () => {
      const created = { id: 5, title: 'New' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(201, created));
      const result = await createIssue(1, makeIssue({ title: 'New' }));
      expect(result).toEqual(created);
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('POST');
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'Title required'));
      await expect(createIssue(1, makeIssue({ title: '' }))).rejects.toThrow('Title required');
    });
  });

  describe('updateIssue', () => {
    it('returns updated issue and etag on success', async () => {
      const updated = { id: 1, title: 'Updated' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, updated, { ETag: '"v2"' }));
      const result = await updateIssue(1, makeIssue({ id: 1, title: 'Updated' }));
      expect(result).toEqual({ issue: updated, etag: '"v2"', conflict: false });
    });

    it('includes If-Match header when etag is provided', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, { id: 1 }));
      await updateIssue(1, makeIssue({ id: 1 }), '"v1"');
      expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get('If-Match')).toBe('"v1"');
    });

    it('returns conflict flag on 409', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(409, ''));
      const result = await updateIssue(1, makeIssue({ id: 1 }));
      expect(result).toEqual({ issue: null, etag: null, conflict: true });
    });

    it('throws on other failures', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Internal error'));
      await expect(updateIssue(1, makeIssue({ id: 1 }))).rejects.toThrow('Internal error');
    });
  });

  describe('archiveIssue', () => {
    it('posts to archive endpoint and returns data', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, { id: 1, status: 'archived' }));
      const result = await archiveIssue(1, 1);
      expect(result).toEqual({ id: 1, status: 'archived' });
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/projects/1/issues/1/archive');
    });

    it('throws on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(403, 'Forbidden'));
      await expect(archiveIssue(1, 1)).rejects.toThrow('Forbidden');
    });
  });

  describe('updateIssuePositions', () => {
    it('sends all positions in one PUT to the positions endpoint', async () => {
      vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
      const positions = [{ id: 3, position: 0 }, { id: 1, position: 1 }];
      await expect(updateIssuePositions(1, positions)).resolves.toBeUndefined();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/projects/1/issues/positions');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PUT');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual(positions);
    });

    it('throws the server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(404, 'Issue not found'));
      await expect(updateIssuePositions(1, [{ id: 9, position: 0 }])).rejects.toThrow('Issue not found');
    });
  });

  describe('updateTaskPositions', () => {
    it('sends all task positions in one PUT to the task positions endpoint', async () => {
      vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
      const positions = [{ id: 102, position: 0 }, { id: 101, position: 1 }];
      await expect(updateTaskPositions(1, 2, positions)).resolves.toBeUndefined();
      expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/projects/1/issues/2/tasks/positions');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PUT');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual(positions);
    });

    it('throws the server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(403, 'Tasks of archived issues are read-only'));
      await expect(updateTaskPositions(1, 2, [{ id: 3, position: 0 }])).rejects.toThrow('Tasks of archived issues are read-only');
    });
  });

  describe('unarchiveIssue', () => {
    it('posts to unarchive endpoint and returns data', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, { id: 1 }));
      const result = await unarchiveIssue(1, 1);
      expect(result).toEqual({ id: 1 });
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/projects/1/issues/1/unarchive');
    });

    it('throws on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'error'));
      await expect(unarchiveIssue(1, 1)).rejects.toThrow();
    });
  });

  describe('deleteIssue', () => {
    it('sends DELETE with admin_password body and resolves on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, ''));
      await expect(deleteIssue(1, 1, 'AdminPass123!')).resolves.not.toThrow();
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/projects/1/issues/1');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ admin_password: 'AdminPass123!' });
    });

    it('throws on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'admin password confirmation required'));
      await expect(deleteIssue(1, 1, 'wrong')).rejects.toThrow('admin password confirmation required');
    });
  });

  describe('moveIssue', () => {
    it('posts to move endpoint with new_project_id and admin_password, returns updated issue with etag', async () => {
      const moved = makeIssue({ id: 1, project_id: 2, label: null, release_id: null, status: 'Open' });
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, moved, { ETag: '"move-etag"' }));
      const result = await moveIssue(1, 1, 2, 'AdminPass123!');
      expect(result).toEqual({ issue: moved, etag: '"move-etag"' });
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/projects/1/issues/1/move');
      const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
      expect(body).toEqual({ new_project_id: 2, admin_password: 'AdminPass123!' });
    });

    it('throws on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'new_project_id must differ'));
      await expect(moveIssue(1, 1, 1, 'AdminPass123!')).rejects.toThrow('new_project_id must differ');
    });
  });

  // --- Version ---

  describe('fetchVersion', () => {
    it('returns version string', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, { version: '1.2.3' }));
      expect(await fetchVersion()).toBe('1.2.3');
    });

    it('returns Unknown on network error', async () => {
      vi.mocked(fetch).mockRejectedValue(new Error('down'));
      expect(await fetchVersion()).toBe('Unknown');
    });

    it('returns Unknown when version field is missing', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, {}));
      expect(await fetchVersion()).toBe('Unknown');
    });
  });

  // --- Auth ---

  describe('fetchCurrentUser', () => {
    it('returns user object on success', async () => {
      const user = { id: 1, name: 'Alice' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, user));
      expect(await fetchCurrentUser()).toEqual(user);
    });

    it.each([
      ['not authenticated', 401],
      ['deleted meanwhile', 404],
    ])('returns null if %s', async (_case, status) => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(status, ''));
      expect(await fetchCurrentUser()).toBeNull();
    });

    it('throws on any other non-ok response', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Internal server error'));
      await expect(fetchCurrentUser()).rejects.toThrow('Internal server error');
    });

    it('throws on network error', async () => {
      vi.mocked(fetch).mockRejectedValue(new Error('down'));
      await expect(fetchCurrentUser()).rejects.toBeInstanceOf(NetworkError);
    });
  });

  describe('logout', () => {
    it('calls logout endpoint and redirects to /login', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, {}));
      await logout();
      expect(fetch).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST' }));
      expect(location.href).toBe('/login');
    });

    it('still redirects to /login and does not reject when the request fails', async () => {
      vi.mocked(fetch).mockRejectedValue(new Error('down'));
      await expect(logout()).resolves.toBeUndefined();
      expect(location.href).toBe('/login');
    });

    it('does not ask the login page to return: the user left on purpose', async () => {
      vi.stubGlobal('location', { href: '', pathname: '/projects/2/backlog' });
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, {}));
      await logout();
      expect(location.href).toBe('/login');
    });
  });

  // --- Projects ---

  describe('fetchProjects', () => {
    it('returns project list on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, [{ id: 1 }]));
      expect(await fetchProjects()).toEqual([{ id: 1 }]);
    });
  });

  describe('createProject', () => {
    it('posts project and returns created data', async () => {
      const proj = { id: 1, name: 'Alpha' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(201, proj));
      expect(await createProject({ name: 'Alpha', description: '' })).toEqual(proj);
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'Name taken'));
      await expect(createProject({ name: 'Alpha', description: '' })).rejects.toThrow('Name taken');
    });
  });

  describe('updateProject', () => {
    it('puts project and returns updated data', async () => {
      const proj = { id: 1, name: 'Beta' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, proj));
      expect(await updateProject(1, { name: 'Beta', description: '' })).toEqual(proj);
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PUT');
    });
  });

  describe('deleteProject', () => {
    it('sends DELETE with admin_password body and resolves on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, ''));
      await expect(deleteProject(1, 'AdminPass123!')).resolves.not.toThrow();
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ admin_password: 'AdminPass123!' });
    });

    it('throws on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(403, 'No permission'));
      await expect(deleteProject(1, 'AdminPass123!')).rejects.toThrow('No permission');
    });
  });

  describe('deleteUser', () => {
    it('sends DELETE to the user with admin_password body and resolves on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, ''));
      await expect(deleteUser(7, 'AdminPass123!')).resolves.not.toThrow();
      expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/users/7');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ admin_password: 'AdminPass123!' });
    });

    it('throws the server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'You cannot delete your own account'));
      await expect(deleteUser(7, 'AdminPass123!')).rejects.toThrow('You cannot delete your own account');
    });
  });

  // --- Status config ---

  describe('fetchStatusConfig', () => {
    it('returns config on success', async () => {
      const config = makeStatusConfig();
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, config));
      expect(await fetchStatusConfig(1)).toEqual(config);
    });

    it('throws on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(404, 'Not found'));
      await expect(fetchStatusConfig(1)).rejects.toThrow('Not found');
    });
  });

  describe('updateStatusConfig', () => {
    it('puts config and returns updated data', async () => {
      const config = { stage1_name: 'Pending', stage2_name: 'Working' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, config));
      expect(await updateStatusConfig(1, config)).toEqual(config);
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PUT');
    });
  });

  // --- Users ---

  describe('fetchUsers', () => {
    it('returns user list on success', async () => {
      const users = [{ id: 1 }, { id: 2 }];
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, users));
      expect(await fetchUsers()).toEqual(users);
    });

    it('throws on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, ''));
      await expect(fetchUsers()).rejects.toThrow('Failed to fetch users');
    });
  });

  const userBody: UserWrite = { email: 'bob@example.com', first_name: 'Bob', last_name: 'B', role: 'user', active: true };

  describe('createUser', () => {
    it('posts user and returns created data', async () => {
      const user = makeUser({ id: 3, first_name: 'Bob' });
      vi.mocked(fetch).mockResolvedValue(makeResponse(201, user));
      expect(await createUser(userBody)).toEqual(user);
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(409, 'Email already in use'));
      await expect(createUser(userBody)).rejects.toThrow('Email already in use');
    });
  });

  describe('updateUser', () => {
    it('puts user and returns updated data', async () => {
      const user = makeUser({ id: 1, first_name: 'Alice Updated' });
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, user));
      expect(await updateUser(1, { ...userBody, first_name: 'Alice Updated' })).toEqual(user);
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PUT');
    });
  });

  // --- My Work ---

  describe('fetchMyIssues', () => {
    it('returns my issues on success', async () => {
      const issues = [{ ...makeIssue({ id: 3 }), status_name: 'Working' }];
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, issues));
      expect(await fetchMyIssues()).toEqual(issues);
      expect(fetch).toHaveBeenCalledWith('/api/me/issues', { signal: expect.any(AbortSignal) });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Internal Server Error'));
      await expect(fetchMyIssues()).rejects.toThrow('Internal Server Error');
    });

    it('throws a default message when the server sends none', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, ''));
      await expect(fetchMyIssues()).rejects.toThrow('Failed to load your issues');
    });
  });

  // --- Releases ---

  describe('fetchReleases', () => {
    it('returns releases on success', async () => {
      const releases = [{ id: 1, name: 'v1.0' }];
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, releases));
      expect(await fetchReleases(1)).toEqual(releases);
      expect(fetch).toHaveBeenCalledWith('/api/projects/1/releases', { signal: expect.any(AbortSignal) });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(404, 'Not found'));
      await expect(fetchReleases(1)).rejects.toThrow('Not found');
    });
  });

  const releaseBody = (name: string): ReleaseWrite => ({ name, description: '', start_date: null, release_date: null, owner_id: null });

  describe('createRelease', () => {
    it('posts release and returns created data', async () => {
      const release = { id: 1, name: 'v1.0' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(201, release));
      const result = await createRelease(1, releaseBody('v1.0'));
      expect(result).toEqual(release);
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('POST');
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/projects/1/releases');
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'Name required'));
      await expect(createRelease(1, releaseBody(''))).rejects.toThrow('Name required');
    });
  });

  describe('updateRelease', () => {
    it('puts release and returns updated data', async () => {
      const release = { id: 1, name: 'v1.1' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, release));
      const result = await updateRelease(1, 1, releaseBody('v1.1'));
      expect(result).toEqual(release);
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PUT');
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/releases/1');
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Internal error'));
      await expect(updateRelease(1, 1, releaseBody(''))).rejects.toThrow('Internal error');
    });
  });

  describe('deleteRelease', () => {
    it('sends DELETE with admin_password body and resolves on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, ''));
      await expect(deleteRelease(1, 1, 'AdminPass123!')).resolves.not.toThrow();
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ admin_password: 'AdminPass123!' });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(403, 'No permission'));
      await expect(deleteRelease(1, 1, 'AdminPass123!')).rejects.toThrow('No permission');
    });
  });

  describe('deleteLabel', () => {
    it('sends DELETE with admin_password body and resolves on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, ''));
      await expect(deleteLabel(1, 1, 'AdminPass123!')).resolves.not.toThrow();
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/projects/1/labels/1');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ admin_password: 'AdminPass123!' });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'admin password confirmation required'));
      await expect(deleteLabel(1, 1, 'wrong')).rejects.toThrow('admin password confirmation required');
    });
  });

  describe('reopenRelease', () => {
    it('posts to reopen endpoint and returns data', async () => {
      const release = { id: 1, status: 'open' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, release));
      const result = await reopenRelease(1, 1);
      expect(result).toEqual(release);
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/releases/1/reopen');
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'Cannot reopen'));
      await expect(reopenRelease(1, 1)).rejects.toThrow('Cannot reopen');
    });
  });

  describe('triggerRelease', () => {
    it('posts to release endpoint and returns data', async () => {
      const release = { id: 1, status: 'closed' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, release));
      const result = await triggerRelease(1, 1, true);
      expect(result).toEqual(release);
      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/releases/1/release');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ archive_done: true });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Failed to trigger release'));
      await expect(triggerRelease(1, 1, false)).rejects.toThrow('Failed to trigger release');
    });
  });

  // --- Issue activity: history + comments ---

  describe('fetchHistory', () => {
    it('returns history entries on success', async () => {
      const history = [{ id: 1, event: 'created' }];
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, history));
      expect(await fetchHistory(1, 5)).toEqual(history);
      expect(fetch).toHaveBeenCalledWith('/api/projects/1/issues/5/history', { signal: expect.any(AbortSignal) });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(404, 'Not found'));
      await expect(fetchHistory(1, 5)).rejects.toThrow('Not found');
    });
  });

  describe('fetchComments', () => {
    it('returns comments on success', async () => {
      const comments = [{ id: 1, body: 'hi' }];
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, comments));
      expect(await fetchComments(1, 5)).toEqual(comments);
      expect(fetch).toHaveBeenCalledWith('/api/projects/1/issues/5/comments', { signal: expect.any(AbortSignal) });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(500, 'Server error'));
      await expect(fetchComments(1, 5)).rejects.toThrow('Server error');
    });
  });

  describe('createComment', () => {
    it('posts comment body and returns created data', async () => {
      const comment = { id: 1, body: 'hello' };
      vi.mocked(fetch).mockResolvedValue(makeResponse(201, comment));
      const result = await createComment(1, 5, 'hello');
      expect(result).toEqual(comment);
      expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/projects/1/issues/5/comments');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('POST');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ body: 'hello' });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(400, 'Comment must not be empty'));
      await expect(createComment(1, 5, '')).rejects.toThrow('Comment must not be empty');
    });
  });

  describe('updateComment', () => {
    it('puts comment body and returns updated data', async () => {
      const comment = { id: 1, body: 'edited', edited: true };
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, comment));
      const result = await updateComment(1, 5, 1, 'edited');
      expect(result).toEqual(comment);
      expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/projects/1/issues/5/comments/1');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('PUT');
      expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual({ body: 'edited' });
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(404, 'Comment not found'));
      await expect(updateComment(1, 5, 1, 'edited')).rejects.toThrow('Comment not found');
    });
  });

  describe('deleteComment', () => {
    it('sends DELETE and resolves on success', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(200, ''));
      await expect(deleteComment(1, 5, 1)).resolves.not.toThrow();
      expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/projects/1/issues/5/comments/1');
      expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE');
    });

    it('throws with server message on failure', async () => {
      vi.mocked(fetch).mockResolvedValue(makeResponse(404, 'Comment not found'));
      await expect(deleteComment(1, 5, 1)).rejects.toThrow('Comment not found');
    });
  });
});

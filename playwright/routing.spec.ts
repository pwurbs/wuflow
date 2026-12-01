// Path routing (docs/frontend.md "Routing"): URLs of views and projects, Back/Forward, nav links.
import crypto from 'node:crypto';
import { test, expect } from './fixtures';
import type { Page } from './fixtures';
import { createIssueViaAPI, createProjectViaAPI, DEFAULT_PROJECT_ID, deleteIssueViaAPI, holdGet, navigateTo, submitLogin, switchProject, waitForRender, waitForViewLoaded } from './helpers/test-utils';


// The element of each view with a URL, and the URL segment of a project view.
const VIEWS = {
  'board': { el: '.board', segment: 'board' },
  'backlog': { el: '#backlog-view', segment: 'backlog' },
  'archive': { el: '#archive-view', segment: 'archive' },
  'releases': { el: '#releases-view', segment: 'releases' },
  'project-settings': { el: '#project-settings-view', segment: 'settings' },
} as const;

// Views without a project, by their element.
const GLOBAL_VIEWS = { 'my-work': '#my-work-view', 'system-settings': '#system-settings-view' } as const;

async function expectView(page: Page, view: keyof typeof VIEWS | keyof typeof GLOBAL_VIEWS) {
  const el = view === 'my-work' || view === 'system-settings' ? GLOBAL_VIEWS[view] : VIEWS[view].el;
  await expect(page.locator(el)).toBeVisible();
  await expect(page.locator(`#nav-${view}`)).toHaveClass(/active/);
}

test.describe('Routing', () => {
  test.beforeEach(async ({ login }) => {
    await login();
  });

  test('"/" shows the board of the selected project under its own URL', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
    await expectView(page, 'board');
  });

  for (const [view, { segment }] of Object.entries(VIEWS)) {
    test(`a reload stays on ${view}`, async ({ page }) => {
      await navigateTo(page, view as keyof typeof VIEWS);
      await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/${segment}`);
      await page.reload();
      await expectView(page, view as keyof typeof VIEWS);
      await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/${segment}`);
    });
  }

  test('a reload stays on My Work', async ({ page }) => {
    await navigateTo(page, 'my-work');
    await expect(page).toHaveURL('/my-work');
    await page.reload();
    await expectView(page, 'my-work');
  });

  test('a project switch changes the URL and the hrefs of the nav, and Back returns to the project', async ({ page }) => {
    const name = `route_${crypto.randomBytes(4).toString('hex')}`;
    const projectId = await createProjectViaAPI(page.request, name);
    await page.reload();

    await navigateTo(page, 'backlog');
    await switchProject(page, { name });
    await expect(page).toHaveURL(`/projects/${projectId}/backlog`);
    await expect(page.locator('#project-selector-text')).toHaveText(name);
    await expect(page.locator('#nav-board')).toHaveAttribute('href', `/projects/${projectId}/board`);
    await expect(page.locator('#nav-project-settings')).toHaveAttribute('href', `/projects/${projectId}/settings`);
    await expect(page.locator('#nav-my-work')).toHaveAttribute('href', '/my-work');

    await page.goBack();
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/backlog`);
    await expect(page.locator('#project-selector-text')).toHaveText('default');
    await expect(page.locator('#nav-board')).toHaveAttribute('href', `/projects/${DEFAULT_PROJECT_ID}/board`);

    // The project of a URL wins over the stored one
    await page.goto(`/projects/${projectId}/releases`);
    await expectView(page, 'releases');
    await expect(page.locator('#project-selector-text')).toHaveText(name);
  });

  // Holds the next answer to the user list, which every refresh loads, until the returned function is called.
  const holdUsers = (page: Page) => holdGet(page, /\/api\/users$/, route => route.continue(), { times: 1 });

  test('the view on screen is busy and greyed out until a view or project switch has loaded its data', async ({ page }) => {
    const name = `route_${crypto.randomBytes(4).toString('hex')}`;
    await createProjectViaAPI(page.request, name);
    await page.reload();
    const board = page.locator(VIEWS.board.el);
    const backlog = page.locator(VIEWS.backlog.el);
    await navigateTo(page, 'backlog');

    let release = await holdUsers(page);
    await navigateTo(page, 'board', { waitForLoad: false });
    await expect(backlog).toHaveAttribute('aria-busy', 'true');
    await expect(backlog).toHaveCSS('opacity', '0.5');
    await expect(board).toBeHidden();
    release();
    await expect(board).toBeVisible();
    await expect(board).not.toHaveAttribute('aria-busy');
    await expect(board).toHaveCSS('opacity', '1');
    await expect(backlog).toBeHidden();
    await expect(backlog).not.toHaveAttribute('aria-busy');

    release = await holdUsers(page);
    await switchProject(page, { name }, { waitForLoad: false });
    await expect(board).toHaveAttribute('aria-busy', 'true');
    release();
    await expect(board).not.toHaveAttribute('aria-busy');
    await expect(page.locator('#project-selector-text')).toHaveText(name);
  });

  test('a view switch keeps the view on screen until the next one shows its new content', async ({ page }) => {
    const title = `route_${crypto.randomBytes(4).toString('hex')}`;
    const board = page.locator(VIEWS.board.el);
    await navigateTo(page, 'backlog');
    await navigateTo(page, 'board');
    await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title);

    const release = await holdUsers(page);
    await navigateTo(page, 'backlog', { waitForLoad: false });
    // The nav link and the URL follow the click at once, the backlog of the last visit does not show.
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/backlog`);
    await expect(page.locator('#nav-backlog')).toHaveClass(/active/);
    await expect(page.locator('#nav-board')).not.toHaveClass(/active/);
    await expect(board).toBeVisible();
    await expect(board).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator(VIEWS.backlog.el)).toBeHidden();

    release();
    await expectView(page, 'backlog');
    await expect(page.locator('#backlog-list .card', { hasText: title })).toBeVisible();
    await expect(board).toBeHidden();
    await waitForViewLoaded(page);
  });

  test('a second view switch during a load wins', async ({ page }) => {
    const release = await holdUsers(page);
    await navigateTo(page, 'backlog', { waitForLoad: false });
    await navigateTo(page, 'archive');
    await expectView(page, 'archive');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/archive`);

    release();
    await waitForRender(page);
    await expect(page.locator(VIEWS.backlog.el)).toBeHidden();
    await expectView(page, 'archive');
  });

  test('Back to the view on screen during a load stays there', async ({ page }) => {
    const release = await holdUsers(page);
    await navigateTo(page, 'backlog', { waitForLoad: false });
    await page.goBack();
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
    await expectView(page, 'board');
    await waitForViewLoaded(page);

    release();
    await waitForRender(page);
    await expect(page.locator(VIEWS.backlog.el)).toBeHidden();
    await expectView(page, 'board');
  });

  test('Back and Forward move between views', async ({ page }) => {
    await navigateTo(page, 'backlog');
    await navigateTo(page, 'releases');
    await navigateTo(page, 'my-work');

    await page.goBack();
    await expectView(page, 'releases');
    await page.goBack();
    await expectView(page, 'backlog');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/backlog`);
    await page.goForward();
    await expectView(page, 'releases');
  });

  test("a project name in My Work opens the project's board, and Back returns to My Work", async ({ page }) => {
    const name = `route_${crypto.randomBytes(4).toString('hex')}`;
    const projectId = await createProjectViaAPI(page.request, name);
    const me = await (await page.request.get('/api/auth/me')).json();
    await createIssueViaAPI(page.request, projectId, `Mine in ${name}`, { status: 'Todo', assignee_id: me.id });
    await page.reload();
    await expect(page.locator('#project-selector-text')).not.toHaveText(name);

    await navigateTo(page, 'my-work');
    const pill = page.locator('a.my-work-lane-pill', { hasText: name });
    await expect(pill).toHaveAttribute('href', `/projects/${projectId}/board`);
    await pill.click();
    await expectView(page, 'board');
    await expect(page).toHaveURL(`/projects/${projectId}/board`);
    await expect(page.locator('#project-selector-text')).toHaveText(name);
    await expect(page.locator('.column[data-status="Todo"] .card', { hasText: `Mine in ${name}` })).toBeVisible();

    await page.goBack();
    await expectView(page, 'my-work');
    await expect(page).toHaveURL('/my-work');
  });

  test('Ctrl/Cmd-click on a nav link opens the view in a new tab', async ({ page, context }) => {
    const [newPage] = await Promise.all([
      context.waitForEvent('page'),
      page.click('#nav-archive', { modifiers: ['ControlOrMeta'] }),
    ]);
    await newPage.waitForLoadState();
    await expect(newPage).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/archive`);
    await expectView(newPage, 'archive');
    // The first tab stays where it was
    await expectView(page, 'board');
    await newPage.close();
  });

  test('a project that does not exist falls back to another one, with a message', async ({ page }) => {
    await page.goto('/projects/999999/backlog');
    await expect(page.locator('#notification-toast')).toHaveText('Project not found');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/backlog`);
    await expectView(page, 'backlog');
  });

  test('deleting a project the URL had named, after it loaded, reports no missing project', async ({ page, workerServer }) => {
    const name = `route_${crypto.randomBytes(4).toString('hex')}`;
    const projectId = await createProjectViaAPI(page.request, name);
    await page.goto(`/projects/${projectId}/board`);
    await expect(page.locator('#project-selector-text')).toHaveText(name);

    await navigateTo(page, 'system-settings');
    await page.locator('#projects-list .settings-entry', { hasText: name }).click();
    await page.click('#project-modal-delete');
    await page.fill('#admin-confirm-password', workerServer.adminPassword);
    await page.click('#admin-confirm-ok-btn');

    // The selector falls back to another project, the only message is the success.
    await expect(page.locator('#project-selector-text')).not.toHaveText(name);
    await expect(page.locator('#notification-toast')).toHaveText('Project deleted');
  });

  test('a view the role may not open falls back to the board, with a message', async ({ page }) => {
    const email = `route_user_${Date.now()}@example.com`;
    const password = `${crypto.randomBytes(16).toString('hex')}U1!`;
    const res = await page.request.post('/api/users', {
      data: { email, first_name: 'Route', last_name: 'User', password, role: 'user', active: true },
    });
    expect(res.status()).toBe(201);
    await page.click('#user-menu-btn');
    await page.click('#user-menu-logout');
    await expect(page).toHaveURL(/\/login/);
    await submitLogin(page, email, password);
    await expect(page.locator('#nav-board')).toBeVisible();

    await page.goto(`/projects/${DEFAULT_PROJECT_ID}/settings`);
    await expect(page.locator('#notification-toast')).toHaveText('Project Settings is not available for your role');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
    await expectView(page, 'board');

    await page.goto('/system-settings');
    await expect(page.locator('#notification-toast')).toHaveText('System Settings is not available for your role');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
    await expectView(page, 'board');
  });

  test('System Settings have their own URL: reload, Back and Forward', async ({ page }) => {
    await navigateTo(page, 'backlog');
    await navigateTo(page, 'system-settings');
    await expect(page).toHaveURL('/system-settings');
    await expect(page.locator('#nav-system-settings')).toHaveAttribute('href', '/system-settings');
    await page.reload();
    await expectView(page, 'system-settings');
    await expect(page.locator('.settings-entry').first()).toBeVisible(); // its lists are loaded

    await page.goBack();
    await expectView(page, 'backlog');
    await page.goForward();
    await expectView(page, 'system-settings');
  });

  test('Back closes a form dialog like Cancel', async ({ page }) => {
    await navigateTo(page, 'releases');
    await page.click('.release-add-btn');
    await page.fill('#release-modal-name', 'not saved');
    await expect(page.locator('#release-modal-overlay')).toBeVisible();

    await page.goBack();
    await expect(page.locator('#release-modal-overlay')).toBeHidden();
    await expectView(page, 'board');
    await expect(page.locator('.release-row', { hasText: 'not saved' })).toHaveCount(0);
  });

  test('a page under a nested path loads all its files', async ({ page }) => {
    // Files only: the navigation aborts API requests still running on the page before.
    const failed: string[] = [];
    const isFile = (url: string) => !new URL(url).pathname.startsWith('/api/');
    page.on('response', res => { if (res.status() >= 400 && isFile(res.url())) failed.push(`${res.status()} ${res.url()}`); });
    page.on('requestfailed', req => { if (isFile(req.url())) failed.push(`failed ${req.url()}`); });
    await page.goto(`/projects/${DEFAULT_PROJECT_ID}/settings`);
    await expectView(page, 'project-settings');
    await expect(page.locator('img.logo-img')).toHaveJSProperty('complete', true);
    expect(failed).toEqual([]);
  });

  test('an unknown path is not the app', async ({ page }) => {
    const res = await page.goto('/projects/1/unknown');
    expect(res?.status()).toBe(404);
  });
});

test.describe('Login with return', () => {
  const signIn = (page: Page, workerServer: { adminEmail: string; adminPassword: string }) =>
    submitLogin(page, workerServer.adminEmail, workerServer.adminPassword);

  test('a link opened without a session returns to it after the login', async ({ page, login, workerServer }) => {
    await login();
    const title = `after_login_${crypto.randomBytes(4).toString('hex')}`;
    const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title, { status: 'Todo' });
    await page.context().clearCookies();

    await page.goto(`/issues/${id}`);
    await expect(page).toHaveURL(`/login?next=%2Fissues%2F${id}`);
    await signIn(page, workerServer);
    await expect(page).toHaveURL(`/issues/${id}`);
    await expect(page.locator('#title')).toHaveValue(title);
  });

  for (const next of ['//example.com', 'https://example.com/projects/1/board', '/%2F%2Fexample.com', '/\\example.com', '/api/auth/me']) {
    test(`next=${next} leads to the app, not there`, async ({ page, workerServer }) => {
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await signIn(page, workerServer);
      await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
    });
  }
});

test.describe('Issue links', () => {
  const issuePath = (id: number) => `/issues/${id}`;
  const suffix = () => crypto.randomBytes(4).toString('hex');

  test.beforeEach(async ({ login }) => {
    await login();
  });

  async function expectIssueDialog(page: Page, title: string) {
    await expect(page.locator('#issue-modal')).toBeVisible();
    await expect(page.locator('#title')).toHaveValue(title);
  }

  for (const [status, view] of [['Todo', 'board'], ['Open', 'backlog'], ['Archive', 'archive']] as const) {
    test(`a link to an issue with status ${status} shows it over the ${view}`, async ({ page }) => {
      const title = `link_${status}_${suffix()}`;
      const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title, { status: status === 'Archive' ? 'Done' : status });
      if (status === 'Archive') {
        const res = await page.request.post(`/api/issues/${id}/archive`, { data: {} });
        expect(res.ok()).toBe(true);
      }
      await page.goto(issuePath(id));
      await expectIssueDialog(page, title);
      await expect(page.locator(VIEWS[view].el)).toBeVisible();
      await expect(page).toHaveURL(issuePath(id));
    });
  }

  test('opening an issue gives it its URL, Done and Back return to the view', async ({ page }) => {
    const title = `open_${suffix()}`;
    const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title, { status: 'Todo' });
    await page.reload();

    await page.click(`.card:has-text("${title}")`);
    await expectIssueDialog(page, title);
    await expect(page).toHaveURL(issuePath(id));
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);

    await page.click(`.card:has-text("${title}")`);
    await expect(page).toHaveURL(issuePath(id));
    await page.goBack();
    await expect(page.locator('#issue-modal')).toBeHidden();
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
    await page.goForward();
    await expectIssueDialog(page, title);
  });

  test('an issue opened from My Work shows My Work behind it after a reload', async ({ page }) => {
    const me = await (await page.request.get('/api/auth/me')).json();
    const title = `mywork_${suffix()}`;
    const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title, { status: 'Todo', assignee_id: me.id });
    await navigateTo(page, 'my-work');
    await page.click(`#my-work-view .card:has-text("${title}")`);
    await expectIssueDialog(page, title);
    await expect(page).toHaveURL(issuePath(id));

    await page.reload();
    await expectIssueDialog(page, title);
    await expect(page.locator('#my-work-view')).toBeVisible();
    await page.click('#done-btn');
    await expect(page).toHaveURL('/my-work');
    await expectView(page, 'my-work');
  });

  test('Back with unsaved text asks first, and Keep editing keeps the dialog and its URL', async ({ page }) => {
    const title = `unsaved_${suffix()}`;
    const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title, { status: 'Todo' });
    await page.goto(issuePath(id));
    await expectIssueDialog(page, title);
    // An entry of the app before the issue, so Back stays in the app
    await page.click('#done-btn');
    await page.click(`.card:has-text("${title}")`);
    await page.click('#description-preview');
    await page.fill('#description-editor', 'typed, not saved');

    await page.goBack();
    await expect(page.locator('#confirm-message')).toHaveText('Discard changes?');
    await page.click('#confirm-cancel-btn'); // Keep editing
    await expect(page.locator('#issue-modal')).toBeVisible();
    await expect(page.locator('#description-editor')).toHaveValue('typed, not saved');
    await expect(page).toHaveURL(issuePath(id));

    await page.goBack();
    await page.click('#confirm-ok-btn'); // Discard
    await expect(page.locator('#issue-modal')).toBeHidden();
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
  });

  test('closing an issue the app was loaded with replaces its URL, so Back does not return to it', async ({ page }) => {
    const title = `direct_${suffix()}`;
    const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title, { status: 'Open' });
    await page.goto(issuePath(id));
    await expectIssueDialog(page, title);
    await page.click('#done-btn');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/backlog`);
    await page.goBack();
    await expect(page).not.toHaveURL(issuePath(id));
  });

  test('a link to a deleted issue shows the board with a message', async ({ page, workerServer }) => {
    const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, `deleted_${suffix()}`);
    await deleteIssueViaAPI(page.request, id, workerServer.adminPassword);
    await page.goto(issuePath(id));
    await expect(page.locator('#notification-toast')).toHaveText('Issue not found');
    await expect(page).toHaveURL(`/projects/${DEFAULT_PROJECT_ID}/board`);
    await expectView(page, 'board');
    await expect(page.locator('#issue-modal')).toBeHidden();
  });

  test('an issue keeps its link when it moves to another project', async ({ page, workerServer }) => {
    const projectName = `moved_${suffix()}`;
    const projectId = await createProjectViaAPI(page.request, projectName);
    const title = `moving_${suffix()}`;
    const id = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, title, { status: 'Todo' });
    await page.goto(issuePath(id));
    await expectIssueDialog(page, title);

    await page.click('#project-trigger');
    await page.click(`#project-options .custom-option:has-text("${projectName}")`);
    await page.fill('#admin-confirm-password', workerServer.adminPassword);
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith(`/api/issues/${id}/move`) && r.ok()),
      page.click('#admin-confirm-ok-btn'),
    ]);
    await expect(page).toHaveURL(issuePath(id));

    // The same link opens the issue in its new project, over the Backlog (a moved issue is Open).
    await page.reload();
    await expectIssueDialog(page, title);
    await expect(page.locator(VIEWS.backlog.el)).toBeVisible();
    await page.click('#done-btn');
    await expect(page).toHaveURL(`/projects/${projectId}/backlog`);
  });
});

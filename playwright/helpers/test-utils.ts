import { Locator, Page, Response, Route, expect } from '@playwright/test';

/**
 * Helper functions for wuFlow Playwright tests
 */

export interface IssueData {
  title: string;
  description?: string;
  status?: 'Open' | 'Todo' | 'Pending' | 'Working' | 'Stage1' | 'Stage2' | 'Stage3' | 'Stage4' | 'Done' | 'Archive';
  priority?: 'Normal' | 'High';
  deadline?: string; // YYYY-MM-DD format
  plannedDate?: string; // YYYY-MM-DD format
  plannedDates?: string[]; // Array of YYYY-MM-DD
  label?: string;
}

// YYYY-MM-DD of the local day d falls on. Tests and browser share the time zone (except where
// a test sets timezoneId), so this is the day the app shows. Never use toISOString(): it gives
// the UTC day, which differs from the local one around midnight.
function localISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The local calendar day `days` from today, as YYYY-MM-DD.
export function isoDateFromToday(days = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localISODate(d);
}

/**
 * Opens the New Issue modal
 */
export async function openIssueModal(page: Page): Promise<void> {
  await page.click('#add-issue-btn');
  await expect(page.locator('#issue-modal')).toBeVisible();
}

/**
 * Closes the issue modal by clicking Cancel
 */
export async function closeModal(page: Page): Promise<void> {
  await page.click('#cancel-btn');
  await expect(page.locator('#issue-modal')).toBeHidden();
}

/**
 * Selects a status from the custom dropdown
 * Options are: Open, To-do, Pending, Working, Done
 */
export async function selectStatus(page: Page, status: string): Promise<void> {
  await page.click('#status-trigger');
  await page.click(`#status-options .custom-option:has-text("${status}")`);
}

/**
 * Selects a priority from the custom dropdown
 * Options are: Normal, High
 */
export async function selectPriority(page: Page, priority: string): Promise<void> {
  await page.click('#priority-trigger');
  await page.click(`#priority-options .custom-option:has-text("${priority}")`);
}

/**
 * Selects a label from the custom dropdown by name
 */
export async function selectLabel(page: Page, labelName: string): Promise<void> {
  await page.click('#label-trigger');
  await page.click(`#label-options .custom-option:has-text("${labelName}")`);
}
/**
 * Selects an assignee from the custom dropdown by name
 */
export async function selectAssignee(page: Page, userName: string): Promise<void> {
  await page.click('#assignee-trigger');
  await page.click(`#assignee-options .custom-option:has-text("${userName}")`);
}

/**
 * Creates a new issue with the given data
 * Note: Default status is 'Open', not 'To-do'
 */
export async function createIssue(page: Page, data: IssueData): Promise<void> {
  await openIssueModal(page);

  // Fill title
  await page.fill('#title', data.title);

  // Fill description if provided
  if (data.description) {
    await page.locator('#description-editor').click();
    await page.locator('#description-editor').fill(data.description);
  }

  // Select status if provided (defaults to Open)
  if (data.status) {
    await selectStatus(page, data.status);
  }

  // Select priority if provided
  if (data.priority) {
    await selectPriority(page, data.priority);
  }

  // Set deadline if provided
  if (data.deadline) {
    await page.fill('#deadline', data.deadline);
  }

  // Set planned date(s)
  const datesToAdd = data.plannedDates || (data.plannedDate ? [data.plannedDate] : []);
  for (const dateStr of datesToAdd) {
    await page.fill('#planned-date-picker', dateStr, { force: true }); //NOSONAR - one shared input, the fills must run one after another
  }

  // Select label if provided
  if (data.label) {
    await selectLabel(page, data.label);
  }

  // Save the issue
  await page.click('#save-issue-btn');

  // Wait for modal to close
  await expect(page.locator('#issue-modal')).toBeHidden();
}

/**
 * Waits for and verifies the notification toast
 */
export async function waitForToast(page: Page, expectedText?: string): Promise<void> {
  const toast = page.locator('#notification-toast');
  await expect(toast).toBeVisible();
  if (expectedText) {
    await expect(toast).toContainText(expectedText);
  }
}

/**
 * Hovers target and checks the quick tooltip (data-tooltip): it shows text, lies fully inside
 * the window and does not cover target. Target has no title, which would show a second tooltip.
 */
export async function expectQuickTooltip(page: Page, target: Locator, text: string | RegExp): Promise<void> {
  await expect(target).not.toHaveAttribute('title');
  // Scroll first, as a user does: the scroll event hides the tooltip, and the browser fires it
  // only in the next frame, before its animation frame callbacks. hover() alone would scroll and
  // point in one step, so the late scroll event would hide the tooltip again.
  await target.scrollIntoViewIfNeeded();
  await waitForRender(page);
  await target.hover();
  const tooltip = page.locator('#quick-tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText(text);
  await expect(tooltip).toHaveCSS('opacity', '1');
  const tip = await tooltip.boundingBox();
  const box = await target.boundingBox();
  const viewport = page.viewportSize();
  expect(tip && box && viewport).toBeTruthy();
  if (!tip || !box || !viewport) return;
  expect(tip.x).toBeGreaterThanOrEqual(0);
  expect(tip.y).toBeGreaterThanOrEqual(0);
  expect(tip.x + tip.width).toBeLessThanOrEqual(viewport.width);
  expect(tip.y + tip.height).toBeLessThanOrEqual(viewport.height);
  expect(tip.y + tip.height <= box.y || tip.y >= box.y + box.height).toBe(true);
}

/**
 * Waits for the notification toast to be hidden (auto-dismissed or never shown)
 */
export async function waitForToastHidden(page: Page): Promise<void> {
  await expect(page.locator('#notification-toast')).toBeHidden({ timeout: 10000 });
}

/**
 * Matches an issue PUT save response — shared so callers that need to wait on
 * more than one (e.g. a drag that reorders several cards) don't have to
 * re-implement the match condition.
 */
export function isIssueSaveResponse(resp: Response): boolean {
  return resp.url().includes('/issues/') && resp.request().method() === 'PUT';
}

/**
 * Returns a promise that resolves when an issue PUT save request completes.
 */
export function waitForIssueSave(page: Page) {
  return page.waitForResponse(isIssueSaveResponse);
}

/**
 * Gets the count of cards in a specific column
 * Card class is 'card' or 'board-card', not 'issue-card'
 */
export async function getColumnCount(page: Page, column: 'todo' | 'pending' | 'working' | 'done'): Promise<number> {
  const statusKey = { todo: 'Todo', pending: 'Stage1', working: 'Stage2', done: 'Done' }[column];
  const cards = page.locator(`.column[data-status="${statusKey}"] .card`);
  return await cards.count();
}

/**
 * Opens an issue by clicking on its card
 */
export async function openIssueByTitle(page: Page, title: string): Promise<void> {
  await page.click(`.card:has-text("${title}")`);
  await expect(page.locator('#issue-modal')).toBeVisible();
}

// waitForLoad: false for a test that holds the answers the view waits for.
interface LoadOptions { waitForLoad?: boolean }

/** Opens a view with its nav link and waits until it has loaded its data. */
export async function navigateTo(page: Page, view: 'my-work' | 'board' | 'backlog' | 'system-settings' | 'archive' | 'project-settings' | 'releases', { waitForLoad = true }: LoadOptions = {}): Promise<void> {
  await page.click(`#nav-${view}`);
  if (waitForLoad) await waitForViewLoaded(page);
}

/** Switches the project in the toolbar and waits until the view has loaded its data. */
export async function switchProject(page: Page, project: { name: string }, { waitForLoad = true }: LoadOptions = {}): Promise<void> {
  await page.click('#project-selector-btn');
  await page.locator('#project-selector-options .custom-option', { hasText: project.name }).click();
  if (waitForLoad) await waitForViewLoaded(page);
}

/** Waits until no view is busy: until then it ignores keys and clicks (docs/frontend.md "Data Loading"). */
export async function waitForViewLoaded(page: Page): Promise<void> {
  await expect(page.locator('.view[aria-busy="true"]')).toHaveCount(0);
}

/** Waits until the page has rendered, for a change that must not show and so cannot be waited for. */
export async function waitForRender(page: Page): Promise<void> {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Fills in and submits the login form of the page on screen. */
export async function submitLogin(page: Page, email: string, password: string): Promise<void> {
  await page.fill('#login-email', email);
  await page.fill('#login-password', password);
  await page.click('#login-btn');
}

/**
 * Drags source onto target by dispatching the drag events directly, for cases where dragTo's
 * mouse movement does not reach the target. The caller says why.
 */
export async function dispatchDrop(page: Page, source: Locator, target: Locator): Promise<void> {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await source.dispatchEvent('dragstart', { dataTransfer });
  await target.dispatchEvent('drop', { dataTransfer });
  await source.dispatchEvent('dragend', { dataTransfer });
}

/**
 * Holds the GET answers for url until the returned function is called, then answers them with
 * answer. times: how many requests to hold (default: all).
 */
export async function holdGet(page: Page, url: RegExp, answer: (route: Route) => Promise<void>, { times }: { times?: number } = {}) {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    await held;
    await answer(route);
  }, { times });
  return () => release();
}

export interface ReleaseData {
  name: string;
  description?: string;
  startDate?: string;   // YYYY-MM-DD
  releaseDate?: string; // YYYY-MM-DD
  ownerText?: string;   // e.g. "Assign to me"
}

export async function createRelease(page: Page, data: ReleaseData): Promise<void> {
  await page.click('.release-add-btn');
  await expect(page.locator('#release-modal-overlay')).toBeVisible();
  await page.fill('#release-modal-name', data.name);
  if (data.description) {
    await page.fill('#release-modal-desc', data.description);
  }
  if (data.startDate) {
    await page.fill('#release-modal-start', data.startDate);
  }
  if (data.releaseDate) {
    await page.fill('#release-modal-date', data.releaseDate);
  }
  if (data.ownerText) {
    await page.click('#release-owner-trigger');
    await page.click(`#release-owner-options .custom-option:has-text("${data.ownerText}")`);
  }
  await page.click('#release-modal-save');
  await expect(page.locator('#release-modal-overlay')).toBeHidden();
}

export async function triggerRelease(page: Page, releaseName: string, archiveDone = false): Promise<void> {
  await page.locator(`.release-row:has-text("${releaseName}") .release-trigger-btn`).click();
  const checkbox = page.locator('#release-archive-done');
  const isChecked = await checkbox.isChecked();
  if (archiveDone && !isChecked) await checkbox.check();
  if (!archiveDone && isChecked) await checkbox.uncheck();
  await page.click('#release-dialog-confirm');
}


// -----------------------------------------------------------------------------
// API helpers — bypass the UI and hit the backend directly. Useful for setting
// up multi-project fixtures and for testing the URL boundary itself.
// -----------------------------------------------------------------------------

import type { APIRequestContext } from '@playwright/test';

/** The project every fresh database has. */
export const DEFAULT_PROJECT_ID = 1;

/** Creates a project via API and returns its id. */
export async function createProjectViaAPI(request: APIRequestContext, name: string): Promise<number> {
  const res = await request.post('/api/projects', { data: { name, description: '' } });
  expect(res.status()).toBe(201);
  const body = await res.json();
  return body.id;
}

/** Deletes the project with the given name via API, as cleanup for a project created in the UI. */
export async function deleteProjectViaAPI(request: APIRequestContext, name: string, adminPassword: string): Promise<void> {
  const projects: { id: number; name: string }[] = await (await request.get('/api/projects')).json();
  const project = projects.find(p => p.name === name);
  if (!project) throw new Error(`Project ${name} not found`);
  const res = await request.delete(`/api/projects/${project.id}`, { data: { admin_password: adminPassword } });
  expect(res.status()).toBe(200);
}

export interface StatusNames {
  stage1_name: string;
  stage2_name: string;
  stage3_name: string;
  stage4_name: string;
}

/** Sets the column names of the given project via API. */
export async function setStatusConfigViaAPI(request: APIRequestContext, projectId: number, names: StatusNames): Promise<void> {
  const res = await request.put(`/api/projects/${projectId}/statusconfig`, { data: names });
  expect(res.status()).toBe(200);
}

/** Creates an issue inside the given project via API; returns its id. */
export async function createIssueViaAPI(
  request: APIRequestContext,
  projectId: number,
  title: string,
  extra: Record<string, unknown> = {},
): Promise<number> {
  const res = await request.post(`/api/projects/${projectId}/issues`, {
    data: { title, status: 'Open', priority: 'Normal', ...extra },
  });
  expect(res.status()).toBe(201);
  const body = await res.json();
  return body.id;
}

/** Deletes an issue via API, as cleanup for an issue other tests would otherwise count. */
export async function deleteIssueViaAPI(request: APIRequestContext, issueId: number, adminPassword: string): Promise<void> {
  const res = await request.delete(`/api/issues/${issueId}`, { data: { admin_password: adminPassword } });
  expect(res.status()).toBe(204);
}

/** Creates a release inside the given project via API; returns its id. */
export async function createReleaseViaAPI(
  request: APIRequestContext,
  projectId: number,
  name: string,
): Promise<number> {
  const res = await request.post(`/api/projects/${projectId}/releases`, {
    data: { name, description: '' },
  });
  expect(res.status()).toBe(201);
  const body = await res.json();
  return body.id;
}

/** Creates a task of the given issue via API. */
export async function createTaskViaAPI(request: APIRequestContext, issueId: number, title: string, deadline?: string): Promise<void> {
  const res = await request.post(`/api/issues/${issueId}/tasks`, { data: { title, deadline } });
  expect(res.status()).toBe(201);
}

/** Creates a label inside the given project via API; returns its id. */
export async function createLabelViaAPI(
  request: APIRequestContext,
  projectId: number,
  name: string,
  color = '#ff0000',
): Promise<number> {
  const res = await request.post(`/api/projects/${projectId}/labels`, {
    data: { name, color },
  });
  expect(res.status()).toBe(201);
  const body = await res.json();
  return body.id;
}

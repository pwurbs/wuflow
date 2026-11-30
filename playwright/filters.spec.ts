import crypto from 'node:crypto';
import { test, expect } from './fixtures';
import { createIssue, createRelease, expectQuickTooltip, navigateTo, selectAssignee, selectStatus, openIssueByTitle, isoDateFromToday } from './helpers/test-utils';

test.describe('Filtering and Search', () => {
  test.beforeEach(async ({ page, login }) => {
    await login();
  });

  test('search filters issues by text', async ({ page }) => {
    // Create some issues with different titles (in To-Do so they appear on board)
    await createIssue(page, { title: 'Alpha Issue', status: 'Todo' });
    await createIssue(page, { title: 'Beta Issue', status: 'Todo' });
    await createIssue(page, { title: 'Gamma Issue', status: 'Todo' });

    // Verify all three are visible (use .board-card to target board cards specifically)
    await expect(page.locator('.board-card:has-text("Alpha Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Beta Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Gamma Issue")')).toBeVisible();

    // Type in search box
    await page.fill('#search-input', 'Alpha');

    // Only Alpha should be visible
    await expect(page.locator('.board-card:has-text("Alpha Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Beta Issue")')).toBeHidden();
    await expect(page.locator('.board-card:has-text("Gamma Issue")')).toBeHidden();

    // Clear search
    await page.fill('#search-input', '');

    // All should be visible again
    await expect(page.locator('.board-card:has-text("Alpha Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Beta Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Gamma Issue")')).toBeVisible();
  });

  test('the × in the search field empties it and shows all issues again', async ({ page }) => {
    await createIssue(page, { title: 'Clear Alpha', status: 'Todo' });
    await createIssue(page, { title: 'Clear Beta', status: 'Todo' });
    const clear = page.locator('#search-clear');
    await expect(clear).toBeHidden();

    await page.fill('#search-input', 'Clear Alpha');
    await expect(clear).toBeVisible();
    await expect(page.locator('.board-card:has-text("Clear Beta")')).toBeHidden();
    await expect(clear).toHaveAccessibleName('Clear search');
    await expectQuickTooltip(page, clear, 'Clear search');

    await clear.click();
    await expect(page.locator('#search-input')).toHaveValue('');
    await expect(clear).toBeHidden();
    await expect(page.locator('.board-card:has-text("Clear Beta")')).toBeVisible();

    // The same with the keyboard
    await page.fill('#search-input', 'Clear Alpha');
    await clear.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#search-input')).toHaveValue('');
  });

  test('filter issues by priority', async ({ page }) => {
    // Create issues with different priorities
    await createIssue(page, { title: 'High Priority Issue', status: 'Todo', priority: 'High' });
    await createIssue(page, { title: 'Normal Priority Issue', status: 'Todo' });

    // Both should be visible initially
    await expect(page.locator('.board-card:has-text("High Priority Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Normal Priority Issue")')).toBeVisible();

    // Open priority filter dropdown
    await page.click('#priority-filter-btn');

    // Select High priority filter
    await page.click('#priority-filter-options .custom-option:has-text("High")');

    // Only High priority issue should be visible
    await expect(page.locator('.board-card:has-text("High Priority Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Normal Priority Issue")')).toBeHidden();
  });

  test('filter issues by label', async ({ page }) => {
    // First create a label
    await navigateTo(page, 'project-settings');
    await page.fill('#ps-new-label-input', 'Bug');
    await page.press('#ps-new-label-input', 'Enter');
    await expect(page.locator('#ps-labels-list')).toContainText('Bug');

    // Go back to board
    await navigateTo(page, 'board');

    // Create issue with label
    await createIssue(page, { title: 'Bug Issue', status: 'Todo', label: 'Bug' });

    // Create issue without label
    await createIssue(page, { title: 'Feature Issue', status: 'Todo' });

    // Both should be visible
    await expect(page.locator('.board-card:has-text("Bug Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Feature Issue")')).toBeVisible();

    // Open label filter
    await page.click('#label-filter-btn');

    // Select Bug label filter
    await page.click('#label-filter-options .custom-option:has-text("Bug")');

    // Only Bug issue should be visible
    await expect(page.locator('.board-card:has-text("Bug Issue")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Feature Issue")')).toBeHidden();
  });

  test('combining search with filters', async ({ page }) => {
    // Create issues with High priority
    await createIssue(page, { title: 'Important Task Alpha', status: 'Todo', priority: 'High' });
    await createIssue(page, { title: 'Important Task Beta', status: 'Todo', priority: 'High' });

    // Apply priority filter
    await page.click('#priority-filter-btn');
    await page.click('#priority-filter-options .custom-option:has-text("High")');

    // Both High priority issues should be visible
    await expect(page.locator('.board-card:has-text("Important Task Alpha")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Important Task Beta")')).toBeVisible();

    // Add search filter
    await page.fill('#search-input', 'Alpha');

    // Only Alpha should remain visible
    await expect(page.locator('.board-card:has-text("Important Task Alpha")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("Important Task Beta")')).toBeHidden();
  });

  test('badges show filtered/total counts when filter is active', async ({ page }) => {
    // Create 3 issues in To-do: 2 matching "Test", 1 not matching
    await createIssue(page, { title: 'Test Issue 1', status: 'Todo' });
    await createIssue(page, { title: 'Test Issue 2', status: 'Todo' });
    await createIssue(page, { title: 'Other Issue', status: 'Todo' });

    // Verify initial count (no filter) -> matches simple number
    await expect(page.locator('.column[data-status="Todo"] .count')).toHaveText(/^\d+$/);

    // Apply search filter "Test"
    await page.fill('#search-input', 'Test');

    // Verify badge shows "x/y" format
    await expect(page.locator('.column[data-status="Todo"] .count')).toHaveText(/^\d+\/\d+$/);

    // Clear filter
    await page.fill('#search-input', '');

    // Verify badge reverts to simple number
    await expect(page.locator('.column[data-status="Todo"] .count')).toHaveText(/^\d+$/);
  });

  test('filter issues by user (assignee)', async ({ page }) => {
    // Create issues for different users
    const title1 = 'Admin Task ' + Date.now();
    const title2 = 'Unassigned Task ' + Date.now();

    await createIssue(page, { title: title1, status: 'Todo' });
    await createIssue(page, { title: title2, status: 'Todo' });

    // Assign title1 to Admin User
    await openIssueByTitle(page, title1);
    await selectAssignee(page, 'Assign to me');
    await page.click('#done-btn');

    // Both should be visible initially
    await expect(page.locator('.board-card:has-text("' + title1 + '")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("' + title2 + '")')).toBeVisible();

    // Open user filter
    await page.click('#user-filter-btn');

    // Select Admin User filter
    await page.click('#user-filter-options .custom-option:has-text("Admin User")');

    // Only Admin Task should be visible
    await expect(page.locator('.board-card:has-text("' + title1 + '")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("' + title2 + '")')).toBeHidden();

    // Clear filter
    await expectQuickTooltip(page, page.locator('#user-filter-btn .toolbar-icon-clear'), 'Clear filter');
    await page.click('#user-filter-btn .toolbar-icon-clear');

    await expect(page.locator('.board-card:has-text("' + title1 + '")')).toBeVisible();
    await expect(page.locator('.board-card:has-text("' + title2 + '")')).toBeVisible();
  });

  test('in a narrow window the filters shrink instead of widening the page, a chosen value as wide as its list', async ({ page }) => {
    const pageOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const view of ['board', 'backlog', 'my-work'] as const) {
      await navigateTo(page, view);
      await expect.poll(pageOverflow).toBeLessThanOrEqual(0);
    }

    await navigateTo(page, 'board');
    await page.click('#user-filter-btn');
    await page.click('#user-filter-options .custom-option:has-text("Admin User")');
    await expect(page.locator('#user-filter-btn')).toContainText('Assignee: Admin User');
    await expect.poll(pageOverflow).toBeLessThanOrEqual(0);

    // With room, the chosen value gets the width of the list's entries (--dropdown-options-max-width)
    await page.setViewportSize({ width: 1920, height: 720 });
    const listWidth = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dropdown-options-max-width')));
    await expect.poll(async () => (await page.locator('#user-filter-btn').boundingBox())?.width).toBe(listWidth);
  });

  test('opening a filter list closes the one that is open', async ({ page }) => {
    await page.click('#label-filter-btn');
    await expect(page.locator('#label-filter-options')).toBeVisible();

    await page.click('#priority-filter-btn');
    await expect(page.locator('#priority-filter-options')).toBeVisible();
    await expect(page.locator('#label-filter-options')).toBeHidden();

    await page.click('#project-selector-btn');
    await expect(page.locator('#project-selector-options')).toBeVisible();
    await expect(page.locator('#priority-filter-options')).toBeHidden();
  });

  test('long names in a filter list end in "…" instead of wrapping', async ({ page, workerServer }) => {
    const firstName = 'Maximiliane';
    const lastName = `Langenbach-Oberhausen${Date.now()}`;
    const fullName = `${firstName} ${lastName}`;
    const createResp = await page.request.post('/api/users', {
      data: {
        email: `long_name_${Date.now()}@example.com`,
        first_name: firstName,
        last_name: lastName,
        password: `${crypto.randomBytes(16).toString('hex')}U1!`,
        role: 'user',
        active: true,
      }
    });
    expect(createResp.status()).toBe(201);
    const createdUser = await createResp.json();

    try {
      await page.reload();
      await page.click('#user-filter-btn');
      const longOption  = page.locator('#user-filter-options .custom-option', { hasText: firstName });
      const shortOption = page.locator('#user-filter-options .custom-option', { hasText: 'My Issues' });
      await expect(longOption).toBeVisible();
      await expect(longOption).toHaveAttribute('title', fullName);

      const long  = await longOption.evaluate(el => ({ height: el.clientHeight, cut: el.scrollWidth > el.clientWidth }));
      const short = await shortOption.evaluate(el => el.clientHeight);
      expect(long.cut).toBe(true);        // shortened with "…"
      expect(long.height).toBe(short);    // still one line
      const listWidth = await page.locator('#user-filter-options').evaluate(el => el.getBoundingClientRect().width);
      expect(listWidth).toBeLessThanOrEqual(200);
    } finally {
      const deactivateResp = await page.request.put(`/api/users/${createdUser.id}`, {
        data: { ...createdUser, active: false, admin_password: workerServer.adminPassword }
      });
      expect(deactivateResp.status()).toBe(200);
    }
  });

  test('filter issues by "My Issues" on board, backlog and archive', async ({ page }) => {
    const myIssue = 'My Issue ' + Date.now();
    const otherIssue = 'Other Issue ' + Date.now();

    // Create two issues in the board column and assign one to the current user
    await createIssue(page, { title: myIssue, status: 'Todo' });
    await createIssue(page, { title: otherIssue, status: 'Todo' });

    await openIssueByTitle(page, myIssue);
    await selectAssignee(page, 'Assign to me');
    await page.click('#done-btn');

    // ── Board view ──────────────────────────────────────────────────────────
    await expect(page.locator(`.board-card:has-text("${myIssue}")`)).toBeVisible();
    await expect(page.locator(`.board-card:has-text("${otherIssue}")`)).toBeVisible();

    await page.click('#user-filter-btn');
    await page.click('#user-filter-options .custom-option:has-text("My Issues")');

    await expect(page.locator('#user-filter-btn')).toContainText('My Issues');
    await expect(page.locator(`.board-card:has-text("${myIssue}")`)).toBeVisible();
    await expect(page.locator(`.board-card:has-text("${otherIssue}")`)).toBeHidden();

    await page.click('#user-filter-btn .toolbar-icon-clear');

    // ── Backlog view ────────────────────────────────────────────────────────
    // Move both issues to Open status so they appear in the backlog
    await openIssueByTitle(page, myIssue);
    await selectStatus(page, 'Open');
    await page.click('#done-btn');

    await openIssueByTitle(page, otherIssue);
    await selectStatus(page, 'Open');
    await page.click('#done-btn');

    await navigateTo(page, 'backlog');

    await expect(page.locator(`#backlog-list .card:has-text("${myIssue}")`)).toBeVisible();
    await expect(page.locator(`#backlog-list .card:has-text("${otherIssue}")`)).toBeVisible();

    await page.click('#user-filter-btn');
    await page.click('#user-filter-options .custom-option:has-text("My Issues")');

    await expect(page.locator(`#backlog-list .card:has-text("${myIssue}")`)).toBeVisible();
    await expect(page.locator(`#backlog-list .card:has-text("${otherIssue}")`)).toBeHidden();

    await page.click('#user-filter-btn .toolbar-icon-clear');

    // ── Archive view ────────────────────────────────────────────────────────
    // Archive both issues directly from the backlog
    await page.click(`#backlog-list .card:has-text("${myIssue}")`);
    await expect(page.locator('#issue-modal')).toBeVisible();
    await page.click('#archive-issue-btn');
    await page.click('#confirm-ok-btn');

    await page.click(`#backlog-list .card:has-text("${otherIssue}")`);
    await expect(page.locator('#issue-modal')).toBeVisible();
    await page.click('#archive-issue-btn');
    await page.click('#confirm-ok-btn');

    await navigateTo(page, 'archive');

    await expect(page.locator(`#archive-list .card:has-text("${myIssue}")`)).toBeVisible();
    await expect(page.locator(`#archive-list .card:has-text("${otherIssue}")`)).toBeVisible();

    await page.click('#user-filter-btn');
    await page.click('#user-filter-options .custom-option:has-text("My Issues")');

    await expect(page.locator(`#archive-list .card:has-text("${myIssue}")`)).toBeVisible();
    await expect(page.locator(`#archive-list .card:has-text("${otherIssue}")`)).toBeHidden();

    await page.click('#user-filter-btn .toolbar-icon-clear');
  });
});

test.describe('Planning Panel Filtering', () => {
  test.beforeEach(async ({ page, login }) => {
    await login();
    // Make sure planning panel is visible
    await expect(page.locator('#planning-panel')).toBeVisible();
  });

  test('filters planned issues by text', async ({ page }) => {
    const dateStr = isoDateFromToday();

    await createIssue(page, { title: 'Plan Key', status: 'Todo', plannedDate: dateStr });
    await createIssue(page, { title: 'Plan Hidden', status: 'Todo', plannedDate: dateStr });

    const dayContainer = page.locator(`#day-${dateStr}`);
    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan Key' })).toBeVisible();
    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan Hidden' })).toBeVisible();

    await page.fill('#search-input', 'Key');

    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan Key' })).toBeVisible();
    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan Hidden' })).toBeHidden();
  });

  test('filters planned issues by priority', async ({ page }) => {
    const dateStr = isoDateFromToday();

    await createIssue(page, { title: 'Plan High', status: 'Todo', priority: 'High', plannedDate: dateStr });
    await createIssue(page, { title: 'Plan Normal', status: 'Todo', priority: 'Normal', plannedDate: dateStr });

    const dayContainer = page.locator(`#day-${dateStr}`);

    // Open priority filter
    await page.click('#priority-filter-btn');
    await page.click('#priority-filter-options .custom-option:has-text("High")');

    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan High' })).toBeVisible();
    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan Normal' })).toBeHidden();
  });

  test('filters planned issues by label', async ({ page }) => {
    const dateStr = isoDateFromToday();

    // Create label
    await navigateTo(page, 'project-settings');
    await page.fill('#ps-new-label-input', 'PlanLabel');
    await page.press('#ps-new-label-input', 'Enter');
    await navigateTo(page, 'board');

    await createIssue(page, { title: 'Plan Labeled', status: 'Todo', label: 'PlanLabel', plannedDate: dateStr });
    await createIssue(page, { title: 'Plan Unlabeled', status: 'Todo', plannedDate: dateStr });

    const dayContainer = page.locator(`#day-${dateStr}`);

    // Open label filter
    await page.click('#label-filter-btn');
    await page.click('#label-filter-options .custom-option:has-text("PlanLabel")');

    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan Labeled' })).toBeVisible();
    await expect(dayContainer.locator('.planning-item', { hasText: 'Plan Unlabeled' })).toBeHidden();
  });
});

// ─── Release Filtering ────────────────────────────────────────────────────────

test.describe('Release Filtering', () => {
  test.beforeEach(async ({ page, login }) => {
    await login();
  });

  test('filter issues by release on board', async ({ page }) => {
    const relName = `FilRel_${Date.now().toString().slice(-6)}`;
    await navigateTo(page, 'releases');
    await createRelease(page, { name: relName });

    await navigateTo(page, 'board');
    // Create two issues: one assigned to the release, one unassigned
    // Both must use a board-visible status (not 'Open', which is backlog-only)
    await page.click('#add-issue-btn');
    await expect(page.locator('#issue-modal')).toBeVisible();
    const assignedTitle = `WithRel_${relName}`;
    await page.fill('#title', assignedTitle);
    await page.click('#status-trigger');
    await page.click('#status-options .custom-option:has-text("Todo")');
    await page.click('#release-trigger');
    await page.click(`#release-options .custom-option:has-text("${relName}")`);
    await page.click('#save-issue-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    const freeTitle = `NoRel_${relName}`;
    await createIssue(page, { title: freeTitle, status: 'Todo' });

    // Filter by release
    await page.click('#release-filter-btn');
    await page.click(`#release-filter-options .custom-option:has-text("${relName}")`);

    await expect(page.locator(`.card:has-text("${assignedTitle}")`)).toBeVisible();
    await expect(page.locator(`.card:has-text("${freeTitle}")`)).toBeHidden();
  });

  test('"No Release" filter shows only unassigned issues', async ({ page }) => {
    const relName = `NoRelFil_${Date.now().toString().slice(-5)}`;
    await navigateTo(page, 'releases');
    await createRelease(page, { name: relName });

    await navigateTo(page, 'board');
    const assignedTitle = `WithNR_${relName}`;
    await page.click('#add-issue-btn');
    await expect(page.locator('#issue-modal')).toBeVisible();
    await page.fill('#title', assignedTitle);
    await page.click('#status-trigger');
    await page.click('#status-options .custom-option:has-text("Todo")');
    await page.click('#release-trigger');
    await page.click(`#release-options .custom-option:has-text("${relName}")`);
    await page.click('#save-issue-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    const freeTitle = `FreeNR_${relName}`;
    await createIssue(page, { title: freeTitle, status: 'Todo' });

    // Filter by "No Release"
    await page.click('#release-filter-btn');
    await page.click('#release-filter-options .custom-option:has-text("No Release")');

    await expect(page.locator(`.card:has-text("${freeTitle}")`)).toBeVisible();
    await expect(page.locator(`.card:has-text("${assignedTitle}")`)).toBeHidden();
  });

  test('clear release filter restores all issues', async ({ page }) => {
    const relName = `ClearFil_${Date.now().toString().slice(-5)}`;
    await navigateTo(page, 'releases');
    await createRelease(page, { name: relName });

    await navigateTo(page, 'board');
    const assignedTitle = `WithCl_${relName}`;
    await page.click('#add-issue-btn');
    await expect(page.locator('#issue-modal')).toBeVisible();
    await page.fill('#title', assignedTitle);
    await page.click('#status-trigger');
    await page.click('#status-options .custom-option:has-text("Todo")');
    await page.click('#release-trigger');
    await page.click(`#release-options .custom-option:has-text("${relName}")`);
    await page.click('#save-issue-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    const unassignedTitle = `FreeCl_${relName}`;
    await createIssue(page, { title: unassignedTitle, status: 'Todo' });

    // Apply filter then clear it
    await page.click('#release-filter-btn');
    await page.click(`#release-filter-options .custom-option:has-text("${relName}")`);
    await expect(page.locator(`.card:has-text("${unassignedTitle}")`)).toBeHidden();

    await page.locator('#release-filter-btn .toolbar-icon-clear').click();

    // Both issues should be visible again
    await expect(page.locator(`.card:has-text("${assignedTitle}")`)).toBeVisible();
    await expect(page.locator(`.card:has-text("${unassignedTitle}")`)).toBeVisible();
    await expect(page.locator('#release-filter-btn')).toContainText('Release');
  });

  test('release search filters release cards', async ({ page }) => {
    await navigateTo(page, 'releases');
    const nameA = `SearchA_${Date.now().toString().slice(-5)}`;
    const nameB = `SearchB_${Date.now().toString().slice(-5)}`;
    await createRelease(page, { name: nameA });
    await createRelease(page, { name: nameB });

    await page.fill('#release-search-input', 'SearchA');

    await expect(page.locator(`.release-row:has-text("${nameA}")`)).toBeVisible();
    await expect(page.locator(`.release-row:has-text("${nameB}")`)).toBeHidden();
  });

  test('release owner filter — assigned to me', async ({ page }) => {
    await navigateTo(page, 'releases');
    const ownedName = `MineRel_${Date.now().toString().slice(-5)}`;
    const unownedName = `OtherRel_${Date.now().toString().slice(-5)}`;
    await createRelease(page, { name: ownedName, ownerText: 'Assign to me' });
    await createRelease(page, { name: unownedName });

    // Filter by "me" using the user filter button (on releases view this shows "My Releases")
    await page.click('#user-filter-btn');
    await page.click('#user-filter-options .custom-option:has-text("My Releases")');

    await expect(page.locator(`.release-row:has-text("${ownedName}")`)).toBeVisible();
    await expect(page.locator(`.release-row:has-text("${unownedName}")`)).toBeHidden();
  });
});

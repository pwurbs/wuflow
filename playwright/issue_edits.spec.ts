import { test, expect } from './fixtures';
import { createIssue, createIssueViaAPI, createRelease, expectQuickTooltip, navigateTo, openIssueByTitle, selectPriority, selectStatus, waitForIssueSave, waitForToast, isoDateFromToday } from './helpers/test-utils';

const DEFAULT_PROJECT_ID = 1;

test.describe('Issue Edit Operations', () => {
  test.beforeEach(async ({ page, login }) => {
    await login();
  });

  test('edit issue description', async ({ page }) => {
    // Create an issue
    await createIssue(page, { title: 'Edit Description Issue', status: 'Todo' });

    // Open the issue
    await openIssueByTitle(page, 'Edit Description Issue');

    // Click on description preview to enable inline editing
    await page.click('#description-preview');

    // Fill in new description
    const newDescription = 'This is the updated description';
    await page.fill('#description-editor', newDescription);

    // Click save on inline edit
    await page.click('#desc-save-btn');

    // Close modal
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Reopen and verify the description was saved
    await openIssueByTitle(page, 'Edit Description Issue');
    await expect(page.locator('#description-editor')).toHaveValue(newDescription);
    await expect(page.locator('#description-preview')).toContainText(newDescription);
  });

  test('table toolbar button inserts GFM table and renders it in preview', async ({ page }) => {
    const title = `Table-Test-${Date.now()}`;
    await createIssue(page, { title, status: 'Todo' });
    await openIssueByTitle(page, title);

    // Enter inline edit mode for the description
    await page.click('#description-preview');
    await page.waitForSelector('#description-editor:not([disabled])');

    // Click the table toolbar button
    await page.click('button[data-md="table"]');

    // The textarea should now contain the table template
    const editorValue = await page.locator('#description-editor').inputValue();
    expect(editorValue).toContain('| Header 1 | Header 2 | Header 3 |');
    expect(editorValue).toContain('| --- | --- | --- |');
    expect(editorValue).toContain('| Cell | Cell | Cell |');

    // Save the description
    await page.click('#desc-save-btn');

    // Close and reopen so the persisted description is fetched fresh
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();
    await openIssueByTitle(page, title);

    // The preview should render a <table> with the expected header and cell text
    const preview = page.locator('#description-preview');
    await expect(preview.locator('table')).toHaveCount(1);
    await expect(preview.locator('th').first()).toHaveText('Header 1');
    await expect(preview.locator('td').first()).toHaveText('Cell');
  });

  test('#id in the description opens the issue in a new tab without starting to edit', async ({ page }) => {
    const targetTitle = 'Description Reference Target';
    const targetId = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, targetTitle, { status: 'Todo' });
    const sourceId = await createIssueViaAPI(page.request, DEFAULT_PROJECT_ID, 'Description Reference Source', {
      status: 'Todo',
      description: `Depends on #${targetId}`,
    });
    await page.goto(`/issues/${sourceId}`);

    const reference = page.locator('#description-preview a');
    await expect(reference).toHaveText(`#${targetId}`);
    await expect(reference).toHaveAttribute('href', `/issues/${targetId}`);
    // In the first line of the description, where a tooltip inside the scrolling area was clipped.
    await expectQuickTooltip(page, reference, targetTitle);

    const opened = page.context().waitForEvent('page');
    await reference.click();
    const tab = await opened;
    await expect(tab).toHaveURL(`/issues/${targetId}`);
    await expect(tab.locator('#title')).toHaveValue(targetTitle);
    await tab.close();

    await expect(page).toHaveURL(`/issues/${sourceId}`);
    await expect(page.locator('#description-editor')).toBeHidden();
  });

  test('change issue status', async ({ page }) => {
    const title = `Status Change Test ${Date.now()} `;
    await createIssue(page, { title, status: 'Todo' });

    // Verify it's in To-Do column
    await expect(page.locator(`.column[data-status="Todo"] .board-card:has-text("${title}")`)).toBeVisible();

    await openIssueByTitle(page, title);

    // Change status to Pending
    await selectStatus(page, 'Pending');

    // Close modal
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Verify it moved to Pending column
    await expect(page.locator(`.column[data-status="Stage1"] .board-card:has-text("${title}")`)).toBeVisible();
  });

  test('change issue priority', async ({ page }) => {
    // Create an issue with normal priority (default)
    await createIssue(page, { title: 'Priority Change Issue', status: 'Todo' });

    // Open the issue
    await openIssueByTitle(page, 'Priority Change Issue');

    // Change priority to High
    await selectPriority(page, 'High');

    // Close modal
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Reopen and verify priority is High
    await openIssueByTitle(page, 'Priority Change Issue');
    await expect(page.locator('#priority-text')).toContainText('High');
  });

  test('add deadline to existing issue', async ({ page }) => {
    // Create an issue without deadline
    await createIssue(page, { title: 'Add Deadline Issue', status: 'Todo' });

    // Open the issue
    await openIssueByTitle(page, 'Add Deadline Issue');
    await expect(page.locator('#issue-id')).toHaveValue(/\d+/);

    // Add deadline
    const deadlineStr = isoDateFromToday(1);

    // Wait for the save (a field change now only re-renders locally; the app-wide
    // issues refresh is deferred until the modal closes, not fired per-field).
    const savePromise = waitForIssueSave(page);

    await page.fill('#deadline', deadlineStr);

    await savePromise;

    // Close modal
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Verify issue appears in unscheduled section of planning panel (no planned date yet)
    await expect(page.locator('#unscheduled-section')).toContainText('Add Deadline Issue');
  });

  test('change existing deadline', async ({ page }) => {
    // Create an issue with deadline
    const initialDeadline = isoDateFromToday(1);

    await createIssue(page, {
      title: 'Change Deadline Issue',
      status: 'Todo',
      deadline: initialDeadline
    });

    // Open the issue
    await openIssueByTitle(page, 'Change Deadline Issue');
    await expect(page.locator('#issue-id')).toHaveValue(/\d+/);

    // Change deadline to a different date
    const newDeadline = isoDateFromToday(7);

    // Wait for the save (a field change now only re-renders locally; the app-wide
    // issues refresh is deferred until the modal closes, not fired per-field).
    const savePromise = waitForIssueSave(page);

    await page.fill('#deadline', newDeadline);

    await savePromise;

    // Close modal
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Reopen and verify new deadline
    await openIssueByTitle(page, 'Change Deadline Issue');
    await expect(page.locator('#issue-id')).toHaveValue(/\d+/);
    const deadlineValue = await page.locator('#deadline').inputValue();
    expect(deadlineValue).toBe(newDeadline);
  });

  test('remove deadline from issue', async ({ page }) => {
    // Create an issue with deadline
    const deadline = isoDateFromToday(1);

    await createIssue(page, {
      title: 'Remove Deadline Issue',
      status: 'Todo',
      deadline: deadline
    });

    // Verify it appears in unscheduled section of planning panel
    await expect(page.locator('#unscheduled-section')).toContainText('Remove Deadline Issue');

    // Open the issue
    await openIssueByTitle(page, 'Remove Deadline Issue');
    await expect(page.locator('#issue-id')).toHaveValue(/\d+/);

    // Clear the deadline — wait for the save (a field change now only re-renders
    // locally; the app-wide issues refresh is deferred until the modal closes).
    const savePromise = waitForIssueSave(page);

    await page.fill('#deadline', '');

    await savePromise;

    // Close modal
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Verify it's removed from unscheduled section (the section itself may be hidden when empty)
    await expect(page.locator('#unscheduled-section').filter({ hasText: 'Remove Deadline Issue' })).toHaveCount(0);
  });

  // Note: Label editing tests removed as the UI doesn't support changing labels
  // after issue creation in the current implementation
});

test.describe('Project change resets project-scoped fields', () => {
  test.beforeEach(async ({ page, login }) => {
    await login();
  });

  test('changing project resets label, release and status to defaults', async ({ page, workerServer }) => {
    // Create a second project
    await navigateTo(page, 'system-settings');
    await page.click('#add-project-btn');
    await expect(page.locator('#project-modal-overlay')).toBeVisible();
    const projectName = `ResetTest_${Date.now().toString().slice(-5)}`;
    await page.fill('#project-name', projectName);
    await page.click('#project-modal-save');
    await expect(page.locator('#project-modal-overlay')).toBeHidden();

    // Create a label in the default project
    await navigateTo(page, 'project-settings');
    await page.click('#project-selector-btn');
    await page.click('#project-selector-options .custom-option:has-text("default")');
    const labelName = `Lbl_${Date.now().toString().slice(-5)}`;
    await page.fill('#ps-new-label-input', labelName);
    await page.press('#ps-new-label-input', 'Enter');
    await expect(page.locator('#ps-labels-list')).toContainText(labelName);

    // Create a release in the default project
    await navigateTo(page, 'releases');
    const relName = `Rel_${Date.now().toString().slice(-5)}`;
    await createRelease(page, { name: relName });
    await waitForToast(page, 'Release created');

    // Create an issue with label, release and a non-Open status
    await navigateTo(page, 'board');
    await createIssue(page, { title: 'ProjectChangeIssue', status: 'Todo', label: labelName });

    // Open the issue and assign the release
    await openIssueByTitle(page, 'ProjectChangeIssue');
    await page.click('#release-trigger');
    await page.click(`#release-options .custom-option:has-text("${relName}")`);
    await waitForToast(page, 'Release updated');

    // Verify label, release and status are set
    await expect(page.locator('#label-text')).toContainText(labelName);
    await expect(page.locator('#release-text')).toContainText(relName);
    await expect(page.locator('#status-text')).toContainText('Todo');

    // Change the project inside the modal — confirm the destructive action
    // and re-authorise it with the admin password
    await page.click('#project-trigger');
    await page.click(`#project-options .custom-option:has-text("${projectName}")`);
    await expect(page.locator('#admin-confirm-modal')).toBeVisible();
    await page.fill('#admin-confirm-password', workerServer.adminPassword);
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/move') && r.request().method() === 'POST'),
      page.click('#admin-confirm-ok-btn'),
    ]);

    // Toast must inform the user about the reset
    await waitForToast(page, 'Project changed');

    // Label, release and status must be reset immediately in the UI
    await expect(page.locator('#label-text')).toContainText('No Label');
    await expect(page.locator('#release-text')).toContainText('No Release');
    await expect(page.locator('#status-text')).toContainText('Open');

    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Issue now belongs to the new project with Open status (backlog) — switch project and view
    await page.click('#project-selector-btn');
    await page.click(`#project-selector-options .custom-option:has-text("${projectName}")`);
    await navigateTo(page, 'backlog');

    // Reopen the issue and confirm the reset values were persisted
    await openIssueByTitle(page, 'ProjectChangeIssue');
    await expect(page.locator('#label-text')).toContainText('No Label');
    await expect(page.locator('#release-text')).toContainText('No Release');
    await expect(page.locator('#status-text')).toContainText('Open');
    await page.click('#done-btn');
  });

  test.describe('Deadline Warnings', () => {
    test('overdue issue deadline shows red in edit modal', async ({ page }) => {
      const title = `Overdue Modal ${Date.now()}`;
      await createIssue(page, { title, status: 'Todo', deadline: '2020-01-01' });
      await openIssueByTitle(page, title);

      await expect(page.locator('#deadline-display')).toHaveClass(/overdue/);
      await page.click('#done-btn');
    });

    test('warning toast shown when issue deadline is set past release date', async ({ page }) => {
      // Use near-future dates so the issue lands in "this week" in planning, not "10+ days away".
      const relDateStr = isoDateFromToday(3);
      const dlDateStr  = isoDateFromToday(6);

      const relName = `RI-${Date.now().toString().slice(-8)}`;
      await navigateTo(page, 'releases');
      await createRelease(page, { name: relName, releaseDate: relDateStr });

      await navigateTo(page, 'board');
      const title = `Issue Release Toast ${Date.now()}`;
      await createIssue(page, { title, status: 'Todo' });
      await openIssueByTitle(page, title);

      // Assign the release
      await page.click('#release-trigger');
      await page.locator(`#release-options .custom-option:has-text("${relName}")`).waitFor({ state: 'visible' });
      // Start waiting before the action: the response can arrive before a wait registered afterwards
      const releaseSaved = waitForIssueSave(page);
      await page.click(`#release-options .custom-option:has-text("${relName}")`);
      await releaseSaved;

      // Set a deadline after the release date — should trigger amber warning toast
      const deadlineSaved = waitForIssueSave(page);
      await page.fill('#deadline', dlDateStr, { force: true });
      await deadlineSaved;

      const toast = page.locator('#notification-toast');
      await expect(toast).toBeVisible();
      await expect(toast).toHaveClass(/warning/);
      await expect(toast).toContainText('Past release date!');

      await page.click('#done-btn');
    });
  });
});

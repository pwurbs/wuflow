import { test, expect } from './fixtures';
import { createIssue, expectQuickTooltip, openIssueByTitle, waitForToast, isoDateFromToday } from './helpers/test-utils';

test.describe('Task (Subtask) Management', () => {
  test.beforeEach(async ({ page, login }) => {
    await login();
  });

  test('tasks section is visible when editing an existing issue', async ({ page }) => {
    // Create an issue first with To-Do status so it's on board
    // Create an issue first with To-Do status so it's on board
    await createIssue(page, { title: 'Issue with Tasks', status: 'Todo' });

    // Open the issue for editing
    await page.click('.card:has-text("Issue with Tasks")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    // Tasks section should be visible
    await expect(page.locator('#tasks-section')).toBeVisible();
  });

  test('add a task to an issue', async ({ page }) => {
    // Create an issue
    // Create an issue
    await createIssue(page, { title: 'Task Test Issue', status: 'Todo' });

    // Open the issue
    await page.click('.card:has-text("Task Test Issue")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    // Add a task
    await page.fill('#new-task-title', 'First Task');
    await page.click('#add-task-btn');

    // Verify task appears in the list (task title is in input value, not text)
    await expect(page.locator('#task-list .task-title-input[value="First Task"]')).toBeVisible();
  });

  test('add a task with deadline', async ({ page }) => {
    // Create an issue
    // Create an issue
    await createIssue(page, { title: 'Task Deadline Issue', status: 'Todo' });

    // Open the issue
    await page.click('.card:has-text("Task Deadline Issue")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    // Add a task with deadline
    await page.fill('#new-task-title', 'Deadline Task');

    // Set task deadline
    const tomorrow = isoDateFromToday(1);
    await page.fill('#new-task-deadline', tomorrow);

    await page.click('#add-task-btn');

    // Verify task appears (check input value)
    await expect(page.locator('#task-list .task-title-input[value="Deadline Task"]')).toBeVisible();
  });

  test('new-task deadline field shows a calendar icon with the date placeholder', async ({ page }) => {
    await createIssue(page, { title: 'Task Date Icon Issue', status: 'Todo' });
    await page.click('.card:has-text("Task Date Icon Issue")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    const display = page.locator('#new-task-deadline-display');
    await expect(display).toHaveText('Select date...');
    const icon = await display.evaluate(el => {
      const style = getComputedStyle(el, '::before');
      return { opacity: style.opacity, width: style.width, cut: el.scrollWidth > el.clientWidth };
    });
    // Full-strength icon, and the placeholder is not cut off in the narrow field
    expect(icon).toEqual({ opacity: '1', width: '14px', cut: false });

    // After adding a task the field returns to its placeholder
    await page.fill('#new-task-title', 'Label Reset Task');
    await page.fill('#new-task-deadline', '2029-01-01', { force: true });
    await expect(display).not.toHaveText('Select date...');
    await page.click('#add-task-btn');
    await expect(page.locator('#task-list .task-title-input[value="Label Reset Task"]')).toBeVisible();
    await expect(display).toHaveText('Select date...');
  });

  test('task rows and the add-task row are as high as the empty comment field', async ({ page }) => {
    const title = `Task Height ${Date.now()}`;
    await createIssue(page, { title, status: 'Todo' });
    await openIssueByTitle(page, title);
    const height = async (selector: string) => (await page.locator(selector).boundingBox())!.height;

    // One task with and one without a deadline: both rows have the height of the field
    await page.fill('#new-task-title', 'Plain Task');
    await page.click('#add-task-btn');
    await expect(page.locator('#task-list .task-item')).toHaveCount(1);
    await page.fill('#new-task-title', 'Dated Task');
    await page.fill('#new-task-deadline', '2029-01-01', { force: true });
    await page.click('#add-task-btn');
    await expect(page.locator('#task-list .task-item')).toHaveCount(2);
    await expect(page.locator('#new-comment-body')).toHaveValue('');
    await expect(page.locator('#new-comment-actions')).toBeHidden();

    const commentField = await height('#new-comment-editor');
    const rows = [
      '#task-list .task-item:nth-child(1)', '#task-list .task-item:nth-child(2)',
      '#new-task-title', '.task-input-date', '#add-task-btn',
    ];
    for (const row of rows) {
      expect(Math.abs(await height(row) - commentField), row).toBeLessThan(0.5);
    }
  });

  test('toggle task completion', async ({ page }) => {
    // Create an issue with a task
    // Create an issue with a task
    await createIssue(page, { title: 'Toggle Task Issue', status: 'Todo' });

    // Open the issue
    await page.click('.card:has-text("Toggle Task Issue")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    // Add a task
    await page.fill('#new-task-title', 'Completable Task');
    await page.click('#add-task-btn');
    await expect(page.locator('#task-list .task-title-input[value="Completable Task"]')).toBeVisible();

    // Find the task checkbox and toggle it
    const taskItem = page.locator('#task-list .task-item').filter({ has: page.locator('.task-title-input[value="Completable Task"]') });
    const checkbox = taskItem.locator('input[type="checkbox"]');

    // Initially unchecked
    await expect(checkbox).not.toBeChecked();

    // Check it
    await checkbox.check();
    await expect(checkbox).toBeChecked();
    // App fill blue, not the browser's default blue
    await expect(checkbox).toHaveCSS('accent-color', 'rgb(47, 99, 176)');
  });

  test('delete a task', async ({ page }) => {
    // Create an issue with a task
    // Create an issue with a task
    await createIssue(page, { title: 'Delete Task Issue', status: 'Todo' });

    // Open the issue
    await page.click('.card:has-text("Delete Task Issue")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    // Add a task
    await page.fill('#new-task-title', 'Task to Delete');
    await page.click('#add-task-btn');
    await expect(page.locator('#task-list .task-title-input[value="Task to Delete"]')).toBeVisible();

    // Find and click delete button on the task
    const taskItem = page.locator('#task-list .task-item').filter({ has: page.locator('.task-title-input[value="Task to Delete"]') });
    await taskItem.locator('.delete-task-btn').click();


    // Handle confirmation dialog
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.click('#confirm-ok-btn');

    // Verify task is removed
    await expect(page.locator('#task-list .task-title-input[value="Task to Delete"]')).toHaveCount(0);
  });

  test('task and planned date buttons explain themselves, and a task is deleted with the keyboard', async ({ page }) => {
    const title = `TaskTips ${Date.now()}`;
    await createIssue(page, { title, status: 'Todo' });
    await openIssueByTitle(page, title);
    await page.fill('#new-task-title', 'Keyboard Task');
    await page.click('#add-task-btn');
    const taskItem = page.locator('#task-list .task-item').filter({ has: page.locator('.task-title-input[value="Keyboard Task"]') });
    await expect(taskItem).toBeVisible();

    // Without a deadline, the date shows only while the task is edited
    await taskItem.locator('.task-title-input').click();
    await expectQuickTooltip(page, taskItem.locator('.task-deadline-container'), 'Set Deadline');
    const deleteBtn = taskItem.getByRole('button', { name: 'Delete Task' });
    await expectQuickTooltip(page, deleteBtn, 'Delete Task');
    await expectQuickTooltip(page, page.getByRole('button', { name: 'Add Date' }), 'Add Date');

    await deleteBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.click('#confirm-ok-btn');
    await expect(taskItem).toHaveCount(0);
  });

  test('edit task deadline', async ({ page }) => {
    // Create an issue with a task
    await createIssue(page, { title: 'Edit Task Deadline Issue', status: 'Todo' });

    // Open the issue
    await page.click('.card:has-text("Edit Task Deadline Issue")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    // Add a task with deadline
    const tomorrow = isoDateFromToday(1);
    await page.fill('#new-task-title', 'Task With Deadline');
    await page.fill('#new-task-deadline', tomorrow);
    await page.click('#add-task-btn');

    // Find the task and its deadline input
    const taskItem = page.locator('#task-list .task-item').filter({
      has: page.locator('.task-title-input[value="Task With Deadline"]')
    });
    const deadlineInput = taskItem.locator('input[type="date"]');

    // Verify initial deadline
    const initialDeadline = await deadlineInput.inputValue();
    expect(initialDeadline).toBe(tomorrow);

    // Change the deadline
    const nextWeek = isoDateFromToday(7);
    await deadlineInput.fill(nextWeek);

    // Verify the deadline was updated
    const updatedDeadline = await deadlineInput.inputValue();
    expect(updatedDeadline).toBe(nextWeek);
  });

  test('remove task deadline', async ({ page }) => {
    // Create an issue with a task
    await createIssue(page, { title: 'Remove Task Deadline Issue', status: 'Todo' });

    // Open the issue
    await page.click('.card:has-text("Remove Task Deadline Issue")');
    await expect(page.locator('#issue-modal')).toBeVisible();

    // Add a task with deadline
    const tomorrow = isoDateFromToday(1);
    await page.fill('#new-task-title', 'Task To Clear Deadline');
    await page.fill('#new-task-deadline', tomorrow);
    await page.click('#add-task-btn');

    // Find the task and its deadline input
    const taskItem = page.locator('#task-list .task-item').filter({
      has: page.locator('.task-title-input[value="Task To Clear Deadline"]')
    });
    const deadlineInput = taskItem.locator('input[type="date"]');

    // Clear the deadline
    await deadlineInput.fill('');

    // Verify the deadline was cleared
    const clearedDeadline = await deadlineInput.inputValue();
    expect(clearedDeadline).toBe('');
  });
  test('should handle task edit behavior (autosave on blur/Done)', async ({ page }) => {
    await createIssue(page, { title: 'Task Edit Behavior Issue', status: 'Todo' });
    await openIssueByTitle(page, 'Task Edit Behavior Issue');

    // Add a task
    await page.fill('#new-task-title', 'Original Task');
    await page.click('#add-task-btn');
    await expect(page.locator('.task-item')).toHaveCount(1);

    // Enter edit mode
    await page.click('.task-title-input');
    await expect(page.locator('.task-item')).toHaveClass(/editing/);

    // Modify task title
    await page.fill('.task-title-input', 'Modified Task');

    // Click outside (modal title) → triggers autosave via blur, no popup
    const savePromise = page.waitForResponse(r =>
      /\/tasks\/\d+$/.test(r.url().split('?')[0]) && r.request().method() === 'PUT'
    );
    await page.click('#modal-title');
    await savePromise;

    // No confirm popup
    await expect(page.locator('#confirm-modal')).toBeHidden();

    // Close modal
    await page.click('#done-btn');
    await expect(page.locator('#issue-modal')).toBeHidden();

    // Reopen and verify the modified task was saved
    await openIssueByTitle(page, 'Task Edit Behavior Issue');
    const taskInput = page.locator('.task-title-input').first();
    await expect(taskInput).toHaveValue('Modified Task');
  });

  test.describe('Task Deadline Warnings', () => {
    test('past task deadline shows red in modal', async ({ page }) => {
      const title = `Task Overdue ${Date.now()}`;
      await createIssue(page, { title, status: 'Todo' });
      await openIssueByTitle(page, title);

      await page.fill('#new-task-title', 'Overdue Task');
      await page.fill('#new-task-deadline', '2020-01-01', { force: true });
      await page.click('#add-task-btn');

      const taskItem = page.locator('#task-list .task-item').filter({
        has: page.locator('.task-title-input[value="Overdue Task"]'),
      });
      await expect(taskItem.locator('.task-deadline-display')).toHaveClass(/overdue/);
      await expectQuickTooltip(page, taskItem.locator('.task-deadline-container'), 'Overdue!');
    });

    test('warning toast shown when creating a task with past deadline', async ({ page }) => {
      const title = `Task Toast ${Date.now()}`;
      await createIssue(page, { title, status: 'Todo' });
      await openIssueByTitle(page, title);

      await page.fill('#new-task-title', 'Late Task');
      await page.fill('#new-task-deadline', '2020-06-01', { force: true });
      await page.click('#add-task-btn');

      await waitForToast(page, 'Overdue!');
      await expect(page.locator('#notification-toast')).toHaveClass(/warning/);
    });

    test('task deadline after issue deadline shows red', async ({ page }) => {
      const title = `Task After Issue DL ${Date.now()}`;
      // Issue deadline: 2028-01-01; task deadline: 2029-01-01 (after issue)
      await createIssue(page, { title, status: 'Todo', deadline: '2028-01-01' });
      await openIssueByTitle(page, title);

      await page.fill('#new-task-title', 'Late Task');
      await page.fill('#new-task-deadline', '2029-01-01', { force: true });
      await page.click('#add-task-btn');

      const taskItem = page.locator('#task-list .task-item').filter({
        has: page.locator('.task-title-input[value="Late Task"]'),
      });
      await expect(taskItem.locator('.task-deadline-display')).toHaveClass(/overdue/);
    });

    test('a done task with a past deadline is not counted when the issue deadline is set', async ({ page }) => {
      const title = `Task Done Late ${Date.now()}`;
      await createIssue(page, { title, status: 'Todo' });
      await openIssueByTitle(page, title);

      await page.fill('#new-task-title', 'Finished Task');
      await page.fill('#new-task-deadline', '2020-01-01', { force: true });
      await page.click('#add-task-btn');
      const taskItem = page.locator('#task-list .task-item').filter({
        has: page.locator('.task-title-input[value="Finished Task"]'),
      });
      const toast = page.locator('#notification-toast');
      const deadline = taskItem.locator('.task-deadline-display');
      await expect(deadline).toHaveClass(/overdue/);

      await page.fill('#deadline', isoDateFromToday(5), { force: true });
      await expect(toast).toHaveText('Deadline updated — 1 late task');
      await expect(toast).toHaveClass(/warning/);

      await taskItem.locator('input[type="checkbox"]').check();
      await expect(toast).toHaveText('Task marked as done');
      await expect(deadline).not.toHaveClass(/overdue/);

      await page.fill('#deadline', isoDateFromToday(6), { force: true });
      await expect(toast).toHaveText('Deadline updated');
      await expect(toast).not.toHaveClass(/warning/);

      await taskItem.locator('input[type="checkbox"]').uncheck();
      await expect(deadline).toHaveClass(/overdue/);
    });
  });
});

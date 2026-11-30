import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderTasks } from '../components/tasks.ts';
import type { TaskCallbacks } from '../components/tasks.ts';
import type { Issue, Task } from '../models.ts';
import { makeIssue, makeTask } from './fixtures.ts';
import * as api from '../api.ts';
import * as utils from '../utils.ts';
import { bySelector } from '../utils.ts';

vi.mock('../api.ts', () => ({
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  createTask: vi.fn()
}));

vi.mock('../utils.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils.ts')>();
  return {
    bySelector: actual.bySelector,
    formatISODate: actual.formatISODate,
    guardSubmit: actual.guardSubmit,
    errorMessage: actual.errorMessage,
    containsTarget: actual.containsTarget,
    showNotification: vi.fn(),
    showConfirm: vi.fn(),
    escapeHtml: vi.fn(s => s),
    initCharCounter: vi.fn(() => ({ show: vi.fn(), hide: vi.fn() })),
    countCodepoints: vi.fn(s => [...s].length),
    getTaskDeadlineStatus: vi.fn(() => ({ late: false })),
    dateYearAccepted: vi.fn(() => true),
  };
});

vi.mock('../drag.ts', () => ({
  setDraggedTask: vi.fn(),
  getDraggedTask: vi.fn()
}));

vi.mock('../state.ts', () => ({
  state: { currentUser: { role: 'admin' } }
}));

vi.mock('../permissions.ts', () => ({
  userCan: vi.fn(() => true),
  ACTION_UPDATE_TASK: 'task:update',
  ACTION_DELETE_TASK: 'task:delete'
}));

describe('Tasks Component', () => {
  let container: HTMLUListElement;
  let tasks: Task[];
  let issue: Issue;
  let callbacks: TaskCallbacks;

  beforeEach(() => {
    container = document.createElement('ul');
    tasks = [
      makeTask({ id: 10, title: 'Task A', done: false, position: 0 }),
      makeTask({ id: 11, title: 'Task B', done: true, position: 1 })
    ];
    issue = makeIssue({
      id: 1,
      project_id: 7,
      tasks
    });
    callbacks = {
      onTaskUpdate: vi.fn(),
      onTaskOrderSave: vi.fn()
    };
    vi.clearAllMocks();
  });

  it('should render tasks sorted by position', () => {
    // Swap positions to test sorting
    tasks[0].position = 1;
    tasks[1].position = 0;

    renderTasks(tasks, container, issue, callbacks);

    const items = container.querySelectorAll<HTMLLIElement>('.task-item');
    expect(items).toHaveLength(2);

    // Task B should be first (pos 0)
    expect(bySelector(items[0], '.task-title-input', HTMLInputElement).value).toBe('Task B');
    expect(items[0].classList.contains('done')).toBe(true);
    expect(bySelector(items[0], 'input[type="checkbox"]', HTMLInputElement).checked).toBe(true);

    // Task A should be second (pos 1)
    expect(bySelector(items[1], '.task-title-input', HTMLInputElement).value).toBe('Task A');
    expect(items[1].classList.contains('done')).toBe(false);
  });

  it('should handle readOnly mode', () => {
    callbacks.readOnly = true;
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const checkbox = bySelector(item, 'input[type="checkbox"]', HTMLInputElement);
    expect(checkbox.disabled).toBe(true);
    expect(item.draggable).toBe(false);
    expect(bySelector(item, '.delete-task-btn').classList.contains('hidden')).toBe(true);
    expect(bySelector(item, '.task-drag-handle').classList.contains('hidden')).toBe(true);
    expect(bySelector(item, '.task-deadline-container').getAttribute('aria-disabled')).toBe('true');
  });

  it('marks the task row busy while its title saves and ignores Escape meanwhile', async () => {
    const { promise: pendingSave, resolve: answerSave } = Promise.withResolvers<Task>();
    vi.mocked(api.updateTask).mockReturnValueOnce(pendingSave);
    renderTasks(tasks, container, issue, callbacks);
    const item = bySelector(container, '.task-item', HTMLLIElement);
    const titleInput = bySelector(item, '.task-title-input', HTMLInputElement);

    titleInput.click();
    titleInput.value = 'Renamed';
    titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(item.getAttribute('aria-busy')).toBe('true');
    titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(titleInput.value).toBe('Renamed');

    answerSave(makeTask());
    await new Promise(process.nextTick);
    await new Promise(process.nextTick);
    expect(item.hasAttribute('aria-busy')).toBe(false);
    expect(item.classList.contains('editing')).toBe(false);
    expect(titleInput.readOnly).toBe(true);
  });

  it('should toggle task status', async () => {
    renderTasks(tasks, container, issue, callbacks);

    const checkbox = bySelector(container, 'input[type="checkbox"]', HTMLInputElement);
    checkbox.checked = !checkbox.checked;
    checkbox.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    expect(api.updateTask).toHaveBeenCalledWith(1, expect.objectContaining({
      id: 10,
      done: true
    }));

    expect(callbacks.onTaskUpdate).toHaveBeenCalled();
  });

  it('should delete task', async () => {
    renderTasks(tasks, container, issue, callbacks);

    vi.mocked(utils.showConfirm).mockResolvedValue(true);

    const deleteBtn = bySelector(container, '.delete-task-btn');
    deleteBtn.click();

    await new Promise(process.nextTick);

    expect(api.deleteTask).toHaveBeenCalledWith(1, 10);
    expect(issue.tasks).toHaveLength(1); // Should be removed from local array
    expect(callbacks.onTaskUpdate).toHaveBeenCalled();
  });

  it('should edit task title inline', async () => {
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Enter edit mode
    input.click();
    expect(item.classList.contains('editing')).toBe(true);

    // Change value and save via Enter key
    input.value = 'Updated Task';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    await new Promise(process.nextTick);

    expect(api.updateTask).toHaveBeenCalledWith(1, expect.objectContaining({
      id: 10,
      title: 'Updated Task'
    }));
    expect(item.classList.contains('editing')).toBe(false);
  });

  it('should cancel edit on empty title', async () => {
    renderTasks(tasks, container, issue, callbacks);
    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    input.click();
    input.value = '';
    input.dispatchEvent(new Event('blur'));

    await new Promise(process.nextTick);

    expect(item.classList.contains('editing')).toBe(false);
    expect(input.value).toBe('Task A'); // Reverted
  });

  it('should update task deadline', async () => {
    renderTasks(tasks, container, issue, callbacks);

    const deadlineInput = bySelector(container, '.task-deadline-input', HTMLInputElement);
    deadlineInput.value = '2023-10-10';
    deadlineInput.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    // The calendar date as picked, without a time that could shift it in another time zone.
    expect(api.updateTask).toHaveBeenCalledWith(issue.id, expect.objectContaining({ deadline: '2023-10-10' }));
    expect(callbacks.onTaskUpdate).toHaveBeenCalled();
  });

  it('does not save a deadline with a year the backend rejects and keeps the stored one in the field', async () => {
    vi.mocked(utils.dateYearAccepted).mockReturnValue(false);
    renderTasks([makeTask({ id: 1, title: 'Dated', deadline: '2023-10-10' })], container, issue, callbacks);
    const deadlineInput = bySelector(container, '.task-deadline-input', HTMLInputElement);
    deadlineInput.value = '0202-10-10';
    deadlineInput.dispatchEvent(new Event('change'));
    await new Promise(process.nextTick);
    expect(utils.dateYearAccepted).toHaveBeenCalledWith('0202-10-10', 'Task deadline');
    expect(api.updateTask).not.toHaveBeenCalled();
    expect(deadlineInput.value).toBe('2023-10-10');
  });

  it('puts a stored deadline into the date input unchanged', () => {
    renderTasks([makeTask({ id: 1, title: 'Dated', deadline: '2023-10-10' })], container, issue, callbacks);
    expect(bySelector(container, '.task-deadline-input', HTMLInputElement).value).toBe('2023-10-10');
  });

  it('shows the deadline with a calendar icon instead of an emoji', async () => {
    renderTasks(tasks, container, issue, callbacks);
    const display = bySelector(container, '.task-deadline-display');

    // No deadline: the icon alone is the trigger for the date picker
    expect(display.querySelector('.icon-calendar')).not.toBeNull();
    expect(display.textContent.trim()).toBe('');

    const deadlineInput = bySelector(container, '.task-deadline-input', HTMLInputElement);
    deadlineInput.value = '2023-10-10';
    deadlineInput.dispatchEvent(new Event('change'));
    await new Promise(process.nextTick);

    expect(display.querySelector('.icon-calendar')).not.toBeNull();
    expect(display.textContent).toBe('Oct 10');
    expect(display.textContent).not.toMatch(/📅/u);
  });

  describe('late deadlines', () => {
    beforeEach(async () => {
      const actual = await vi.importActual<typeof import('../utils.ts')>('../utils.ts');
      vi.mocked(utils.getTaskDeadlineStatus).mockImplementation(actual.getTaskDeadlineStatus);
    });

    const renderTask = (overrides: Partial<Task>) => {
      renderTasks([makeTask({ id: 1, ...overrides })], container, issue, callbacks);
      return {
        display: bySelector(container, '.task-deadline-display'),
        deadlineContainer: bySelector(container, '.task-deadline-container'),
      };
    };

    const toggle = async () => {
      const checkbox = bySelector(container, 'input[type="checkbox"]', HTMLInputElement);
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
    };

    it('marks an overdue open task', () => {
      const { display, deadlineContainer } = renderTask({ deadline: '2000-01-01', done: false });
      expect(display.classList.contains('overdue')).toBe(true);
      expect(deadlineContainer.dataset.tooltip).toBe('Overdue!');
    });

    it('does not mark a done task', () => {
      const { display, deadlineContainer } = renderTask({ deadline: '2000-01-01', done: true });
      expect(display.classList.contains('overdue')).toBe(false);
      expect(deadlineContainer.dataset.tooltip).toBe('Set Deadline');
    });

    it('removes the mark when the task is checked and sets it again when it is reopened', async () => {
      const { display, deadlineContainer } = renderTask({ deadline: '2000-01-01', done: false });

      await toggle();
      expect(display.classList.contains('overdue')).toBe(false);
      expect(deadlineContainer.dataset.tooltip).toBe('Set Deadline');

      await toggle();
      expect(display.classList.contains('overdue')).toBe(true);
      expect(deadlineContainer.dataset.tooltip).toBe('Overdue!');
    });

    it('keeps the mark when checking the task fails', async () => {
      vi.mocked(api.updateTask).mockRejectedValue(new Error('Update failed'));
      const { display } = renderTask({ deadline: '2000-01-01', done: false });
      await toggle();
      expect(utils.showNotification).toHaveBeenCalledWith('Update failed', 'error');
      expect(display.classList.contains('overdue')).toBe(true);
    });

    it.each([
      [false, 'Task deadline updated — Overdue!', 'warning'],
      [true, 'Task deadline updated', 'success'],
    ] as const)('warns about a past deadline only for an open task (done: %s)', async (done, message, type) => {
      renderTask({ done });
      const input = bySelector(container, '.task-deadline-input', HTMLInputElement);
      input.value = '2000-01-01';
      input.dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
      expect(utils.showNotification).toHaveBeenCalledWith(message, type);
    });
  });

  it('should handle keyboard navigation in edit mode', async () => {
    renderTasks(tasks, container, issue, callbacks);
    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    input.click();
    input.value = 'Keyboard Update';

    // Enter to save
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise(process.nextTick);
    expect(api.updateTask).toHaveBeenCalled();

    // Enter again (should be out of edit mode now, but let's re-enter)
    input.click();
    input.value = 'Discarded';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(item.classList.contains('editing')).toBe(false);
    expect(input.value).toBe('Keyboard Update');
  });

  it('should handle drag events', () => {
    renderTasks(tasks, container, issue, callbacks);
    const item = bySelector(container, '.task-item', HTMLLIElement);

    const dragStartEvent = new Event('dragstart');
    Object.assign(dragStartEvent, { dataTransfer: { effectAllowed: '' } });
    item.dispatchEvent(dragStartEvent);
    expect(item.classList.contains('dragging')).toBe(true);

    item.dispatchEvent(new Event('dragend'));
    expect(item.classList.contains('dragging')).toBe(false);
    expect(callbacks.onTaskOrderSave).toHaveBeenCalled();
  });

  it('should call onTaskEditStart when entering edit mode', () => {
    callbacks.onTaskEditStart = vi.fn();
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Enter edit mode
    input.click();

    expect(callbacks.onTaskEditStart).toHaveBeenCalled();
  });

  it('should call onTaskEditEnd when exiting edit mode via Escape key', () => {
    callbacks.onTaskEditEnd = vi.fn();
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Enter edit mode
    input.click();

    // Cancel via Escape
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(callbacks.onTaskEditEnd).toHaveBeenCalled();
  });

  it('should call onTaskEditEnd when exiting edit mode via Enter key', async () => {
    callbacks.onTaskEditEnd = vi.fn();
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Enter edit mode
    input.click();
    input.value = 'New Title';

    // Save via Enter
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    await new Promise(process.nextTick);

    expect(callbacks.onTaskEditEnd).toHaveBeenCalled();
  });

  it('should expose originalTitle in dataset when entering edit mode', () => {
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Should not have dataset before edit mode
    expect(input.dataset.originalTitle).toBeUndefined();

    // Enter edit mode
    input.click();

    // Should expose originalTitle
    expect(input.dataset.originalTitle).toBe('Task A');
  });

  it('should remove originalTitle from dataset when exiting edit mode', () => {
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Enter edit mode
    input.click();
    expect(input.dataset.originalTitle).toBe('Task A');

    // Exit via Escape
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    // Should remove originalTitle
    expect(input.dataset.originalTitle).toBeUndefined();
  });

  it('should auto-save on blur when value changed', async () => {
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Enter edit mode
    input.click();
    input.value = 'Changed Value';

    // Trigger blur
    input.dispatchEvent(new Event('blur'));

    await new Promise(process.nextTick);

    // Should save and exit edit mode
    expect(api.updateTask).toHaveBeenCalledWith(1, expect.objectContaining({
      title: 'Changed Value'
    }));
    expect(item.classList.contains('editing')).toBe(false);
  });

  it('should exit edit mode on blur if value unchanged', () => {
    renderTasks(tasks, container, issue, callbacks);

    const item = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(item, '.task-title-input', HTMLInputElement);

    // Enter edit mode
    input.click();
    expect(item.classList.contains('editing')).toBe(true);

    // Don't change value

    // Trigger blur
    input.dispatchEvent(new Event('blur'));

    // Should exit edit mode
    expect(item.classList.contains('editing')).toBe(false);
  });

  it('should revert checkbox state and show notification on toggle failure', async () => {
    vi.mocked(api.updateTask).mockRejectedValue(new Error('Server error'));
    renderTasks(tasks, container, issue, callbacks);

    const li = bySelector(container, '.task-item', HTMLLIElement);
    const checkbox = bySelector(li, 'input[type="checkbox"]', HTMLInputElement);
    // Task A starts as done: false; simulate checking it
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    expect(issue.tasks?.[0].done).toBe(false); // reverted in local state
    expect(checkbox.checked).toBe(false); // reverted in DOM
    expect(utils.showNotification).toHaveBeenCalledWith('Server error', 'error');
    expect(callbacks.onTaskUpdate).not.toHaveBeenCalled();
  });

  it('should show notification and not remove task on delete failure', async () => {
    vi.mocked(api.deleteTask).mockRejectedValue(new Error('Delete failed'));
    vi.mocked(utils.showConfirm).mockResolvedValue(true);
    renderTasks(tasks, container, issue, callbacks);

    const deleteBtn = bySelector(container, '.delete-task-btn');
    deleteBtn.click();

    await new Promise(process.nextTick);

    expect(api.deleteTask).toHaveBeenCalledWith(1, 10);
    expect(issue.tasks).toHaveLength(2); // not removed on failure
    expect(utils.showNotification).toHaveBeenCalledWith('Delete failed', 'error');
    expect(callbacks.onTaskUpdate).not.toHaveBeenCalled();
  });

  it('should keep the typed title and edit mode open on save failure', async () => {
    vi.mocked(api.updateTask).mockRejectedValue(new Error('Save failed'));
    renderTasks(tasks, container, issue, callbacks);

    const li = bySelector(container, '.task-item', HTMLLIElement);
    const input = bySelector(li, '.task-title-input', HTMLInputElement);

    input.click(); // enter edit mode
    input.value = 'New Title';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    await new Promise(process.nextTick);

    expect(issue.tasks?.[0].title).toBe('Task A'); // reverted in local state
    expect(input.value).toBe('New Title'); // typed text kept so the user can retry
    expect(utils.showNotification).toHaveBeenCalledWith('Save failed', 'error');
    expect(li.classList.contains('editing')).toBe(true); // stays in edit mode so user can retry
  });

  it('should hand its save to onTaskEditStart and share an in-flight save', async () => {
    const { promise: pendingUpdate, resolve: resolveUpdate } = Promise.withResolvers<Task>();
    vi.mocked(api.updateTask).mockReturnValue(pendingUpdate);
    const onTaskEditStart = vi.fn();
    renderTasks(tasks, container, issue, { ...callbacks, onTaskEditStart });

    const input = bySelector(container, '.task-title-input', HTMLInputElement);
    input.click(); // enter edit mode
    const save = onTaskEditStart.mock.calls[0][0];
    input.value = 'New Title';

    const p1 = save();
    const p2 = save();
    expect(p1).toBe(p2);
    resolveUpdate(makeTask());
    expect(await p1).toBe(true);
    expect(api.updateTask).toHaveBeenCalledTimes(1);
  });

  it('should report a failed save as false', async () => {
    vi.mocked(api.updateTask).mockRejectedValue(new Error('Save failed'));
    const onTaskEditStart = vi.fn();
    renderTasks(tasks, container, issue, { ...callbacks, onTaskEditStart });

    const input = bySelector(container, '.task-title-input', HTMLInputElement);
    input.click();
    input.value = 'New Title';

    expect(await onTaskEditStart.mock.calls[0][0]()).toBe(false);
  });

  it('should revert deadline and show notification on deadline update failure', async () => {
    vi.mocked(api.updateTask).mockRejectedValue(new Error('Deadline error'));
    renderTasks(tasks, container, issue, callbacks);

    const deadlineInput = bySelector(container, '.task-deadline-input', HTMLInputElement);
    deadlineInput.value = '2025-01-15';
    deadlineInput.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    expect(utils.showNotification).toHaveBeenCalledWith('Deadline error', 'error');
    // Original task had no deadline, so input is reverted to empty string
    expect(deadlineInput.value).toBe('');
  });
});

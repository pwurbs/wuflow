import { describe, it, expect, vi, beforeEach, afterEach, assert } from 'vitest';
import { setupModal, openModal, closeModal, preventNavigation, closeFromHistory, hasUnsavedText, isIssueModalOpen } from '../components/modal.ts';
import type { ModalRouting } from '../components/modal.ts';
import { renderReleaseOptions, renderLabelOptions, renderProjectOptions, renderAssigneeOptions, renderPriorityOptions } from '../components/issue-dropdowns.ts';
import * as api from '../api.ts';
import { state, setCurrentIssue } from '../state.ts';
import { byId, bySelector } from '../utils.ts';
import * as utils from '../utils.ts';
import * as tasks from '../components/tasks.ts';
import * as activity from '../components/activity.ts';
import type { Issue, StatusConfig, Task } from '../models.ts';
import type { IssueWrite } from '../api.ts';

type UpdateIssueResult = Awaited<ReturnType<typeof api.updateIssue>>;
import { makeIssue, makeLabel, makeProject, makeRelease, makeStatusConfig, makeTask, makeUser, makeUserRef, savedIssue } from './fixtures.ts';
import { mountPage } from './page-markup.ts';

// Provide a localStorage stub for the jsdom environment used by vitest.
const _localStore: Record<string, string> = {};
vi.stubGlobal('localStorage', {
  getItem: (key: string) => _localStore[key] ?? null,
  setItem: (key: string, value: unknown) => { _localStore[key] = String(value); },
  removeItem: (key: string) => { delete _localStore[key]; },
});

// Mock dependencies
vi.mock('../api.ts', () => ({
  createIssue: vi.fn(),
  updateIssue: vi.fn(async () => ({ issue: {}, etag: '"test-etag"', conflict: false })),
  archiveIssue: vi.fn(async () => ({ id: 100, status: 'Archive' })),
  unarchiveIssue: vi.fn(async () => ({ id: 101, status: 'Done' })),
  moveIssue: vi.fn(async () => ({ issue: { id: 1, project_id: 2, label: null, release_id: null, status: 'Open' }, etag: '"move-etag"' })),
  createTask: vi.fn(),
  updateTaskPositions: vi.fn(),
  deleteIssue: vi.fn(),
  fetchLabelsByProject: vi.fn(),
  fetchReleases: vi.fn(async () => []),
  // As the server answers for a project without a saved config (never null).
  fetchStatusConfig: vi.fn(async () => ({ project_id: 1, stage1_name: 'Pending', stage2_name: 'Working', stage3_name: '', stage4_name: '' })),
  fetchUsers: vi.fn(),
  fetchProjects: vi.fn(),
  fetchIssueById: vi.fn(),
  fetchHistory: vi.fn(async () => []),
  fetchComments: vi.fn(async () => [])
}));

vi.mock('../state.ts', () => {
  const mockState = {
    issues: [],
    releases: [],
    statusConfig: null,
    labels: [],
    labelsProjectId: null,
    users: [],
    projects: [],
    currentIssue: null,
    currentUser: { role: 'admin' }
  };
  return {
    state: mockState,
    setCurrentIssue: vi.fn(),
    setReleases: vi.fn(releases => { mockState.releases = releases; }),
    setStatusConfig: vi.fn(cfg => { mockState.statusConfig = cfg; })
  };
});

vi.mock('../utils.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils.ts')>();
  return {
    byId: actual.byId,
    bySelector: actual.bySelector,
    containsTarget: actual.containsTarget,
    errorMessage: actual.errorMessage,
    sortByName: actual.sortByName,
    createOption: actual.createOption,
    showNotification: vi.fn(),
    loadFailureMessage: actual.loadFailureMessage,
    showLoadFailure: vi.fn(),
    showConfirm: vi.fn(),
    updateDateInputStyle: vi.fn(),
    escapeHtml: vi.fn(s => s),
    canArchive: vi.fn(() => ({ allowed: true })),
    initCharCounter: vi.fn(() => ({ show: vi.fn(), hide: vi.fn() })),
    countCodepoints: vi.fn(s => [...s].length),
    getUserInitials: vi.fn(user => {
      if (!user) return '??';
      return ((user.first_name?.[0] || '') + (user.last_name?.[0] || '')).toUpperCase() || '??';
    }),
    getDeadlineStatus: vi.fn(() => ({ late: false })),
    getTaskDeadlineStatus: vi.fn(() => ({ late: false })),
    dateYearAccepted: vi.fn(() => true),
    formatDateTime: vi.fn(dateStr => new Date(dateStr).toISOString()),
    // Default: immediately "confirms" with a fixed password by invoking the
    // caller's onConfirm, mirroring the real dialog's happy path. Override with
    // mockResolvedValue(false) to simulate cancellation.
    promptAdminPasswordConfirmation: vi.fn(async (title, message, onConfirm) => {
      await onConfirm('AdminPass123!');
      return true;
    }),
    // Real implementation — the list auto-continue tests assert on its actual behavior.
    continueListOnEnter: actual.continueListOnEnter,
    formatISODate: actual.formatISODate,
    guardSubmit: actual.guardSubmit,
    markBusy: actual.markBusy,
    setAriaDisabled: actual.setAriaDisabled,
    isErrorToastShown: actual.isErrorToastShown,
    onGuardedSubmit: actual.onGuardedSubmit,
    // Discards without asking; tests that need the question override it.
    confirmDiscard: vi.fn(async () => true)
  };
});

vi.mock('../markdown.ts', () => ({
  renderMarkdown: vi.fn(s => (s ? `<p>${s}</p>` : '')),
  renderMarkdownWithReport: vi.fn(s => ({
    html: s ? `<p>${s}</p>` : '',
    // Let tests mock strippedHTML by throwing something specific in the string, or just default to false
    strippedHTML: s?.includes('<script>') ?? false,
  })),
}));

vi.mock('../components/tasks.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../components/tasks.ts')>(),
  renderTasks: vi.fn()
}));

// Real implementations, spied on so tests can reach the callbacks the modal passes in.
vi.mock('../components/activity.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/activity.ts')>();
  return {
    ...actual,
    loadActivity: vi.fn(actual.loadActivity),
    refreshHistory: vi.fn(actual.refreshHistory),
    getOpenCommentDraft: vi.fn(actual.getOpenCommentDraft),
    setActivityStatusNames: vi.fn(actual.setActivityStatusNames),
  };
});

vi.mock('../drag.ts', () => ({
  getDragAfterTaskElement: vi.fn(),
  getDraggedTask: vi.fn(),
  setDraggedTask: vi.fn()
}));

// Helper function to open modal with proper mocking for existing issues
async function openModalWithMock(issue: Issue | null) {
  if (issue) {
    vi.mocked(api.fetchIssueById).mockResolvedValue({ issue, etag: '"test-etag"' });
  }
  openModal(issue);
  await Promise.resolve(); // lets the background revalidation start
}

// The modal element is reused: leaves it showing the values and buttons of another issue, so a
// test sees whether opening the next one replaces them.
async function openAndCloseOtherIssue() {
  await openModalWithMock(makeIssue({
    id: 99, title: 'Other', status: 'Stage2', priority: 'High', label: makeLabel({ id: 2, name: 'Feature' }),
  }));
  closeModal();
  vi.clearAllMocks();
}

// A save of the open issue that the test answers by hand: answer(etag) lets the server answer
// with the sent fields as the saved issue. It may be called before the save is sent.
function answerByHand() {
  const { promise: etag, resolve: answer } = Promise.withResolvers<string>();
  const save = async (sent: IssueWrite & { id: number }): Promise<UpdateIssueResult> =>
    ({ issue: savedIssue(sent), etag: await etag, conflict: false });
  return { save, answer: (value: string) => answer(value) };
}

// Lets chained promise callbacks (save → state update → re-render) settle.
async function flush() {
  for (let i = 0; i < 5; i++) await new Promise(process.nextTick);
}

// jsdom never lays out content, so scrollHeight/clientHeight/scrollTop must be
// stubbed manually to simulate overflow states in the Scroll Cue tests below.
function setScrollMetrics(el: Element, { scrollHeight, clientHeight, scrollTop }: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true });
  Object.defineProperty(el, 'scrollTop', { value: scrollTop, configurable: true });
}

const rerenderViews = vi.fn();

const SELECTED_PROJECT_CONFIG = makeStatusConfig({ project_id: 1, stage1_name: 'Pending', stage2_name: 'Working' });

// Sets up the modal with the default API answers and an empty state.
function setupModalFixture(rerender = vi.fn(), routing: ModalRouting | null = null) {
  mountPage('#issue-modal', '#notification-toast', '.left-menu');

  vi.mocked(api.fetchLabelsByProject).mockResolvedValue([makeLabel({ id: 1, name: 'Bug' }), makeLabel({ id: 2, name: 'Feature' })]);
  vi.mocked(api.fetchUsers).mockResolvedValue([makeUser({ id: 1, first_name: 'Test', last_name: 'User', active: true })]);
  vi.mocked(api.fetchProjects).mockResolvedValue([makeProject({ id: 1, name: 'default' })]);
  vi.mocked(api.updateIssue).mockImplementation(async (sent) => ({ issue: savedIssue(sent), etag: '"updated-etag"', conflict: false }));
  state.currentIssue = null;
  state.currentUser = makeUser({ id: 100, role: 'admin' });
  // As after refreshApp: project 1 (the default issue's) is selected and its options cached.
  // Issues of other projects load their own options (see "Project context" below).
  state.selectedProjectId = 1;
  state.releases = [];
  state.statusConfig = SELECTED_PROJECT_CONFIG;
  state.labels = [makeLabel({ id: 1, name: 'Bug' }), makeLabel({ id: 2, name: 'Feature' })];
  state.labelsProjectId = 1;
  state.users = [];
  state.projects = [];
  vi.mocked(setCurrentIssue).mockImplementation((val) => { state.currentIssue = val; });
  // The new-issue form starts in the project chosen last; each test starts in the default one.
  localStorage.removeItem('wuflow_selectedProjectId');

  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollTo = vi.fn();
  HTMLInputElement.prototype.reportValidity = vi.fn();

  setupModal(vi.fn(), rerender, routing);
  // modal.ts keeps the open issue and editors in module state; start every test with the
  // modal closed, as the app does, and without the calls that closing made.
  closeModal();
  vi.clearAllMocks();
}

describe('Modal Component', () => {
  beforeEach(() => {
    setupModalFixture(rerenderViews);
  });
  it('should open modal for new issue', async () => {
    await openAndCloseOtherIssue();
    openModal(null);
    expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
    expect(byId('modal-title').textContent).toBe('New Issue');
    expect(byId('save-issue-btn').classList.contains('hidden')).toBe(false);
    expect(setCurrentIssue).toHaveBeenCalledWith(null);
  });

  it('should open modal for existing issue', async () => {
    const issue = makeIssue({
      id: 123,
      title: 'Test Issue',
      description: 'Test Desc',
      status: 'Stage1',
      priority: 'High',
      label: makeLabel({ id: 1, name: 'Bug' }),
      tasks: []
    });

    // Mock fetchIssueById to return this specific issue
    vi.mocked(api.fetchIssueById).mockResolvedValue({ issue, etag: '"test-etag"' });

    openModal(issue);

    expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
    expect(byId('modal-title').textContent).toBe('Issue Details #123');
    expect(byId('title', HTMLInputElement).value).toBe('Test Issue');
    expect(byId('description-editor', HTMLTextAreaElement).value).toBe('Test Desc');
    expect(setCurrentIssue).toHaveBeenCalledWith(issue);
    expect(byId('label-options').textContent).toContain('Bug'); // label options rendered (from the cache)
  });

  it('should close modal and reset state', () => {
    openModal(null);
    closeModal();

    expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    expect(setCurrentIssue).toHaveBeenCalledWith(null);
  });

  it('should create new issue on submit', async () => {
    openModal(null);

    // Fill form
    byId('title', HTMLInputElement).value = 'New Title';
    byId('description-editor', HTMLTextAreaElement).value = 'New Desc';
    byId('status', HTMLInputElement).value = 'Todo';
    byId('priority', HTMLInputElement).value = 'Normal';

    // Mock create response
    vi.mocked(api.createIssue).mockResolvedValue(makeIssue({ id: 99, title: 'New Title' }));

    // Trigger submit
    const form = byId('issue-form');
    form.dispatchEvent(new Event('submit'));

    // Wait for async
    await new Promise(process.nextTick);

    expect(api.createIssue).toHaveBeenCalledWith(1, expect.objectContaining({
      title: 'New Title',
      description: 'New Desc',
      status: 'Todo',
      priority: 'Normal'
    }));

    expect(byId('issue-modal').classList.contains('hidden')).toBe(true); // Should close
  });

  it('creates a new issue only once while the first submit is in flight, with the form greyed out', async () => {
    openModal(null);
    byId('title', HTMLInputElement).value = 'New Title';
    const { promise: pendingCreate, resolve: resolveCreate } = Promise.withResolvers<Issue>();
    vi.mocked(api.createIssue).mockReturnValue(pendingCreate);

    const form = byId('issue-form');
    form.dispatchEvent(new Event('submit'));
    expect(form.getAttribute('aria-busy')).toBe('true');
    // A second submit (e.g. Enter) must not create again.
    form.dispatchEvent(new Event('submit'));

    resolveCreate(makeIssue({ id: 99, title: 'New Title' }));
    await new Promise(process.nextTick);

    expect(api.createIssue).toHaveBeenCalledTimes(1);
    expect(form.hasAttribute('aria-busy')).toBe(false);
  });

  it('should update existing issue on status change (inline save)', async () => {
    const issue = makeIssue({ id: 1, title: 'Old', status: 'Open' });
    await openModalWithMock(issue);

    // Simulate status change
    const statusSelect = byId('status', HTMLInputElement);
    statusSelect.value = 'Done';
    statusSelect.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
      id: 1,
      status: 'Done'
    }), expect.any(String));
    expect(utils.showNotification).toHaveBeenCalled();
  });

  it('should handle task creation', async () => {
    const issue = makeIssue({ id: 1, project_id: 7, title: 'Task Parent', tasks: [] });
    await openModalWithMock(issue);

    byId('new-task-title', HTMLInputElement).value = 'Subtask 1';

    vi.mocked(api.createTask).mockResolvedValue(makeTask({ id: 101, title: 'Subtask 1', done: false }));
    const historyCallsBeforeAdd = vi.mocked(api.fetchHistory).mock.calls.length;

    // Click add
    byId('add-task-btn').click();

    await new Promise(process.nextTick);

    expect(api.createTask).toHaveBeenCalledWith(1, expect.objectContaining({
      title: 'Subtask 1',
      issue_id: 1
    }));
    expect(tasks.renderTasks).toHaveBeenCalled();
    // Adding a task must refresh the History tab immediately, same as every
    // other task/field mutation, instead of only showing up on modal reopen.
    expect(vi.mocked(api.fetchHistory).mock.calls.length).toBeGreaterThan(historyCallsBeforeAdd);
  });

  it('creates a task only once while the first submit is in flight, with the task form greyed out', async () => {
    const issue = makeIssue({ id: 1, project_id: 7, title: 'Task Parent', tasks: [] });
    await openModalWithMock(issue);
    const { promise: pendingCreate, resolve: resolveCreate } = Promise.withResolvers<Task>();
    vi.mocked(api.createTask).mockReturnValue(pendingCreate);

    const titleInput = byId('new-task-title', HTMLInputElement);
    const addBtn = byId('add-task-btn');
    const group = addBtn.closest('.input-group');
    assert(group);
    titleInput.value = 'Subtask 1';
    addBtn.click();
    expect(group.getAttribute('aria-busy')).toBe('true');
    // Enter must not create again.
    titleInput.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', cancelable: true }));

    resolveCreate(makeTask({ id: 101, title: 'Subtask 1', done: false }));
    await new Promise(process.nextTick);

    expect(api.createTask).toHaveBeenCalledTimes(1);
    expect(group.hasAttribute('aria-busy')).toBe(false);
  });

  it('should delete issue after confirmation', async () => {
    const issue = makeIssue({ id: 99, title: 'To Delete' });
    await openModalWithMock(issue);

    byId('delete-issue-btn').click();
    await new Promise(process.nextTick);

    expect(utils.promptAdminPasswordConfirmation).toHaveBeenCalled();
    expect(api.deleteIssue).toHaveBeenCalledWith(99, 'AdminPass123!');
    expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
  });

  it('should archive issue after confirmation', async () => {
    const issue = makeIssue({ id: 100, title: 'To Archive', status: 'Open' });
    await openModalWithMock(issue);

    vi.mocked(utils.showConfirm).mockResolvedValue(true);

    byId('archive-issue-btn').click();
    await new Promise(process.nextTick);

    expect(utils.showConfirm).toHaveBeenCalled();
    expect(api.archiveIssue).toHaveBeenCalledWith(100);
    expect(utils.showNotification).toHaveBeenCalledWith('Issue archived');
    expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
  });
  it.each([
    ['archive', { status: 'Done' }, 'archiveIssue'],
    ['unarchive', { status: 'Archive' }, 'unarchiveIssue'],
  ] as const)('should let a queued field save finish before the %s closes the modal', async (action, fields, apiFn) => {
    const issue = makeIssue({ id: 100, title: 'Queued', priority: 'Normal', ...fields });
    await openModalWithMock(issue);
    vi.mocked(utils.canArchive).mockReturnValue({ allowed: true });
    vi.mocked(utils.showConfirm).mockResolvedValue(true);
    vi.mocked(api[apiFn]).mockResolvedValue(makeIssue({ id: 100 }));

    const resolveFieldSave = answerByHand();
    vi.mocked(api.updateIssue).mockImplementationOnce(resolveFieldSave.save);
    const prioritySelect = byId('priority', HTMLInputElement);
    prioritySelect.value = 'High';
    prioritySelect.dispatchEvent(new Event('change'));
    await new Promise(process.nextTick);

    byId(`${action}-issue-btn`).click();
    await new Promise(process.nextTick);
    expect(api[apiFn]).not.toHaveBeenCalled();

    resolveFieldSave.answer('"e2"');
    await new Promise(process.nextTick);
    await new Promise(process.nextTick);

    expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ id: 100, priority: 'High' }), expect.any(String));
    expect(api[apiFn]).toHaveBeenCalledWith(100);
    expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
  });

  it('should drag and drop task', async () => {
    // Mock drag utils
    const mockTask = document.createElement('div');
    mockTask.className = 'task-item';

    // Import drag mock to set return values if needed, or use the vi.mocked helper if available. 
    // Since we mocked the module, we can access the mock functions.
    // However, we didn't import the mock functions in this test file directly from the mocked module instance.
    // But we did: `import * as tasks from ...` but drag is mocked separate.
    // We need to import the mocked module to manipulate it?
    // Actually we can just rely on the event listeners calling the global mock.

    const dragModule = await import('../drag.ts');
    vi.mocked(dragModule.getDraggedTask).mockReturnValue(mockTask);
    vi.mocked(dragModule.getDragAfterTaskElement).mockReturnValue(null); // Append to end

    const taskList = byId('task-list');

    // Simulate dragover
    const dragEvent = new Event('dragover');
    Object.defineProperty(dragEvent, 'clientY', { value: 100 });
    taskList.dispatchEvent(dragEvent);

    expect(dragModule.getDraggedTask).toHaveBeenCalled();
    expect(taskList.contains(mockTask)).toBe(true);
  });

  it('should handle dropdown interaction', async () => {
    openModal(null);

    // Simulate clicking the status trigger to open dropdown
    const statusTrigger = byId('status-trigger');
    const statusOptions = byId('status-options');
    statusTrigger.click();
    expect(statusOptions.classList.contains('hidden')).toBe(false);

    // Click an option (e.g. 'Working')
    // We need to find the element containing 'Working' - it's dynamically rendered
    // renderStatusOptions is called in openModal
    const option = Array.from(statusOptions.querySelectorAll<HTMLElement>('.custom-option')).find(c => c.textContent === 'Working');
    assert(option);

    option.click();

    const statusInput = byId('status', HTMLInputElement);
    const statusText = byId('status-text');

    expect(statusInput.value).toBe('Stage2');
    expect(statusText.textContent).toBe('Working');
    expect(statusOptions.classList.contains('hidden')).toBe(true);
  });

  it('should handle inline title editing keys', async () => {
    const issue = makeIssue({ id: 1, title: 'Original', status: 'Open' });
    await openModalWithMock(issue);

    const titleInput = byId('title', HTMLInputElement);
    // Enter edit mode
    titleInput.click();
    expect(titleInput.classList.contains('inline-editing')).toBe(true);

    // Change value
    titleInput.value = 'New Title';

    // Press Enter
    titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    await new Promise(process.nextTick);

    expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
      title: 'New Title'
    }), expect.any(String));
    expect(titleInput.classList.contains('inline-editing')).toBe(false);
  });

  it('should update description preview on input', () => {
    openModal(null);
    const editor = byId('description-editor', HTMLTextAreaElement);
    const preview = byId('description-preview');

    editor.value = '**bold text**';
    editor.dispatchEvent(new InputEvent('input'));

    // renderMarkdown is mocked as s => `<p>${s}</p>`
    expect(preview.innerHTML).toBe('<p>**bold text**</p>');
  });

  it('should handle toolbar button click for basic styles', async () => {
    openModal(null);
    const editor = byId('description-editor', HTMLTextAreaElement);

    editor.value = 'hello';
    editor.selectionStart = 0;
    editor.selectionEnd = 5;

    const boldBtn = bySelector(document, '.editor-btn[data-md="bold"]', HTMLButtonElement);
    boldBtn.click();

    expect(editor.value).toBe('**hello**');
  });

  it('should handle toolbar button click for h1 and h2', async () => {
    openModal(null);
    const editor = byId('description-editor', HTMLTextAreaElement);

    // Test H1
    editor.value = 'heading';
    editor.selectionStart = 0;
    editor.selectionEnd = 7;
    const h1Btn = bySelector(document, '.editor-btn[data-md="h1"]');
    h1Btn.click();
    expect(editor.value).toBe('# heading');

    // Test H2
    editor.value = 'heading';
    editor.selectionStart = 0;
    editor.selectionEnd = 7;
    const h2Btn = bySelector(document, '.editor-btn[data-md="h2"]');
    h2Btn.click();
    expect(editor.value).toBe('## heading');
  });

  it('should handle toolbar button click for code inline vs block', async () => {
    openModal(null);
    const editor = byId('description-editor', HTMLTextAreaElement);
    const codeBtn = bySelector(document, '.editor-btn[data-md="code"]');

    // Test inline code
    editor.value = 'let x = 1;';
    editor.selectionStart = 0;
    editor.selectionEnd = 10;
    codeBtn.click();
    expect(editor.value).toBe('`let x = 1;`');

    // Test code block
    editor.value = 'let x = 1;\nlet y = 2;';
    editor.selectionStart = 0;
    editor.selectionEnd = 21;
    codeBtn.click();
    expect(editor.value).toBe('```\nlet x = 1;\nlet y = 2;\n```');
  });

  it('should insert table template at start of empty editor', () => {
    openModal(null);
    const editor = byId('description-editor', HTMLTextAreaElement);
    const tableBtn = bySelector(document, '.editor-btn[data-md="table"]');

    editor.value = '';
    editor.selectionStart = 0;
    editor.selectionEnd = 0;
    tableBtn.click();

    const expected = '| Header 1 | Header 2 | Header 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n';
    expect(editor.value).toBe(expected);
    // Cursor lands after "| " — position 2
    expect(editor.selectionStart).toBe(2);
    expect(editor.selectionEnd).toBe(2);
  });

  it('should prepend newline when inserting table after non-newline content', () => {
    openModal(null);
    const editor = byId('description-editor', HTMLTextAreaElement);
    const tableBtn = bySelector(document, '.editor-btn[data-md="table"]');

    editor.value = 'existing text';
    editor.selectionStart = 13;
    editor.selectionEnd = 13;
    tableBtn.click();

    expect(editor.value).toBe('existing text\n| Header 1 | Header 2 | Header 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n');
    // Cursor lands after the injected "\n| " — offset 13 + 1 (prefix) + 2 = 16
    expect(editor.selectionStart).toBe(16);
  });

  it('should not prepend extra newline when cursor is already at a line start', () => {
    openModal(null);
    const editor = byId('description-editor', HTMLTextAreaElement);
    const tableBtn = bySelector(document, '.editor-btn[data-md="table"]');

    editor.value = 'line one\n';
    editor.selectionStart = 9; // right after the \n
    editor.selectionEnd = 9;
    tableBtn.click();

    expect(editor.value).toBe('line one\n| Header 1 | Header 2 | Header 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |\n');
    // No extra newline prefix — cursor is 9 + 0 + 2 = 11
    expect(editor.selectionStart).toBe(11);
  });

  it('should update preview after inserting table', () => {
    openModal(null);
    const preview = byId('description-preview');
    const editor = byId('description-editor', HTMLTextAreaElement);
    const tableBtn = bySelector(document, '.editor-btn[data-md="table"]');

    editor.value = '';
    editor.selectionStart = 0;
    editor.selectionEnd = 0;
    tableBtn.click();

    // renderMarkdown mock wraps input in <p>…</p>
    expect(preview.innerHTML).not.toBe('');
  });

  it('should toggle edit and preview modes and disable toolbar', () => {
    openModal(null);
    const editor = byId('description-editor');
    const preview = byId('description-preview');
    const toggleBtn = byId('md-preview-toggle');
    const boldBtn = bySelector(document, '.editor-btn[data-md="bold"]', HTMLButtonElement);

    // Initially in edit mode
    expect(preview.classList.contains('hidden')).toBe(true);
    expect(editor.classList.contains('hidden')).toBe(false);
    expect(toggleBtn.classList.contains('active')).toBe(false);
    expect(boldBtn.disabled).toBeFalsy();

    // Switch to preview mode
    toggleBtn.click();

    expect(preview.classList.contains('hidden')).toBe(false);
    expect(editor.classList.contains('hidden')).toBe(true);
    expect(toggleBtn.classList.contains('active')).toBe(true);
    expect(boldBtn.disabled).toBe(true);
    expect(boldBtn.classList.contains('disabled')).toBe(true);

    // Switch back to edit mode
    toggleBtn.click();

    expect(preview.classList.contains('hidden')).toBe(true);
    expect(editor.classList.contains('hidden')).toBe(false);
    expect(toggleBtn.classList.contains('active')).toBe(false);
    expect(boldBtn.disabled).toBe(false);
    expect(boldBtn.classList.contains('disabled')).toBe(false);
  });

  it('leaves the preview mode when the modal is opened again', () => {
    openModal(null);
    const toggleBtn = byId('md-preview-toggle');
    const boldBtn = bySelector(document, '.editor-btn[data-md="bold"]', HTMLButtonElement);
    toggleBtn.click();
    expect(boldBtn.disabled).toBe(true);

    openModal(null);

    expect(toggleBtn.classList.contains('active')).toBe(false);
    expect(byId('description-preview').classList.contains('active')).toBe(false);
    expect(boldBtn.disabled).toBe(false);
    expect(boldBtn.classList.contains('disabled')).toBe(false);
  });

  it('should handle custom date input click', () => {
    openModal(null);

    const wrapper = document.createElement('div');
    wrapper.className = 'custom-date-input';
    const input = document.createElement('input');
    input.type = 'date';
    input.showPicker = vi.fn();
    wrapper.appendChild(input);
    document.body.appendChild(wrapper);

    // Re-run setup to attach listeners to new elements
    setupModal(vi.fn(), vi.fn());

    wrapper.click();
    expect(input.showPicker).toHaveBeenCalled();
  });

  describe('Helper Functions Coverage', () => {
    it('should render modal dropdowns with issue data', async () => {
      const issue = makeIssue({
        id: 1,
        status: 'Stage2',
        priority: 'High',
        label: makeLabel({ id: 2, name: 'Feature' })
      });

      await openModalWithMock(issue);

      expect(byId('status', HTMLInputElement).value).toBe('Stage2');
      expect(byId('status-text').textContent).toBe('Working');
      expect(byId('priority', HTMLInputElement).value).toBe('High');
      expect(byId('priority-text').textContent).toBe('High');
      expect(byId('label-select', HTMLInputElement).value).toBe('2');
      expect(byId('label-text').textContent).toBe('Feature');
    });

    it('should render modal dropdowns with defaults for new issue', async () => {
      await openAndCloseOtherIssue();
      openModal(null);

      await new Promise(process.nextTick);

      expect(byId('status', HTMLInputElement).value).toBe('Open');
      expect(byId('status-text').textContent).toBe('Open');
      expect(byId('priority', HTMLInputElement).value).toBe('Normal');
      expect(byId('priority-text').textContent).toBe('Normal');
      expect(byId('label-select', HTMLInputElement).value).toBe('');
      expect(byId('label-text').textContent).toBe('No Label');
    });

    it('should disable project trigger for RoleUser editing an existing issue', async () => {
      state.currentUser = makeUser({ id: 100, role: 'user' });
      const issue = makeIssue({ id: 1, status: 'Open', priority: 'Normal', label: null });
      await openModalWithMock(issue);
      expect(byId('project-trigger', HTMLButtonElement).disabled).toBe(true);
    });

    it('should enable project trigger for RoleAdmin editing an existing issue', async () => {
      state.currentUser = makeUser({ id: 100, role: 'admin' });
      const issue = makeIssue({ id: 1, status: 'Open', priority: 'Normal', label: null });
      await openModalWithMock(issue);
      expect(byId('project-trigger', HTMLButtonElement).disabled).toBe(false);
    });

    it('should setup edit modal button visibility', async () => {
      const issue = makeIssue({
        id: 5,
        title: 'Edit Test',
        description: 'Edit Desc',
        status: 'Todo',
        tasks: [],
        created_at: '2024-01-15T10:00:00Z',
        updated_at: '2024-01-16T15:30:00Z'
      });

      await openModalWithMock(issue);

      expect(byId('modal-title').textContent).toBe('Issue Details #5');
      expect(byId('delete-issue-btn').classList.contains('hidden')).toBe(false);
      expect(byId('done-btn').classList.contains('hidden')).toBe(false);
      expect(byId('save-issue-btn').classList.contains('hidden')).toBe(true);
      expect(byId('archive-issue-btn').classList.contains('hidden')).toBe(false);
      expect(byId('unarchive-issue-btn').classList.contains('hidden')).toBe(true);
    });

    it('should show unarchive button when issue is already archived', async () => {
      const issue = makeIssue({
        id: 99,
        title: 'Archived',
        status: 'Archive',
        tasks: []
      });

      await openModalWithMock(issue);

      expect(byId('archive-issue-btn').classList.contains('hidden')).toBe(true);
      expect(byId('unarchive-issue-btn').classList.contains('hidden')).toBe(false);
    });

    it('should unarchive issue after confirmation', async () => {
      const issue = makeIssue({ id: 101, title: 'To Unarchive', status: 'Archive' });
      await openModalWithMock(issue);

      vi.mocked(utils.showConfirm).mockResolvedValue(true);

      byId('unarchive-issue-btn').click();
      await new Promise(process.nextTick);

      expect(utils.showConfirm).toHaveBeenCalled();
      expect(api.unarchiveIssue).toHaveBeenCalledWith(101);
      expect(utils.showNotification).toHaveBeenCalledWith('Issue unarchived');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    });

    it('should set read-only mode for archived issues', async () => {
      const issue = makeIssue({
        id: 102,
        title: 'Read Only',
        status: 'Archive',
        tasks: []
      });

      await openModalWithMock(issue);

      expect(byId('modal-title').textContent).toBe('Archived Issue #102');

      const titleInput = byId('title');
      const descEditor = byId('description-editor');
      const taskForm = byId('task-form-container');

      // Attempt to Enter Title Edit
      titleInput.click();
      expect(titleInput.classList.contains('inline-editing')).toBe(false);

      // Attempt to Enter Desc Edit
      descEditor.click();
      const descContainer = bySelector(document, '.editor-container');
      expect(descContainer.classList.contains('inline-editing')).toBe(false);

      // Task Form Hidden
      expect(taskForm.classList.contains('hidden')).toBe(true);

      // Title and description are greyed out and never get the edit look
      expect(titleInput.classList.contains('read-only-text')).toBe(true);
      expect(titleInput.classList.contains('inline-editable')).toBe(false);
      expect(titleInput.getAttribute('aria-disabled')).toBe('true');
      expect(descContainer.classList.contains('read-only-text')).toBe(true);
      expect(descContainer.getAttribute('aria-disabled')).toBe('true');

      // Dates and dropdowns are inactive
      for (const id of ['deadline', 'planned-dates-container']) {
        expect(byId(id).closest('.custom-date-input')?.getAttribute('aria-disabled')).toBe('true');
      }
      document.querySelectorAll<HTMLButtonElement>('.custom-select-trigger').forEach(trigger => expect(trigger.disabled).toBe(true));
    });

    it('should setup new modal with correct button visibility', async () => {
      await openAndCloseOtherIssue();
      openModal(null);

      expect(byId('modal-title').textContent).toBe('New Issue');
      expect(byId('delete-issue-btn').classList.contains('hidden')).toBe(true);
      expect(byId('save-issue-btn').classList.contains('hidden')).toBe(false);
      expect(byId('done-btn').classList.contains('hidden')).toBe(true);
      expect(byId('tasks-section').classList.contains('hidden')).toBe(true);
    });

    it('should toggle inline edit mode on', async () => {
      const issue = makeIssue({ id: 1, title: 'Test', status: 'Todo', tasks: [] });
      await openModalWithMock(issue);

      const titleInput = byId('title', HTMLInputElement);
      const descEditor = byId('description-editor');
      const descContainer = bySelector(document, '.editor-container');

      expect(titleInput.classList.contains('inline-editable')).toBe(true);
      expect(titleInput.readOnly).toBe(true);
      expect(descContainer.classList.contains('inline-editable')).toBe(true);
      expect(descEditor.classList.contains('hidden')).toBe(true);
    });

    it('should toggle inline edit mode off', () => {
      openModal(null);

      const titleInput = byId('title', HTMLInputElement);
      const descEditor = byId('description-editor');
      const descContainer = bySelector(document, '.editor-container');

      expect(titleInput.classList.contains('inline-editable')).toBe(false);
      expect(titleInput.readOnly).toBe(false);
      expect(descContainer.classList.contains('inline-editable')).toBe(false);
      expect(descEditor.classList.contains('hidden')).toBe(false);
    });

    it('should handle issue with null label gracefully', async () => {
      const issue = makeIssue({
        id: 8,
        title: 'No Label',
        status: 'Todo',
        label: null,
        tasks: []
      });

      await openAndCloseOtherIssue();
      await openModalWithMock(issue);

      expect(byId('label-select', HTMLInputElement).value).toBe('');
      expect(byId('label-text').textContent).toBe('No Label');
    });

    it('should render tasks section for edit modal', async () => {
      const issue = makeIssue({
        id: 9,
        title: 'With Tasks',
        status: 'Todo',
        tasks: [makeTask({ id: 1, title: 'Task 1', done: false })]
      });

      await openModalWithMock(issue);

      expect(byId('tasks-section').classList.contains('hidden')).toBe(false);
      expect(tasks.renderTasks).toHaveBeenCalledWith(
        issue.tasks,
        expect.any(Object),
        issue,
        expect.objectContaining({
          onTaskUpdate: expect.any(Function),
          onTaskOrderSave: expect.any(Function)
        })
      );
    });

    it('should set planned_date and deadline for edit modal', async () => {
      const issue = makeIssue({
        id: 10,
        title: 'With Dates',
        status: 'Todo',
        tasks: [],
        planned_dates: ['2024-02-01'],
        deadline: '2024-02-15'
      });

      await openModalWithMock(issue);

      const container = byId('planned-dates-container');
      expect(container.querySelectorAll('.date-chip')).toHaveLength(1);
      expect(bySelector(container, '.date-chip').dataset.date).toBe('2024-02-01');
      expect(byId('deadline', HTMLInputElement).value).toBe('2024-02-15');
      expect(utils.updateDateInputStyle).toHaveBeenCalled();
    });
  });

  describe('Sidebar Immediate Save', () => {
    it('should revert the priority control when the save fails', async () => {
      const issue = makeIssue({ id: 1, priority: 'Normal' });
      await openModalWithMock(issue);
      vi.mocked(api.updateIssue).mockRejectedValueOnce(new Error('Connection to the server failed'));

      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = 'High';
      prioritySelect.dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);

      expect(utils.showNotification).toHaveBeenCalledWith('Connection to the server failed', 'error');
      expect(prioritySelect.value).toBe('Normal');
      expect(byId('priority-text').textContent).toBe('Normal');
    });

    it('should revert the status control when the save fails', async () => {
      const issue = makeIssue({ id: 1, status: 'Todo' });
      await openModalWithMock(issue);
      vi.mocked(api.updateIssue).mockRejectedValueOnce(new Error('offline'));

      const statusSelect = byId('status', HTMLInputElement);
      statusSelect.value = 'Done';
      statusSelect.dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);

      expect(statusSelect.value).toBe('Todo');
    });

    it('should update priority immediately on change', async () => {
      const issue = makeIssue({ id: 1, priority: 'Normal' });
      await openModalWithMock(issue);

      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = 'High';
      prioritySelect.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        id: 1,
        priority: 'High'
      }), expect.any(String));
    });

    // On a slow connection a second field change can start before the first save has
    // answered. Sent in parallel, both would carry the same ETag and the second would fail
    // with a false "modified by another user" conflict.
    it('sends overlapping field saves one after another, each with the ETag of the previous save', async () => {
      const issue = makeIssue({ id: 1, priority: 'Normal', status: 'Todo' });
      await openModalWithMock(issue);
      await flush();
      const answerFirst = answerByHand();
      vi.mocked(api.updateIssue).mockClear();
      vi.mocked(api.updateIssue)
        .mockImplementationOnce(answerFirst.save)
        .mockImplementationOnce(async (sent) => ({ issue: savedIssue(sent), etag: '"etag-3"', conflict: false }));

      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = 'High';
      prioritySelect.dispatchEvent(new Event('change'));
      const statusSelect = byId('status', HTMLInputElement);
      statusSelect.value = 'Done';
      statusSelect.dispatchEvent(new Event('change'));
      await flush();
      expect(api.updateIssue).toHaveBeenCalledTimes(1);

      answerFirst.answer('"etag-2"');
      await flush();
      expect(api.updateIssue).toHaveBeenCalledTimes(2);
      expect(api.updateIssue).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'High', status: 'Done' }), '"etag-2"');
      expect(utils.showConfirm).not.toHaveBeenCalled();
      expect(state.currentIssue).toMatchObject({ priority: 'High', status: 'Done' });
    });

    it('keeps both dates when two planned dates are added before the first save answers', async () => {
      await openModalWithMock(makeIssue({ id: 1, planned_dates: [] }));
      await flush();
      const answerFirst = answerByHand();
      vi.mocked(api.updateIssue).mockClear();
      vi.mocked(api.updateIssue).mockImplementationOnce(answerFirst.save);

      const picker = byId('planned-date-picker', HTMLInputElement);
      picker.value = '2025-05-21';
      picker.dispatchEvent(new Event('change'));
      picker.value = '2025-05-20';
      picker.dispatchEvent(new Event('change'));
      await flush();
      answerFirst.answer('"etag-2"');
      await flush();

      expect(api.updateIssue).toHaveBeenLastCalledWith(expect.objectContaining({ planned_dates: ['2025-05-20', '2025-05-21'] }), '"etag-2"');
      expect(state.currentIssue?.planned_dates).toEqual(['2025-05-20', '2025-05-21']);
    });

    it('drops a queued field save when another issue is opened before it runs', async () => {
      await openModalWithMock(makeIssue({ id: 1, priority: 'Normal', status: 'Todo' }));
      await flush();
      const answerFirst = answerByHand();
      vi.mocked(api.updateIssue).mockClear();
      vi.mocked(api.updateIssue).mockImplementationOnce(answerFirst.save);

      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = 'High';
      prioritySelect.dispatchEvent(new Event('change'));
      const statusSelect = byId('status', HTMLInputElement);
      statusSelect.value = 'Done';
      statusSelect.dispatchEvent(new Event('change')); // queued behind the priority save
      await flush();

      byId('cancel-btn').click();
      await openModalWithMock(makeIssue({ id: 2, priority: 'Normal', status: 'Todo' }));
      answerFirst.answer('"etag-2"');
      await flush();

      expect(api.updateIssue).toHaveBeenCalledTimes(1);
      expect(state.currentIssue).toMatchObject({ id: 2, status: 'Todo' });
    });

    it('should update planned_dates immediately on change via picker', async () => {
      const issue = makeIssue({ id: 1, planned_dates: [] });
      await openModalWithMock(issue);

      const picker = byId('planned-date-picker', HTMLInputElement);
      picker.value = '2025-01-01';
      picker.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        id: 1,
        planned_dates: ['2025-01-01']
      }), expect.any(String));
    });

    describe('date with a year the backend rejects', () => {
      beforeEach(() => { vi.mocked(utils.dateYearAccepted).mockReturnValue(false); });

      it('does not save a planned date', async () => {
        await openModalWithMock(makeIssue({ id: 1, planned_dates: [] }));
        const picker = byId('planned-date-picker', HTMLInputElement);
        picker.value = '0202-01-01';
        picker.dispatchEvent(new Event('change'));
        await new Promise(process.nextTick);
        expect(utils.dateYearAccepted).toHaveBeenCalledWith('0202-01-01', 'Planned date');
        expect(api.updateIssue).not.toHaveBeenCalled();
      });

      it('does not save the deadline and puts the stored one back into the field', async () => {
        await openModalWithMock(makeIssue({ id: 1, deadline: '2026-11-20' }));
        const input = byId('deadline', HTMLInputElement);
        input.value = '0202-11-20';
        input.dispatchEvent(new Event('change'));
        await new Promise(process.nextTick);
        expect(utils.dateYearAccepted).toHaveBeenCalledWith('0202-11-20', 'Deadline');
        expect(api.updateIssue).not.toHaveBeenCalled();
        expect(input.value).toBe('2026-11-20');
      });

      it('does not create the issue', async () => {
        openModal(null);
        byId('title', HTMLInputElement).value = 'New Title';
        byId('deadline', HTMLInputElement).value = '0202-11-20';
        byId('issue-form').dispatchEvent(new Event('submit'));
        await new Promise(process.nextTick);
        expect(utils.dateYearAccepted).toHaveBeenCalledWith('0202-11-20', 'Deadline');
        expect(api.createIssue).not.toHaveBeenCalled();
      });

      it('does not create the task', async () => {
        await openModalWithMock(makeIssue({ id: 1, tasks: [] }));
        byId('new-task-title', HTMLInputElement).value = 'Subtask';
        byId('new-task-deadline', HTMLInputElement).value = '0202-11-20';
        byId('add-task-btn').click();
        await new Promise(process.nextTick);
        expect(utils.dateYearAccepted).toHaveBeenCalledWith('0202-11-20', 'Task deadline');
        expect(api.createTask).not.toHaveBeenCalled();
      });
    });

    it('should update deadline immediately on change', async () => {
      const issue = makeIssue({ id: 1 });
      await openModalWithMock(issue);

      const input = byId('deadline', HTMLInputElement);
      input.value = '2025-12-31';
      input.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        id: 1,
        deadline: '2025-12-31'
      }), expect.any(String));
    });

    it('should save a cleared deadline as null', async () => {
      await openModalWithMock(makeIssue({ id: 1, deadline: '2025-12-31' }));

      const input = byId('deadline', HTMLInputElement);
      input.value = '';
      input.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        id: 1,
        deadline: null
      }), expect.any(String));
    });

    describe('late tasks', () => {
      const LATE: Partial<Task> = { deadline: '2000-01-01', done: false };

      beforeEach(async () => {
        const actualUtils = await vi.importActual<typeof import('../utils.ts')>('../utils.ts');
        vi.mocked(utils.getTaskDeadlineStatus).mockImplementation(actualUtils.getTaskDeadlineStatus);
        const actualTasks = await vi.importActual<typeof tasks>('../components/tasks.ts');
        vi.mocked(tasks.renderTasks).mockImplementation(actualTasks.renderTasks);
      });

      const openWithTasks = (overrides: Partial<Task>[], issue: Partial<Issue> = {}) =>
        openModalWithMock(makeIssue({ id: 1, ...issue, tasks: overrides.map((task, i) => makeTask({ id: i + 1, ...task })) }));

      // The server answers with the sent fields, plus the given ones it fills in itself.
      const answerSave = (filledIn: Partial<Issue> = {}) => {
        vi.mocked(api.updateIssue).mockImplementationOnce(async (sent) => (
          { issue: { ...savedIssue(sent), ...filledIn }, etag: '"e2"', conflict: false }
        ));
      };

      const change = async (id: string, value: string) => {
        const input = byId(id, HTMLInputElement);
        input.value = value;
        input.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(utils.showNotification).toHaveBeenCalled());
        await new Promise(process.nextTick);
      };

      const row = (id: number) => bySelector(byId('task-list'), `.task-item[data-id="${id}"]`);
      const isMarked = (id: number) => bySelector(row(id), '.task-deadline-display').classList.contains('overdue');

      it('does not warn about a done task when the issue deadline changes', async () => {
        await openWithTasks([{ ...LATE, done: true }, {}]);
        answerSave();
        await change('deadline', '2999-01-01');
        expect(utils.showNotification).toHaveBeenCalledWith('Deadline updated', 'success');
      });

      it.each([
        ['1 late task', [LATE, { ...LATE, done: true }]],
        ['2 late tasks', [LATE, { deadline: '2999-12-31' }]],
      ])('warns about %s, without the done ones', async (text, overrides) => {
        await openWithTasks(overrides);
        answerSave();
        await change('deadline', '2999-01-01');
        expect(utils.showNotification).toHaveBeenCalledWith(`Deadline updated — ${text}`, 'warning');
      });

      it('marks the tasks after the new issue deadline', async () => {
        await openWithTasks([{ deadline: '2999-12-31' }, { deadline: '2999-12-31', done: true }, { deadline: '2998-01-01' }]);
        expect(isMarked(1)).toBe(false);
        answerSave();
        await change('deadline', '2999-01-01');
        expect([1, 2, 3].map(isMarked)).toEqual([true, false, false]);
        expect(bySelector(row(1), '.task-deadline-container').dataset.tooltip).toBe('After issue deadline!');
      });

      it('marks the tasks after the date of a newly chosen release', async () => {
        await openWithTasks([{ deadline: '2999-12-31' }, { deadline: '2999-12-31', done: true }]);
        answerSave({ release: makeRelease({ id: 2, release_date: '2999-01-01' }) });
        await change('release-select', '2');
        expect([1, 2].map(isMarked)).toEqual([true, false]);
        expect(bySelector(row(1), '.task-deadline-container').dataset.tooltip).toBe('Past release date!');
      });

      it('removes the mark when the release is cleared', async () => {
        await openWithTasks([{ deadline: '2999-12-31' }], { release_id: 2, release: makeRelease({ id: 2, release_date: '2999-01-01' }) });
        expect(isMarked(1)).toBe(true);
        answerSave({ release: null });
        await change('release-select', '');
        expect(isMarked(1)).toBe(false);
        expect(bySelector(row(1), '.task-deadline-container').dataset.tooltip).toBe('Set Deadline');
      });
    });

    it('should update label immediately on change', async () => {
      const issue = makeIssue({ id: 1, label: null });
      await openModalWithMock(issue);

      const select = byId('label-select', HTMLInputElement);
      select.value = '2'; // ID 2
      select.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        id: 1,
        label: { id: 2 }
      }), expect.any(String));
    });
  });

  describe('Unload Listeners', () => {
    it('should add unload listener when entering inline edit', async () => {
      const addSpy = vi.spyOn(globalThis, 'addEventListener');
      const issue = makeIssue({ id: 1, title: 'Test' });
      await openModalWithMock(issue);

      const titleInput = byId('title');
      titleInput.click();

      expect(addSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    });

    it('should remove unload listener when canceling edit', async () => {
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');
      const issue = makeIssue({ id: 1, title: 'Test' });
      await openModalWithMock(issue);

      const titleInput = byId('title');
      titleInput.click();

      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      expect(removeSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    });
  });

  describe('Scroll Cue', () => {
    it('is hidden when the content does not overflow', () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      const cue = bySelector(document, '.scroll-cue-down');
      setScrollMetrics(scrollEl, { scrollHeight: 200, clientHeight: 200, scrollTop: 0 });

      scrollEl.dispatchEvent(new Event('scroll'));

      expect(cue.classList.contains('visible')).toBe(false);
    });

    it('becomes visible once there is more content below the fold', () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      const cue = bySelector(document, '.scroll-cue-down');
      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 0 });

      scrollEl.dispatchEvent(new Event('scroll'));

      expect(cue.classList.contains('visible')).toBe(true);
    });

    it('hides again once scrolled down to the bottom', () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      const cue = bySelector(document, '.scroll-cue-down');
      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 0 });
      scrollEl.dispatchEvent(new Event('scroll'));
      expect(cue.classList.contains('visible')).toBe(true);

      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 400 });
      scrollEl.dispatchEvent(new Event('scroll'));

      expect(cue.classList.contains('visible')).toBe(false);
    });

    it('re-evaluates when content is added dynamically (e.g. a loaded comment)', async () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      const cue = bySelector(document, '.scroll-cue-down');
      setScrollMetrics(scrollEl, { scrollHeight: 200, clientHeight: 200, scrollTop: 0 });
      scrollEl.dispatchEvent(new Event('scroll'));
      expect(cue.classList.contains('visible')).toBe(false);

      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 0 });
      scrollEl.appendChild(document.createElement('div'));

      // MutationObserver callbacks run as a microtask.
      await Promise.resolve();

      expect(cue.classList.contains('visible')).toBe(true);
    });

    it('is a plain button so clicking it cannot submit the issue form', () => {
      const cue = bySelector(document, '.scroll-cue-down', HTMLButtonElement);

      expect(cue.tagName).toBe('BUTTON');
      expect(cue.type).toBe('button');
    });

    it('jumps to the bottom of the main column when clicked', () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      const cue = bySelector(document, '.scroll-cue-down', HTMLButtonElement);
      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 0 });
      // jsdom does not implement scrollTo.
      scrollEl.scrollTo = vi.fn();

      cue.click();

      expect(scrollEl.scrollTo).toHaveBeenCalledWith({ top: 600, behavior: 'smooth' });
    });

    it('top marker is hidden at the top and shown once scrolled down', () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      const up = bySelector(document, '.scroll-cue-up');
      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 0 });
      scrollEl.dispatchEvent(new Event('scroll'));
      expect(up.classList.contains('visible')).toBe(false);

      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 150 });
      scrollEl.dispatchEvent(new Event('scroll'));
      expect(up.classList.contains('visible')).toBe(true);
    });

    it('top marker is a plain button and jumps to the top of the main column when clicked', () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      const up = bySelector(document, '.scroll-cue-up', HTMLButtonElement);
      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 400 });
      scrollEl.scrollTo = vi.fn();

      up.click();

      expect(up.type).toBe('button');
      expect(scrollEl.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    });

    it('both markers can be visible at the same time in the middle of a long issue', () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      setScrollMetrics(scrollEl, { scrollHeight: 600, clientHeight: 200, scrollTop: 150 });

      scrollEl.dispatchEvent(new Event('scroll'));

      expect(bySelector(document, '.scroll-cue-up').classList.contains('visible')).toBe(true);
      expect(bySelector(document, '.scroll-cue-down').classList.contains('visible')).toBe(true);
    });

    it('opening an issue starts at the top, not where the previous issue was left', async () => {
      const scrollEl = bySelector(document, '.modal-main-scroll');
      scrollEl.scrollTop = 300;

      await openModalWithMock(makeIssue({ id: 2, title: 'Another long issue' }));

      expect(scrollEl.scrollTop).toBe(0);
    });
  });

  describe('Inline Editing Features', () => {
    it('should cancel inline title edit on Escape key', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);

      const titleInput = byId('title', HTMLInputElement);
      titleInput.click(); // Enter edit
      titleInput.value = 'Changed';

      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

      expect(titleInput.value).toBe('Original');
      expect(titleInput.readOnly).toBe(true);
    });

    it('should revert to original on empty title blur', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);

      const titleInput = byId('title', HTMLInputElement);
      titleInput.click();
      titleInput.value = ''; // Clear title

      titleInput.dispatchEvent(new Event('blur'));

      await new Promise(process.nextTick);

      expect(titleInput.value).toBe('Original'); // Reverted
      expect(api.updateIssue).not.toHaveBeenCalled();
      expect(titleInput.classList.contains('inline-editing')).toBe(false);
    });

    it('should revert title and close modal on Done with empty title', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);
      const titleInput = byId('title', HTMLInputElement);
      titleInput.click();
      titleInput.value = '';

      const doneBtn = byId('done-btn');
      doneBtn.click();

      await new Promise(process.nextTick);

      expect(titleInput.value).toBe('Original'); // Reverted
      expect(api.updateIssue).not.toHaveBeenCalled();
      // Modal should close after revert
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    });

    it('should auto-save title on blur', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);

      const titleInput = byId('title', HTMLInputElement);
      titleInput.click();
      titleInput.value = 'Saved Title';

      titleInput.dispatchEvent(new Event('blur'));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Saved Title'
      }), expect.any(String));
      expect(titleInput.readOnly).toBe(true);
    });

    it('should auto-save title on Done click with changes', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);

      const titleInput = byId('title', HTMLInputElement);
      titleInput.click();
      titleInput.value = 'Changed';

      const doneBtn = byId('done-btn');
      doneBtn.click();

      await new Promise(process.nextTick);

      expect(utils.showConfirm).not.toHaveBeenCalled();
      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Changed'
      }), expect.any(String));
    });

    describe('Done toast', () => {
      let toast: HTMLElement;
      beforeEach(() => {
        toast = byId('notification-toast');
        vi.mocked(utils.showNotification).mockImplementation((message, type = 'success') => {
          toast.textContent = message;
          toast.className = 'notification-toast ' + type;
        });
      });
      afterEach(() => {
        vi.mocked(utils.showNotification).mockImplementation(() => {});
      });

      async function saveTitleWithDone(typed: string, saved: string) {
        await openModalWithMock(makeIssue({ id: 1, title: 'Old' }));
        await flush();
        vi.mocked(api.updateIssue).mockResolvedValueOnce({ issue: makeIssue({ id: 1, title: saved }), etag: '"e2"', conflict: false });
        const title = byId('title', HTMLInputElement);
        title.click();
        title.value = typed;
        byId('done-btn').click();
        await flush();
      }

      it('keeps the warning that HTML was removed from the title instead of showing "Issue updated"', async () => {
        await saveTitleWithDone('Clean<b>', 'Clean');

        expect(toast.textContent).toBe('Unsupported HTML tags are not rendered for security.');
        expect(utils.showNotification).not.toHaveBeenCalledWith('Issue updated');
      });

      it('shows "Issue updated" after a save without a warning', async () => {
        await saveTitleWithDone('Clean', 'Clean');

        expect(toast.textContent).toBe('Issue updated');
      });
    });

    it('should prompt save on done button click with description changes - save path', async () => {
      const issue = makeIssue({ id: 1, description: 'Original' });
      await openModalWithMock(issue);

      // Enter description edit mode by clicking the preview
      const descEditor = byId('description-editor', HTMLTextAreaElement);
      const descPreview = byId('description-preview');
      descPreview.click();
      descEditor.value = 'Changed Desc';

      vi.mocked(utils.showConfirm).mockResolvedValue(true);

      const doneBtn = byId('done-btn');
      doneBtn.click();

      await new Promise(process.nextTick);

      expect(utils.showConfirm).toHaveBeenCalled();

      await new Promise(process.nextTick);
      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        description: 'Changed Desc'
      }), expect.any(String));
    });

    it('should keep the modal and the description open on Done when the description save fails', async () => {
      const issue = makeIssue({ id: 1, title: 'T', description: 'Old Desc' });
      await openModalWithMock(issue);
      vi.mocked(api.updateIssue).mockRejectedValueOnce(new Error('Connection to the server failed'));

      byId('description-preview').click();
      const descEditor = byId('description-editor', HTMLTextAreaElement);
      descEditor.value = 'Typed while offline';
      vi.mocked(utils.showConfirm).mockResolvedValue(true);

      byId('done-btn').click();
      await flush();

      expect(utils.showNotification).toHaveBeenCalledWith('Connection to the server failed', 'error');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
      expect(bySelector(document, '.editor-container').classList.contains('inline-editing')).toBe(true);
      expect(descEditor.value).toBe('Typed while offline');
    });

    it('should keep the modal and the title open on Done when the title save fails', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'Original' }));
      vi.mocked(api.updateIssue).mockRejectedValueOnce(new Error('Connection to the server failed'));

      const titleInput = byId('title', HTMLInputElement);
      titleInput.click();
      titleInput.value = 'Typed while offline';

      byId('done-btn').click();
      await flush();

      expect(utils.showNotification).toHaveBeenCalledWith('Connection to the server failed', 'error');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
      expect(titleInput.classList.contains('inline-editing')).toBe(true);
      expect(titleInput.value).toBe('Typed while offline');
    });

    it('should close on Done without asking when the open description is unchanged', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T', description: 'Desc' }));
      byId('description-preview').click();

      byId('done-btn').click();
      await flush();

      expect(utils.showConfirm).not.toHaveBeenCalled();
      expect(api.updateIssue).not.toHaveBeenCalled();
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    });

    it('should discard the description edit and close on Done when the user chooses Discard', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T', description: 'Desc' }));
      byId('description-preview').click();
      const descEditor = byId('description-editor', HTMLTextAreaElement);
      descEditor.value = 'Changed';
      vi.mocked(utils.showConfirm).mockResolvedValueOnce(false);

      byId('done-btn').click();
      await flush();

      expect(api.updateIssue).not.toHaveBeenCalled();
      expect(descEditor.value).toBe('Desc');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    });

    it('should auto-save title on Enter key', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);

      const titleInput = byId('title', HTMLInputElement);
      titleInput.click();
      titleInput.value = 'Changed';

      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Changed'
      }), expect.any(String));
      expect(titleInput.readOnly).toBe(true);
    });

    it('should send only one title save when blur fires while the Enter save is still pending', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);
      const resolveUpdate = answerByHand();
      vi.mocked(api.updateIssue).mockImplementationOnce(resolveUpdate.save);

      const titleInput = byId('title', HTMLInputElement);
      titleInput.click();
      titleInput.value = 'Changed';
      titleInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      // e.g. the re-login dialog takes focus while the first save waits
      titleInput.dispatchEvent(new FocusEvent('blur'));

      resolveUpdate.answer('"v2"');
      await flush();

      expect(api.updateIssue).toHaveBeenCalledTimes(1);
      expect(titleInput.readOnly).toBe(true);
    });

    it('should NOT call updateIssue and close modal when Done clicked with no changes', async () => {
      const issue = makeIssue({ id: 1, title: 'Original', description: 'Desc' });
      await openModalWithMock(issue);

      // Enter edit mode but don't change anything
      byId('title').click();

      const doneBtn = byId('done-btn');
      doneBtn.click();

      await new Promise(process.nextTick);

      expect(utils.showConfirm).not.toHaveBeenCalled();
      expect(api.updateIssue).not.toHaveBeenCalled();
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    });
    it('should enter description inline edit on click', async () => {
      const issue = makeIssue({ id: 1, description: 'Desc' });
      await openModalWithMock(issue);

      const descContainer = bySelector(document, '.editor-container');
      const descEditor = byId('description-editor');
      const descPreview = byId('description-preview');

      descPreview.click();

      expect(descContainer.classList.contains('inline-editing')).toBe(true);
      expect(descEditor.classList.contains('hidden')).toBe(false);
    });

    it('should open link in new tab when clicked in description', async () => {
      const issue = makeIssue({ id: 1, description: '<a href="https://example.com" id="test-link">Link</a>' });
      await openModalWithMock(issue);

      const link = byId('test-link');

      // Mock globalThis.open
      const openSpy = vi.spyOn(globalThis, 'open').mockImplementation(() => null);

      // Simulate click on the link
      link.click();

      expect(openSpy).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
      openSpy.mockRestore();
    });
  });
  describe('Instant render and background revalidation', () => {
    // A promise the test resolves by hand, to control when GET /issues/{id} "returns".
    const deferred = () => Promise.withResolvers<Awaited<ReturnType<typeof api.fetchIssueById>>>();
    const changePriority = (value: string) => {
      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = value;
      prioritySelect.dispatchEvent(new Event('change'));
    };
    const baseIssue = () => makeIssue({
      id: 5, project_id: 1, title: 'From Board', description: 'Board desc',
      status: 'Stage1', priority: 'Normal', tasks: [], updated_at: '2026-10-08T10:00:00Z'
    });

    it('renders the passed issue before the fetch resolves', () => {
      vi.mocked(api.fetchIssueById).mockReturnValue(new Promise(() => {}));

      openModal(baseIssue());

      expect(byId('title', HTMLInputElement).value).toBe('From Board');
      expect(byId('description-editor', HTMLTextAreaElement).value).toBe('Board desc');
      expect(byId('modal-title').textContent).toBe('Issue Details #5');
    });

    it('does not mutate the caller\'s issue object', () => {
      vi.mocked(api.fetchIssueById).mockReturnValue(new Promise(() => {}));
      const issue = baseIssue();

      openModal(issue);

      expect(state.currentIssue).not.toBe(issue);
      expect(state.currentIssue).toEqual(issue);
    });

    it('keeps the rendered data and only stores the ETag when updated_at is unchanged', async () => {
      const issue = baseIssue();
      vi.mocked(api.fetchIssueById).mockResolvedValue({ issue: { ...issue }, etag: '"fresh-etag"' });

      openModal(issue);
      await flush();

      expect(setCurrentIssue).toHaveBeenCalledTimes(1);
      changePriority('High');
      await flush();
      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ priority: 'High' }), '"fresh-etag"');
    });

    it('does not fetch an issue opened with its ETag again, and saves with that ETag', async () => {
      openModal(baseIssue(), '"known-etag"');
      changePriority('High');
      await flush();

      expect(api.fetchIssueById).not.toHaveBeenCalled();
      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ priority: 'High' }), '"known-etag"');
    });

    it('re-renders with the server copy when it is newer and the user is not editing', async () => {
      const issue = baseIssue();
      vi.mocked(api.fetchIssueById).mockResolvedValue({
        issue: makeIssue({ ...issue, title: 'Changed Elsewhere', updated_at: '2026-10-08T11:00:00Z' }),
        etag: '"newer-etag"'
      });

      openModal(issue);
      await flush();

      expect(byId('title', HTMLInputElement).value).toBe('Changed Elsewhere');
      expect(state.currentIssue?.title).toBe('Changed Elsewhere');

      changePriority('High');
      await flush();
      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ title: 'Changed Elsewhere' }), '"newer-etag"');
    });

    it('keeps in-progress input and forces a conflict on save when a newer copy arrives during editing', async () => {
      const load = deferred();
      vi.mocked(api.fetchIssueById).mockReturnValue(load.promise);
      vi.mocked(api.updateIssue, { partial: true }).mockResolvedValue({ conflict: true });
      vi.mocked(utils.showConfirm).mockResolvedValue(false);

      openModal(baseIssue());
      const titleInput = byId('title', HTMLInputElement);
      titleInput.click(); // enter inline title editing
      titleInput.value = 'My Edit';

      load.resolve({ issue: makeIssue({ ...baseIssue(), title: 'Changed Elsewhere', updated_at: '2026-10-08T11:00:00Z' }), etag: '"newer-etag"' });
      await flush();

      expect(titleInput.value).toBe('My Edit');

      changePriority('High');
      await flush();
      expect(api.updateIssue).toHaveBeenCalledWith(expect.any(Object), '"stale"');
      expect(utils.showConfirm).toHaveBeenCalledWith('Conflict Detected', expect.any(String), 'Reload', 'Cancel', 'primary');
    });

    it('waits for the revalidation before saving and sends the fetched ETag', async () => {
      const load = deferred();
      vi.mocked(api.fetchIssueById).mockReturnValue(load.promise);

      openModal(baseIssue());
      changePriority('High');
      await flush();
      expect(api.updateIssue).not.toHaveBeenCalled();

      load.resolve({ issue: baseIssue(), etag: '"fresh-etag"' });
      await flush();
      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ priority: 'High' }), '"fresh-etag"');
    });

    it('forces a conflict for a save started before the revalidation replaced the issue', async () => {
      const load = deferred();
      vi.mocked(api.fetchIssueById).mockReturnValue(load.promise);
      vi.mocked(api.updateIssue, { partial: true }).mockResolvedValue({ conflict: true });
      vi.mocked(utils.showConfirm).mockResolvedValue(false);

      openModal(baseIssue());
      changePriority('High');
      load.resolve({ issue: makeIssue({ ...baseIssue(), updated_at: '2026-10-08T11:00:00Z' }), etag: '"newer-etag"' });
      await flush();

      expect(api.updateIssue).toHaveBeenCalledWith(expect.any(Object), '"stale"');
    });

    it('ignores a late response for a previously opened issue', async () => {
      const loadA = deferred();
      vi.mocked(api.fetchIssueById).mockReturnValueOnce(loadA.promise);
      openModal(makeIssue({ ...baseIssue(), id: 5, title: 'Issue A' }));

      vi.mocked(api.fetchIssueById).mockResolvedValueOnce({ issue: makeIssue({ ...baseIssue(), id: 6, title: 'Issue B' }), etag: '"b"' });
      openModal(makeIssue({ ...baseIssue(), id: 6, title: 'Issue B' }));
      await flush();

      loadA.resolve({ issue: null, etag: null });
      await flush();

      expect(utils.showNotification).not.toHaveBeenCalledWith('Issue not found or was deleted', 'error');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
      expect(byId('title', HTMLInputElement).value).toBe('Issue B');
    });

    it('ignores a late response after the modal was closed', async () => {
      const load = deferred();
      vi.mocked(api.fetchIssueById).mockReturnValue(load.promise);

      openModal(baseIssue());
      closeModal();
      load.resolve({ issue: null, etag: null });
      await flush();

      expect(utils.showNotification).not.toHaveBeenCalledWith('Issue not found or was deleted', 'error');
    });

    describe('when the revalidation fails', () => {
      const LOAD_ERROR = new Error('Internal server error');

      it('keeps the dialog open with the typed text and reports the failed load once', async () => {
        const load = deferred();
        vi.mocked(api.fetchIssueById).mockReturnValue(load.promise);
        openModal(baseIssue());
        byId('description-preview').click();
        byId('description-editor', HTMLTextAreaElement).value = 'Typed text';

        load.reject(LOAD_ERROR);
        await flush();

        expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
        expect(byId('description-editor', HTMLTextAreaElement).value).toBe('Typed text');
        expect(utils.showLoadFailure).toHaveBeenCalledExactlyOnceWith('The latest version of this issue', LOAD_ERROR);
        expect(utils.showNotification).not.toHaveBeenCalled();
      });

      it('repeats it before the next save and sends the ETag it got', async () => {
        vi.mocked(api.fetchIssueById).mockRejectedValueOnce(LOAD_ERROR);
        openModal(baseIssue());
        await flush();

        vi.mocked(api.fetchIssueById).mockResolvedValue({ issue: baseIssue(), etag: '"late-etag"' });
        changePriority('High');
        await flush();
        expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ priority: 'High' }), '"late-etag"');

        changePriority('Normal');
        await flush();
        expect(api.fetchIssueById).toHaveBeenCalledTimes(2);
      });

      it('sends nothing and says the change was not saved when the repeat fails too', async () => {
        vi.mocked(api.fetchIssueById).mockRejectedValue(LOAD_ERROR);
        openModal(baseIssue());
        await flush();

        changePriority('High');
        await flush();

        expect(api.updateIssue).not.toHaveBeenCalled();
        expect(utils.showNotification).toHaveBeenCalledExactlyOnceWith('The change was not saved: Internal server error', 'error');
        expect(byId('priority', HTMLInputElement).value).toBe('Normal');
      });

      it('repeats it for a save that was already waiting', async () => {
        const load = deferred();
        vi.mocked(api.fetchIssueById).mockReturnValueOnce(load.promise);
        openModal(baseIssue());
        changePriority('High');
        await flush();

        vi.mocked(api.fetchIssueById).mockResolvedValue({ issue: baseIssue(), etag: '"late-etag"' });
        load.reject(LOAD_ERROR);
        await flush();
        expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ priority: 'High' }), '"late-etag"');
      });

      it('forces a conflict when the repeat finds a newer version', async () => {
        vi.mocked(api.fetchIssueById).mockRejectedValueOnce(LOAD_ERROR);
        vi.mocked(api.updateIssue, { partial: true }).mockResolvedValue({ conflict: true });
        vi.mocked(utils.showConfirm).mockResolvedValue(false);
        openModal(baseIssue());
        await flush();

        vi.mocked(api.fetchIssueById).mockResolvedValue({ issue: makeIssue({ ...baseIssue(), updated_at: '2026-10-08T11:00:00Z' }), etag: '"newer-etag"' });
        changePriority('High');
        await flush();
        expect(api.updateIssue).toHaveBeenCalledWith(expect.any(Object), '"stale"');
      });

      it('reports nothing once the modal was closed', async () => {
        const load = deferred();
        vi.mocked(api.fetchIssueById).mockReturnValue(load.promise);
        openModal(baseIssue());
        closeModal();
        load.reject(LOAD_ERROR);
        await flush();
        expect(utils.showLoadFailure).not.toHaveBeenCalled();
      });
    });

    it('renders dropdown options from cached state without refetching', () => {
      vi.mocked(api.fetchIssueById).mockReturnValue(new Promise(() => {}));
      state.labels = [makeLabel({ id: 3, name: 'Cached Label' })];
      state.labelsProjectId = 1;
      state.users = [makeUser({ id: 1, first_name: 'Cached', last_name: 'User', active: true })];
      state.projects = [makeProject({ id: 1, name: 'default' })];

      openModal(baseIssue());

      expect(api.fetchLabelsByProject).not.toHaveBeenCalled();
      expect(api.fetchUsers).not.toHaveBeenCalled();
      expect(api.fetchProjects).not.toHaveBeenCalled();
      expect(byId('label-options').textContent).toContain('Cached Label');
      expect(byId('assignee-options').textContent).toContain('Cached User');
    });

    it('fetches labels for an issue from a project other than the cached one', () => {
      vi.mocked(api.fetchIssueById).mockReturnValue(new Promise(() => {}));
      state.labels = [makeLabel({ id: 3, name: 'Cached Label' })];
      state.labelsProjectId = 1;

      openModal(makeIssue({ ...baseIssue(), project_id: 8 }));

      expect(api.fetchLabelsByProject).toHaveBeenCalledWith(8);
    });
  });

  describe('Multi-Day Date Management', () => {
    it('should add a date via the picker in existing issue mode', async () => {
      const issue = makeIssue({ id: 1, planned_dates: [] });
      await openModalWithMock(issue);

      const picker = byId('planned-date-picker', HTMLInputElement);
      picker.value = '2025-05-20';
      picker.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      // The modal works on a copy of the passed issue (state.currentIssue)
      expect(state.currentIssue?.planned_dates).toContain('2025-05-20');
      expect(api.updateIssue).toHaveBeenCalled();

      const container = byId('planned-dates-container');
      expect(container.querySelectorAll('.date-chip')).toHaveLength(1);
    });

    it('should remove a date via chip in existing issue mode', async () => {
      const issue = makeIssue({ id: 1, planned_dates: ['2025-05-20'] });
      await openModalWithMock(issue);

      const container = byId('planned-dates-container');
      const chip = bySelector(container, '.date-chip');
      const removeBtn = bySelector(chip, '.remove');

      await removeBtn.click();
      await new Promise(process.nextTick);

      expect(state.currentIssue?.planned_dates).not.toContain('2025-05-20');
      expect(api.updateIssue).toHaveBeenCalled();
      expect(container.querySelectorAll('.date-chip')).toHaveLength(0);
    });

    it('should add/remove dates in New Issue mode (state-less)', async () => {
      openModal(null);

      const picker = byId('planned-date-picker', HTMLInputElement);
      picker.value = '2025-06-01';
      picker.dispatchEvent(new Event('change'));

      const container = byId('planned-dates-container');
      expect(container.querySelectorAll('.date-chip')).toHaveLength(1);

      const chip = bySelector(container, '.date-chip');
      expect(chip.dataset.date).toBe('2025-06-01');

      const removeBtn = bySelector(chip, '.remove');
      await removeBtn.click();

      expect(container.querySelectorAll('.date-chip')).toHaveLength(0);
      expect(api.updateIssue).not.toHaveBeenCalled();
    });
  });

  describe('Conflict Handling', () => {
    it('should show conflict dialog when updateIssue returns conflict', async () => {
      const issue = makeIssue({ id: 1, title: 'Original', status: 'Todo' });
      await openModalWithMock(issue);

      // Mock updateIssue to return conflict
      vi.mocked(api.updateIssue).mockResolvedValue({ issue: null, etag: null, conflict: true });

      // Mock showConfirm to simulate user clicking Reload
      vi.mocked(utils.showConfirm).mockResolvedValue(true);

      // Trigger a save (e.g., change status)
      const statusSelect = byId('status', HTMLInputElement);
      statusSelect.value = 'Done';
      statusSelect.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      // Verify conflict dialog was shown
      expect(utils.showConfirm).toHaveBeenCalledWith(
        'Conflict Detected',
        expect.stringContaining('modified by another user'),
        'Reload',
        'Cancel',
        'primary'
      );

      // Modal should stay open after reload
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);

      // Verify fresh data was fetched and modal was updated
      expect(api.fetchIssueById).toHaveBeenCalledWith(1);
      expect(utils.showNotification).toHaveBeenCalledWith('Reloaded with latest data');
    });

    it('should keep the modal open when a form submit hits a conflict, without a second save', async () => {
      const issue = makeIssue({ id: 1, title: 'Old', status: 'Todo' });
      await openModalWithMock(issue);
      byId('title', HTMLInputElement).value = 'Old';
      byId('status', HTMLInputElement).value = 'Todo';

      vi.mocked(api.updateIssue).mockReset();
      vi.mocked(api.updateIssue).mockResolvedValue({ issue: null, etag: null, conflict: true });
      vi.mocked(utils.showConfirm).mockResolvedValue(false); // User keeps the current data

      byId('issue-form').dispatchEvent(new Event('submit'));
      await new Promise(process.nextTick);
      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledTimes(1);
      expect(utils.showConfirm).toHaveBeenCalledWith('Conflict Detected', expect.any(String), 'Reload', 'Cancel', 'primary');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
    });

    it('should queue a form submit behind a pending field save and send it with that save\'s ETag', async () => {
      const issue = makeIssue({ id: 1, title: 'Old', status: 'Todo', priority: 'Normal' });
      await openModalWithMock(issue);
      byId('title', HTMLInputElement).value = 'Old';

      const resolveFieldSave = answerByHand();
      vi.mocked(api.updateIssue).mockReset();
      vi.mocked(api.updateIssue)
        .mockImplementationOnce(resolveFieldSave.save)
        .mockResolvedValueOnce({ issue: makeIssue({ id: 1 }), etag: '"after-submit"', conflict: false });

      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = 'High';
      prioritySelect.dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
      byId('issue-form').dispatchEvent(new Event('submit'));
      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledTimes(1); // the submit waits for the field save

      resolveFieldSave.answer('"after-field-save"');
      await new Promise(process.nextTick);
      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledTimes(2);
      expect(vi.mocked(api.updateIssue).mock.calls[1][1]).toBe('"after-field-save"');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    });

    it('should keep modal open when user cancels conflict reload', async () => {
      const issue = makeIssue({ id: 1, title: 'Original', status: 'Todo' });
      await openModalWithMock(issue);

      vi.mocked(api.updateIssue).mockResolvedValue({ issue: null, etag: null, conflict: true });
      vi.mocked(utils.showConfirm).mockResolvedValue(false); // User cancels

      const statusSelect = byId('status', HTMLInputElement);
      statusSelect.value = 'Done';
      statusSelect.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      expect(utils.showConfirm).toHaveBeenCalled();
      // Modal stays open when user cancels
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
    });
  });

  describe('Additional Coverage Improvements', () => {
    it('should handle link click in description editor in read-only mode', async () => {
      const issue = makeIssue({ id: 1, description: '<a id="test-link" href="https://example.com">Link</a>' });
      await openModalWithMock(issue);

      const descPreview = byId('description-preview');
      const link = bySelector(descPreview, 'a'); // link is rendered into the preview pane
      const openSpy = vi.spyOn(globalThis, 'open').mockImplementation(() => null);

      // Ensure we are NOT in edit mode yet
      const descContainer = bySelector(document, '.editor-container');
      descContainer.classList.add('inline-editable');

      // Prevent JSDOM navigation error by preventing default in the test
      link.addEventListener('click', e => e.preventDefault());

      // Dispatch click on the link itself
      link.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(openSpy).toHaveBeenCalled();
      openSpy.mockRestore();
    });

    it('should handle assignee change and immediate save', async () => {
      const issue = makeIssue({ id: 1, assignee_id: null });
      await openModalWithMock(issue);

      const assigneeSelect = byId('assignee-select', HTMLInputElement);
      assigneeSelect.value = '1';
      assigneeSelect.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({
        assignee_id: 1
      }), expect.any(String));
      expect(api.fetchIssueById).toHaveBeenCalled();
    });

    it('should await the editing task save on Done click and close on success', async () => {
      const issue = makeIssue({ id: 1, tasks: [makeTask({ id: 101, title: 'Task 1' })] });
      const saveTask = vi.fn().mockResolvedValue(true);
      // Simulate a task entering edit mode: renderTasks hands its save() to the modal
      vi.mocked(tasks.renderTasks).mockImplementation((_taskList, container, _issue, callbacks) => {
        container.innerHTML = '<li class="task-item editing" data-id="101"><input class="task-title-input" value="Changed Task"></li>';
        assert(callbacks?.onTaskEditStart);
        callbacks.onTaskEditStart(saveTask);
      });
      await openModalWithMock(issue);

      byId('done-btn').click();
      await new Promise(process.nextTick);

      expect(utils.showConfirm).not.toHaveBeenCalled();
      expect(saveTask).toHaveBeenCalled();
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
      vi.mocked(tasks.renderTasks).mockReset();
    });

    it('should keep the modal open on Done when the editing task save fails', async () => {
      const issue = makeIssue({ id: 1, tasks: [makeTask({ id: 101, title: 'Task 1' })] });
      const saveTask = vi.fn().mockResolvedValue(false);
      vi.mocked(tasks.renderTasks).mockImplementation((_taskList, container, _issue, callbacks) => {
        container.innerHTML = '<li class="task-item editing" data-id="101"><input class="task-title-input" value="Changed Task"></li>';
        assert(callbacks?.onTaskEditStart);
        callbacks.onTaskEditStart(saveTask);
      });
      await openModalWithMock(issue);

      byId('done-btn').click();
      await new Promise(process.nextTick);

      expect(saveTask).toHaveBeenCalled();
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
      vi.mocked(tasks.renderTasks).mockReset();
    });

    it('should not save a task on Done once its edit mode has ended', async () => {
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');
      const saveTask = vi.fn().mockResolvedValue(true);
      vi.mocked(tasks.renderTasks).mockImplementation((_taskList, _container, _issue, callbacks) => {
        assert(callbacks?.onTaskEditStart && callbacks.onTaskEditEnd);
        callbacks.onTaskEditStart(saveTask);
        callbacks.onTaskEditEnd();
      });
      await openModalWithMock(makeIssue({ id: 1, tasks: [makeTask({ id: 101, title: 'Task 1' })] }));

      expect(removeSpy).toHaveBeenCalledWith('beforeunload', preventNavigation);

      byId('done-btn').click();
      await flush();

      expect(saveTask).not.toHaveBeenCalled();
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
      vi.mocked(tasks.renderTasks).mockReset();
    });

    it('should re-render the views and refresh the history after a task update', async () => {
      const rerenderViews = vi.fn();
      setupModal(vi.fn(), rerenderViews);
      await openModalWithMock(makeIssue({ id: 1, tasks: [] }));

      const callbacks = vi.mocked(tasks.renderTasks).mock.lastCall?.[3];
      assert(callbacks?.onTaskUpdate);
      callbacks.onTaskUpdate();

      expect(rerenderViews).toHaveBeenCalled();
      expect(activity.refreshHistory).toHaveBeenCalled();
    });

    it('should guard against leaving the page while an activity comment is edited', async () => {
      const addSpy = vi.spyOn(globalThis, 'addEventListener');
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');
      await openModalWithMock(makeIssue({ id: 1, title: 'T' }));

      // The callbacks look at the actual editor state: open while onEditStart runs, closed after.
      const { onEditStart, onEditEnd } = vi.mocked(activity.loadActivity).mock.lastCall?.[1] ?? {};
      assert(onEditStart && onEditEnd);
      vi.mocked(activity.getOpenCommentDraft).mockReturnValueOnce({ changed: () => false, save: vi.fn(), discard: vi.fn() });
      onEditStart();
      expect(addSpy).toHaveBeenCalledWith('beforeunload', preventNavigation);
      onEditEnd();
      expect(removeSpy).toHaveBeenCalledWith('beforeunload', preventNavigation);
    });

    it('should save task order', async () => {
      const issue = makeIssue({
        id: 1,
        project_id: 7,
        tasks: [
          makeTask({ id: 101, title: 'T1', position: 0 }),
          makeTask({ id: 102, title: 'T2', position: 1 })
        ]
      });
      await openModalWithMock(issue);

      // Setup DOM as if dragged
      const taskList = byId('task-list');
      taskList.innerHTML = `
          <li class="task-item" data-id="102"></li>
          <li class="task-item" data-id="101"></li>
          `;

      // We need to trigger the saveTaskOrder somehow. It's internal but used in renderTasks callback
      // We can manually call it if we can access it, or trigger the callback.
      const taskOrderCallback = vi.mocked(tasks.renderTasks).mock.calls[0][3]?.onTaskOrderSave;
      assert(taskOrderCallback);
      await taskOrderCallback();

      // One request carrying the whole new order, not one PUT per task
      expect(api.updateTaskPositions).toHaveBeenCalledTimes(1);
      expect(api.updateTaskPositions).toHaveBeenCalledWith(1, [{ id: 102, position: 0 }, { id: 101, position: 1 }]);
      expect(state.currentIssue?.tasks?.[0].id).toBe(102);
    });

    it('should insert ordered list via toolbar button', async () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);

      editor.value = 'item one\nitem two';
      editor.selectionStart = 0;
      editor.selectionEnd = 17;

      const olBtn = document.querySelector<HTMLElement>('.editor-btn[data-md="ol"]');
      if (olBtn) olBtn.click();

      expect(editor.value).toContain('1. item one');
      expect(editor.value).toContain('2. item two');
    });

    it('should create link via toolbar with URL selection', async () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);

      editor.value = 'https://example.com';
      editor.selectionStart = 0;
      editor.selectionEnd = 19;

      const linkBtn = bySelector(document, '.editor-btn[data-md="link"]');
      linkBtn.click();

      expect(editor.value).toBe('[https://example.com](https://example.com)');
    });

    it('should use placeholder URL when selection is not a valid URL', async () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);

      editor.value = 'click here';
      editor.selectionStart = 0;
      editor.selectionEnd = 10;

      const linkBtn = bySelector(document, '.editor-btn[data-md="link"]');
      linkBtn.click();

      // Non-URL selection becomes link text; URL is a safe https:// placeholder
      expect(editor.value).toBe('[click here](https://)');
      expect(editor.value).not.toContain('javascript:'); //NOSONAR
    });

    it('should handle planned date chip add button click', () => {
      openModal(null);
      const addBtn = bySelector(document, '.date-chip-add');
      const picker = byId('planned-date-picker', HTMLInputElement);
      picker.showPicker = vi.fn();

      addBtn.click();
      expect(picker.showPicker).toHaveBeenCalled();
    });

    it('should close other dropdowns when opening one', () => {
      openModal(null);
      const statusTrigger = byId('status-trigger');
      const priorityOptions = byId('priority-options');

      // Open priority first
      priorityOptions.classList.remove('hidden');

      // Toggle status
      statusTrigger.click();

      expect(priorityOptions.classList.contains('hidden')).toBe(true);
    });

    it('closes an open project or release dropdown when another dropdown opens', () => {
      openModal(null);
      const projectOptions = byId('project-options');
      const releaseOptions = byId('release-options');
      projectOptions.classList.remove('hidden');
      releaseOptions.classList.remove('hidden');

      byId('status-trigger').click();

      expect(byId('status-options').classList.contains('hidden')).toBe(false);
      expect(projectOptions.classList.contains('hidden')).toBe(true);
      expect(releaseOptions.classList.contains('hidden')).toBe(true);
    });

    it('should handle archive issue failure when not allowed', async () => {
      const issue = makeIssue({ id: 1, status: 'Open' });
      await openModalWithMock(issue);

      vi.mocked(utils.canArchive).mockReturnValue({ allowed: false, reason: 'Reason' });
      vi.mocked(utils.showConfirm).mockResolvedValue(true);

      const archiveBtn = byId('archive-issue-btn');
      archiveBtn.click();

      await new Promise(process.nextTick);

      expect(utils.showConfirm).toHaveBeenCalledWith('Cannot Archive', 'Reason', 'OK', null, 'primary');
      expect(api.updateIssue).not.toHaveBeenCalled();
    });

    it('should handle preventNavigation', () => {
      // jsdom cannot construct a BeforeUnloadEvent, and preventNavigation only uses preventDefault.
      const event = { preventDefault: vi.fn() } as unknown as BeforeUnloadEvent;
      preventNavigation(event);
      expect(event.preventDefault).toHaveBeenCalled();
    });

    it('should toggle preview in new-issue mode', () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);
      const preview = byId('description-preview');
      const previewToggle = byId('md-preview-toggle');

      // In new-issue mode: editor visible, preview hidden
      expect(editor.classList.contains('hidden')).toBe(false);
      expect(preview.classList.contains('hidden')).toBe(true);

      // Toggle to preview
      editor.value = 'hello world';
      previewToggle.click();
      expect(preview.classList.contains('hidden')).toBe(false);
      expect(editor.classList.contains('hidden')).toBe(true);

      // Toggle back to editor
      previewToggle.click();
      expect(editor.classList.contains('hidden')).toBe(false);
      expect(preview.classList.contains('hidden')).toBe(true);
    });

    it('should indent and unindent multi-line text on Tab and Shift+Tab', () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);

      // Test 1: Single line insert spaces
      editor.value = 'hello';
      editor.selectionStart = 2; // after 'e'
      editor.selectionEnd = 2;

      let event = new globalThis.KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
      vi.spyOn(event, 'preventDefault');
      const dispatchInputSpy = vi.spyOn(editor, 'dispatchEvent');
      editor.dispatchEvent(event);

      expect(event.preventDefault).toHaveBeenCalled();
      expect(editor.value).toBe('he  llo');
      expect(dispatchInputSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'input' }));

      // Test 2: Multi-line indent (Tab on selected block)
      editor.value = 'line1\nline2\nline3';
      editor.selectionStart = 0; // Select from "line1"
      editor.selectionEnd = 10;  // to mid of "line2"

      event = new globalThis.KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
      editor.dispatchEvent(event);
      // It should indent line1 and line2, but not line3
      expect(editor.value).toBe('  line1\n  line2\nline3');
      expect(editor.selectionStart).toBe(2);
      expect(editor.selectionEnd).toBe(14); // 10 original + 2 (line1) + 2 (line2) = 14

      // Test 3: Multi-line unindent (Shift+Tab)
      event = new globalThis.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true });
      editor.dispatchEvent(event);
      // It should revert back
      expect(editor.value).toBe('line1\nline2\nline3');
      expect(editor.selectionStart).toBe(0);
      expect(editor.selectionEnd).toBe(10);
      dispatchInputSpy.mockRestore();
    });

    it('should auto-continue bullet lists on Enter', () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);
      const dispatchInputSpy = vi.spyOn(editor, 'dispatchEvent');

      // Basic bullet with '-'
      editor.value = '- first item';
      editor.selectionStart = editor.selectionEnd = 12;
      let event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      vi.spyOn(event, 'preventDefault');
      editor.dispatchEvent(event);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(editor.value).toBe('- first item\n- ');
      expect(editor.selectionStart).toBe(15);
      expect(dispatchInputSpy).toHaveBeenCalledWith(expect.objectContaining({ type: 'input' }));

      // Bullet with '*'
      editor.value = '* second item';
      editor.selectionStart = editor.selectionEnd = 13;
      event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      editor.dispatchEvent(event);
      expect(editor.value).toBe('* second item\n* ');

      // Bullet with '+'
      editor.value = '+ third item';
      editor.selectionStart = editor.selectionEnd = 12;
      event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      editor.dispatchEvent(event);
      expect(editor.value).toBe('+ third item\n+ ');

      // Indented bullet preserves indent
      editor.value = '  - indented';
      editor.selectionStart = editor.selectionEnd = 12;
      event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      editor.dispatchEvent(event);
      expect(editor.value).toBe('  - indented\n  - ');

      dispatchInputSpy.mockRestore();
    });

    it('should auto-continue numbered lists on Enter', () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);

      // Basic numbered list
      editor.value = '1. first item';
      editor.selectionStart = editor.selectionEnd = 13;
      let event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      vi.spyOn(event, 'preventDefault');
      editor.dispatchEvent(event);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(editor.value).toBe('1. first item\n2. ');
      expect(editor.selectionStart).toBe(17);

      // Increments from arbitrary number
      editor.value = '5. fifth item';
      editor.selectionStart = editor.selectionEnd = 13;
      event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      editor.dispatchEvent(event);
      expect(editor.value).toBe('5. fifth item\n6. ');

      // Indented numbered list preserves indent
      editor.value = '  3. indented';
      editor.selectionStart = editor.selectionEnd = 13;
      event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      editor.dispatchEvent(event);
      expect(editor.value).toBe('  3. indented\n  4. ');
    });

    it('should exit list on Enter when list item is empty', () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);

      // Empty bullet item: removes marker
      editor.value = '- ';
      editor.selectionStart = editor.selectionEnd = 2;
      let event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      vi.spyOn(event, 'preventDefault');
      editor.dispatchEvent(event);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(editor.value).toBe('');
      expect(editor.selectionStart).toBe(0);

      // Empty numbered item: removes marker
      editor.value = '1. ';
      editor.selectionStart = editor.selectionEnd = 3;
      event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      editor.dispatchEvent(event);
      expect(editor.value).toBe('');
      expect(editor.selectionStart).toBe(0);
    });

    it('should not interfere with Enter on plain text or with modifier keys', () => {
      openModal(null);
      const editor = byId('description-editor', HTMLTextAreaElement);

      // Plain text line: Enter should not be intercepted
      editor.value = 'just some text';
      editor.selectionStart = editor.selectionEnd = 14;
      let event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      vi.spyOn(event, 'preventDefault');
      editor.dispatchEvent(event);
      expect(event.preventDefault).not.toHaveBeenCalled();

      // Shift+Enter on a list line: not intercepted
      editor.value = '- item';
      editor.selectionStart = editor.selectionEnd = 6;
      event = new globalThis.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, cancelable: true });
      vi.spyOn(event, 'preventDefault');
      editor.dispatchEvent(event);
      expect(event.preventDefault).not.toHaveBeenCalled();
    });

    it('should handle dropdown option clicks', async () => {
      const issue = makeIssue({ id: 1, label: null, priority: 'Normal' });
      await openModalWithMock(issue);

      // Priority option click
      const priorityOptions = byId('priority-options');
      const highOption = Array.from(priorityOptions.querySelectorAll<HTMLElement>('.custom-option')).find(c => c.textContent === 'High');
      assert(highOption);
      highOption.click();
      expect(byId('priority', HTMLInputElement).value).toBe('High');

      // Label "No Label" click
      const labelOptions = byId('label-options');
      const noLabelOption = Array.from(labelOptions.querySelectorAll<HTMLElement>('.custom-option')).find(c => c.textContent === 'No Label');
      assert(noLabelOption);
      noLabelOption.click();
      expect(byId('label-select', HTMLInputElement).value).toBe('');

      // Label specific option click
      const bugOption = Array.from(labelOptions.querySelectorAll<HTMLElement>('.custom-option')).find(c => c.textContent === 'Bug');
      assert(bugOption);
      bugOption.click();
      expect(byId('label-select', HTMLInputElement).value).toBe('1');

      // Assignee option clicks
      const assigneeOptions = byId('assignee-options');
      const unassignedOption = Array.from(assigneeOptions.querySelectorAll<HTMLElement>('.custom-option')).find(c => c.textContent === 'Unassigned');
      assert(unassignedOption);
      unassignedOption.click();
      expect(byId('assignee-select', HTMLInputElement).value).toBe('');

      const userOption = Array.from(assigneeOptions.querySelectorAll<HTMLElement>('.custom-option')).find(c => c.textContent === 'Test User');
      assert(userOption);
      userOption.click();
      expect(byId('assignee-select', HTMLInputElement).value).toBe('1');
    });

    it('should handle setupCustomDropdown else branch (closing)', async () => {
      openModal(null);
      const trigger = byId('status-trigger');
      const options = byId('status-options');

      trigger.click(); // Open
      trigger.click(); // Close

      expect(options.classList.contains('hidden')).toBe(true);
    });

    it('should handle task title enter keypress', async () => {
      const issue = makeIssue({ id: 1, project_id: 7, title: 'Test' });
      await openModalWithMock(issue);

      const input = byId('new-task-title', HTMLInputElement);
      input.value = 'New Task';

      vi.mocked(api.createTask).mockResolvedValue(makeTask({ id: 999, title: 'New Task' }));

      input.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter' }));

      await new Promise(process.nextTick);
      expect(api.createTask).toHaveBeenCalled();
    });

    it('should handle modal open failure - issue not found', async () => {
      vi.mocked(api.fetchIssueById).mockResolvedValue({ issue: null, etag: null });
      const modal = byId('issue-modal');

      openModal(makeIssue({ id: 999 }));

      await vi.waitFor(() => expect(utils.showNotification).toHaveBeenCalledWith('Issue not found or was deleted', 'error'));
      expect(modal.classList.contains('hidden')).toBe(true);
    });

    it('reports a failed user load for the assignee dropdown', async () => {
      vi.mocked(api.fetchUsers).mockRejectedValue(new Error('offline'));
      vi.mocked(api.fetchProjects).mockRejectedValue(new Error('offline'));
      openModal(null);
      await flush();
      expect(utils.showLoadFailure).toHaveBeenCalledWith('Users', new Error('offline'));
      expect(utils.showLoadFailure).toHaveBeenCalledWith('Projects', new Error('offline'));
    });

    it('saves the description only once when ✓ is pressed again while the first save is in flight', async () => {
      const issue = makeIssue({ id: 1, description: 'Original' });
      await openModalWithMock(issue);
      const resolveUpdate = answerByHand();
      vi.mocked(api.updateIssue).mockImplementationOnce(resolveUpdate.save);

      const descEditor = byId('description-editor', HTMLTextAreaElement);
      const saveBtn = byId('desc-save-btn');
      byId('description-preview').click();
      descEditor.value = 'Changed';
      const descContainer = bySelector(document, '.editor-container');
      saveBtn.click();
      expect(descContainer.getAttribute('aria-busy')).toBe('true');
      saveBtn.click();

      resolveUpdate.answer('"e2"');
      await new Promise(process.nextTick);
      await new Promise(process.nextTick);

      expect(api.updateIssue).toHaveBeenCalledTimes(1);
      expect(descContainer.hasAttribute('aria-busy')).toBe(false);
    });

    it('should handle cancel description edit', async () => {
      const issue = makeIssue({ id: 1, description: 'Original' });
      await openModalWithMock(issue);

      const descEditor = byId('description-editor', HTMLTextAreaElement);
      const descPreview = byId('description-preview');
      const descContainer = bySelector(document, '.editor-container');

      descPreview.click(); // Enter edit mode via preview click
      descEditor.value = 'Changed';

      const cancelBtn = byId('desc-cancel-btn');
      cancelBtn.click();
      await new Promise(process.nextTick); // ✕ asks before discarding changed text

      expect(utils.confirmDiscard).toHaveBeenCalledWith(true);
      expect(descEditor.value).toBe('Original');
      expect(descContainer.classList.contains('inline-editing')).toBe(false);
    });


    it('should handle link bubble loop (span inside link)', async () => {
      const issue = makeIssue({ id: 1, description: '<a href="https://example.com"><span id="inner">Link</span></a>' });
      await openModalWithMock(issue);

      const descPreview = byId('description-preview');
      const inner = bySelector(descPreview, 'span'); // link is rendered into the preview pane
      const openSpy = vi.spyOn(globalThis, 'open').mockImplementation(() => null);

      inner.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(openSpy).toHaveBeenCalled();
      openSpy.mockRestore();
    });
  });

  // docs/frontend.md "Editing Fields"
  describe('Field behaviour', () => {
    const key = (el: Element, k: string, opts: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts }));
    const modalHidden = () => byId('issue-modal').classList.contains('hidden');
    const descContainer = () => bySelector(document, '.editor-container');

    it('saves the description with Cmd/Ctrl+Enter', async () => {
      await openModalWithMock(makeIssue({ id: 1, description: 'Old' }));
      byId('description-preview').click();
      const editor = byId('description-editor', HTMLTextAreaElement);
      editor.value = 'New';
      key(editor, 'Enter', { metaKey: true });
      await flush();

      expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ description: 'New' }), expect.any(String));
      expect(descContainer().classList.contains('inline-editing')).toBe(false);
    });

    it('cancels the description with Escape, asking only when the text was changed', async () => {
      await openModalWithMock(makeIssue({ id: 1, description: 'Old' }));
      const editor = byId('description-editor', HTMLTextAreaElement);

      byId('description-preview').click();
      key(editor, 'Escape');
      await flush();
      expect(utils.confirmDiscard).toHaveBeenLastCalledWith(false);
      expect(descContainer().classList.contains('inline-editing')).toBe(false);

      byId('description-preview').click();
      editor.value = 'Typed';
      vi.mocked(utils.confirmDiscard).mockResolvedValueOnce(false); // Keep editing
      key(editor, 'Escape');
      await flush();
      expect(utils.confirmDiscard).toHaveBeenLastCalledWith(true);
      expect(descContainer().classList.contains('inline-editing')).toBe(true);
      expect(editor.value).toBe('Typed');
    });

    it('marks the title busy while it saves and ignores Escape meanwhile', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'Old' }));
      const answerSave = answerByHand();
      vi.mocked(api.updateIssue).mockImplementationOnce(answerSave.save);
      const title = byId('title', HTMLInputElement);
      const field = title.closest('.title-input-container');
      assert(field);

      title.click();
      title.value = 'New';
      key(title, 'Enter');
      expect(field.getAttribute('aria-busy')).toBe('true');
      key(title, 'Escape');
      expect(title.value).toBe('New');

      answerSave.answer('"e2"');
      await flush();
      expect(field.hasAttribute('aria-busy')).toBe(false);
      expect(title.classList.contains('inline-editing')).toBe(false);
      expect(title.readOnly).toBe(true);
    });

    it('takes the cleaned-up title from the save response, without fetching the issue again and keeping the tasks', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'Old', tasks: [makeTask({ id: 5, title: 'Task' })] }));
      await flush();
      const tasksBefore = state.currentIssue?.tasks;
      vi.mocked(api.fetchIssueById).mockClear();
      vi.mocked(api.updateIssue).mockResolvedValueOnce({ issue: makeIssue({ id: 1, title: 'Clean', tasks: [] }), etag: '"e2"', conflict: false });

      const title = byId('title', HTMLInputElement);
      title.click();
      title.value = 'Clean<b>';
      key(title, 'Enter');
      await flush();

      expect(api.fetchIssueById).not.toHaveBeenCalled();
      expect(title.value).toBe('Clean');
      expect(state.currentIssue?.title).toBe('Clean');
      expect(state.currentIssue?.tasks).toBe(tasksBefore);
      expect(utils.showNotification).toHaveBeenCalledWith('Unsupported HTML tags are not rendered for security.', 'error');
    });

    it('re-renders the views only after the saved issue is applied, so a card never keeps the old updated_at', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'Old', updated_at: 't1' }));
      await flush();
      let seen = null;
      rerenderViews.mockImplementation(() => { seen = { ...state.currentIssue }; });
      vi.mocked(api.updateIssue).mockResolvedValueOnce({ issue: makeIssue({ id: 1, title: 'New', updated_at: 't2' }), etag: '"e2"', conflict: false });

      const title = byId('title', HTMLInputElement);
      title.click();
      title.value = 'New';
      key(title, 'Enter');
      await flush();

      expect(rerenderViews).toHaveBeenCalledTimes(1);
      expect(seen).toMatchObject({ title: 'New', updated_at: 't2' });
    });

    it('dims only the changed sidebar field until its save is done, also across a second change', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T', priority: 'Normal', status: 'Todo' }));
      await flush();
      const answers: ((etag: string) => void)[] = [];
      vi.mocked(api.updateIssue).mockImplementation((sent) => {
        const save = answerByHand();
        answers.push(save.answer);
        return save.save(sent);
      });
      const priority = byId('priority', HTMLInputElement);
      const priorityField = priority.closest('.form-group');
      assert(priorityField);
      const statusField = byId('status').closest('.form-group');
      assert(statusField);

      priority.value = 'High';
      priority.dispatchEvent(new Event('change'));
      priority.value = 'Low';
      priority.dispatchEvent(new Event('change'));
      await flush();
      expect(priorityField.getAttribute('aria-busy')).toBe('true');
      expect(statusField.hasAttribute('aria-busy')).toBe(false);

      answers[0]('"e2"');
      await flush();
      expect(priorityField.getAttribute('aria-busy')).toBe('true'); // the second change is still saving

      answers[1]('"e3"');
      await flush();
      expect(priorityField.hasAttribute('aria-busy')).toBe(false);
      expect(state.currentIssue?.priority).toBe('Low');
    });

    it('frees the sidebar field after a failed save', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T', status: 'Todo' }));
      await flush();
      vi.mocked(api.updateIssue).mockRejectedValueOnce(new Error('Connection to the server failed'));
      const status = byId('status', HTMLInputElement);
      status.value = 'Done';
      status.dispatchEvent(new Event('change'));
      await flush();
      expect(status.closest('.form-group')?.hasAttribute('aria-busy')).toBe(false);
      expect(status.value).toBe('Todo');
    });

    it('dims the planned dates while a date is saved', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T', planned_dates: [] }));
      await flush();
      const answer = answerByHand();
      vi.mocked(api.updateIssue).mockImplementationOnce(answer.save);
      const field = byId('planned-dates-container').closest('.form-group');
      assert(field);

      const picker = byId('planned-date-picker', HTMLInputElement);
      picker.value = '2025-05-20';
      picker.dispatchEvent(new Event('change'));
      await flush();
      expect(field.getAttribute('aria-busy')).toBe('true');

      answer.answer('"e2"');
      await flush();
      expect(field.hasAttribute('aria-busy')).toBe(false);
    });

    it('takes the assignee object from the save response without fetching the issue again', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T', assignee_id: null }));
      await flush();
      vi.mocked(api.fetchIssueById).mockClear();
      const assignee = makeUserRef({ id: 1, first_name: 'Test', last_name: 'User' });
      vi.mocked(api.updateIssue).mockResolvedValueOnce({ issue: makeIssue({ id: 1, assignee_id: 1, assignee }), etag: '"e2"', conflict: false });

      const select = byId('assignee-select', HTMLInputElement);
      select.value = '1';
      select.dispatchEvent(new Event('change'));
      await flush();

      expect(api.fetchIssueById).not.toHaveBeenCalled();
      expect(state.currentIssue?.assignee).toEqual(assignee);
    });

    it('asks "Add task?" on Done when the new-task field has text, and adds it', async () => {
      await openModalWithMock(makeIssue({ id: 1, project_id: 7, title: 'T', tasks: [] }));
      vi.mocked(api.createTask).mockResolvedValueOnce(makeTask({ id: 9, title: 'Typed', done: false }));
      byId('new-task-title', HTMLInputElement).value = 'Typed';
      vi.mocked(utils.showConfirm).mockResolvedValueOnce(true);

      byId('done-btn').click();
      await flush();

      expect(utils.showConfirm).toHaveBeenCalledWith('Unsaved Changes', 'Add task?', 'Add', 'Discard', 'primary');
      expect(api.createTask).toHaveBeenCalledTimes(1);
      expect(modalHidden()).toBe(true);
    });

    it('drops the new-task text on Done when the user discards it', async () => {
      await openModalWithMock(makeIssue({ id: 1, project_id: 7, title: 'T', tasks: [] }));
      byId('new-task-title', HTMLInputElement).value = 'Typed';
      vi.mocked(utils.showConfirm).mockResolvedValueOnce(false);

      byId('done-btn').click();
      await flush();

      expect(api.createTask).not.toHaveBeenCalled();
      expect(byId('new-task-title', HTMLInputElement).value).toBe('');
      expect(modalHidden()).toBe(true);
    });

    it('asks "Save comment?" on Done while a comment is open, and keeps the modal open if its save fails', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T' }));
      const draft = { changed: () => true, save: vi.fn().mockResolvedValue(false), discard: vi.fn() };
      vi.mocked(activity.getOpenCommentDraft).mockReturnValueOnce(draft);
      vi.mocked(utils.showConfirm).mockResolvedValueOnce(true);

      byId('done-btn').click();
      await flush();

      expect(utils.showConfirm).toHaveBeenCalledWith('Unsaved Changes', 'Save comment?', 'Save', 'Discard', 'primary');
      expect(draft.save).toHaveBeenCalled();
      expect(draft.discard).not.toHaveBeenCalled();
      expect(modalHidden()).toBe(false);
    });

    it('discards an unchanged comment on Done without asking', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'T' }));
      const draft = { changed: () => false, save: vi.fn(), discard: vi.fn() };
      vi.mocked(activity.getOpenCommentDraft).mockReturnValueOnce(draft);

      byId('done-btn').click();
      await flush();

      expect(utils.showConfirm).not.toHaveBeenCalled();
      expect(draft.discard).toHaveBeenCalled();
      expect(modalHidden()).toBe(true);
    });

    it('keeps the leave-page warning after a title edit ends while a comment is still open', async () => {
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');
      await openModalWithMock(makeIssue({ id: 1, title: 'T' }));
      vi.mocked(activity.getOpenCommentDraft).mockReturnValue({ changed: () => true, save: vi.fn(), discard: vi.fn() });
      try {
        const title = byId('title');
        title.click();
        removeSpy.mockClear();
        key(title, 'Escape');
        expect(removeSpy).not.toHaveBeenCalledWith('beforeunload', preventNavigation);
      } finally {
        vi.mocked(activity.getOpenCommentDraft).mockReset();
      }
    });

    it('keeps the leave-page warning while the new-task field has text', async () => {
      const addSpy = vi.spyOn(globalThis, 'addEventListener');
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');
      await openModalWithMock(makeIssue({ id: 1, title: 'T', tasks: [] }));
      const input = byId('new-task-title', HTMLInputElement);

      input.value = 'Typed';
      input.dispatchEvent(new Event('input'));
      expect(addSpy).toHaveBeenCalledWith('beforeunload', preventNavigation);

      input.value = '';
      input.dispatchEvent(new Event('input'));
      expect(removeSpy).toHaveBeenCalledWith('beforeunload', preventNavigation);
    });

    it('ends the description edit mode and the leave-page warning when the modal closes, e.g. after archiving', async () => {
      const removeSpy = vi.spyOn(globalThis, 'removeEventListener');
      await openModalWithMock(makeIssue({ id: 1, description: 'Old' }));
      byId('description-preview').click();
      byId('description-editor', HTMLTextAreaElement).value = 'Typed';
      removeSpy.mockClear();

      closeModal();
      expect(descContainer().classList.contains('inline-editing')).toBe(false);
      expect(removeSpy).toHaveBeenCalledWith('beforeunload', preventNavigation);

      await openModalWithMock(makeIssue({ id: 2, description: 'Other' }));
      expect(descContainer().classList.contains('inline-editable')).toBe(true);
      expect(byId('description-editor', HTMLTextAreaElement).value).toBe('Other');
    });

    it('re-enables the dates and dropdowns when the next issue is not archived', async () => {
      await openModalWithMock(makeIssue({ id: 1, title: 'A', status: 'Archive' }));
      closeModal();
      await openModalWithMock(makeIssue({ id: 2, title: 'B', status: 'Done' }));

      for (const id of ['deadline', 'planned-dates-container']) {
        expect(byId(id).closest('.custom-date-input')?.hasAttribute('aria-disabled')).toBe(false);
      }
      document.querySelectorAll<HTMLButtonElement>('.custom-select-trigger').forEach(trigger => expect(trigger.disabled).toBe(false));
      expect(byId('title').classList.contains('read-only-text')).toBe(false);
      expect(byId('title').hasAttribute('aria-disabled')).toBe(false);
      expect(bySelector(document, '.editor-container').hasAttribute('aria-disabled')).toBe(false);
    });

    it('moves the issue only after a queued title save, so the next save carries the ETag from the move', async () => {
      await openModalWithMock(makeIssue({ id: 1, project_id: 1, title: 'Old', priority: 'Normal' }));
      await flush();
      const answerSave = answerByHand();
      vi.mocked(api.updateIssue).mockImplementationOnce(answerSave.save);
      vi.mocked(api.moveIssue).mockResolvedValueOnce({ issue: makeIssue({ id: 1, project_id: 2, title: 'New', priority: 'Normal' }), etag: '"moved"' });

      const title = byId('title', HTMLInputElement);
      title.click();
      title.value = 'New';
      key(title, 'Enter');
      const projectSelect = byId('project-select', HTMLInputElement);
      projectSelect.value = '2';
      projectSelect.dispatchEvent(new Event('change'));
      await flush();
      expect(utils.promptAdminPasswordConfirmation).not.toHaveBeenCalled();

      answerSave.answer('"before-move"');
      await flush();
      expect(api.moveIssue).toHaveBeenCalledTimes(1);

      vi.mocked(api.updateIssue).mockClear();
      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = 'High';
      prioritySelect.dispatchEvent(new Event('change'));
      await flush();
      expect(api.updateIssue).toHaveBeenLastCalledWith(expect.objectContaining({ priority: 'High' }), '"moved"');
    });
  });

  describe('Client-side Validation', () => {
    it('should validate title length before submit', async () => {
      await openModalWithMock(null);
      byId('title', HTMLInputElement).value = 'a'.repeat(101);
      byId('save-issue-btn').click();

      await new Promise(process.nextTick);

      expect(api.createIssue).not.toHaveBeenCalled();
      expect(utils.showNotification).toHaveBeenCalledWith('Title must not exceed 100 characters.', 'error');
    });

    it('should validate description length before submit', async () => {
      await openModalWithMock(null);
      byId('title', HTMLInputElement).value = 'Valid Title';
      const longDesc = 'a'.repeat(5001);
      byId('description-editor', HTMLTextAreaElement).value = longDesc;

      byId('save-issue-btn').click();

      await new Promise(process.nextTick);

      expect(api.createIssue).not.toHaveBeenCalled();
      expect(utils.showNotification).toHaveBeenCalledWith('Description must not exceed 5000 characters.', 'error');
    });

    it('should validate task title length', async () => {
      const issue = makeIssue({ id: 1, tasks: [] });
      await openModalWithMock(issue);
      const titleInput = byId('new-task-title', HTMLInputElement);
      titleInput.value = 'a'.repeat(101);
      byId('add-task-btn').click();

      expect(api.createTask).not.toHaveBeenCalled();
      expect(utils.showNotification).toHaveBeenCalledWith('Task title must not exceed 100 characters.', 'error');
    });
  });

  describe('Conflict Handling and Error Paths', () => {
    it('should handle conflict in saveIssueWithConflictCheck and reload', async () => {
      const issue = makeIssue({ id: 1, title: 'Old' });
      await openModalWithMock(issue);

      vi.mocked(api.updateIssue, { partial: true }).mockResolvedValue({ conflict: true });
      vi.mocked(utils.showConfirm).mockResolvedValue(true); // User clicks Reload
      vi.mocked(api.fetchIssueById).mockResolvedValue({ issue: makeIssue({ ...issue, title: 'Fresh' }), etag: '"new-etag"' });

      // Trigger a change that calls saveIssueWithConflictCheck (e.g. priority)
      const prioritySelect = byId('priority', HTMLInputElement);
      prioritySelect.value = 'High';
      prioritySelect.dispatchEvent(new Event('change'));

      await new Promise(process.nextTick);
      await new Promise(process.nextTick); // Extra tick for fetchIssueById

      expect(utils.showConfirm).toHaveBeenCalledWith(
        'Conflict Detected',
        expect.any(String),
        'Reload',
        'Cancel',
        'primary'
      );
      expect(byId('modal-title').textContent).toContain('Issue Details #1');
    });

    it.each([
      ['cannot be loaded', () => Promise.reject(new Error('Internal server error')), 'Internal server error'],
      ['was deleted', () => Promise.resolve({ issue: null, etag: null }), 'Issue not found or was deleted'],
    ])('shows an error when the reload after a conflict %s', async (_case, reload, message) => {
      await openModalWithMock(makeIssue({ id: 1, title: 'Old' }));
      vi.mocked(api.updateIssue, { partial: true }).mockResolvedValue({ conflict: true });
      vi.mocked(utils.showConfirm).mockResolvedValue(true);
      vi.mocked(api.fetchIssueById).mockImplementation(reload);

      byId('priority').dispatchEvent(new Event('change'));
      await flush();

      expect(utils.showNotification).toHaveBeenCalledExactlyOnceWith(message, 'error');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
    });

    it('should handle sidebar save failures', async () => {
      const issue = makeIssue({ id: 1, title: 'Test' });
      await openModalWithMock(issue);

      vi.mocked(api.updateIssue).mockRejectedValue(new Error('Save Failed'));

      // Test Priority failure
      byId('priority').dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
      expect(utils.showNotification).toHaveBeenCalledWith('Save Failed', 'error');

      // Test Status failure
      byId('status').dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
      expect(utils.showNotification).toHaveBeenCalledWith('Save Failed', 'error');

      // Test Deadline failure
      byId('deadline', HTMLInputElement).value = '2023-01-01';
      byId('deadline').dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
      expect(utils.showNotification).toHaveBeenCalledWith('Save Failed', 'error');

      // Test Assignee failure
      byId('assignee-select').dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
      expect(utils.showNotification).toHaveBeenCalledWith('Save Failed', 'error');

      // Test Label failure
      byId('label-select').dispatchEvent(new Event('change'));
      await new Promise(process.nextTick);
      expect(utils.showNotification).toHaveBeenCalledWith('Save Failed', 'error');
    });

    it('should handle "Me" assignee selection', async () => {
      const issue = makeIssue({ id: 1, title: 'Test' });
      const meUser = makeUser({ id: 5, first_name: 'Admin', last_name: 'User' });
      state.currentUser = meUser;

      await openModalWithMock(issue);

      const assigneeOptions = byId('assignee-options');
      const meOption = [...assigneeOptions.querySelectorAll<HTMLElement>('.custom-option')].find(o => o.textContent === 'Assign to me');

      assert(meOption);
      meOption.click();

      expect(byId('assignee-select', HTMLInputElement).value).toBe('5');
    });

    it('should close modal on Done with no title changes', async () => {
      const issue = makeIssue({ id: 1, title: 'Original' });
      await openModalWithMock(issue);

      const titleInput = byId('title');
      titleInput.click(); // Enter editing (no changes)

      byId('done-btn').click();
      await new Promise(process.nextTick);

      expect(api.updateIssue).not.toHaveBeenCalled();
      expect(byId('issue-modal').classList.contains('hidden')).toBe(true);
    });

    it('should handle dropdown trigger click and options click', async () => {
      await openModalWithMock(null);
      const statusTrigger = byId('status-trigger');
      const statusOptions = byId('status-options');

      statusTrigger.click();
      expect(statusOptions.classList.contains('hidden')).toBe(false);

      statusTrigger.click(); // Close
      expect(statusOptions.classList.contains('hidden')).toBe(true);
    });

    it('should show notification and keep modal open on archive failure', async () => {
      const issue = makeIssue({ id: 100, title: 'To Archive', status: 'Open' });
      await openModalWithMock(issue);

      vi.mocked(utils.canArchive).mockReturnValue({ allowed: true });
      vi.mocked(utils.showConfirm).mockResolvedValue(true);
      vi.mocked(api.archiveIssue).mockRejectedValue(new Error('Archive failed'));

      byId('archive-issue-btn').click();
      await new Promise(process.nextTick);

      expect(utils.showNotification).toHaveBeenCalledWith('Archive failed', 'error');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
    });

    it('should show notification and keep modal open on unarchive failure', async () => {
      const issue = makeIssue({ id: 101, title: 'To Unarchive', status: 'Archive' });
      await openModalWithMock(issue);

      vi.mocked(utils.showConfirm).mockResolvedValue(true);
      vi.mocked(api.unarchiveIssue).mockRejectedValue(new Error('Unarchive failed'));

      byId('unarchive-issue-btn').click();
      await new Promise(process.nextTick);

      expect(utils.showNotification).toHaveBeenCalledWith('Unarchive failed', 'error');
      expect(byId('issue-modal').classList.contains('hidden')).toBe(false);
    });

    it('should show notification when saveTaskOrder fails', async () => {
      const issue = makeIssue({
        id: 1,
        project_id: 7,
        tasks: [
          makeTask({ id: 101, title: 'T1', position: 0 }),
          makeTask({ id: 102, title: 'T2', position: 1 })
        ]
      });
      await openModalWithMock(issue);

      // Set up DOM as if tasks were reordered (positions differ from stored)
      const taskList = byId('task-list');
      taskList.innerHTML = `
        <li class="task-item" data-id="102"></li>
        <li class="task-item" data-id="101"></li>
      `;

      vi.mocked(api.updateTaskPositions).mockRejectedValue(new Error('Order save failed'));

      // Invoke onTaskOrderSave via the captured callback
      const onTaskOrderSave = vi.mocked(tasks.renderTasks).mock.lastCall?.[3]?.onTaskOrderSave;
      assert(onTaskOrderSave);
      const renderCountBefore = vi.mocked(tasks.renderTasks).mock.calls.length;
      await onTaskOrderSave();

      expect(utils.showNotification).toHaveBeenCalledWith('Order save failed', 'error');
      // The old positions are restored and the task list is re-rendered in the old order
      expect(state.currentIssue?.tasks?.map(t => [t.id, t.position])).toEqual([[101, 0], [102, 1]]);
      expect(vi.mocked(tasks.renderTasks).mock.calls).toHaveLength(renderCountBefore + 1);
    });
  });
});

describe('URL of the open issue and Back (routing)', () => {
  let routing: { onShow: ReturnType<typeof vi.fn<ModalRouting['onShow']>>; onClose: ReturnType<typeof vi.fn<ModalRouting['onClose']>> };

  beforeEach(() => {
    routing = { onShow: vi.fn(), onClose: vi.fn() };
    setupModalFixture(vi.fn(), routing);
    vi.mocked(utils.confirmDiscard).mockResolvedValue(true);
  });

  it('reports an opened issue, but not a new one', async () => {
    const issue = makeIssue({ id: 7, project_id: 1 });
    await openModalWithMock(issue);
    expect(routing.onShow).toHaveBeenCalledWith(expect.objectContaining({ id: 7, project_id: 1 }));
    closeModal();
    routing.onShow.mockClear();
    openModal(null);
    expect(routing.onShow).not.toHaveBeenCalled();
  });

  it('reports the issue again after a move, with its new project', async () => {
    await openModalWithMock(makeIssue({ id: 1, project_id: 1 }));
    routing.onShow.mockClear();
    vi.mocked(api.moveIssue).mockResolvedValue({ issue: makeIssue({ id: 1, project_id: 2, label: null, release_id: null, status: 'Open' }), etag: '"move-etag"' });
    const projectSelect = byId('project-select', HTMLInputElement);
    projectSelect.value = '2';
    projectSelect.dispatchEvent(new Event('change'));
    await flush();
    expect(routing.onShow).toHaveBeenCalledWith(expect.objectContaining({ id: 1, project_id: 2 }));
  });

  it.each([
    ['Done', 'done-btn'],
    ['Cancel', 'cancel-btn'],
  ])('reports the close by %s', async (_, button) => {
    await openModalWithMock(makeIssue({ id: 1 }));
    byId(button).click();
    await flush();
    expect(routing.onClose).toHaveBeenCalledOnce();
  });

  it('reports the close after archiving', async () => {
    await openModalWithMock(makeIssue({ id: 1, status: 'Done' }));
    vi.mocked(utils.showConfirm).mockResolvedValue(true);
    byId('archive-issue-btn').click();
    await flush();
    expect(routing.onClose).toHaveBeenCalledOnce();
  });

  it('closes on Back without asking when no text would be lost', async () => {
    await openModalWithMock(makeIssue({ id: 1 }));
    expect(hasUnsavedText()).toBe(false);
    expect(await closeFromHistory()).toBe(true);
    expect(utils.confirmDiscard).not.toHaveBeenCalled();
    expect(isIssueModalOpen()).toBe(false);
    expect(routing.onClose).toHaveBeenCalledOnce();
  });

  it('asks on Back while an editor holds text and closes after Discard', async () => {
    await openModalWithMock(makeIssue({ id: 1, title: 'Original' }));
    const title = byId('title', HTMLInputElement);
    title.click();
    title.value = 'Typed';
    expect(hasUnsavedText()).toBe(true);

    expect(await closeFromHistory()).toBe(true);
    expect(utils.confirmDiscard).toHaveBeenCalledWith(true);
    expect(isIssueModalOpen()).toBe(false);
    expect(api.updateIssue).not.toHaveBeenCalled();
  });

  it.each([
    ['the title', () => byId('title').click()],
    ['the description', () => byId('description-preview').click()],
  ])('closes on Back without asking when %s is only open for editing', async (_, startEditing) => {
    await openModalWithMock(makeIssue({ id: 1, title: 'Original', description: 'Text' }));
    startEditing();
    expect(hasUnsavedText()).toBe(false);

    expect(await closeFromHistory()).toBe(true);
    expect(utils.confirmDiscard).not.toHaveBeenCalled();
    expect(isIssueModalOpen()).toBe(false);
  });

  it('counts the description once it differs from the text the editor opened with', async () => {
    await openModalWithMock(makeIssue({ id: 1, description: 'Text' }));
    byId('description-preview').click();
    const editor = byId('description-editor', HTMLTextAreaElement);
    editor.value = 'Changed';
    expect(hasUnsavedText()).toBe(true);
    editor.value = 'Text';
    expect(hasUnsavedText()).toBe(false);
  });

  it('counts a task in edit mode only once its title changed', async () => {
    vi.mocked(tasks.renderTasks).mockImplementation((_taskList, container, _issue, callbacks) => {
      container.innerHTML = '<li class="task-item editing" data-id="101"><input class="task-title-input" value="Task 1" data-original-title="Task 1"></li>';
      assert(callbacks?.onTaskEditStart);
      callbacks.onTaskEditStart(vi.fn());
    });
    await openModalWithMock(makeIssue({ id: 1, tasks: [makeTask({ id: 101, title: 'Task 1' })] }));
    expect(hasUnsavedText()).toBe(false);
    bySelector(document, '#issue-modal .task-title-input', HTMLInputElement).value = 'Changed';
    expect(hasUnsavedText()).toBe(true);
    vi.mocked(tasks.renderTasks).mockReset();
  });

  it('counts an open comment editor only once its text changed', async () => {
    await openModalWithMock(makeIssue({ id: 1 }));
    let changed = false;
    vi.mocked(activity.getOpenCommentDraft).mockReturnValue({ changed: () => changed, save: vi.fn(), discard: vi.fn() });
    expect(hasUnsavedText()).toBe(false);
    changed = true;
    expect(hasUnsavedText()).toBe(true);
    vi.mocked(activity.getOpenCommentDraft).mockReset();
  });

  it('stays open with the text on Back when the user keeps editing', async () => {
    await openModalWithMock(makeIssue({ id: 1, title: 'Original' }));
    const title = byId('title', HTMLInputElement);
    title.click();
    title.value = 'Typed';
    vi.mocked(utils.confirmDiscard).mockResolvedValue(false);

    expect(await closeFromHistory()).toBe(false);
    expect(isIssueModalOpen()).toBe(true);
    expect(title.value).toBe('Typed');
    expect(routing.onClose).not.toHaveBeenCalled();
  });

  it('counts the title or description of a new issue as text that would be lost', () => {
    openModal(null);
    expect(hasUnsavedText()).toBe(false);
    byId('title', HTMLInputElement).value = 'New';
    expect(hasUnsavedText()).toBe(true);
    byId('title', HTMLInputElement).value = '';
    byId('description-editor', HTMLTextAreaElement).value = 'Text';
    expect(hasUnsavedText()).toBe(true);
  });

  it('leaves the dialog to Done on Back while Done is asking', async () => {
    await openModalWithMock(makeIssue({ id: 1, description: 'Original' }));
    byId('description-preview').click();
    byId('description-editor', HTMLTextAreaElement).value = 'Changed';
    const question = Promise.withResolvers<boolean>(); // "Save description?" stays open
    vi.mocked(utils.showConfirm).mockReturnValueOnce(question.promise);
    byId('done-btn').click();
    await flush();

    expect(await closeFromHistory()).toBe(false);
    expect(utils.confirmDiscard).not.toHaveBeenCalled();
    expect(isIssueModalOpen()).toBe(true);

    question.resolve(false); // Discard: Done closes the dialog
    await flush();
    expect(isIssueModalOpen()).toBe(false);
  });
});

describe('Project Selector Coverage', () => {
  beforeEach(() => {
    setupModalFixture();
  });

  it('should update project-text after fetchProjects resolves with a matching project (lines 198-199)', async () => {
    const issue = makeIssue({ id: 1, title: 'Test', project_id: 2 });
    vi.mocked(api.fetchIssueById).mockResolvedValue({ issue, etag: '"etag"' });
    vi.mocked(api.fetchProjects).mockResolvedValue([
      makeProject({ id: 1, name: 'Default' }),
      makeProject({ id: 2, name: 'My Project' })
    ]);

    openModal(issue);
    await new Promise(process.nextTick);

    expect(byId('project-text').textContent).toBe('My Project');
  });

  it('should not update project-text when project_id is not found in fetched projects (line 198 branch false)', async () => {
    byId('project-text').textContent = 'Other project';
    const issue = makeIssue({ id: 1, title: 'Test', project_id: 99 });
    vi.mocked(api.fetchIssueById).mockResolvedValue({ issue, etag: '"etag"' });
    vi.mocked(api.fetchProjects).mockResolvedValue([makeProject({ id: 1, name: 'Default' })]);

    openModal(issue);
    await new Promise(process.nextTick);

    // Initial value set from issue?.project?.name ?? 'default' (no project object)
    expect(byId('project-text').textContent).toBe('default');
  });

  it('should move issue when project-select changes with currentIssue set', async () => {
    state.currentIssue = makeIssue({ id: 1, title: 'Test', project_id: 1 });
    vi.mocked(api.moveIssue).mockResolvedValue({ issue: makeIssue({ id: 1, project_id: 2, label: null, release_id: null, status: 'Open' }), etag: '"move-etag"' });

    const projectSelect = byId('project-select', HTMLInputElement);
    projectSelect.value = '2';
    projectSelect.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    expect(api.moveIssue).toHaveBeenCalledWith(1, 2, 'AdminPass123!');
    expect(state.currentIssue?.project_id).toBe(2);
  });

  it('should not call moveIssue and revert dropdown when user cancels confirmation', async () => {
    state.currentIssue = makeIssue({ id: 1, title: 'Test', project_id: 1, project: makeProject({ name: 'Default' }) });
    vi.mocked(utils.promptAdminPasswordConfirmation).mockResolvedValue(false);

    const projectSelect = byId('project-select', HTMLInputElement);
    projectSelect.value = '2';
    projectSelect.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    expect(api.moveIssue).not.toHaveBeenCalled();
    expect(projectSelect.value).toBe('1');
    expect(byId('project-text').textContent).toBe('Default');
  });

  it('keeps the issue project\'s labels, releases and statuses when the move to another project is cancelled', async () => {
    const releasesA = [makeRelease({ id: 5, name: 'A-1.0', project_id: 1 })];
    state.releases = releasesA;
    state.labels = [makeLabel({ id: 7, name: 'Bug', project_id: 1 })];
    vi.mocked(api.fetchProjects).mockResolvedValue([makeProject({ id: 1, name: 'Default' }), makeProject({ id: 2, name: 'Other' })]);
    vi.mocked(api.fetchLabelsByProject).mockImplementation(async (projectId) =>
      projectId === 1 ? [makeLabel({ id: 7, name: 'Bug', project_id: 1 })] : [makeLabel({ id: 20, name: 'B-Label', project_id: 2 })]);
    vi.mocked(api.fetchReleases).mockResolvedValue([makeRelease({ id: 30, name: 'B-1.0', project_id: 2 })]);
    vi.mocked(api.fetchStatusConfig).mockResolvedValue(makeStatusConfig({ project_id: 2 }));
    const issue = makeIssue({ id: 1, project_id: 1, status: 'Done', label: makeLabel({ id: 7, name: 'Bug' }), release_id: 5, release: makeRelease({ id: 5, name: 'A-1.0' }) });
    await openModalWithMock(issue);
    await new Promise(process.nextTick);
    // The dialog stays open until the project's data has arrived, then the user cancels.
    const dialog = Promise.withResolvers<boolean>();
    vi.mocked(utils.promptAdminPasswordConfirmation).mockImplementationOnce(() => dialog.promise);

    document.querySelectorAll<HTMLElement>('#project-options .custom-option')[1].click();
    await new Promise(process.nextTick);
    dialog.resolve(false);
    await new Promise(process.nextTick);

    expect(byId('project-select', HTMLInputElement).value).toBe('1');
    expect(byId('status', HTMLInputElement).value).toBe('Done');
    expect(byId('label-select', HTMLInputElement).value).toBe('7');
    expect(byId('label-text').textContent).toBe('Bug');
    expect(byId('release-select', HTMLInputElement).value).toBe('5');
    expect(state.releases).toBe(releasesA);
    expect(state.statusConfig).toEqual(SELECTED_PROJECT_CONFIG);
    expect([...document.querySelectorAll('#label-options .custom-option')].map(o => o.textContent)).toEqual(['No Label', 'Bug']);
  });

  it('should not call moveIssue when project-select changes without currentIssue', async () => {
    state.currentIssue = null;

    const projectSelect = byId('project-select', HTMLInputElement);
    projectSelect.value = '2';
    projectSelect.dispatchEvent(new Event('change'));

    await new Promise(process.nextTick);

    expect(api.moveIssue).not.toHaveBeenCalled();
  });

  it('loads the chosen project\'s labels, releases and statuses in the new-issue form', async () => {
    const releasesB = [makeRelease({ id: 30, name: 'B-1.0', project_id: 2 })];
    vi.mocked(api.fetchProjects).mockResolvedValue([makeProject({ id: 1, name: 'Default' }), makeProject({ id: 2, name: 'Other' })]);
    vi.mocked(api.fetchLabelsByProject).mockResolvedValue([makeLabel({ id: 10, name: 'Backend' })]);
    vi.mocked(api.fetchReleases).mockResolvedValue(releasesB);
    vi.mocked(api.fetchStatusConfig).mockResolvedValue(makeStatusConfig({ project_id: 2 }));

    openModal(null);
    await new Promise(process.nextTick);

    // Second option corresponds to project id=2 ('Other')
    const option = document.querySelectorAll<HTMLElement>('#project-options .custom-option')[1];
    option.click();
    await new Promise(process.nextTick);

    expect(api.fetchLabelsByProject).toHaveBeenCalledWith(2);
    expect(api.fetchReleases).toHaveBeenCalledWith(2);
    expect(api.fetchStatusConfig).toHaveBeenCalledWith(2);
    expect(byId('label-select', HTMLInputElement).value).toBe('');
    expect(byId('label-text').textContent).toBe('No Label');
    expect([...document.querySelectorAll('#label-options .custom-option')].map(o => o.textContent)).toEqual(['No Label', 'Backend']);
    expect([...document.querySelectorAll('#release-options .custom-option')].map(o => o.textContent)).toEqual(['No Release', 'B-1.0']);
    // The board's state keeps the selected project's options.
    expect(state.releases).toEqual([]);
    expect(state.statusConfig).toEqual(SELECTED_PROJECT_CONFIG);
    expect(byId('status', HTMLInputElement).value).toBe('Open');
  });

  it('shows an error when the chosen project\'s options cannot be loaded', async () => {
    vi.mocked(api.fetchProjects).mockResolvedValue([makeProject({ id: 1, name: 'Default' }), makeProject({ id: 2, name: 'Other' })]);
    vi.mocked(api.fetchLabelsByProject).mockRejectedValue(new Error('Network error'));

    openModal(null);
    await new Promise(process.nextTick);

    const option = document.querySelectorAll<HTMLElement>('#project-options .custom-option')[1];
    option.click();
    await new Promise(process.nextTick);

    expect(utils.showLoadFailure).toHaveBeenCalledWith('Status, labels and releases', new Error('Network error'));
  });

  it('loads the new project\'s labels, releases and statuses once the issue has moved', async () => {
    const releasesB = [makeRelease({ id: 30, name: 'B-1.0', project_id: 2 })];
    vi.mocked(api.fetchProjects).mockResolvedValue([makeProject({ id: 1, name: 'Default' }), makeProject({ id: 2, name: 'Other' })]);
    vi.mocked(api.fetchLabelsByProject).mockImplementation(async (projectId) =>
      projectId === 1 ? [makeLabel({ id: 7, name: 'Bug', project_id: 1 })] : [makeLabel({ id: 20, name: 'B-Label', project_id: 2 })]);
    vi.mocked(api.fetchReleases).mockResolvedValue(releasesB);
    vi.mocked(api.fetchStatusConfig).mockResolvedValue(makeStatusConfig({ project_id: 2 }));
    vi.mocked(api.moveIssue).mockResolvedValue({ issue: makeIssue({ id: 1, project_id: 2, status: 'Open' }), etag: '"move-etag"' });
    await openModalWithMock(makeIssue({ id: 1, project_id: 1, status: 'Done', label: makeLabel({ id: 7, name: 'Bug' }), release_id: 5 }));
    await new Promise(process.nextTick);

    document.querySelectorAll<HTMLElement>('#project-options .custom-option')[1].click();
    await new Promise(process.nextTick);

    expect(api.moveIssue).toHaveBeenCalledWith(1, 2, 'AdminPass123!');
    expect(api.fetchReleases).toHaveBeenCalledWith(2);
    expect([...document.querySelectorAll('#release-options .custom-option')].map(o => o.textContent)).toEqual(['No Release', 'B-1.0']);
    // The board's state keeps the selected project's options.
    expect(state.releases).toEqual([]);
    expect(state.statusConfig).toEqual(SELECTED_PROJECT_CONFIG);
    expect(byId('status', HTMLInputElement).value).toBe('Open');
    expect(byId('label-select', HTMLInputElement).value).toBe('');
    expect(byId('release-select', HTMLInputElement).value).toBe('');
    expect([...document.querySelectorAll('#label-options .custom-option')].map(o => o.textContent)).toEqual(['No Label', 'B-Label']);
  });
});

// ─── Project context: an issue of a project other than the selected one (My Work) ─

describe('Project context of the issue dialog', () => {
  beforeEach(() => {
    setupModalFixture();
  });

  const namesB = { stage1_name: 'Testing', stage2_name: 'Review' };

  function mockProjectB() {
    vi.mocked(api.fetchLabelsByProject).mockImplementation(async id => id === 2 ? [makeLabel({ id: 20, name: 'B-Label', project_id: 2 })] : []);
    vi.mocked(api.fetchReleases).mockImplementation(async id => id === 2 ? [makeRelease({ id: 30, name: 'B-1.0', project_id: 2 })] : []);
    vi.mocked(api.fetchStatusConfig).mockImplementation(async id => makeStatusConfig({ project_id: id, ...namesB }));
  }

  const issueB = (overrides: Partial<Issue> = {}) => makeIssue({
    id: 7, project_id: 2, status: 'Stage1',
    label: makeLabel({ id: 20, name: 'B-Label' }),
    release_id: 30, release: makeRelease({ id: 30, name: 'B-1.0' }),
    ...overrides,
  });
  // The fixture's triggers are divs (buttons on the page): read the property as the other tests do.
  const triggerDisabled = (id: string) => document.querySelector<HTMLButtonElement>(`#${id}`)?.disabled;
  const projectTriggersDisabled = () => ['status-trigger', 'label-trigger', 'release-trigger'].map(triggerDisabled);
  const optionTexts = (id: string) => [...document.querySelectorAll(`#${id} .custom-option`)].map(o => o.textContent);

  it('loads the options of an issue from another project, with the dropdowns disabled until they arrive', async () => {
    mockProjectB();
    const cfg = Promise.withResolvers<StatusConfig>();
    vi.mocked(api.fetchStatusConfig).mockReturnValueOnce(cfg.promise);

    await openModalWithMock(issueB());

    expect(projectTriggersDisabled()).toEqual([true, true, true]);
    expect(triggerDisabled('priority-trigger')).toBe(false);
    expect(byId('release-text').textContent).toBe('B-1.0');

    cfg.resolve(makeStatusConfig({ project_id: 2, ...namesB }));
    await flush();

    expect(projectTriggersDisabled()).toEqual([false, false, false]);
    expect(byId('status-text').textContent).toBe('Testing');
    expect(optionTexts('status-options')).toEqual(['Open', 'Todo', 'Testing', 'Review', 'Done', 'Archived']);
    expect(optionTexts('label-options')).toEqual(['No Label', 'B-Label']);
    expect(optionTexts('release-options')).toEqual(['No Release', 'B-1.0']);
    expect(api.fetchLabelsByProject).toHaveBeenCalledWith(2);
    expect(api.fetchReleases).toHaveBeenCalledWith(2);
    expect(api.fetchStatusConfig).toHaveBeenCalledWith(2);
    expect(activity.setActivityStatusNames).toHaveBeenLastCalledWith(expect.objectContaining(namesB));
    // The board's state keeps the selected project's options.
    expect(state.releases).toEqual([]);
    expect(state.statusConfig).toEqual(SELECTED_PROJECT_CONFIG);
    expect(state.labelsProjectId).toBe(1);
  });

  it.each([
    ['not loaded', null],
    ["another project's", makeStatusConfig({ project_id: 1, stage1_name: 'Pending' })],
  ])('fetches the options when the cached status config is %s', async (_, statusConfig) => {
    mockProjectB();
    state.selectedProjectId = 2;
    state.labelsProjectId = 2;
    state.statusConfig = statusConfig;

    await openModalWithMock(issueB());
    expect(projectTriggersDisabled()).toEqual([true, true, true]);
    await flush();

    expect(optionTexts('status-options')).toEqual(['Open', 'Todo', 'Testing', 'Review', 'Done', 'Archived']);
    expect(optionTexts('label-options')).toEqual(['No Label', 'B-Label']);
    expect(optionTexts('release-options')).toEqual(['No Release', 'B-1.0']);
  });

  it('does not take over the release of the issue opened before while the options of a new issue load', async () => {
    mockProjectB();
    await openModalWithMock(issueB());
    await flush();
    expect(byId('release-select', HTMLInputElement).value).toBe('30');
    closeModal();

    vi.mocked(api.fetchStatusConfig).mockReturnValueOnce(new Promise(() => {}));
    localStorage.setItem('wuflow_selectedProjectId', '2');
    openModal(null);

    expect(projectTriggersDisabled()).toEqual([true, true, true]);
    expect(byId('release-select', HTMLInputElement).value).toBe('');
    expect(byId('release-text').textContent).toBe('No Release');
  });

  it('uses the cached options for an issue of the selected project', async () => {
    mockProjectB();
    await openModalWithMock(makeIssue({ id: 1, project_id: 1, status: 'Stage2' }));
    await flush();

    expect(api.fetchLabelsByProject).not.toHaveBeenCalled();
    expect(api.fetchReleases).not.toHaveBeenCalled();
    expect(api.fetchStatusConfig).not.toHaveBeenCalled();
    expect(byId('status-text').textContent).toBe('Working');
    expect(projectTriggersDisabled()).toEqual([false, false, false]);
  });

  it('keeps the dropdowns disabled and shows the error when the options cannot be loaded', async () => {
    mockProjectB();
    vi.mocked(api.fetchReleases).mockRejectedValueOnce(new Error('Network error'));

    await openModalWithMock(issueB());
    await flush();

    expect(utils.showLoadFailure).toHaveBeenCalledWith('Status, labels and releases', new Error('Network error'));
    expect(projectTriggersDisabled()).toEqual([true, true, true]);
  });

  it('ignores options that arrive after another issue was opened', async () => {
    mockProjectB();
    const cfg = Promise.withResolvers<StatusConfig>();
    vi.mocked(api.fetchStatusConfig).mockReturnValueOnce(cfg.promise);
    await openModalWithMock(issueB());
    closeModal();
    await openModalWithMock(makeIssue({ id: 1, project_id: 1, status: 'Stage1' }));

    cfg.resolve(makeStatusConfig({ project_id: 2, ...namesB }));
    await flush();

    expect(byId('status-text').textContent).toBe('Pending');
    expect(optionTexts('status-options')).not.toContain('Testing');
    expect(projectTriggersDisabled()).toEqual([false, false, false]);
  });

  it('keeps an archived issue of another project read-only once its options are loaded', async () => {
    mockProjectB();
    await openModalWithMock(issueB({ status: 'Archive' }));
    await flush();

    expect(projectTriggersDisabled()).toEqual([true, true, true]);
  });

  it('saves a change to the issue\'s own project with its ETag', async () => {
    mockProjectB();
    await openModalWithMock(issueB());
    await flush();

    byId('label-trigger').click();
    [...document.querySelectorAll<HTMLElement>('#label-options .custom-option')][0].click(); // No Label
    await flush();

    expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ id: 7, label: null }), '"test-etag"');
  });
});

// ─── renderReleaseOptions ──────────────────────────────────────────────────────

describe('Issue dialog dropdowns: sort order', () => {
  const texts = (id: string) => [...document.querySelectorAll<HTMLElement>(`#${id} .custom-option`)].map(o => o.textContent);

  beforeEach(() => {
    mountPage('.modal-sidebar');
    state.currentUser = makeUser({ id: 1, first_name: 'Me', last_name: 'User' });
  });

  it('sorts labels by name, ignoring case, after "No Label"', () => {
    renderLabelOptions([makeLabel({ id: 1, name: 'feature' }), makeLabel({ id: 2, name: 'Bug' })]);
    expect(texts('label-options')).toEqual(['No Label', 'Bug', 'feature']);
  });

  it('sorts projects by name', () => {
    renderProjectOptions([makeProject({ id: 1, name: 'personal' }), makeProject({ id: 2, name: 'jobs' })]);
    expect(texts('project-options')).toEqual(['jobs', 'personal']);
  });

  it('sorts assignees by full name after "Unassigned" and "Assign to me", with the full name as tooltip', () => {
    renderAssigneeOptions([
      makeUser({ id: 2, first_name: 'Sarah', last_name: 'Chen', active: true }),
      makeUser({ id: 3, first_name: 'Lena', last_name: 'Hoffmann', active: true }),
    ]);
    expect(texts('assignee-options')).toEqual(['Unassigned', 'Assign to me', 'Lena Hoffmann', 'Sarah Chen']);
    expect(document.querySelectorAll<HTMLElement>('#assignee-options .custom-option')[2].title).toBe('Lena Hoffmann');
  });

  it('sorts numbers in release names by value', () => {
    renderReleaseOptions([makeRelease({ id: 1, name: 'v1.10' }), makeRelease({ id: 2, name: 'v1.9' })], null);
    expect(texts('release-options')).toEqual(['No Release', 'v1.9', 'v1.10']);
  });

  it('gives the fixed entries and the priorities their text as tooltip', () => {
    renderLabelOptions([]);
    renderReleaseOptions([], null);
    renderAssigneeOptions([]);
    renderPriorityOptions();
    const titles = (id: string) => [...document.querySelectorAll<HTMLElement>(`#${id} .custom-option`)].map(o => o.title);
    expect(titles('label-options')).toEqual(['No Label']);
    expect(titles('release-options')).toEqual(['No Release']);
    expect(titles('assignee-options')).toEqual(['Unassigned', 'Assign to me']);
    expect(titles('priority-options')).toEqual(texts('priority-options'));
    expect(titles('priority-options').length).toBeGreaterThan(0);
  });
});

describe('renderReleaseOptions', () => {
  beforeEach(() => {
    mountPage('.modal-sidebar');
  });

  it('always renders a "No Release" option', () => {
    renderReleaseOptions([], null);
    const opts = document.querySelectorAll<HTMLElement>('#release-options .custom-option');
    expect(opts).toHaveLength(1);
    expect(opts[0].textContent).toBe('No Release');
  });

  it('renders one option per release plus the "No Release" option', () => {
    renderReleaseOptions([makeRelease({ id: 1, name: 'v1.0' }), makeRelease({ id: 2, name: 'v2.0' })], null);
    const opts = document.querySelectorAll<HTMLElement>('#release-options .custom-option');
    expect(opts).toHaveLength(3);
    expect(opts[1].textContent).toBe('v1.0');
    expect(opts[2].textContent).toBe('v2.0');
  });

  it('sets input value and text to the matching release when currentReleaseId is provided', () => {
    renderReleaseOptions([makeRelease({ id: 1, name: 'v1.0' })], 1);
    expect(byId('release-select', HTMLInputElement).value).toBe('1');
    expect(byId('release-text').textContent).toBe('v1.0');
  });

  it('sets text to "No Release" when currentReleaseId is not found in the list', () => {
    renderReleaseOptions([makeRelease({ id: 1, name: 'v1.0' })], 999);
    expect(byId('release-select', HTMLInputElement).value).toBe('999');
    expect(byId('release-text').textContent).toBe('No Release');
  });

  it('sets input to empty and text to "No Release" when currentReleaseId is null', () => {
    renderReleaseOptions([makeRelease({ id: 1, name: 'v1.0' })], null);
    expect(byId('release-select', HTMLInputElement).value).toBe('');
    expect(byId('release-text').textContent).toBe('No Release');
  });

  it('selects "No Release" option on click and closes dropdown', () => {
    renderReleaseOptions([makeRelease({ id: 1, name: 'v1.0' })], 1);
    const noReleaseOpt = bySelector(document, '#release-options .custom-option');
    noReleaseOpt.click();
    expect(byId('release-select', HTMLInputElement).value).toBe('');
    expect(byId('release-text').textContent).toBe('No Release');
    expect(byId('release-options').classList.contains('hidden')).toBe(true);
  });

  it('selects a specific release option on click', () => {
    renderReleaseOptions([makeRelease({ id: 1, name: 'v1.0' })], null);
    const opts = document.querySelectorAll<HTMLElement>('#release-options .custom-option');
    opts[1].click(); // v1.0
    expect(byId('release-select', HTMLInputElement).value).toBe('1');
    expect(byId('release-text').textContent).toBe('v1.0');
  });
});

// ─── release-select inline save ───────────────────────────────────────────────

describe('release-select change handler', () => {
  beforeEach(() => {
    setupModalFixture();
    vi.mocked(api.updateIssue).mockResolvedValue({ issue: makeIssue({ id: 1, release_id: 2, release: makeRelease({ id: 2, name: 'v2.0' }) }), etag: '"etag"', conflict: false });
    state.releases = [makeRelease({ id: 2, name: 'v2.0' })];
  });

  it('calls updateIssue with new release_id when release-select changes to a release', async () => {
    const issue = makeIssue({ id: 1, title: 'T', status: 'Open', release_id: null, release: null });
    vi.mocked(api.fetchIssueById).mockResolvedValue({ issue, etag: '"e"' });
    vi.mocked(setCurrentIssue).mockImplementation(v => { state.currentIssue = v; });
    openModal(issue);
    state.currentIssue = issue;

    const releaseSelect = byId('release-select', HTMLInputElement);
    releaseSelect.value = '2';
    releaseSelect.dispatchEvent(new Event('change'));
    await new Promise(process.nextTick);

    expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ release_id: 2 }),
      expect.any(String)
    );
  });

  it('skips the deadline check when the modal was closed while the release was saving', async () => {
    const issue = makeIssue({ id: 1, title: 'T', status: 'Open', release_id: null, release: null });
    vi.mocked(api.fetchIssueById).mockResolvedValue({ issue, etag: '"e"' });
    vi.mocked(setCurrentIssue).mockImplementation(v => { state.currentIssue = v; });
    const answerSave = answerByHand();
    vi.mocked(api.updateIssue).mockImplementationOnce(answerSave.save);
    openModal(issue);
    await new Promise(process.nextTick);
    vi.mocked(utils.getDeadlineStatus).mockClear();

    const releaseSelect = byId('release-select', HTMLInputElement);
    releaseSelect.value = '2';
    releaseSelect.dispatchEvent(new Event('change'));
    await new Promise(process.nextTick);
    closeModal();
    answerSave.answer('"e2"');
    await new Promise(process.nextTick);

    expect(api.updateIssue).toHaveBeenCalled();
    expect(utils.getDeadlineStatus).not.toHaveBeenCalled();
  });

  it('calls updateIssue with release_id null when release-select is cleared', async () => {
    const issue = makeIssue({ id: 1, title: 'T', status: 'Open', release_id: 2, release: makeRelease({ id: 2, name: 'v2.0' }) });
    vi.mocked(api.fetchIssueById).mockResolvedValue({ issue, etag: '"e"' });
    vi.mocked(api.updateIssue).mockResolvedValue({ issue: makeIssue({ ...issue, release_id: null, release: null }), etag: '"e2"', conflict: false });
    vi.mocked(setCurrentIssue).mockImplementation(v => { state.currentIssue = v; });
    openModal(issue);
    state.currentIssue = issue;

    const releaseSelect = byId('release-select', HTMLInputElement);
    releaseSelect.value = '';
    releaseSelect.dispatchEvent(new Event('change'));
    await new Promise(process.nextTick);

    expect(api.updateIssue).toHaveBeenCalledWith(expect.objectContaining({ release_id: null }),
      expect.any(String)
    );
  });
});

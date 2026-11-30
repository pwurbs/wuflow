import { fetchHistory, fetchComments, createComment, updateComment, deleteComment } from '../api.ts';
import { byId, escapeHtml, formatDateTime, getUserInitials, showNotification, loadFailureMessage, showLoadFailure, showConfirm, initCharCounter, continueListOnEnter, guardSubmit, confirmDiscard, setAriaDisabled, errorMessage } from '../utils.ts';
import { renderMarkdown } from '../markdown.ts';
import { bindIssueLinkTitles } from './issue-link-titles.ts';
import { getStatusLabel } from '../status-config.ts';
import type { StatusNames } from '../status-config.ts';
import { userCan, isCommentModerator, ACTION_CREATE_COMMENT, ACTION_UPDATE_COMMENT, ACTION_DELETE_COMMENT } from '../permissions.ts';
import { state } from '../state.ts';
import type { Comment, HistoryEntry, Issue, UserRef } from '../models.ts';

const MAX_COMMENT_LENGTH = 1000;

interface ActivityCallbacks {
  onEditStart?: () => void;
  onEditEnd?: () => void;
}

// The open comment editor: save resolves true once saved.
interface CommentDraft {
  changed: () => boolean;
  save: () => Promise<boolean>;
  discard: () => void;
}

interface ActivityContext {
  issue: Issue | null;
  history: HistoryEntry[];
  comments: Comment[];
  callbacks: ActivityCallbacks;
  activeTab: 'comments' | 'history';
  readOnly: boolean;
  // Only one comment may be in edit mode at a time — otherwise saving one
  // triggers a refreshComments() re-render that discards any other comment's
  // in-progress (unsaved) edit. The new-comment form counts as an edit too.
  activeEditor: null | 'new' | number;
  draft: CommentDraft | null; // null while no editor is open
  // Column names of the issue's project for status changes; null: the selected project's.
  statusNames: StatusNames | null;
}

// Module-level context so tab switching and post-CRUD re-renders don't need to
// re-fetch the whole issue. Mirrors the closure style used by renderTasks.
const ctx: ActivityContext = {
  issue: null,
  history: [],
  comments: [],
  callbacks: {},
  activeTab: 'comments',
  readOnly: false,
  activeEditor: null,
  draft: null,
  statusNames: null
};

// Sets the column names used for status changes in the History tab (set by the issue
// dialog once it knows the issue project's names) and re-renders the history.
export function setActivityStatusNames(statusNames: StatusNames | null) {
  ctx.statusNames = statusNames;
  if (ctx.issue) renderHistory(els().historyList);
}

// Monotonic sequence guard against out-of-order async responses. loadActivity,
// refreshHistory, and refreshComments each bump this before awaiting; if a
// newer call has started by the time an older one's fetch resolves (e.g. the
// modal closed and reopened on a different issue while a background
// refreshHistory() from a field save was still in flight), the stale result is
// discarded instead of clobbering the fresher render.
let requestSeq = 0;
// Comments can only be written once loadActivity has set the issue.
function shownIssue() {
  if (!ctx.issue) throw new Error('No issue loaded');
  return ctx.issue;
}

function nextSeq() { return ++requestSeq; }
function isStale(seq: number) { return seq !== requestSeq; }

const els = () => ({
  section: byId('activity-section'),
  tabComments: byId('tab-comments'),
  tabHistory: byId('tab-history'),
  commentList: byId('comment-list'),
  historyList: byId('history-list'),
  form: byId('comment-form-container'),
  editor: byId('new-comment-editor'),
  input: byId('new-comment-body', HTMLTextAreaElement),
  actions: byId('new-comment-actions'),
  addBtn: byId('add-comment-btn'),
  cancelBtn: byId('cancel-comment-btn')
});

// Counter of the new-comment textarea. Kept at module scope because it's driven
// manually by open/closeNewCommentForm rather than by focus/blur.
let newCommentCounter: ReturnType<typeof initCharCounter> | null = null;

// setupActivity wires the listeners (tab switching + new-comment form). Call
// once at app start, like setupModal.
export function setupActivity() {
  const e = els();
  e.tabComments.addEventListener('click', () => switchTab('comments'));
  e.tabHistory.addEventListener('click', () => switchTab('history'));
  // Links in a comment open in a new tab, like those in the description, instead of
  // replacing the app in this one.
  e.commentList.addEventListener('click', (ev) => {
    const anchor = ev.target instanceof Element ? ev.target.closest('.comment-body a') : null;
    if (!(anchor instanceof HTMLAnchorElement)) return;
    ev.preventDefault();
    globalThis.open(anchor.href, '_blank', 'noopener,noreferrer');
  });
  bindIssueLinkTitles(e.commentList);
  // ✓ and Ctrl/Cmd+Enter share the in-flight submit instead of posting the same
  // comment twice while the first request is still running.
  const submitNewCommentOnce = guardSubmit(submitNewComment, { field: e.editor });
  e.addBtn.addEventListener('click', submitNewCommentOnce);
  e.cancelBtn.addEventListener('click', discardNewComment);
  const input = e.input;
  // manual: true — the counter is tied to the form's edit mode (like the
  // inline comment editor's), not to focus.
  newCommentCounter = initCharCounter(input, MAX_COMMENT_LENGTH, { manual: true });
  // Focus rather than click, so tabbing into the field opens the form too.
  input.addEventListener('focus', () => openNewCommentForm(submitNewCommentOnce));
  // An empty field means nothing was written yet — collapse again instead of
  // holding the single-editor guard for a form the user only passed through.
  input.addEventListener('blur', () => {
    if (!input.value.trim()) closeNewCommentForm();
  });
  // The textarea grows with its content, which can push the action bar out
  // of sight on a long comment.
  input.addEventListener('input', () => {
    if (ctx.activeEditor === 'new') ensureNewCommentVisible(e.editor);
  });
  input.addEventListener('keydown', (ev) => handleCommentKeydown(ev, input, submitNewCommentOnce, discardNewComment));
}

// The new-comment form starts collapsed (just the textarea) and only shows its
// ✓/✕ bar once the user actually starts writing — same as the issue
// description, which shows its action bar only in edit mode.
// Shared by the new-comment form and the comment editor: Ctrl/Cmd+Enter saves,
// Escape works like ✕, plain Enter on a list line continues the list.
function handleCommentKeydown(ev: KeyboardEvent, textarea: HTMLTextAreaElement, save: () => unknown, discard: () => unknown) {
  if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
    ev.preventDefault();
    void save();
  } else if (ev.key === 'Escape') {
    ev.preventDefault();
    void discard();
  } else if (ev.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
    continueListOnEnter(textarea, ev);
  }
}

function hasNewCommentText() {
  return els().input.value.trim() !== '';
}

async function discardNewComment() {
  if (ctx.activeEditor !== 'new') return;
  if (await confirmDiscard(hasNewCommentText())) closeNewCommentForm({ clear: true });
}

function openNewCommentForm(save: () => Promise<boolean>) {
  if (ctx.activeEditor !== null) return;
  const e = els();
  ctx.activeEditor = 'new';
  ctx.draft = { changed: hasNewCommentText, save, discard: () => closeNewCommentForm({ clear: true }) };
  e.actions.classList.remove('hidden');
  newCommentCounter?.show();
  // No active row: every existing comment's Edit/Delete is hidden while the
  // new comment is unconfirmed.
  setOtherCommentsActionsHidden(e.commentList, null);
  ctx.callbacks.onEditStart?.();
  ensureNewCommentVisible(e.editor);
}

// The form sits at the very bottom of the modal's main column, so opening it
// (or growing the textarea via field-sizing: content) can push its ✓/✕ bar
// below the fold. block: 'nearest' scrolls the minimum needed and is a no-op
// while the whole editor is already visible. The rAF waits for the layout to
// settle after the action bar is unhidden — same trick as the description
// editor's scroll reset in modal.ts.
let scrollRaf = 0;
let lastEditorHeight: number | null = null;
function ensureNewCommentVisible(editor: HTMLElement) {
  if (!editor.scrollIntoView || scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    // field-sizing: content grows the box on line wraps, not on every
    // keystroke — scrolling only when it actually changed height keeps the
    // smooth animation (and the modal's scroll listener) from restarting
    // under the typist.
    const height = editor.offsetHeight;
    if (height === lastEditorHeight) return;
    lastEditorHeight = height;
    editor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}

// closeNewCommentForm is idempotent — safe to call on a form that's already
// collapsed (e.g. from loadActivity, to drop a draft from a previous issue).
function closeNewCommentForm({ clear = false } = {}) {
  const e = els();
  if (clear) e.input.value = ''; // the counter recomputes on its next show()
  if (ctx.activeEditor !== 'new') return;
  ctx.activeEditor = null;
  ctx.draft = null;
  lastEditorHeight = null; // reopening must scroll again
  e.actions.classList.add('hidden');
  newCommentCounter?.hide();
  setOtherCommentsActionsHidden(e.commentList, null);
  ctx.callbacks.onEditEnd?.();
}

// Mirrors setOtherCommentsActionsHidden for the other side of the guard: while
// an existing comment is being edited, the new-comment form is inactive and
// can't be typed into.
function setNewCommentFormBlocked(blocked: boolean) {
  const { editor, input } = els();
  input.readOnly = blocked;
  setAriaDisabled(editor, blocked);
}

// The open comment editor's draft for the modal's Done handler: { changed, save,
// discard }, save resolving true once saved. null while no comment editor is open.
export function getOpenCommentDraft() {
  return ctx.draft;
}

// Leaves the open comment editor without saving, e.g. when the modal closes.
export function closeCommentEditors() {
  ctx.draft?.discard();
  closeNewCommentForm({ clear: true }); // also drops text left in the collapsed form
}

// loadActivity fetches history + comments for an issue and renders the area.
// Called from the modal's open flow. Defaults to the Comments tab.
export async function loadActivity(issue: Issue, callbacks: ActivityCallbacks = {}) {
  const seq = nextSeq();
  ctx.issue = issue;
  ctx.callbacks = callbacks;
  ctx.readOnly = issue.status === 'Archive';
  ctx.activeTab = 'comments';
  ctx.history = [];
  ctx.comments = [];
  // Drop any draft (and its guard state) left over from a previously opened issue.
  closeCommentEditors();

  els().section.classList.remove('hidden');

  try {
    const [history, comments] = await Promise.all([
      fetchHistory(issue.id),
      fetchComments(issue.id)
    ]);
    if (isStale(seq)) return;
    ctx.history = history || [];
    ctx.comments = comments || [];
  } catch (err) {
    if (isStale(seq)) return;
    showLoadFailure('Comments and history', err);
    return;
  }
  renderAll();
}

function switchTab(tab: ActivityContext['activeTab']) {
  ctx.activeTab = tab;
  renderAll();
}

// refreshHistory re-fetches and re-renders just the History tab. Called by the
// modal after any issue field or task save completes, so a change made while
// the modal stays open shows up immediately instead of only on next reopen.
// No-op if no issue is currently loaded (activity area not open).
export async function refreshHistory() {
  if (!ctx.issue) return;
  const seq = nextSeq();
  const issue = ctx.issue;
  try {
    const history = await fetchHistory(issue.id) || [];
    if (isStale(seq)) return;
    ctx.history = history;
  } catch (err) {
    if (isStale(seq)) return;
    showLoadFailure('History', err);
    return;
  }
  renderAll();
}

function renderAll() {
  const e = els();
  e.tabComments.classList.toggle('active', ctx.activeTab === 'comments');
  e.tabHistory.classList.toggle('active', ctx.activeTab === 'history');
  e.commentList.classList.toggle('hidden', ctx.activeTab !== 'comments');
  e.historyList.classList.toggle('hidden', ctx.activeTab !== 'history');

  // The new-comment form belongs to the Comments tab and is hidden on archived issues.
  const showForm = ctx.activeTab === 'comments' && !ctx.readOnly && userCan(state.currentUser, ACTION_CREATE_COMMENT);
  e.form.classList.toggle('hidden', !showForm);

  renderComments(e.commentList);
  renderHistory(e.historyList);
}

// --- Comments ---------------------------------------------------------------

function authorName(user: UserRef | undefined) {
  if (!user) return 'Unknown user';
  const name = `${user.first_name || ''} ${user.last_name || ''}`.trim();
  return name || user.email || 'Unknown user';
}

// buildAvatarBadge/buildAuthorSpan are shared by renderComments and renderHistory
// so the same initials/title/name logic isn't duplicated per list.
function buildAvatarBadge(user: UserRef | undefined) {
  const badge = document.createElement('div');
  badge.className = 'user-badge';
  badge.textContent = getUserInitials(user);
  badge.title = authorName(user);
  return badge;
}

function buildAuthorSpan(user: UserRef | undefined, className: string) {
  const author = document.createElement('span');
  author.className = className;
  author.textContent = authorName(user);
  return author;
}

function renderComments(container: HTMLElement) {
  container.innerHTML = '';

  if (ctx.comments.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'activity-empty';
    empty.textContent = 'No comments yet.';
    container.appendChild(empty);
    return;
  }

  const cu = state.currentUser;
  ctx.comments.forEach(comment => {
    const li = document.createElement('li');
    li.className = 'comment-item';
    li.dataset.id = String(comment.id);
    if (ctx.readOnly) li.setAttribute('aria-disabled', 'true'); // archived issue

    const canModify = comment.user_id === cu?.id || isCommentModerator(cu);

    const header = document.createElement('div');
    header.className = 'comment-header';

    header.appendChild(buildAvatarBadge(comment.user));

    const meta = document.createElement('div');
    meta.className = 'comment-meta';
    const author = buildAuthorSpan(comment.user, 'comment-author');
    const time = document.createElement('span');
    time.className = 'comment-time';
    time.textContent = comment.edited
      ? formatDateTime(comment.updated_at) + ' · edited'
      : formatDateTime(comment.created_at);
    meta.appendChild(author);
    meta.appendChild(time);
    header.appendChild(meta);

    if (canModify && !ctx.readOnly) {
      header.appendChild(buildCommentActions(comment, li, container));
    }
    li.appendChild(header);

    const body = document.createElement('div');
    body.className = 'comment-body md-preview';
    body.innerHTML = renderMarkdown(comment.body || '');
    li.appendChild(body);

    container.appendChild(li);
  });
}

// Matches .delete-task-btn's icon (tasks.ts) — same glyph, same semantic
// action, reused here for consistency rather than a new delete icon.
const DELETE_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
const EDIT_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>';

function buildCommentActions(comment: Comment, li: HTMLElement, container: HTMLElement) {
  const actions = document.createElement('div');
  actions.className = 'comment-actions';
  // Derived, not patched in afterwards: a re-render while an editor is open
  // (a tab switch, a refresh) has to come back with the guard still applied.
  actions.classList.toggle('actions-hidden', isOtherCommentActive(comment.id));

  if (userCan(state.currentUser, ACTION_UPDATE_COMMENT)) {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'comment-edit-btn';
    editBtn.setAttribute('aria-label', 'Edit comment');
    editBtn.dataset.tooltip = 'Edit comment';
    editBtn.innerHTML = EDIT_ICON;
    editBtn.addEventListener('click', () => enterCommentEdit(comment, li, container));
    actions.appendChild(editBtn);
  }
  if (userCan(state.currentUser, ACTION_DELETE_COMMENT)) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'comment-delete-btn';
    delBtn.setAttribute('aria-label', 'Delete comment');
    delBtn.dataset.tooltip = 'Delete comment';
    delBtn.innerHTML = DELETE_ICON;
    delBtn.addEventListener('click', () => removeComment(comment));
    actions.appendChild(delBtn);
  }
  return actions;
}

// True while some other editor — the new-comment form or a different comment —
// holds the single-editor guard, i.e. this comment's Edit/Delete must not be
// offered.
function isOtherCommentActive(commentId: number) {
  return ctx.activeEditor !== null && ctx.activeEditor !== commentId;
}

// Hides Edit/Delete on every other comment while one is being edited, so
// there's no button to click into the "already editing" error in the first
// place — more preventive than corrective. A null activeLi means "no comment
// is the active one", i.e. hide them all (used while the new-comment form is
// open). Comments rendered later derive the same state via isOtherCommentActive.
function setOtherCommentsActionsHidden(container: HTMLElement, activeLi: HTMLElement | null) {
  container.querySelectorAll<HTMLElement>('.comment-item').forEach(item => {
    if (item === activeLi) return;
    const hidden = isOtherCommentActive(Number(item.dataset.id));
    item.querySelector('.comment-actions')?.classList.toggle('actions-hidden', hidden);
  });
}

function enterCommentEdit(comment: Comment, li: HTMLElement, container: HTMLElement) {
  // The other half of the guard: an unconfirmed new comment blocks editing an
  // existing one (its Edit button is hidden while the form is open).
  if (ctx.activeEditor === 'new') {
    showNotification('Finish the new comment first', 'error');
    return;
  }
  // Safety net: the Edit button on other comments is hidden while one is
  // being edited (see setOtherCommentsActionsHidden), so this should be
  // unreachable via the mouse — kept in case a button is still reachable
  // some other way (e.g. a stale reference).
  if (ctx.activeEditor !== null) {
    showNotification('Finish editing the other comment first', 'error');
    return;
  }
  const body = li.querySelector('.comment-body');
  if (!body) return;
  ctx.activeEditor = comment.id;
  setOtherCommentsActionsHidden(container, li);
  setNewCommentFormBlocked(true);

  // Same flush, single-border structure as the new-comment form
  // (.comment-editor-container) — textarea and action bar share one border,
  // no background seam between them.
  const editorContainer = document.createElement('div');
  editorContainer.className = 'comment-editor-container';

  const wrapper = document.createElement('div');
  wrapper.className = 'comment-edit-wrapper';

  const textarea = document.createElement('textarea');
  textarea.className = 'comment-edit-input';
  textarea.name = 'comment_edit_body';
  textarea.maxLength = MAX_COMMENT_LENGTH;
  // Without an explicit rows, the browser default (rows=2) becomes a size
  // floor even with field-sizing:content — start at 1 so it fits the actual
  // content, matching a single-line comment instead of always showing 2.
  textarea.rows = 1;
  textarea.value = comment.body || '';
  wrapper.appendChild(textarea);

  // Reuses the description editor's ✓/✕ inline-edit-btn styling (editor.css).
  const barActions = document.createElement('div');
  barActions.className = 'comment-edit-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'inline-edit-btn inline-cancel-btn';
  cancel.setAttribute('aria-label', 'Cancel');
  cancel.dataset.tooltip = 'Cancel';
  cancel.textContent = '✕';
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'inline-edit-btn inline-save-btn';
  save.setAttribute('aria-label', 'Save');
  save.dataset.tooltip = 'Save';
  save.textContent = '✓';
  barActions.appendChild(cancel);
  barActions.appendChild(save);

  editorContainer.appendChild(wrapper);
  editorContainer.appendChild(barActions);
  body.replaceWith(editorContainer);
  textarea.focus();
  // manual: true — the counter overlays inside the field (like the description
  // editor's), so it stays visible for the whole edit session instead of
  // toggling on focus/blur.
  initCharCounter(textarea, MAX_COMMENT_LENGTH, { manual: true }).show();

  const finish = () => {
    ctx.activeEditor = null;
    ctx.draft = null;
    setOtherCommentsActionsHidden(container, li);
    setNewCommentFormBlocked(false);
    ctx.callbacks.onEditEnd?.();
  };
  const cancelEdit = () => { finish(); renderAll(); };
  const changed = () => textarea.value !== (comment.body || '');
  const discardEdit = async () => {
    if (await confirmDiscard(changed())) cancelEdit();
  };
  // ✓, Ctrl/Cmd+Enter and the modal's Done handler share the in-flight save.
  // Resolves true once saved.
  const saveEdit = guardSubmit(async () => {
    const newBody = textarea.value.trim();
    if (!newBody) { showNotification('Comment must not be empty', 'error'); return false; }
    try {
      const issue = shownIssue();
      await updateComment(issue.id, comment.id, newBody);
      finish();
      await refreshComments('Comment updated');
      return true;
    } catch (err) {
      showNotification(errorMessage(err), 'error');
      return false;
    }
  }, { field: editorContainer });

  ctx.draft = { changed, save: saveEdit, discard: cancelEdit };
  ctx.callbacks.onEditStart?.();
  textarea.addEventListener('keydown', (ev) => handleCommentKeydown(ev, textarea, saveEdit, discardEdit));
  cancel.addEventListener('click', discardEdit);
  save.addEventListener('click', saveEdit);
}

async function removeComment(comment: Comment) {
  if (!await showConfirm('Delete Comment', 'Delete this comment?', 'Delete')) return;
  try {
    const issue = shownIssue();
    await deleteComment(issue.id, comment.id);
    await refreshComments('Comment deleted');
  } catch (err) {
    showNotification(errorMessage(err), 'error');
  }
}

// Resolves true once the comment is added.
async function submitNewComment() {
  const e = els();
  const bodyText = e.input.value.trim();
  if (!bodyText) { showNotification('Comment must not be empty', 'error'); return false; }
  try {
    const issue = shownIssue();
    await createComment(issue.id, bodyText);
    closeNewCommentForm({ clear: true });
    await refreshComments('Comment added');
    return true;
  } catch (err) {
    showNotification(errorMessage(err), 'error');
    return false;
  }
}

// Reloads the comments after a save and reports the save.
async function refreshComments(savedMessage: string) {
  const seq = nextSeq();
  const issue = shownIssue();
  try {
    const comments = await fetchComments(issue.id) || [];
    if (!isStale(seq)) {
      ctx.comments = comments;
      renderAll();
    }
  } catch (err) {
    // A superseded reload concerns nobody: the newer request shows its own error.
    if (!isStale(seq)) {
      showNotification(loadFailureMessage(`${savedMessage}, but the comments`, err), 'error');
      return;
    }
  }
  showNotification(savedMessage);
}

// --- History ----------------------------------------------------------------

// All history lines follow the same "<Item>: <action> ..." rhythm so the type
// of change (not just its value) is consistent to scan down the timeline.
const fromTo = (label: string, action: string, from: string | undefined, to: string | undefined) => `${label}: ${action} ${from || 'none'} → ${to || 'none'}`;

// historySentence turns a history entry into a human-readable line. Returns plain
// text (assigned via textContent), so no escaping is required here.
function historySentence(entry: HistoryEntry) {
  const d = entry.data || {};
  switch (entry.event) {
    case 'created': return 'Issue: Created';
    case 'archived': return 'Issue: Archived';
    case 'unarchived': return 'Issue: Unarchived';
    // Moving an issue always resets its label, release, and status (server-enforced,
    // see the move confirmation dialog), so that note is always accurate here.
    case 'moved': return fromTo('Project', 'Moved', d.from, d.to) + ' (label, release, and status were reset)';
    case 'task': return d.detail || 'Task: Changed';
    case 'updated': return updatedSentence(d);
    default: return entry.event;
  }
}

function updatedSentence(d: HistoryEntry['data']) {
  switch (d.field) {
    case 'title': return 'Title: Changed';
    case 'description': return 'Description: Changed';
    case 'status': {
      const names = ctx.statusNames ?? undefined;
      return fromTo('Status', 'Changed', d.from && getStatusLabel(d.from, names), d.to && getStatusLabel(d.to, names));
    }
    case 'priority': return fromTo('Priority', 'Changed', d.from, d.to);
    case 'deadline': return fromTo('Deadline', 'Changed', d.from, d.to);
    case 'assignee': return fromTo('Assignee', 'Changed', d.from, d.to);
    case 'label': return fromTo('Label', 'Changed', d.from, d.to);
    case 'release': return fromTo('Release', 'Changed', d.from, d.to);
    default: return 'Issue: Updated';
  }
}

// historyCategory buckets an entry into one of the 4 marker icons: creation
// (issue created), addition/deletion (a task was added/removed), or change
// (everything else — field edits, archive/unarchive, move, task
// complete/reopen/rename). Archive/unarchive/move are state transitions, not
// creation or deletion of anything, so they fall under "change".
function historyCategory(entry: HistoryEntry) {
  if (entry.event === 'created') return 'creation';
  if (entry.event === 'task') {
    const field = entry.data?.field;
    if (field === 'task_added') return 'addition';
    if (field === 'task_deleted') return 'deletion';
  }
  return 'change';
}

// Small feather-style icons (static, trusted markup — safe to assign via innerHTML).
const HISTORY_ICONS = {
  creation: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="16"></line><line x1="8" y1="12" x2="16" y2="12"></line></svg>',
  addition: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
  change: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>',
  deletion: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>'
};

function renderHistory(container: HTMLElement) {
  container.innerHTML = '';

  if (ctx.history.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'activity-empty';
    empty.textContent = 'No history yet.';
    container.appendChild(empty);
    return;
  }

  ctx.history.forEach(entry => {
    const li = document.createElement('li');
    li.className = `history-item history-${escapeHtml(entry.event)}`;

    const category = historyCategory(entry);
    const marker = document.createElement('span');
    marker.className = 'history-marker';
    marker.dataset.category = category;
    marker.innerHTML = HISTORY_ICONS[category];
    li.appendChild(marker);

    const content = document.createElement('div');
    content.className = 'history-content';

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    meta.appendChild(buildAvatarBadge(entry.user));
    meta.appendChild(buildAuthorSpan(entry.user, 'history-author'));
    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = formatDateTime(entry.created_at);
    meta.appendChild(time);
    content.appendChild(meta);

    const text = document.createElement('div');
    text.className = 'history-text';
    text.textContent = historySentence(entry);
    content.appendChild(text);

    li.appendChild(content);
    container.appendChild(li);
  });
}

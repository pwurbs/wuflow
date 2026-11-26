import { escapeHtml, showNotification, getUserInitials, getDeadlineStatus, formatISODate } from '../utils.ts';
import { COLOR_REGEX } from '../validation-config.ts';
import { PRIORITY_HIGH } from '../domain-constants.ts';
import { STATUS_ARCHIVE } from '../status-config.ts';
import { setDraggedCard, setDraggedCardOrigin } from '../drag.ts';
import { showCardContextMenu } from '../context-menu.ts';
import { routePath } from '../routes.ts';
import type { ContextMenuItem } from '../context-menu.ts';
import type { Issue, ReleaseRef } from '../models.ts';
import type { OpenModal } from '../list-utils.ts';

export interface CardCallbacks {
  openModal?: OpenModal;
  onDragStart?: (cardEl: HTMLElement) => void;
  onDragEnd?: (cardEl: HTMLElement) => void;
  // null: the card is already first/last.
  onMoveTop?: (() => unknown) | null;
  onMoveBottom?: (() => unknown) | null;
  onTogglePriority?: () => unknown;
  // At most one of the two is set: Unassign replaces Assign to me in the menu.
  onAssignToMe?: () => unknown;
  onUnassign?: () => unknown;
}

// The ways My Work shows a board card differently; the defaults give the project board's card.
export interface CardOptions {
  showAssignee?: boolean;
  // Board card only: false shows stageName (the issue's column name, if given) in the
  // release chip's place instead of the release.
  showRelease?: boolean;
  stageName?: string;
  draggable?: boolean;
}

export function createCardElement(issue: Issue, isBoard = false, callbacks: CardCallbacks = {}, options: CardOptions = {}) {
  const card = document.createElement('div');
  card.className = 'card';
  if (isBoard) {
    card.classList.add('board-card');
  }
  card.draggable = (options.draggable ?? true) && issue.status !== STATUS_ARCHIVE;
  card.dataset.id = String(issue.id);
  card.classList.toggle('is-archived', issue.status === STATUS_ARCHIVE);
  if (issue.priority === PRIORITY_HIGH) {
    card.classList.add('high-priority');
  }

  const completedTasks = issue.tasks ? issue.tasks.filter(t => t.done).length : 0;
  const totalTasks = issue.tasks ? issue.tasks.length : 0;
  const openTasks = totalTasks - completedTasks;

  if (isBoard) {
    card.innerHTML = getBoardCardHTML(issue, openTasks, options);
  } else {
    card.innerHTML = getBacklogCardHTML(issue, openTasks, totalTasks);
  }

  // Event Listeners
  card.addEventListener('click', () => {
    if (callbacks.openModal) {
      callbacks.openModal(issue);
    }
  });

  card.addEventListener('dragstart', function (e) {
    setDraggedCard(this);
    setDraggedCardOrigin({
      parent: this.parentNode,
      nextSibling: this.nextElementSibling
    });
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    setTimeout(() => {
      this.classList.add('dragging');
      document.body.classList.add('is-dragging');
    }, 0);

    if (callbacks.onDragStart) callbacks.onDragStart(this);
  });

  card.addEventListener('dragend', function () {
    this.classList.remove('dragging');
    document.body.classList.remove('is-dragging');
    setDraggedCard(null);
    setDraggedCardOrigin(null);

    if (callbacks.onDragEnd) callbacks.onDragEnd(this);
  });

  // Hover handlers for planning highlighting
  card.addEventListener('mouseenter', () => {
    document.querySelectorAll(`.planning-item[data-id="${issue.id}"]`).forEach(el => el.classList.add('hover-highlight'));
  });

  card.addEventListener('mouseleave', () => {
    document.querySelectorAll(`.planning-item[data-id="${issue.id}"]`).forEach(el => el.classList.remove('hover-highlight'));
  });

  const hasContextActions = callbacks.onMoveTop || callbacks.onMoveBottom || callbacks.onTogglePriority || callbacks.onAssignToMe || callbacks.onUnassign;
  if (hasContextActions) {
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();

      const items: ContextMenuItem[] = [
        {
          label: 'Move to top',
          disabled: !callbacks.onMoveTop,
          action: () => callbacks.onMoveTop?.()
        },
        {
          label: 'Move to bottom',
          disabled: !callbacks.onMoveBottom,
          action: () => callbacks.onMoveBottom?.()
        },
        {
          label: issue.priority === PRIORITY_HIGH ? 'Remove high priority' : 'Set high priority',
          disabled: !callbacks.onTogglePriority,
          action: () => callbacks.onTogglePriority?.()
        },
        {
          label: 'Copy issue ID',
          action: async () => {
            try {
              await navigator.clipboard.writeText(`#${issue.id}`);
              showNotification(`Copied #${issue.id} to clipboard`, 'success');
            } catch {
              showNotification('Failed to copy to clipboard', 'error');
            }
          }
        },
        {
          label: 'Copy issue link',
          action: async () => {
            const link = new URL(routePath({ view: 'issue', projectId: issue.project_id, issueId: issue.id }), location.origin).href;
            try {
              await navigator.clipboard.writeText(link);
              showNotification(`Copied the link to #${issue.id} to clipboard`, 'success');
            } catch {
              // The clipboard API only works over HTTPS and on localhost (docs/frontend.md "Routing").
              showNotification('Failed to copy to clipboard', 'error');
            }
          }
        }
      ];

      items.push(callbacks.onUnassign
        ? { label: 'Unassign', action: () => callbacks.onUnassign?.() }
        : { label: 'Assign to me', disabled: !callbacks.onAssignToMe, action: () => callbacks.onAssignToMe?.() });

      showCardContextMenu(e.clientX, e.clientY, items);
    });
  }

  return card;
}

function getBoardCardHTML(issue: Issue, openTasks: number, options: CardOptions) {
  const labelColor = issue.label && COLOR_REGEX.test(issue.label.color) ? issue.label.color : '#808080';
  const deadlineStatus = getDeadlineStatus(issue);
  const deadlineClass = deadlineStatus.late ? ' overdue' : '';
  const deadlineTitle = deadlineStatus.late ? ` title="${deadlineStatus.reason}"` : '';
  const stageChip = options.stageName ? `<span class="release-chip stage-chip" title="Status: ${escapeHtml(options.stageName)}">${escapeHtml(options.stageName)}</span>` : '';
  const releaseSlot = options.showRelease === false ? stageChip : getReleaseChipHTML(issue.release);

  return `
            <div class="board-card-title">${escapeHtml(issue.title)}</div>
            <div class="board-card-label-space">
                ${issue.label ? `<span class="label-chip" title="${escapeHtml(issue.label.name)}" style="background-color: ${labelColor}20; color: ${labelColor}; border: 1px solid ${labelColor};">${escapeHtml(issue.label.name)}</span>` : ''}
                ${releaseSlot}
            </div>
            <div class="board-card-bottom">
                <div class="board-card-id-group" style="display: flex; align-items: center; gap: 8px;">
                  <div class="board-card-id">#${issue.id}</div>
                  ${options.showAssignee === false ? '' : getAssigneeBadgeHTML(issue)}
                </div>
                <div class="board-card-meta-right">
                    ${issue.deadline ? `<div class="board-card-deadline${deadlineClass}"${deadlineTitle}>${formatISODate(issue.deadline, { month: 'numeric', day: 'numeric', year: 'numeric' })}</div>` : ''}
                    <div class="board-task-info">
                        <span class="board-task-icon" aria-hidden="true"></span>
                        <span>${openTasks}</span>
                        ${issue.tasks && openTasks > 0 ? `
                        <div class="board-task-tooltip">
                            <ul>
                                ${(issue.tasks ?? []).filter(t => !t.done).map(t => `
                                    <li>
                                        <span class="tooltip-icon" aria-hidden="true"></span>
                                        <span class="tooltip-title">${escapeHtml(t.title)}</span>
                                        ${t.deadline ? `<span class="tooltip-deadline">${formatISODate(t.deadline, { month: 'numeric', day: 'numeric' })}</span>` : ''}
                                    </li>
                                `).join('')}
                            </ul>
                        </div>
                        ` : ''}
                    </div>
                </div>
            </div>
        `;
}

function getBacklogCardHTML(issue: Issue, openTasks: number, totalTasks: number) {
  const labelColor = issue.label && COLOR_REGEX.test(issue.label.color) ? issue.label.color : '#808080';
  const deadlineStatus = getDeadlineStatus(issue);
  const deadlineClass = deadlineStatus.late ? ' overdue' : '';
  const deadlineTitle = deadlineStatus.late ? ` title="${deadlineStatus.reason}"` : '';

  const taskTooltipHTML = openTasks > 0 ? `
    <div class="board-task-tooltip">
        <ul>
            ${(issue.tasks ?? []).filter(t => !t.done).map(t => `
                <li>
                    <span class="tooltip-icon" aria-hidden="true"></span>
                    <span class="tooltip-title">${escapeHtml(t.title)}</span>
                    ${t.deadline ? `<span class="tooltip-deadline">${formatISODate(t.deadline, { month: 'numeric', day: 'numeric' })}</span>` : ''}
                </li>
            `).join('')}
        </ul>
    </div>` : '';

  return `
    <div class="backlog-card-left">
        <span class="card-id">Issue #${issue.id}</span>
        ${issue.assignee ? getAssigneeBadgeHTML(issue) : '<span class="backlog-badge-placeholder"></span>'}
        <span class="backlog-card-title">${escapeHtml(issue.title)}</span>
    </div>
    <div class="backlog-card-spacer"></div>
    <div class="backlog-card-right">
        ${issue.label ? `<span class="label-chip" title="${escapeHtml(issue.label.name)}" style="background-color: ${labelColor}20; color: ${labelColor}; border: 1px solid ${labelColor};">${escapeHtml(issue.label.name)}</span>` : ''}
        ${issue.deadline ? `<span class="backlog-card-deadline${deadlineClass}"${deadlineTitle}>${formatISODate(issue.deadline, { month: 'numeric', day: 'numeric', year: 'numeric' })}</span>` : ''}
        ${totalTasks > 0 ? `
        <div class="board-task-info">
            <span class="board-task-icon" aria-hidden="true"></span>
            <span>${openTasks}</span>
            ${taskTooltipHTML}
        </div>
        ` : ''}
        ${getReleaseChipHTML(issue.release)}
    </div>
  `;
}

function getReleaseChipHTML(release: ReleaseRef | null) {
  if (!release) return '';
  const check = release.status === 'closed' ? '<span class="release-chip-check">✓</span>' : '';
  return `<span class="release-chip">${check}${escapeHtml(release.name)}</span>`;
}

function getAssigneeBadgeHTML(issue: Issue, extraStyle = '') {
  if (!issue.assignee) return '';
  const initials = getUserInitials(issue.assignee);
  const fullName = `${issue.assignee.first_name} ${issue.assignee.last_name}`;
  return `<span class="user-badge" title="Assignee: ${escapeHtml(fullName)}" style="${extraStyle}">${escapeHtml(initials)}</span>`;
}


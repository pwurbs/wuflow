// Links to an issue of this instance (#123, a pasted issue URL, [text](url)) show the issue's
// title as quick tooltip. It is loaded on the first hover over the link.
import { fetchIssueById } from '../api.ts';
import { issueIdOfUrl } from '../markdown.ts';
import { showTooltip } from './tooltip.ts';

// Links whose title is loaded or loading. A failed load is removed, so the next hover tries again.
const requested = new WeakSet<HTMLAnchorElement>();

async function loadTitle(anchor: HTMLAnchorElement, issueId: number) {
  requested.add(anchor);
  try {
    const { issue } = await fetchIssueById(issueId);
    anchor.dataset.tooltip = issue ? issue.title : 'Issue not found';
  } catch {
    // Shown in place, in the tooltip of the link.
    requested.delete(anchor);
    anchor.dataset.tooltip = 'Could not load the issue';
  }
  if (anchor.matches(':hover')) showTooltip(anchor);
}

// Call once per container whose content is rendered Markdown.
export function bindIssueLinkTitles(container: HTMLElement) {
  container.addEventListener('mouseover', (e) => {
    const anchor = e.target instanceof Element ? e.target.closest('a') : null;
    if (!(anchor instanceof HTMLAnchorElement) || requested.has(anchor)) return;
    const issueId = issueIdOfUrl(anchor.href);
    if (issueId !== null) void loadTitle(anchor, issueId);
  });
}

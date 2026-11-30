import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchIssueById } from '../api.ts';
import { showTooltip } from '../components/tooltip.ts';
import { makeIssue } from './fixtures.ts';

vi.mock('../api.ts', () => ({ fetchIssueById: vi.fn() }));
vi.mock('../components/tooltip.ts', () => ({ showTooltip: vi.fn() }));

const { bindIssueLinkTitles } = await import('../components/issue-link-titles.ts');

let container: HTMLElement;

function link(href: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.textContent = 'link';
  container.appendChild(anchor);
  return anchor;
}

function hover(el: Element) {
  el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
}

function issueResult(title: string) {
  return { issue: makeIssue({ title }), etag: null };
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.replaceChildren(container);
  bindIssueLinkTitles(container);
});

describe('bindIssueLinkTitles', () => {
  it('loads the title of the linked issue on the first hover and sets it as tooltip', async () => {
    vi.mocked(fetchIssueById).mockResolvedValue(issueResult('Fix the login'));
    const anchor = link('/issues/12');
    hover(anchor);
    expect(fetchIssueById).toHaveBeenCalledWith(12);
    await vi.waitFor(() => expect(anchor.dataset.tooltip).toBe('Fix the login'));
  });

  it('loads it only once per link', async () => {
    vi.mocked(fetchIssueById).mockResolvedValue(issueResult('Fix the login'));
    const anchor = link('/issues/12');
    hover(anchor);
    await vi.waitFor(() => expect(anchor.dataset.tooltip).toBe('Fix the login'));
    hover(anchor);
    expect(fetchIssueById).toHaveBeenCalledTimes(1);
  });

  it('works for a full issue URL of this instance too', () => {
    vi.mocked(fetchIssueById).mockResolvedValue(issueResult('Fix the login'));
    hover(link(`${location.origin}/issues/34`));
    expect(fetchIssueById).toHaveBeenCalledWith(34);
  });

  it('says so when the issue does not exist', async () => {
    vi.mocked(fetchIssueById).mockResolvedValue({ issue: null, etag: null });
    const anchor = link('/issues/999');
    hover(anchor);
    await vi.waitFor(() => expect(anchor.dataset.tooltip).toBe('Issue not found'));
  });

  it('shows a failed load in the tooltip and tries again on the next hover', async () => {
    vi.mocked(fetchIssueById).mockRejectedValueOnce(new Error('offline'));
    const anchor = link('/issues/12');
    hover(anchor);
    await vi.waitFor(() => expect(anchor.dataset.tooltip).toBe('Could not load the issue'));
    vi.mocked(fetchIssueById).mockResolvedValue(issueResult('Fix the login'));
    hover(anchor);
    await vi.waitFor(() => expect(anchor.dataset.tooltip).toBe('Fix the login'));
    expect(fetchIssueById).toHaveBeenCalledTimes(2);
  });

  it('shows the tooltip at once if the mouse is still on the link when the title arrives', async () => {
    vi.mocked(fetchIssueById).mockResolvedValue(issueResult('Fix the login'));
    const anchor = link('/issues/12');
    vi.spyOn(anchor, 'matches').mockReturnValue(true);
    hover(anchor);
    await vi.waitFor(() => expect(showTooltip).toHaveBeenCalledWith(anchor));
  });

  it('does not show it if the mouse has left the link', async () => {
    vi.mocked(fetchIssueById).mockResolvedValue(issueResult('Fix the login'));
    const anchor = link('/issues/12');
    vi.spyOn(anchor, 'matches').mockReturnValue(false);
    hover(anchor);
    await vi.waitFor(() => expect(anchor.dataset.tooltip).toBe('Fix the login'));
    expect(showTooltip).not.toHaveBeenCalled();
  });

  it.each([
    ['another site', 'https://example.com/issues/12'],
    ['another app page', '/projects/1/board'],
    ['an issue URL with a query', '/issues/12?tab=history'],
    ['an issue URL with a fragment', '/issues/12#c3'],
  ])('leaves a link to %s alone', (_case, href) => {
    hover(link(href));
    expect(fetchIssueById).not.toHaveBeenCalled();
  });

  it('ignores the mouse over the container outside of links', () => {
    hover(container);
    expect(fetchIssueById).not.toHaveBeenCalled();
  });
});

import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

// Mock the marked and DOMPurify packages so tests don't depend on the actual libraries
vi.mock('marked', () => ({
  marked: {
    use: vi.fn(),
    parse: vi.fn((md) => `<p>${md}</p>`),
  },
}));

vi.mock('dompurify', () => ({
  default: {
    sanitize: vi.fn((html, _config) => html),
    addHook: vi.fn(),
    removeHook: vi.fn(),
    removeAllHooks: vi.fn()
  },
}));

const { renderMarkdown, renderMarkdownWithReport } = await import('../markdown.ts');

// A captured DOMPurify hook as the tests call it: with only the event fields markdown.ts reads.
type TestHook = (node: Element, data: object) => void;

// Helpers: configure addHook to capture the callback, then make sanitize
// invoke it with controlled data — mirrors how real DOMPurify calls hooks.
function withElementHookTrigger(tagName: string, allowedTags: Record<string, boolean>) {
  let hook: TestHook | undefined;
  vi.mocked(DOMPurify.addHook).mockImplementation((event: string, fn) => {
    // vi.mocked types fn by the last addHook overload, whatever the event.
    if (event === 'uponSanitizeElement') hook = fn as TestHook;
  });
  vi.mocked(DOMPurify.sanitize).mockImplementation((html) => {
    hook?.(document.body,{ tagName, allowedTags });
    return String(html);
  });
}

function withAttrHookTrigger(attrName: string, allowedAttributes: Record<string, boolean>, attrValue = '') {
  let hook: TestHook | undefined;
  vi.mocked(DOMPurify.addHook).mockImplementation((event: string, fn) => {
    // vi.mocked types fn by the last addHook overload, whatever the event.
    if (event === 'uponSanitizeAttribute') hook = fn as TestHook;
  });
  vi.mocked(DOMPurify.sanitize).mockImplementation((html) => {
    hook?.(document.body,{ attrName, allowedAttributes, attrValue });
    return String(html);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(marked.parse).mockImplementation((md) => `<p>${md}</p>`);
  vi.mocked(DOMPurify.sanitize).mockImplementation((html) => String(html));
  vi.mocked(DOMPurify.addHook).mockImplementation(() => {});
});

describe('renderMarkdown', () => {
  describe('falsy input', () => {
    it('returns empty string for empty string', () => {
      expect(renderMarkdown('')).toBe('');
    });

    it('returns { html: "", strippedHTML: false } for falsy input with a report', () => {
      expect(renderMarkdownWithReport('')).toEqual({ html: '', strippedHTML: false });
    });
  });

  describe('return shape', () => {
    it('renderMarkdown returns a plain string', () => {
      expect(renderMarkdown('hello')).toBe('<p>hello</p>');
    });

    it('renderMarkdownWithReport returns { html, strippedHTML: false } when no dangerous content', () => {
      const result = renderMarkdownWithReport('hello');
      expect(result).toEqual({ html: '<p>hello</p>', strippedHTML: false });
    });

    it('parses synchronously, so the result is never a Promise', () => {
      renderMarkdown('hello');
      expect(marked.parse).toHaveBeenCalledWith('hello', { async: false });
    });
  });

  describe('strippedHTML detection', () => {
    it('stays false when only allowed elements are processed', () => {
      withElementHookTrigger('p', { p: true });
      expect(renderMarkdownWithReport('hello').strippedHTML).toBe(false);
    });

    it('ignores body, #text, and #comment in element hook', () => {
      let hook: TestHook | undefined;
      vi.mocked(DOMPurify.addHook).mockImplementation((event: string, fn) => {
        // vi.mocked types fn by the last addHook overload, whatever the event.
        if (event === 'uponSanitizeElement') hook = fn as TestHook;
      });
      vi.mocked(DOMPurify.sanitize).mockImplementation((html) => {
        hook?.(document.body,{ tagName: 'body', allowedTags: {} });
        hook?.(document.body,{ tagName: '#text', allowedTags: {} });
        hook?.(document.body,{ tagName: '#comment', allowedTags: {} });
        return String(html);
      });
      expect(renderMarkdownWithReport('hello').strippedHTML).toBe(false);
    });

    it('sets strippedHTML: true when a disallowed tag is stripped', () => {
      withElementHookTrigger('script', { p: true });
      expect(renderMarkdownWithReport('<script>evil()</script>').strippedHTML).toBe(true);
    });

    it('sets strippedHTML: true when a disallowed attribute is stripped', () => {
      withAttrHookTrigger('onclick', { href: true });
      expect(renderMarkdownWithReport('<a onclick="evil()">x</a>').strippedHTML).toBe(true);
    });

    it('sets strippedHTML: true for a javascript: href', () => {
      withAttrHookTrigger('href', { href: true }, 'javascript:alert(1)');
      expect(renderMarkdownWithReport('[x](javascript:alert(1))').strippedHTML).toBe(true);
    });

    it('detects javascript: href with leading whitespace', () => {
      withAttrHookTrigger('href', { href: true }, '  javascript:alert(1)');
      expect(renderMarkdownWithReport('[x](  javascript:alert(1))').strippedHTML).toBe(true);
    });

    it('stays false for the start attribute on ol (regression: "1. - 2. April" nested list)', () => {
      // marked renders "1. - 2. April" as <ol><li><ul><li><ol start="2">...</ol></li></ul></li></ol>.
      // The start="2" attribute must not trigger the strippedHTML warning.
      withAttrHookTrigger('start', { start: true });
      expect(renderMarkdownWithReport('1. - 2. April').strippedHTML).toBe(false);
    });
  });
});

// Issue references depend on how marked tokenizes, so these tests use the real marked and DOMPurify.
describe('issue references', () => {
  let real: typeof import('../markdown.ts');

  beforeAll(async () => {
    vi.doUnmock('marked');
    vi.doUnmock('dompurify');
    vi.resetModules();
    real = await import('../markdown.ts');
  });

  function render(md: string): HTMLElement {
    const container = document.createElement('div');
    container.innerHTML = real.renderMarkdown(md);
    return container;
  }

  // [href, text] of every link in the rendered Markdown.
  function links(md: string): string[][] {
    return [...render(md).querySelectorAll('a')].map(a => [a.getAttribute('href') ?? '', a.textContent]);
  }

  describe('#id becomes a link to the issue', () => {
    it.each([
      ['#12', '12'],
      ['see #12.', '12'],
      ['(#12)', '12'],
      ['**#12**', '12'],
      ['- #12', '12'],
      ['| #12 |\n|---|', '12'],
      ['# #12', '12'],
      ['line\n#12', '12'],
      ['#123456789012345', '123456789012345'],
      ['#12-3', '12'],
      ['#999999 does not exist', '999999'],
    ])('%j', (md, id) => {
      expect(links(md)).toEqual([[`/issues/${id}`, `#${id}`]]);
    });

    it('links every reference separated by a space', () => {
      expect(links('#1 #2')).toEqual([['/issues/1', '#1'], ['/issues/2', '#2']]);
    });

    it('links only the first of two references without a space, the second follows a digit', () => {
      expect(links('#1#2')).toEqual([['/issues/1', '#1']]);
      expect(render('#1#2').textContent).toBe('#1#2\n');
    });

    it('passes DOMPurify without a report, the allowlist is enough', () => {
      expect(real.renderMarkdownWithReport('see #12').strippedHTML).toBe(false);
    });
  });

  // The reference stays visible as typed: as "#" with its digits (without the escaping backslash).
  describe('#id stays text', () => {
    it.each([
      ['after a letter', 'a#12'],
      ['after a non-ASCII letter', 'Größe#12'],
      ['after a digit', '1#12'],
      ['after an underscore', 'x_#12'],
      ['after a slash', '/#12'],
      ['in a path', 'docs/#12'],
      ['after &', '&#12 x'],
      ['with a leading zero', '#012'],
      ['zero', '#0'],
      ['with more than 15 digits', '#1234567890123456'],
      ['followed by a letter', '#12abc'],
      ['followed by a non-ASCII letter', '#12ä'],
      ['escaped', '\\#12'],
      ['in inline code', '`#12`'],
      ['in a code block', '```\n#12\n```'],
      ['in an indented code block', '    #12'],
      ['in the text of a link', '[see #12](https://example.com)'],
      ['in the text of a reference link', '[see #12][r]\n\n[r]: https://example.com'],
      ['in the text of a raw <a> tag', '<a href="https://example.com">see #12</a>'],
      ['as the fragment of a URL', 'https://example.com/page#12'],
    ])('%s: %j', (_case, md) => {
      const hrefs = links(md).map(([href]) => href);
      expect(hrefs.some(href => href.startsWith('/issues/'))).toBe(false);
      expect(render(md).textContent).toContain(/#\d+/.exec(md)?.[0]);
    });

    it('keeps an HTML entity such as &#39; intact, at the start of a line and after a token too', () => {
      const md = 'it&#39;s\n&#39;quoted&#39; **b**&#39;s';
      expect(links(md)).toEqual([]);
      // The line break renders as <br>, which has no text.
      expect(render(md).textContent).toBe("it's'quoted' b's\n");
    });
  });

  describe('an issue URL of this instance', () => {
    const url = () => `${location.origin}/issues/12`;

    it.each([
      ['as a bare URL', (u: string) => `see ${u}.`],
      ['in angle brackets', (u: string) => `<${u}>`],
      ['as a link whose text is the URL', (u: string) => `[${u}](${u})`],
    ])('shows as #id %s, the href stays', (_case, md) => {
      expect(links(md(url()))).toEqual([[url(), '#12']]);
    });

    it('keeps the title of the link', () => {
      const a = render(`[${url()}](${url()} "Issue")`).querySelector('a');
      expect(a?.textContent).toBe('#12');
      expect(a?.getAttribute('title')).toBe('Issue');
    });
  });

  describe('issueIdOfUrl', () => {
    it.each([
      ['an issue URL of this instance', (o: string) => `${o}/issues/12`, 12],
      ['with a query', (o: string) => `${o}/issues/12?tab=history`, null],
      ['with a fragment', (o: string) => `${o}/issues/12#c3`, null],
      ['another origin', () => 'https://example.com/issues/12', null],
      ['another app path', (o: string) => `${o}/projects/1/board`, null],
      ['a relative path', () => '/issues/12', null],
      ['a malformed URL', () => 'http://', null],
    ])('%s', (_case, build, expected) => {
      expect(real.issueIdOfUrl(build(location.origin))).toBe(expected);
    });
  });

  describe('other URLs stay as they are', () => {
    it.each([
      ['a link with its own text', (o: string) => [`[the bug](${o}/issues/12)`, 'the bug']],
      ['with a query', (o: string) => [`${o}/issues/12?tab=history`, `${o}/issues/12?tab=history`]],
      ['with a fragment', (o: string) => [`${o}/issues/12#c3`, `${o}/issues/12#c3`]],
      ['another origin', () => ['https://example.com/issues/12', 'https://example.com/issues/12']],
      ['another app path', (o: string) => [`${o}/projects/1/board`, `${o}/projects/1/board`]],
      ['an issue ID with a leading zero', (o: string) => [`${o}/issues/012`, `${o}/issues/012`]],
      ['a relative path', () => ['[/issues/12](/issues/12)', '/issues/12']],
    ])('%s', (_case, build) => {
      const [md, text] = build(location.origin);
      expect(links(md).map(([, linkText]) => linkText)).toEqual([text]);
    });
  });
});


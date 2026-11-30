import { marked, type TokenizerAndRendererExtension, type Token, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import { parseRoute, routePath } from './routes.ts';

// marked's own header is a plain comment that the minifier drops; this legal
// comment (/*!) keeps its copyright notice in the bundle. DOMPurify's header is
// already a legal comment.
/*! marked - a markdown parser | Copyright (c) 2018-2026, MarkedJS. Copyright (c) 2011-2018, Christopher Jeffrey. (MIT License) | https://github.com/markedjs/marked */

// gfm: GitHub Flavored Markdown (~~strikethrough~~, autolinks, etc.)
// breaks: single newline → <br>, matching textarea UX
marked.use({ gfm: true, breaks: true });

// Issue references (docs/markdown-security.md): only the rendering changes, the stored text stays
// as typed. The ID format (no leading zero, at most 15 digits) is the one of parseRoute.
const WORD_CHAR = /[\p{L}\p{N}_]/u;
// Characters before "#" that make it part of something else: a word, an HTML entity (&#39;), a path.
const NO_REFERENCE_AFTER = /[\p{L}\p{N}_&/]/u;
const REFERENCE = /^#(\d+)/;

function issueIdOfPath(pathname: string): number | null {
  const route = parseRoute(pathname);
  return route?.view === 'issue' ? route.issueId : null;
}

// "#123" becomes a link to issue 123, whether or not it exists. Code is not lexed inline, so it
// needs no rule here, and inLink covers the text of Markdown links and of raw <a> tags.
const issueReference: TokenizerAndRendererExtension = {
  name: 'issueReference',
  level: 'inline',
  start(src) {
    const index = src.indexOf('#');
    return index === -1 ? undefined : index;
  },
  tokenizer(src, tokens) {
    if (this.lexer.state.inLink) return undefined;
    const before = tokens.at(-1)?.raw.at(-1);
    if (before !== undefined && NO_REFERENCE_AFTER.test(before)) return undefined;
    const match = REFERENCE.exec(src);
    if (!match || WORD_CHAR.test(src.charAt(match[0].length))) return undefined;
    if (issueIdOfPath(`/issues/${match[1]}`) === null) return undefined;
    return { type: 'issueReference', raw: match[0] };
  },
  renderer(token) {
    const issueId = Number(token.raw.slice(1));
    return `<a href="${routePath({ view: 'issue', issueId })}">#${issueId}</a>`;
  },
};

// The issue ID of an absolute URL of an issue of this instance, without query or fragment, else null.
export function issueIdOfUrl(href: string): number | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null; // a relative or malformed href is not an issue URL of this instance
  }
  if (url.origin !== location.origin || url.search !== '' || url.hash !== '') return null;
  return issueIdOfPath(url.pathname);
}

// The issue ID of a link to an issue of this instance whose text is its URL, else null.
function ownIssueLinkId(token: Tokens.Link): number | null {
  return token.text === token.href ? issueIdOfUrl(token.href) : null;
}

// marked's Token union includes extension tokens with any `type`, so comparing `type` alone does
// not narrow it. Only marked's own link tokens have the type 'link'.
function isLink(token: Token): token is Tokens.Link {
  return token.type === 'link';
}

// A pasted issue URL of this instance shows as "#123", its href stays. marked renders an autolink
// from `text` and [url](url) from `tokens`, so both are set.
function showOwnIssueLinkAsReference(token: Token) {
  if (!isLink(token)) return;
  const issueId = ownIssueLinkId(token);
  if (issueId === null) return;
  token.text = `#${issueId}`;
  token.tokens = [{ type: 'text', raw: token.text, text: token.text }];
}

marked.use({ extensions: [issueReference], walkTokens: showOwnIssueLinkAsReference });

// DOMPurify allowlist — only tags and attributes that safe Markdown can produce.
// javascript: and data: URIs are stripped by DOMPurify by default.
const PURIFY_CONFIG = {
  ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ul', 'ol', 'li', 'p', 'br', 'hr', 'a', 'code', 'pre', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
  ALLOWED_ATTR: ['href', 'title', 'target', 'rel', 'start', 'class', 'align'],
  FORCE_BODY: true,
};

// `class` is allowed only for marked's `language-…` class on code blocks; any
// other class could apply the app's own CSS (e.g. fixed overlays) to user content.
function isAllowedClass(node: Node, value: string) {
  return node.nodeName === 'CODE' && /^language-\S+$/.test(value);
}

/**
 * Render a Markdown string to safe HTML.
 */
export function renderMarkdown(md: string): string {
  return renderMarkdownWithReport(md).html;
}

/**
 * Render a Markdown string to safe HTML and report whether sanitizing removed anything.
 * marked converts Markdown → HTML (raw HTML in source passes through unchanged).
 * DOMPurify is the security boundary — it strips any disallowed tags/attributes
 * and dangerous hrefs (javascript:, data:) from the rendered output.
 * strippedHTML is true if DOMPurify removed a tag or attribute.
 */
export function renderMarkdownWithReport(md: string): { html: string, strippedHTML: boolean } {
  if (!md) return { html: '', strippedHTML: false };
  const raw = marked.parse(md, { async: false });

  let strippedHTML = false;
  DOMPurify.addHook('uponSanitizeElement', (_node, data) => {
    // Ignore safe root/text nodes that DOMPurify processes by default
    if (data.tagName === 'body' || data.tagName === '#text' || data.tagName === '#comment') return;

    // Check if DOMPurify is about to remove a tag that isn't allowed
    if (!data.allowedTags[data.tagName]) {
      strippedHTML = true;
    }
  });

  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    // Check if an attribute is being stripped because it's not in the allowlist
    if (!data.allowedAttributes[data.attrName]) {
      strippedHTML = true;
    }
    if (data.attrName === 'class' && !isAllowedClass(node, data.attrValue)) {
      data.keepAttr = false;
      strippedHTML = true;
    }
    // Detect javascript: URLs (which DOMPurify strips by default for security)
    if (data.attrValue && /^\s*javascript:/i.test(data.attrValue)) {
      strippedHTML = true;
    }
  });

  const html = DOMPurify.sanitize(raw, PURIFY_CONFIG);
  DOMPurify.removeHook('uponSanitizeElement');
  DOMPurify.removeHook('uponSanitizeAttribute');

  return { html, strippedHTML };
}

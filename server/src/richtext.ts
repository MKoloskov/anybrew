import sanitizeHtml from 'sanitize-html';
import { dropSecretWrappers, SECRET_ATTR, settleSecrets, settleSecretValue } from './secret-html';

// Rich text is stored as HTML. Everything that comes in, from the editor or from an import,
// passes through here, so stored text can be shown in the browser as it is.
// Kept: headings, bold/italic/underline/strike, lists, quotes, tables, links, line breaks.
// Dropped: scripts, styles, classes, ids, images and every other attribute.
// A mention of an entry (task W2) is the one more shape that is kept: <a data-mention="ID">Name</a>,
// with that attribute alone and plain text inside.
// A secret block (task W3) is the other: <div data-secret="AUDIENCE">blocks</div> at the top level of
// the text (secret-html.ts). Every other div becomes a paragraph, as before.

/** The ids of entries are made by nanoid; a restore keeps the ids of its file, which are checked the same way. */
const MENTION_ID = /^[\w-]{1,64}$/;
/** What every outside link carries: it opens in a new tab, which gets no handle on this page and no address of it (task F29). */
const OUTSIDE_LINK = { target: '_blank', rel: 'noopener noreferrer' };

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'blockquote', 'code', 'pre',
    'ul', 'ol', 'li', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div',
  ],
  // `target` and `rel` are written by the transform below only; whatever a text brings in their place is replaced.
  allowedAttributes: { a: ['href', 'target', 'rel', 'data-mention'], th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'], div: [SECRET_ATTR] },
  allowedSchemes: ['http', 'https', 'mailto'],
  // Text pasted from Google Docs arrives as spans and divs; their content is kept, the wrappers go.
  transformTags: {
    // A div is a secret block only when it says so; its audience is read, and settled, in secret-html.ts.
    div: (_tagName, attribs) =>
      SECRET_ATTR in attribs ? { tagName: 'div', attribs: { [SECRET_ATTR]: settleSecretValue(attribs[SECRET_ATTR]) } } : { tagName: 'p', attribs },
    b: 'strong',
    i: 'em',
    // A mention keeps its id and nothing else and opens in the same tab; every other link keeps its
    // address alone and opens in a new tab.
    a: (_tagName, attribs): sanitizeHtml.Tag => {
      const id = attribs['data-mention'];
      if (id !== undefined && MENTION_ID.test(id)) return { tagName: 'a', attribs: { 'data-mention': id } };
      const href = attribs.href;
      return { tagName: 'a', attribs: href === undefined ? {} : { href, ...OUTSIDE_LINK } };
    },
  },
};

const FINAL: sanitizeHtml.IOptions = {
  ...OPTIONS,
  // A link whose address the first pass refused (`javascript:`) is no outside link: it keeps nothing.
  transformTags: { a: (tagName, attribs) => ({ tagName, attribs: attribs.href === undefined && !attribs['data-mention'] ? {} : attribs }) },
};

/** A mention as it is stored. `text` is HTML text already (escaped). */
export const mentionHtml = (id: string, text: string) => `<a data-mention="${id}">${text}</a>`;

/**
 * Replaces every mention of cleaned HTML with what `to` returns for its id and its text. Only for
 * HTML that went through the cleaner: there `<` and `>` stand for tags alone, so tags can be told
 * from text without a parser. The text of a mention is its content without any tag inside it.
 */
export function mapMentions(html: string, to: (id: string, text: string) => string): string {
  if (!html.includes('data-mention="')) return html;
  const open = /<a data-mention="([\w-]{1,64})">/g;
  let out = '';
  let last = 0;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    // The end of this mention: its own closing tag, past any link nested in it.
    const tag = /<(\/?)a\b[^>]*>/g;
    tag.lastIndex = open.lastIndex;
    let depth = 1;
    let innerEnd = html.length;
    let end = html.length;
    for (let t = tag.exec(html); t; t = tag.exec(html)) {
      depth += t[1] ? -1 : 1;
      if (depth) continue;
      innerEnd = t.index;
      end = tag.lastIndex;
      break;
    }
    out += html.slice(last, m.index) + to(m[1]!, html.slice(open.lastIndex, innerEnd).replace(/<[^>]*>/g, ''));
    last = open.lastIndex = end;
  }
  return out + html.slice(last);
}

export function cleanHtml(html: string): string {
  const cleaned = sanitizeHtml(sanitizeHtml(html, OPTIONS), FINAL)
    // Empty paragraphs used as spacing in pasted text.
    .replace(/<p>(\s|&nbsp;|<br\s*\/?>)*<\/p>/g, '')
    .trim();
  // A mention holds plain text only; one without text is nothing.
  return settleSecrets(mapMentions(cleaned, (id, text) => (text.trim() ? mentionHtml(id, text) : '')));
}

/**
 * The cleaner of texts that take no mentions and no secret blocks (request messages): a mention
 * keeps its text only, and a secret block is the ordinary text it holds.
 */
export function cleanHtmlNoMentions(html: string): string {
  return dropSecretWrappers(mapMentions(cleanHtml(html), (_id, text) => text));
}

/** Plain text of rich text, for search and for telling whether anything is written at all. */
export function htmlToText(html: string): string {
  return sanitizeHtml(html.replace(/<\/(p|h\d|li|tr|blockquote)>/g, '$&\n'), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();
}

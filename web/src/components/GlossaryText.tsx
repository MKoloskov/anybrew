import { createContext, createElement, Fragment, useContext, useMemo } from 'react';
import type { Matcher } from '../glossary-match';
import { useGlossary, type Lang } from '../lang';
import { MentionLink } from './Mentions';
import { SecretBlockView } from './SecretBlocks';
import { TermPopover } from './TermPopover';

// Glossary terms in long texts as they are read (PLAN.md 4.9). The text is never turned into HTML here:
// plain text is split into pieces, formatted text is parsed and rebuilt node by node as React elements,
// so the terms, their Russian forms and their definitions always arrive as text.

const OwnTermContext = createContext<string | null>(null);

/** Inside the page of a glossary term: that term is not marked in its own texts. */
export function OwnTerm({ id, children }: { id: string | null; children: React.ReactNode }) {
  return <OwnTermContext.Provider value={id}>{children}</OwnTermContext.Provider>;
}

function mark(text: string, matcher: Matcher, lang: Lang, skipId: string | null, key: string | number) {
  const pieces = matcher.split(text, skipId);
  if (pieces.length === 1 && typeof pieces[0] === 'string') return pieces[0];
  return (
    <Fragment key={key}>
      {pieces.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <TermPopover key={i} term={p.term} lang={lang}>
            {p.text}
          </TermPopover>
        ),
      )}
    </Fragment>
  );
}

/** A plain long text with its glossary terms marked. */
export function GlossaryText({ text }: { text: string }) {
  const { matcher, lang } = useGlossary();
  const skipId = useContext(OwnTermContext);
  return useMemo(() => <>{mark(text, matcher, lang, skipId, 0)}</>, [text, matcher, lang, skipId]);
}

// Only what the server lets through (server/src/richtext.ts) is rebuilt; anything else keeps its text only.
const TAGS = new Set([
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'blockquote', 'code', 'pre',
  'ul', 'ol', 'li', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
]);
const VOID = new Set(['br', 'hr']);
// Text inside these is left alone.
const UNMARKED = new Set(['a', 'code', 'pre']);
// React does not allow text directly inside these.
const NO_TEXT = new Set(['table', 'thead', 'tbody', 'tr', 'ul', 'ol']);

function rebuild(node: Node, key: number, matcher: Matcher, lang: Lang, skipId: string | null, marking: boolean): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    return marking ? mark(text, matcher, lang, skipId, key) : text;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  const inner = marking && !UNMARKED.has(tag);
  const children = [...el.childNodes]
    .filter((c) => !(NO_TEXT.has(tag) && c.nodeType === Node.TEXT_NODE))
    .map((c, i) => rebuild(c, i, matcher, lang, skipId, inner));
  // A secret block the reader writes or runs (SecretBlocks.tsx): shown in the DM-only style.
  const secret = tag === 'div' ? el.getAttribute('data-secret') : null;
  if (secret !== null)
    return (
      <SecretBlockView key={key} value={secret}>
        {children}
      </SecretBlockView>
    );
  if (!TAGS.has(tag)) return <Fragment key={key}>{children}</Fragment>;
  // A mention of an entry (Mentions.tsx): its id, its type and its name as text.
  const mention = tag === 'a' ? el.getAttribute('data-mention') : null;
  if (mention)
    return (
      <MentionLink key={key} id={mention} type={el.getAttribute('data-type') ?? ''}>
        {el.textContent}
      </MentionLink>
    );
  const props: Record<string, unknown> = { key };
  if (tag === 'a') {
    const href = el.getAttribute('href');
    // The server keeps http, https and mailto links only; checked again here.
    if (href && /^(https?:|mailto:)/i.test(href)) props.href = href;
    props.target = '_blank';
    props.rel = 'noopener noreferrer';
  }
  if (tag === 'td' || tag === 'th') {
    const colSpan = Number(el.getAttribute('colspan'));
    const rowSpan = Number(el.getAttribute('rowspan'));
    if (colSpan > 1) props.colSpan = colSpan;
    if (rowSpan > 1) props.rowSpan = rowSpan;
  }
  return VOID.has(tag) ? createElement(tag, props) : createElement(tag, props, ...children);
}

/** Formatted text as stored, with its glossary terms marked. */
export function GlossaryHtml({ html }: { html: string }) {
  const { matcher, lang } = useGlossary();
  const skipId = useContext(OwnTermContext);
  const content = useMemo(() => {
    // Parsing into a separate document runs nothing and loads nothing.
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    return [...body.childNodes].map((c, i) => rebuild(c, i, matcher, lang, skipId, true));
  }, [html, matcher, lang, skipId]);
  return <div className="rich">{content}</div>;
}

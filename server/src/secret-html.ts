// The shape of a secret block inside the HTML of a formatted text (task W3, PLAN.md 3 and 11.9).
//
// A secret block is one element at the top level of the text: <div data-secret="AUDIENCE">blocks</div>.
// AUDIENCE is the word `dm` (DM only), or `player:ID` and `party:ID` tokens separated by one space.
// The DM always reads a block; there is no "everyone" audience, as a block only narrows.
// The cleaner (richtext.ts) keeps exactly this shape. Whatever is not well-formed becomes DM-only:
// an audience that cannot be read, a wrapper inside another block, a wrapper inside a wrapper.
//
// Everything here works on HTML that went through the cleaner, where `<` and `>` stand for tags alone.
// Who may read a block is decided in secrets.ts.

export const SECRET_ATTR = 'data-secret';
export const SECRET_DM = 'dm';
const SECRET_TOKEN = /^(player|party):([\w-]{1,64})$/;
const MAX_TOKENS = 200;
const VOID = new Set(['br', 'hr']);

/** The players and parties a block names besides the DM. */
export type BlockAudience = { players: string[]; parties: string[] };

/** The audience an attribute value stands for. A value that is not well-formed is DM only. */
export function parseSecret(value: string | undefined | null): BlockAudience {
  const audience: BlockAudience = { players: [], parties: [] };
  if (!value || value === SECRET_DM) return audience;
  const tokens = value.split(' ');
  if (tokens.length > MAX_TOKENS) return audience;
  for (const token of tokens) {
    const m = SECRET_TOKEN.exec(token);
    if (!m) return { players: [], parties: [] };
    const list = m[1] === 'player' ? audience.players : audience.parties;
    if (!list.includes(m[2]!)) list.push(m[2]!);
  }
  return audience;
}

export function formatSecret(audience: BlockAudience): string {
  const tokens = [...audience.players.map((id) => `player:${id}`), ...audience.parties.map((id) => `party:${id}`)];
  return tokens.length ? tokens.join(' ') : SECRET_DM;
}

/** An attribute value in the one form it is stored in. */
export const settleSecretValue = (value: string | undefined | null) => formatSecret(parseSecret(value));

export const secretHtml = (value: string, inner: string) => `<div ${SECRET_ATTR}="${value}">${inner}</div>`;

/** One piece of the top level of a text: an element with all it holds, or a run of loose text. */
export type TopNode = {
  html: string;
  /** The audience value of a secret block; null for anything else. */
  secret: string | null;
  /** What a secret block holds. */
  inner: string;
};

/** The pieces of the top level of cleaned HTML, in order. Whitespace between them is dropped. */
export function topLevel(html: string): TopNode[] {
  const nodes: TopNode[] = [];
  const push = (piece: string, open?: { name: string; attrs: string; end: number }) => {
    if (!piece.trim()) return;
    const value = open?.name === 'div' ? (new RegExp(`\\b${SECRET_ATTR}="([^"]*)"`).exec(open.attrs)?.[1] ?? '') : null;
    const close = piece.lastIndexOf('</');
    nodes.push({ html: piece, secret: value, inner: value === null ? '' : piece.slice(open!.end, close >= open!.end ? close : piece.length) });
  };
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
  let depth = 0;
  let last = 0;
  let start = 0;
  let open: { name: string; attrs: string; end: number } | undefined;
  for (let t = tag.exec(html); t; t = tag.exec(html)) {
    const name = t[2]!.toLowerCase();
    const isVoid = VOID.has(name) || t[3]!.endsWith('/');
    if (depth === 0) {
      push(html.slice(last, t.index));
      last = tag.lastIndex;
      if (t[1]) continue; // a closing tag that closes nothing
      if (isVoid) {
        push(t[0]);
        continue;
      }
      start = t.index;
      open = { name, attrs: t[3]!, end: t[0].length };
      depth = 1;
      continue;
    }
    if (isVoid) continue;
    depth += t[1] ? -1 : 1;
    if (depth === 0) {
      push(html.slice(start, tag.lastIndex), open);
      last = tag.lastIndex;
    }
  }
  if (depth > 0) push(html.slice(start), open);
  else push(html.slice(last));
  return nodes;
}

const WRAPPER_TAG = /<\/?div\b[^>]*>/gi;
const hasWrapper = (html: string) => /<div\b/i.test(html);

/** Cleaned HTML without any secret wrapper: what the wrappers held stays as ordinary text. */
export const dropSecretWrappers = (html: string) => html.replace(WRAPPER_TAG, '');

/**
 * The last step of the cleaner: every secret block in its stored form. A wrapper stands at the top
 * level and holds no other wrapper; one that does not makes the whole top-level block it lies in
 * DM-only, the narrowest audience. An empty wrapper is nothing.
 */
export function settleSecrets(html: string): string {
  if (!hasWrapper(html)) return html;
  return topLevel(html)
    .map((node) => {
      if (node.secret === null) return hasWrapper(node.html) ? secretHtml(SECRET_DM, dropSecretWrappers(node.html)) : node.html;
      const nested = hasWrapper(node.inner);
      const inner = (nested ? dropSecretWrappers(node.inner) : node.inner).trim();
      return inner ? secretHtml(nested ? SECRET_DM : settleSecretValue(node.secret), inner) : '';
    })
    .join('');
}

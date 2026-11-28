// Secret blocks of formatted texts (task W3): who reads them and who writes them.
//
// A secret block is a top-level part of a formatted text with an audience of its own (its shape:
// secret-html.ts). It narrows and never widens: it is looked at only in a text the viewer already may
// see, by the entry and by the field. Like a mention (mentions.ts), a text never leaves the server as
// it is stored: every formatted text that is sent, searched or indexed for a viewer passes through
// the reader of that viewer first, which takes out, whole and without a trace, the blocks the viewer
// may not read.
//
// A writer who may not read a block never received it, so what they save lacks it. The server puts
// such blocks back where they stood.

import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import type { DB } from './db';
import { translations, type entities } from './db/schema';
import { cleanHtml, mapMentions } from './richtext';
import { effectiveSchema } from './schemas';
import { allFields } from './schemas/types';
import { parseSecret, topLevel, type TopNode } from './secret-html';
import { inAudience, type Viewer } from './visibility';

type EntityRow = typeof entities.$inferSelect;
type Reader = Pick<DB, 'select'>;
type Data = Record<string, unknown>;

/** A cheap look: only a text that holds these words can hold a secret block, however it is written. */
export const hasSecret = (value: unknown): value is string => typeof value === 'string' && /data-secret/i.test(value);

const mayRead = (viewer: Viewer, node: TopNode) => viewer.role === 'dm' || inAudience(viewer, { all: false, ...parseSecret(node.secret) });

/**
 * The top-level parts of a stored text. A stored text may be older than the cleaner or come from an
 * import, so it is cleaned first: after that every secret block stands at the top level, well-formed.
 */
const partsOf = (html: string) => topLevel(cleanHtml(html));

export type SecretReader = (html: string) => string;

/**
 * The reader of one viewer: a formatted text as this viewer may receive it. A block the viewer may
 * not read is removed with everything in it. Of a block they may read, a `writer` (the DM, and
 * whoever may edit the text) keeps the wrapper, so it is shown in the DM-only style and saved back
 * as it was; any other reader receives what it holds as ordinary text and is not told its audience.
 */
export function secretReader(viewer: Viewer, writer: boolean): SecretReader {
  return (html) => {
    if (viewer.role === 'dm' || !hasSecret(html)) return html;
    return partsOf(html)
      .map((node) => (node.secret === null ? node.html : !mayRead(viewer, node) ? '' : writer ? node.html : node.inner))
      .join('');
  };
}

/** What tells one block from another when an edited text is laid beside the stored one: its words, with mentions by id. */
const keyOf = (node: TopNode) =>
  mapMentions(node.html, (id) => `@${id} `)
    .replace(/<[^>]*>/g, ' ')
    .replace(/(\s|&nbsp;)+/g, ' ')
    .trim();

/** Each key with its count among equal ones, so the second of two equal paragraphs is not taken for the first. */
function numbered(nodes: TopNode[]): string[] {
  const seen = new Map<string, number>();
  return nodes.map((n) => {
    const key = keyOf(n);
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return `${count}/${key}`;
  });
}

/**
 * A formatted text as it is stored after `viewer` saved `next` over `old` (both cleaned; null is an
 * empty text).
 *
 * A player may write a secret block only for an audience they are in: one they could not read is refused.
 * The blocks of `old` that the viewer may not read are put back: each after the block it stood
 * after, at the start when it stood first, and at the end when that neighbour is no longer in the text.
 */
export function keepHiddenBlocks(old: unknown, viewer: Viewer, next: string | null): string | null {
  if (viewer.role === 'dm') return next;
  const sent = next && hasSecret(next) ? partsOf(next) : null;
  if (sent?.some((n) => n.secret !== null && !mayRead(viewer, n)))
    throw new TRPCError({ code: 'FORBIDDEN', message: 'A secret block must be for an audience that includes you' });
  if (!hasSecret(old)) return next;
  const stored = partsOf(old);
  if (stored.every((n) => n.secret === null || mayRead(viewer, n))) return next;

  // The hidden blocks, in runs, each under the block the viewer saw before it ('' for the start).
  const visible = stored.filter((n) => n.secret === null || mayRead(viewer, n));
  const visibleKeys = numbered(visible);
  const runs = new Map<string, string>();
  let anchor = '';
  let seen = 0;
  for (const node of stored) {
    if (node.secret === null || mayRead(viewer, node)) anchor = visibleKeys[seen++]!;
    else runs.set(anchor, (runs.get(anchor) ?? '') + node.html);
  }

  const nodes = sent ?? (next ? topLevel(next) : []);
  const keys = numbered(nodes);
  let out = runs.get('') ?? '';
  runs.delete('');
  nodes.forEach((node, i) => {
    out += node.html + (runs.get(keys[i]!) ?? '');
    runs.delete(keys[i]!);
  });
  for (const run of runs.values()) out += run;
  return out || null;
}

/** The ids of the formatted-text fields of an entry. */
function richFieldIds(row: Pick<EntityRow, 'typeKey' | 'modules' | 'customSchema'>): Set<string> {
  const schema = effectiveSchema(row.typeKey, row.modules, row.customSchema);
  return new Set(schema ? allFields(schema).filter((f) => f.type === 'richtext').map((f) => f.id) : []);
}

type Overrides = { values?: Data } & Data;

/**
 * The data of a link for a viewer: the own values of one copy of an item (inventory.ts) that are
 * formatted texts pass through `to`. A text of which nothing is left for the viewer is left out.
 */
export function mapLinkSecrets(data: Data, item: Pick<EntityRow, 'typeKey' | 'modules' | 'customSchema'>, to: (html: string) => string): Data {
  const overrides = data.overrides as Overrides | undefined;
  const values = overrides?.values;
  if (!values || typeof values !== 'object') return data;
  const rich = richFieldIds(item);
  const next: Data = {};
  for (const [id, v] of Object.entries(values)) {
    if (!rich.has(id) || typeof v !== 'string') next[id] = v;
    else {
      const text = to(v);
      if (text !== '') next[id] = text;
    }
  }
  const { values: _all, ...rest } = overrides;
  const shown = Object.keys(next).length ? { ...rest, values: next } : rest;
  const { overrides: _o, ...others } = data;
  return Object.keys(shown).length ? { ...others, overrides: shown } : others;
}

/**
 * The data of a link as it is stored after `viewer` changed it from `before` to `next`: in each own
 * formatted text that changed, the rules of keepHiddenBlocks hold, also when the viewer sent no such
 * text at all. `mentionsBack` restores the mentions the viewer could not see (mentions.ts); it is
 * given the old text as the viewer received it.
 */
export function keepLinkSecrets(
  viewer: Viewer,
  item: Pick<EntityRow, 'typeKey' | 'modules' | 'customSchema'>,
  before: Data,
  next: Data,
  mentionsBack: (seen: unknown, html: string) => string = (_seen, html) => html,
): Data {
  const valuesOf = (data: Data) => ((data.overrides as Overrides | undefined)?.values ?? {}) as Data;
  const old = valuesOf(before);
  const sent = valuesOf(next);
  const read = secretReader(viewer, true);
  const values: Data = { ...sent };
  let changed = false;
  for (const id of richFieldIds(item)) {
    const was = typeof old[id] === 'string' ? (old[id] as string) : undefined;
    const now = typeof sent[id] === 'string' ? (sent[id] as string) : undefined;
    if (was === now) continue;
    const seen = was === undefined ? undefined : read(was);
    const kept = keepHiddenBlocks(was, viewer, now === undefined ? null : mentionsBack(seen, now));
    if (kept === (now ?? null)) continue;
    changed = true;
    if (kept === null) delete values[id];
    else values[id] = kept;
  }
  if (!changed) return next;
  const { values: _all, ...rest } = (next.overrides ?? {}) as Overrides;
  const overrides = Object.keys(values).length ? { ...rest, values } : rest;
  const { overrides: _o, ...others } = next;
  return Object.keys(overrides).length ? { ...others, overrides } : others;
}

/**
 * The old and the new value of a logged change for a viewer. The history is the DM's, who reads
 * every block; were it ever opened to someone else, past texts would be filtered like present ones.
 */
export function readChange<T extends { target: string; oldValue: unknown; newValue: unknown }>(read: SecretReader, change: T): T {
  const text = (v: unknown) => (hasSecret(v) ? read(v) : v);
  if (change.target === 'field' || change.target === 'translation') return { ...change, oldValue: text(change.oldValue), newValue: text(change.newValue) };
  if (change.target !== 'link') return change;
  const side = (v: unknown) => {
    const link = v as { data?: { overrides?: { values?: Data } } } | null;
    const values = link?.data?.overrides?.values;
    if (!values || typeof values !== 'object' || !Object.values(values).some(hasSecret)) return v;
    const next = Object.fromEntries(Object.entries(values).map(([id, x]) => [id, text(x)]));
    return { ...link, data: { ...link!.data, overrides: { ...link!.data!.overrides, values: next } } };
  };
  return { ...change, oldValue: side(change.oldValue), newValue: side(change.newValue) };
}

/**
 * Whether a formatted-text field of an entry, in English or in Russian, still mentions `targetId`
 * once the reader took out what its viewer may not read. For "Mentioned in": a mention inside a
 * secret block counts only for the readers of that block.
 */
export function stillMentions(db: Reader, source: Pick<EntityRow, 'id' | 'values'>, fieldId: string, targetId: string, read: SecretReader): boolean {
  const russian = db
    .select({ text: translations.text })
    .from(translations)
    .where(and(eq(translations.entityId, source.id), eq(translations.fieldId, fieldId)))
    .all()
    .map((t) => t.text);
  return [source.values[fieldId], ...russian].some((text) => {
    if (typeof text !== 'string') return false;
    let found = false;
    mapMentions(read(text), (id) => {
      found ||= id === targetId;
      return '';
    });
    return found;
  });
}

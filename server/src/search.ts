// The global search of a System (task W7, PLAN 4.8).
// It reads an entry only through the visibility filter, the same values `entity.get` sends this viewer,
// so a hidden entry, a hidden field or a hidden translation can neither match nor change the count.

import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from './db';
import { entities, translations } from './db/schema';
import { mentionResolver, type MentionResolver } from './mentions';
import { htmlToText } from './richtext';
import { secretReader } from './secrets';
import { effectiveSchema, listSchemas } from './schemas';
import type { SchemaField, SchemaGroup, SchemaNode } from './schemas/types';
import { canSeeEntity, filterSchema, filterValues, type Viewer } from './visibility';

export const SEARCH_MIN = 2;
export const SEARCH_LIMIT = 50;
/** Characters of text kept on each side of the match in the piece that is sent. */
const AROUND = 40;

export type SearchHit = {
  id: string;
  typeKey: string;
  name: string;
  nameRu: string | null;
  /** Where it matched: the name, the Russian name, or a field (its label, and whether in its Russian text). */
  where: { kind: 'name' } | { kind: 'nameRu' } | { kind: 'field'; fieldId: string; label: string; labelRu: string | null; translated: boolean };
  /** The text around the match, and where the match lies in it. Null for a match in the name. */
  snippet: { text: string; start: number; length: number } | null;
  /** The sheet page of a character that holds the field, when it has pages. */
  page: string | null;
};

export type SearchResult = {
  hits: SearchHit[];
  /** Matches beyond the limit. */
  more: number;
  /** Matches per type before the type filter, for the filter in the panel. */
  byType: Record<string, number>;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ENTITIES: [RegExp, string][] = [[/&nbsp;/g, ' '], [/&amp;/g, '&'], [/&lt;/g, '<'], [/&gt;/g, '>'], [/&quot;/g, '"']];

/**
 * A quick look at rich text before the full conversion to plain text, which is the slow part of a search.
 * False only when the text surely holds no match: its tags dropped and the usual entities decoded, the
 * plain text is the same characters, so a match in it is also found here.
 */
function mayMatch(html: string, re: RegExp): boolean {
  const rough = html.replace(/<[^>]*>/g, '');
  const decoded = ENTITIES.reduce((t, [from, to]) => t.replace(from, to), rough);
  if (/&#?[a-z0-9]+;/i.test(ENTITIES.reduce((t, [from]) => t.replace(from, ''), rough))) return true;
  return re.test(decoded);
}

/** The searchable texts of one stored value: short and long texts, rich text as plain text, list lines, table cells. */
function textsOf(field: SchemaField, value: unknown, re: RegExp, mentions: MentionResolver): string[] {
  switch (field.type) {
    case 'text':
    case 'longtext':
      return typeof value === 'string' ? [value] : [];
    case 'richtext': {
      // A mention is searched as its reader sees it: the current name of an entry they may see, or the
      // plain words that stand for any other. The name stored with the mention never matches (W2).
      // A secret block the reader may not read is not in the text that is searched (W3).
      const shown = typeof value === 'string' ? mentions(value) : value;
      return typeof shown === 'string' && mayMatch(shown, re) ? [htmlToText(shown)] : [];
    }
    case 'list':
      return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
    case 'table': {
      const rows = (value as { rows?: unknown } | null)?.rows;
      return Array.isArray(rows) ? rows.flatMap((r) => (Array.isArray(r) ? r.filter((c): c is string => typeof c === 'string') : [])) : [];
    }
    default:
      return [];
  }
}

/** A short piece of one line of text around the match, with whitespace runs made single spaces. */
function snippetOf(text: string, index: number, length: number): SearchHit['snippet'] {
  const from = Math.max(0, index - AROUND);
  const to = Math.min(text.length, index + length + AROUND);
  const squash = (s: string) => s.replace(/\s+/g, ' ');
  const before = (from > 0 ? '…' : '') + squash(text.slice(from, index)).trimStart();
  const match = squash(text.slice(index, index + length));
  const after = squash(text.slice(index + length, to)).trimEnd() + (to < text.length ? '…' : '');
  return { text: before + match + after, start: before.length, length: match.length };
}

/** The page key of the top-level group that holds a field, in the schema this viewer receives. */
function pageOf(groups: SchemaGroup[], fieldId: string): string | null {
  const holds = (n: SchemaNode): boolean => n.id === fieldId || (n.kind === 'group' && n.children.some(holds));
  return groups.find(holds)?.page ?? null;
}

export function searchSystem(db: DB, systemId: string, viewer: Viewer, query: string, typeKey?: string): SearchResult {
  const q = query.trim();
  if (q.length < SEARCH_MIN) return { hits: [], more: 0, byType: {} };
  const re = new RegExp(escape(q), 'iu');
  const find = (text: string) => {
    const m = re.exec(text);
    return m ? { index: m.index, length: m[0].length } : null;
  };

  // The Russian texts of the whole System in one read; only those of fields the viewer may see are used.
  const ru = new Map<string, Map<string, string>>();
  for (const t of db
    .select({ entityId: translations.entityId, fieldId: translations.fieldId, text: translations.text })
    .from(translations)
    .innerJoin(entities, eq(entities.id, translations.entityId))
    .where(and(eq(entities.systemId, systemId), eq(translations.lang, 'ru')))
    .all()) {
    if (!ru.has(t.entityId)) ru.set(t.entityId, new Map());
    ru.get(t.entityId)!.set(t.fieldId, t.text);
  }

  const resolve = mentionResolver(db, systemId, viewer);
  const secrets = secretReader(viewer, false);
  const mentions: MentionResolver = (html) => resolve(secrets(html));
  const hits: SearchHit[] = [];
  const rows = db.select().from(entities).where(and(eq(entities.systemId, systemId), isNull(entities.deletedAt))).all();
  for (const row of rows) {
    if (!canSeeEntity(viewer, row)) continue;
    const base = { id: row.id, typeKey: row.typeKey, name: row.name, nameRu: row.nameRu };
    if (find(row.name)) {
      hits.push({ ...base, where: { kind: 'name' }, snippet: null, page: null });
      continue;
    }
    if (row.nameRu && find(row.nameRu)) {
      hits.push({ ...base, where: { kind: 'nameRu' }, snippet: null, page: null });
      continue;
    }
    const full = effectiveSchema(row.typeKey, row.modules, row.customSchema);
    if (!full) continue;
    const { schema, visibleFields } = filterSchema(full, row, viewer);
    const values = filterValues(row.values, visibleFields, secrets);
    const russian = ru.get(row.id);
    const hit = (() => {
      for (const field of visibleFields) {
        const ruText = russian?.get(field.id);
        const texts: [string, boolean][] = [
          ...textsOf(field, values[field.id], re, mentions).map((t): [string, boolean] => [t, false]),
          ...textsOf(field, ruText, re, mentions).map((t): [string, boolean] => [t, true]),
        ];
        for (const [text, translated] of texts) {
          const m = find(text);
          if (m) return { field, translated, snippet: snippetOf(text, m.index, m.length) };
        }
      }
      return null;
    })();
    if (hit)
      hits.push({
        ...base,
        where: { kind: 'field', fieldId: hit.field.id, label: hit.field.label, labelRu: hit.field.ru ?? null, translated: hit.translated },
        snippet: hit.snippet,
        page: schema.pages?.length ? pageOf(schema.groups, hit.field.id) : null,
      });
  }

  const byType: Record<string, number> = {};
  for (const h of hits) byType[h.typeKey] = (byType[h.typeKey] ?? 0) + 1;
  const order = new Map(listSchemas().map((s, i) => [s.key, i]));
  const rank = (h: SearchHit) => (h.where.kind === 'field' ? 1 : 0);
  const chosen = (typeKey ? hits.filter((h) => h.typeKey === typeKey) : hits).sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (order.get(a.typeKey) ?? 99) - (order.get(b.typeKey) ?? 99) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  return { hits: chosen.slice(0, SEARCH_LIMIT), more: Math.max(0, chosen.length - SEARCH_LIMIT), byType };
}

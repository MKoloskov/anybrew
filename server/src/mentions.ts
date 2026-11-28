// @mentions of entries in formatted texts (task W2, PLAN.md 4.4).
//
// A mention is stored inside the HTML of a formatted text as <a data-mention="ID">Name</a>: the id of
// the entry and its name as it was when written (server/src/richtext.ts keeps exactly that shape).
// The stored name never leaves the server as it is. Every formatted text that is sent passes through
// a resolver made for its viewer: a mention of an entry the viewer may see becomes a link with the
// entry's current name; any other mention (hidden, deleted, not of this System) becomes the same
// plain words, which tell nothing about the entry.
//
// The table `mentions` is the index behind "Mentioned in": which entry and field mentions which entry.

import { and, eq, inArray, isNull, like, or } from 'drizzle-orm';
import type { DB } from './db';
import { entities, links, mentions, translations } from './db/schema';
import { mapMentions, mentionHtml } from './richtext';
import { effectiveSchema } from './schemas';
import { secretReader, stillMentions } from './secrets';
import { allFields } from './schemas/types';
import { canSeeEntity, filterSchema, type Viewer } from './visibility';

type EntityRow = typeof entities.$inferSelect;
type Reader = Pick<DB, 'select'>;
type Writer = Pick<DB, 'select' | 'insert' | 'update' | 'delete'>;
type Data = Record<string, unknown>;

/** What stands in place of a mention the viewer may not follow: the same for a hidden and a deleted entry. */
export const HIDDEN_MENTION = '[unavailable entry]';

/** For texts that only the DM receives and that are built without a caller at hand (the translation file). */
export const AS_DM: Viewer = { userId: '', role: 'dm', campaignIds: [], partyIds: [] };

export const hasMention = (value: unknown): value is string => typeof value === 'string' && value.includes('data-mention="');

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function mentionIds(html: unknown): string[] {
  const ids: string[] = [];
  if (hasMention(html))
    mapMentions(html, (id) => {
      ids.push(id);
      return '';
    });
  return ids;
}

/** The ids of the formatted-text fields of an entry. */
function richFieldIds(row: Pick<EntityRow, 'typeKey' | 'modules' | 'customSchema'>): Set<string> {
  const schema = effectiveSchema(row.typeKey, row.modules, row.customSchema);
  return new Set(schema ? allFields(schema).filter((f) => f.type === 'richtext').map((f) => f.id) : []);
}

// ---- Reading ----

export type MentionResolver = (html: string) => string;

/**
 * The resolver of one viewer in one System. Each entry is looked up once. The link of a visible entry
 * also carries its type, so the browser knows the tab its page opens in.
 */
export function mentionResolver(db: Reader, systemId: string, viewer: Viewer): MentionResolver {
  const seen = new Map<string, string>();
  const link = (id: string) => {
    if (!seen.has(id)) {
      const row = db.select().from(entities).where(and(eq(entities.id, id), isNull(entities.deletedAt))).get();
      seen.set(
        id,
        row && row.systemId === systemId && canSeeEntity(viewer, row)
          ? `<a data-mention="${id}" data-type="${escapeText(row.typeKey)}">${escapeText(row.name)}</a>`
          : HIDDEN_MENTION,
      );
    }
    return seen.get(id)!;
  };
  return (html) => mapMentions(html, link);
}

/**
 * Applies `to` to the own values of a link (the overrides of one copy of an item, inventory.ts) that
 * are formatted texts of the item. `item` is the entry the link points to.
 */
export function mapLinkTexts(data: Data, item: Pick<EntityRow, 'typeKey' | 'modules' | 'customSchema'> | undefined, to: (html: string, fieldId: string) => string): Data {
  const overrides = data.overrides as { values?: Data } | undefined;
  const values = overrides?.values;
  if (!values || !item || !Object.values(values).some(hasMention)) return data;
  const rich = richFieldIds(item);
  const next = Object.fromEntries(Object.entries(values).map(([id, v]) => [id, rich.has(id) && hasMention(v) ? to(v, id) : v]));
  return { ...data, overrides: { ...overrides, values: next } };
}

/**
 * The old and the new value of a logged change as the DM may read them in the history: the mentions
 * in a formatted text, in its Russian and in the own values of a link are resolved like everywhere else.
 * `entity` is the entry the change belongs to.
 */
export function resolveChange<T extends { target: string; key: string | null; oldValue: unknown; newValue: unknown }>(
  db: Reader,
  entity: EntityRow,
  resolve: MentionResolver,
  change: T,
): T {
  if (change.target === 'field' || change.target === 'translation') {
    if (!hasMention(change.oldValue) && !hasMention(change.newValue)) return change;
    if (!change.key || !richFieldIds(entity).has(change.key)) return change;
    const text = (v: unknown) => (hasMention(v) ? resolve(v) : v);
    return { ...change, oldValue: text(change.oldValue), newValue: text(change.newValue) };
  }
  if (change.target !== 'link') return change;
  const dataOf = (v: unknown) => {
    const link = v as { toId?: unknown; data?: Data } | null;
    return link && typeof link.toId === 'string' && link.data && typeof link.data === 'object' ? { toId: link.toId, data: link.data } : null;
  };
  const sides = [dataOf(change.oldValue), dataOf(change.newValue)];
  const toId = sides.find((s) => s && Object.values((s.data.overrides as { values?: Data } | undefined)?.values ?? {}).some(hasMention))?.toId;
  if (!toId) return change;
  // The item the link points to, deleted or not: its schema tells which own values are formatted texts.
  const item = db.select().from(entities).where(eq(entities.id, toId)).get();
  const side = (v: unknown, s: (typeof sides)[number]) => (s ? { ...(v as object), data: mapLinkTexts(s.data, item, resolve) } : v);
  return { ...change, oldValue: side(change.oldValue, sides[0]!), newValue: side(change.newValue, sides[1]!) };
}

// ---- Saving ----

/** Tells whether an id is an entry of the System, deleted ones included (a restore brings them back). */
function entriesOf(db: Reader, systemId: string): (id: string) => boolean {
  const known = new Map<string, boolean>();
  return (id) => {
    if (!known.has(id)) known.set(id, db.select({ systemId: entities.systemId }).from(entities).where(eq(entities.id, id)).get()?.systemId === systemId);
    return known.get(id)!;
  };
}

/** A formatted text as it is stored: a mention of anything that is not an entry of the System keeps its text only. */
export function ownMentions(db: Reader, systemId: string, html: string, isEntry = entriesOf(db, systemId)): string {
  return mapMentions(html, (id, text) => (isEntry(id) ? mentionHtml(id, text) : text));
}

/** The value of a field as it is stored: in a formatted text, only mentions of entries of the same System stay. */
export function settleField(db: Reader, row: Pick<EntityRow, 'systemId' | 'typeKey' | 'modules' | 'customSchema'>, fieldId: string, value: unknown): unknown {
  return hasMention(value) && richFieldIds(row).has(fieldId) ? ownMentions(db, row.systemId, value) : value;
}

/**
 * A writer who may not see a mentioned entry received plain words in its place, and sends them back
 * with the text. So that their edit does not wipe a mention they never saw, those words are put back
 * as the mentions they stand for: only when the new text holds exactly as many of them as the old
 * text holds mentions hidden from the writer, in the same order. Otherwise the words stay words.
 */
export function keepHiddenMentions(db: Reader, systemId: string, viewer: Viewer, old: unknown, next: unknown): unknown {
  if (!hasMention(old) || typeof next !== 'string') return next;
  const resolve = mentionResolver(db, systemId, viewer);
  const hidden: string[] = [];
  mapMentions(old, (id, text) => {
    if (resolve(mentionHtml(id, text)) === HIDDEN_MENTION) hidden.push(mentionHtml(id, text));
    return '';
  });
  const parts = next.split(HIDDEN_MENTION);
  if (!hidden.length || parts.length - 1 !== hidden.length) return next;
  const restored = parts.reduce((out, part, i) => out + hidden[i - 1]! + part);
  // The words may have stood inside a mention the writer made: a mention holds text only.
  return mapMentions(restored, mentionHtml);
}

// ---- The index ----

function indexRows(row: EntityRow, russian: { fieldId: string; text: string }[]): (typeof mentions.$inferInsert)[] {
  if (row.deletedAt !== null) return [];
  const rich = richFieldIds(row);
  const pairs = new Map<string, typeof mentions.$inferInsert>();
  const add = (fieldId: string, html: unknown) => {
    if (!rich.has(fieldId)) return;
    for (const targetId of mentionIds(html)) pairs.set(`${fieldId}/${targetId}`, { systemId: row.systemId, sourceId: row.id, fieldId, targetId });
  };
  for (const [fieldId, value] of Object.entries(row.values)) add(fieldId, value);
  for (const t of russian) add(t.fieldId, t.text);
  return [...pairs.values()];
}

/**
 * Writes the index rows of one entry again from its texts and their Russian. A deleted entry has none.
 * Called after every write that may add or remove a mention: a save, an undo, a delete, a restore.
 */
export function indexMentions(tx: Writer, entityId: string): void {
  tx.delete(mentions).where(eq(mentions.sourceId, entityId)).run();
  const row = tx.select().from(entities).where(eq(entities.id, entityId)).get();
  if (!row) return;
  const russian = tx.select({ fieldId: translations.fieldId, text: translations.text }).from(translations).where(eq(translations.entityId, entityId)).all();
  for (const m of indexRows(row, russian)) tx.insert(mentions).values(m).run();
}

/**
 * After an import: the texts of a System are settled (a mention of something the file does not hold
 * becomes plain text, in the fields, their Russian and the own values of links) and indexed.
 */
export function settleSystem(tx: Writer, systemId: string): void {
  const rows = tx.select().from(entities).where(eq(entities.systemId, systemId)).all();
  const isEntry = entriesOf(tx, systemId);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const row of rows) {
    const rich = richFieldIds(row);
    const values = { ...row.values };
    let changed = false;
    for (const [fieldId, value] of Object.entries(values)) {
      if (!hasMention(value) || !rich.has(fieldId)) continue;
      values[fieldId] = ownMentions(tx, systemId, value, isEntry);
      changed ||= values[fieldId] !== value;
    }
    if (changed) tx.update(entities).set({ values }).where(eq(entities.id, row.id)).run();
  }
  for (let i = 0; i < rows.length; i += 500) {
    const ids = rows.slice(i, i + 500).map((r) => r.id);
    for (const t of tx.select().from(translations).where(inArray(translations.entityId, ids)).all()) {
      if (!hasMention(t.text) || !richFieldIds(byId.get(t.entityId)!).has(t.fieldId)) continue;
      const text = ownMentions(tx, systemId, t.text, isEntry);
      if (text !== t.text)
        tx.update(translations)
          .set({ text })
          .where(and(eq(translations.entityId, t.entityId), eq(translations.fieldId, t.fieldId), eq(translations.lang, t.lang)))
          .run();
    }
  }
  for (const l of tx.select().from(links).where(eq(links.systemId, systemId)).all()) {
    const data = mapLinkTexts(l.data, byId.get(l.toId), (html) => ownMentions(tx, systemId, html, isEntry));
    if (data !== l.data && JSON.stringify(data) !== JSON.stringify(l.data)) tx.update(links).set({ data }).where(eq(links.id, l.id)).run();
  }
  for (const id of byId.keys()) indexMentions(tx, id);
}

/**
 * Builds the whole index again from the stored texts. Run each time the database is opened, so texts
 * from before the index, and anything written past it, are in it.
 */
export function rebuildMentionIndex(db: DB): void {
  db.transaction((tx) => {
    tx.delete(mentions).run();
    const withRussian = tx.select({ id: translations.entityId }).from(translations).where(like(translations.text, '%data-mention="%'));
    const rows = tx
      .select()
      .from(entities)
      .where(and(isNull(entities.deletedAt), or(like(entities.values, '%data-mention=%'), inArray(entities.id, withRussian))))
      .all();
    for (const row of rows) indexMentions(tx, row.id);
  });
}

// ---- "Mentioned in" ----

/**
 * The entries whose texts mention this one, for one viewer: only entries the viewer may see, and only
 * when the mention stands in a field of theirs the viewer may see, outside any secret block the
 * viewer may not read (secrets.ts).
 */
export function mentionedIn(db: Reader, target: EntityRow, viewer: Viewer) {
  const fieldsOf = new Map<string, string[]>();
  for (const m of db
    .select({ sourceId: mentions.sourceId, fieldId: mentions.fieldId })
    .from(mentions)
    .where(and(eq(mentions.targetId, target.id), eq(mentions.systemId, target.systemId)))
    .all())
    if (m.sourceId !== target.id) fieldsOf.set(m.sourceId, [...(fieldsOf.get(m.sourceId) ?? []), m.fieldId]);
  const out: { id: string; name: string; nameRu: string | null; typeKey: string }[] = [];
  const read = secretReader(viewer, false);
  for (const [sourceId, fieldIds] of fieldsOf) {
    const row = db.select().from(entities).where(and(eq(entities.id, sourceId), isNull(entities.deletedAt))).get();
    if (!row || !canSeeEntity(viewer, row)) continue;
    const schema = effectiveSchema(row.typeKey, row.modules, row.customSchema);
    if (!schema) continue;
    const visible = new Set(filterSchema(schema, row, viewer).visibleFields.map((f) => f.id));
    if (fieldIds.some((f) => visible.has(f) && stillMentions(db, row, f, target.id, read))) out.push({ id: row.id, name: row.name, nameRu: row.nameRu, typeKey: row.typeKey });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

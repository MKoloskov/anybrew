// Progression History recorded by the app (task U8). An entry is written when a character's level in a
// class changes or a class is taken or dropped, when a feature or a spell is added or removed, and when
// a talent is taken or given back. What a class gives by itself at a level-up (the level, the hit dice,
// the fields its table fills) writes nothing here: the level-up entry says it.
//
// The entries are rows of their own (`progression`), each tied to the row of the change log that caused
// it. They keep the name as it was; who may read a name is decided on every read.

import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { gainedDetail } from './class-abilities';
import { picksOf } from './classes';
import { dayOf, isDay } from './dates';
import type { DB } from './db';
import { entities, progression, users, type ProgressionKind } from './db/schema';
import { effectiveSchema } from './schemas';
import { LINK_KIND } from './schemas/library';
import { SESSION } from './sessions';
import type { TalentData } from './talents';
import { canEditEntity, canSeeEntity, filterSchema, type Viewer } from './visibility';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type EntityRow = typeof entities.$inferSelect;
type Row = typeof progression.$inferSelect;

/** The group of the character schema that is the page: who receives it receives the recorded entries. */
export const PROGRESSION_GROUP = 'progression_history';
const CHARACTER = 'character';
const RECORDED_FIELDS = ['classes', 'talents_taken'];
const TALENT_KINDS: ProgressionKind[] = ['talent_taken', 'talent_returned'];

/** The total level of a character: the sum of its class levels, or the Level typed in while it has no class. */
function totalLevel(values: Record<string, unknown>, classes: unknown = values.classes): number {
  const picks = picksOf(classes);
  if (picks.length) return picks.reduce((n, p) => n + p.level, 0);
  return typeof values.level === 'number' && Number.isInteger(values.level) && values.level > 0 ? values.level : 0;
}

/** The name of an entity as it is stored now, deleted or not. */
const nameOf = (tx: DB | Tx, id: string) => tx.select({ name: entities.name }).from(entities).where(eq(entities.id, id)).get()?.name ?? '';

/** The level in each class of a class list. A class listed twice counts once, with its levels added up. */
function classLevels(value: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of picksOf(value)) out.set(p.classId, (out.get(p.classId) ?? 0) + p.level);
  return out;
}

function talentNames(talents: unknown): Map<string, string> {
  const out = new Map<string, string>();
  for (const patron of (talents as TalentData | undefined)?.patrons ?? [])
    for (const tree of patron.trees ?? []) for (const t of tree.talents ?? []) out.set(t.id, t.name);
  return out;
}

type NewEntry = Pick<Row, 'kind' | 'subjectId' | 'subjectName'> & { detail?: Row['detail'] };

function write(tx: Tx, row: EntityRow, level: number, entries: NewEntry[], userId: string, changeId: number) {
  if (!entries.length) return;
  const at = Date.now();
  for (const e of entries) tx.insert(progression).values({ systemId: row.systemId, entityId: row.id, level, changeId, userId, at, detail: {}, ...e }).run();
}

/**
 * Called for every written field, with the row as it was before. Only the class list and the taken
 * talents of a character are progression; everything else returns at once.
 */
export function recordField(tx: Tx, row: EntityRow, fieldId: string, oldValue: unknown, newValue: unknown, userId: string, changeId: number) {
  if (row.typeKey !== CHARACTER || !RECORDED_FIELDS.includes(fieldId)) return;
  const entries: NewEntry[] = [];
  if (fieldId === 'classes') {
    const before = classLevels(oldValue);
    const after = classLevels(newValue);
    for (const [classId, classLevel] of after) {
      const from = before.get(classId);
      if (from === classLevel) continue;
      const kind = from === undefined ? 'class_taken' : classLevel > from ? 'level_up' : 'level_down';
      entries.push({ kind, subjectId: classId, subjectName: nameOf(tx, classId), detail: from === undefined ? { classLevel } : { classLevel, from } });
    }
    for (const [classId, from] of before)
      if (!after.has(classId)) entries.push({ kind: 'class_dropped', subjectId: classId, subjectName: nameOf(tx, classId), detail: { from } });
    write(tx, row, totalLevel(row.values, newValue), entries, userId, changeId);
    return;
  }
  const before = new Set(Object.keys((oldValue ?? {}) as object));
  const after = new Set(Object.keys((newValue ?? {}) as object));
  const names = talentNames(row.values.talents);
  // A talent that is no longer in the tree has only its id left to be called by.
  const entry = (kind: ProgressionKind, id: string): NewEntry => ({ kind, subjectId: id, subjectName: names.get(id) ?? id });
  for (const id of after) if (!before.has(id)) entries.push(entry('talent_taken', id));
  for (const id of before) if (!after.has(id)) entries.push(entry('talent_returned', id));
  write(tx, row, totalLevel(row.values), entries, userId, changeId);
}

/** Called when a link is added or removed: a feature or a spell of a character is progression. */
export function recordLink(
  tx: Tx,
  from: EntityRow,
  link: { kind: string; toId: string; data?: Record<string, unknown> },
  added: boolean,
  userId: string,
  changeId: number,
) {
  if (from.typeKey !== CHARACTER) return;
  // The other end is read deleted or not: a feature that was deleted can still be taken off the sheet.
  const to = tx.select({ typeKey: entities.typeKey, name: entities.name }).from(entities).where(eq(entities.id, link.toId)).get();
  if (!to || (to.typeKey !== 'feature' && to.typeKey !== 'spell') || LINK_KIND[to.typeKey] !== link.kind) return;
  const kind = `${to.typeKey}_${added ? 'added' : 'removed'}` as ProgressionKind;
  // The sheet is read again: the level may have changed since the caller loaded it.
  const values = tx.select({ values: entities.values }).from(entities).where(eq(entities.id, from.id)).get()?.values ?? from.values;
  // A class ability says which class gave it and at which level (C6).
  const detail = to.typeKey === 'feature' ? gainedDetail(tx, link.data) : {};
  write(tx, from, totalLevel(values), [{ kind, subjectId: link.toId, subjectName: to.name, detail }], userId, changeId);
}

/**
 * Called when an option, a feat or a spell is chosen inside an ability of a character, or such a choice
 * is removed (C7). The entry is a feature or a spell "added" or "removed" that is marked as a choice and
 * names the ability it was chosen for; a reader gets that name only when they may see the ability.
 */
export function recordChoice(tx: Tx, from: EntityRow, toId: string, abilityId: string | null, added: boolean, userId: string, changeId: number) {
  if (from.typeKey !== CHARACTER) return;
  const to = tx.select({ typeKey: entities.typeKey, name: entities.name }).from(entities).where(eq(entities.id, toId)).get();
  if (!to || (to.typeKey !== 'feature' && to.typeKey !== 'spell')) return;
  const kind = `${to.typeKey}_${added ? 'added' : 'removed'}` as ProgressionKind;
  const values = tx.select({ values: entities.values }).from(entities).where(eq(entities.id, from.id)).get()?.values ?? from.values;
  const ofName = abilityId ? nameOf(tx, abilityId) : '';
  const detail = { choice: true, ...(abilityId && ofName ? { ofId: abilityId, ofName } : {}) };
  write(tx, from, totalLevel(values), [{ kind, subjectId: toId, subjectName: to.name, detail }], userId, changeId);
}

/**
 * Called after History took back the adding of a feature (`changeId` is the change that added it): its
 * entry is marked as undone, and no "lost the feature" entry is written next to it.
 */
export function recordLinkUndo(tx: Tx, entityId: string, changeId: number) {
  tx.update(progression)
    .set({ undoneAt: Date.now() })
    .where(and(eq(progression.entityId, entityId), eq(progression.changeId, changeId), isNull(progression.undoneAt)))
    .run();
}

/**
 * Called after History put a field back (`change` is the change that was undone, `valueBefore` what the
 * field held before the undo, `revertId` the change the undo itself wrote). When the field still held
 * what the change had written, the undo takes exactly that change back: its entries are marked as undone,
 * and the entries the undo wrote on its own (the level going down again) are taken away, so the page does
 * not tell the same thing twice. Otherwise the undo is a change like any other and its entries stay.
 */
export function recordUndo(tx: Tx, change: { id: number; entityId: string; key: string | null; newValue: unknown }, valueBefore: unknown, revertId: number) {
  if (!change.key || !RECORDED_FIELDS.includes(change.key)) return;
  if (JSON.stringify(valueBefore ?? null) !== JSON.stringify(change.newValue ?? null)) return;
  const own = and(eq(progression.entityId, change.entityId), eq(progression.changeId, change.id), isNull(progression.undoneAt));
  if (!tx.select({ id: progression.id }).from(progression).where(own).all().length) return;
  tx.update(progression).set({ undoneAt: Date.now() }).where(own).run();
  tx.delete(progression).where(and(eq(progression.entityId, change.entityId), eq(progression.changeId, revertId))).run();
}

// ---- The session of an entry (task U13, PLAN.md 15.5) ----

/** A session log as a reader of the page gets it: the title and the id only when the reader may open the log. */
type SeenLog = { id: string | null; title: string | null; number: number | null; date: string | null };
type Log = { number: number | null; date: string | null; seen: SeenLog };

/**
 * The session logs (not deleted) filed under any campaign of the character, newest date first (the higher
 * number first on one day). The number and the date of a log the viewer may not see are used as well,
 * and are all they get of it.
 */
function sessionLogs(db: DB, row: EntityRow, viewer: Viewer): Log[] {
  if (!row.campaignIds.length) return [];
  const mine = new Set(row.campaignIds);
  const out: Log[] = [];
  for (const log of db.select().from(entities).where(and(eq(entities.systemId, row.systemId), eq(entities.typeKey, SESSION), isNull(entities.deletedAt))).all()) {
    if (!log.campaignIds.some((c) => mine.has(c))) continue;
    const n = log.values.number;
    const number = typeof n === 'number' && Number.isInteger(n) ? n : null;
    const date = isDay(log.values.date) ? log.values.date : null;
    const open = canSeeEntity(viewer, log);
    out.push({ number, date, seen: { id: open ? log.id : null, title: open ? log.name : null, number, date } });
  }
  return out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.number ?? -1) - (a.number ?? -1));
}

/** The log whose date is the latest on or before the day of the entry; null for an entry older than every log. */
function autoSession(logs: Log[], at: number): SeenLog | null {
  const day = dayOf(at);
  return logs.find((l) => l.date !== null && l.date <= day)?.seen ?? null;
}

/** A session set by hand is a number: the log with that number (the latest of them), or the number alone. */
function handSession(logs: Log[], number: number): SeenLog {
  return logs.find((l) => l.number === number)?.seen ?? { id: null, title: null, number, date: null };
}

/** Whether the viewer receives the Progression History page of this character. */
function seesPage(row: EntityRow, viewer: Viewer) {
  if (row.typeKey !== CHARACTER) return null;
  const schema = effectiveSchema(row.typeKey, row.modules, row.customSchema);
  if (!schema) return null;
  const filtered = filterSchema(schema, row, viewer);
  return filtered.schema.groups.some((g) => g.id === PROGRESSION_GROUP) ? filtered : null;
}

/**
 * The recorded entries of a character as one viewer may read them, newest first, or null when the
 * viewer does not receive the page. The name and the id of a class, feature or spell leave only when
 * the viewer may see it (a deleted one by the audience it had; one that is gone for good, the DM only);
 * the name of a talent when the viewer sees the talent tree. An entry hidden as a mistake goes to the DM only.
 */
export function readProgression(db: DB, row: EntityRow, viewer: Viewer) {
  const page = seesPage(row, viewer);
  if (!page) return null;
  const rows = db.select().from(progression).where(eq(progression.entityId, row.id)).orderBy(desc(progression.id)).all();
  // The class a feature came from is looked up like a subject: its name leaves only when the viewer may see it.
  const subjectIds = [...new Set(rows.filter((r) => !TALENT_KINDS.includes(r.kind)).flatMap((r) => [r.subjectId, r.detail.classId, r.detail.ofId]).filter((id): id is string => !!id))];
  const subjects = new Map<string, EntityRow>();
  for (let i = 0; i < subjectIds.length; i += 500)
    for (const e of db.select().from(entities).where(inArray(entities.id, subjectIds.slice(i, i + 500))).all())
      if (e.systemId === row.systemId) subjects.set(e.id, e);
  const people = new Map(db.select({ id: users.id, name: users.displayName }).from(users).all().map((u) => [u.id, u.name]));
  const seesTalents = page.visibleFields.some((f) => f.id === 'talents');
  const canEdit = canEditEntity(viewer, row);
  const start = rows.find((r) => r.kind === 'start');
  const logs = sessionLogs(db, row, viewer);

  /** The detail of an entry without the class of a feature, unless the viewer may know that class. */
  const known = (id: string) => {
    const e = subjects.get(id);
    return e ? canSeeEntity(viewer, e) : viewer.role === 'dm';
  };
  const gainedFor = ({ classId, className, ofId, ofName, ...rest }: Row['detail']): Omit<Row['detail'], 'classId' | 'ofId'> => ({
    ...rest,
    ...(classId && known(classId) ? { className } : {}),
    // The ability a choice was made for (C7), by the same rule.
    ...(ofId && known(ofId) ? { ofName } : {}),
  });

  const entries = rows
    .filter((r) => r.kind !== 'start' && (viewer.role === 'dm' || r.hiddenAt === null))
    .map((r) => {
      let named: boolean;
      let openId: string | null = null;
      if (TALENT_KINDS.includes(r.kind)) named = seesTalents;
      else {
        const subject = r.subjectId ? subjects.get(r.subjectId) : undefined;
        named = subject ? canSeeEntity(viewer, subject) : viewer.role === 'dm';
        if (named && subject && subject.deletedAt === null) openId = subject.id;
      }
      return {
        id: r.id,
        kind: r.kind as Exclude<ProgressionKind, 'start'>,
        level: r.level,
        at: r.at,
        by: people.get(r.userId) ?? null,
        // Null: the viewer may not know what it was. The page then says "a feature", "a spell", "a class".
        name: named ? r.subjectName : null,
        // The page of the feature, spell or class, while it exists and the viewer may open it.
        subjectId: openId,
        detail: gainedFor(r.detail),
        // Entries written by one change belong together.
        group: r.changeId,
        // The session it belongs to: set by hand, or worked out from the dates of the logs (task U13).
        session: r.session !== null ? handSession(logs, r.session) : autoSession(logs, r.at),
        sessionByHand: r.session !== null,
        // What "Back to auto" would give.
        autoSession: autoSession(logs, r.at),
        note: r.note,
        hidden: r.hiddenAt !== null,
        undone: r.undoneAt !== null,
      };
    });
  // The sessions a hand choice offers: the numbered logs the viewer may open.
  const choices = logs.filter((l) => l.number !== null && l.seen.id !== null).map((l) => l.seen);
  return { since: start?.at ?? row.createdAt, canEdit, entries, sessions: choices };
}

/** An entry the caller may change: the owner of the character or the DM, and only what they receive. */
export function editableEntry(db: DB, entryId: number, load: (entityId: string) => { row: EntityRow; viewer: Viewer }) {
  const entry = db.select().from(progression).where(eq(progression.id, entryId)).get();
  if (!entry || entry.kind === 'start') return null;
  // `load` fails with NOT_FOUND for a character the caller may not see.
  const { row, viewer } = load(entry.entityId);
  if (!seesPage(row, viewer) || (entry.hiddenAt !== null && viewer.role !== 'dm')) return null;
  return { entry, row, viewer, canEdit: canEditEntity(viewer, row) };
}

// ---- Export and import ----

export const progressionExport = z.array(
  z.object({
    entityId: z.string(),
    kind: z.string(),
    level: z.number().int(),
    subjectId: z.string().nullable(),
    subjectName: z.string(),
    detail: z
      .object({
        classLevel: z.number().optional(),
        from: z.number().optional(),
        classId: z.string().optional(),
        className: z.string().optional(),
        gained: z.number().optional(),
        choice: z.boolean().optional(),
        ofId: z.string().optional(),
        ofName: z.string().optional(),
      })
      .default({}),
    // The place of its change in the `changes` list of the file: the ids of changes do not travel.
    change: z.number().int().nullable(),
    // A session set by hand. Files from before U13 may mark a number the app filled in (U11): it is dropped.
    session: z.number().int().nullable(),
    sessionFromLog: z.boolean().optional(),
    note: z.string().nullable(),
    hiddenAt: z.number().nullable(),
    undoneAt: z.number().nullable(),
    userId: z.string(),
    at: z.number(),
  }),
);

/** The entries of a System for its export file. `changeIds` are the ids of the exported changes, in the order of the file. */
export function exportProgression(db: DB, systemId: string, changeIds: number[]): z.infer<typeof progressionExport> {
  const place = new Map(changeIds.map((id, i) => [id, i]));
  return db
    .select()
    .from(progression)
    .where(eq(progression.systemId, systemId))
    .orderBy(progression.id)
    .all()
    .map(({ id: _id, systemId: _s, changeId, ...rest }) => ({ ...rest, change: changeId === null ? null : (place.get(changeId) ?? null) }));
}

/**
 * Writes the entries of an import file. `changeIds` are the new ids of the file's changes, in the order
 * of the file. A file from before the recording has no list: its characters get the line that says
 * since when their progression is recorded, which is now.
 */
export function importProgression(
  tx: Tx,
  systemId: string,
  rows: z.infer<typeof progressionExport> | undefined,
  changeIds: number[],
  entityRows: { id: string; typeKey: string }[],
) {
  const characters = new Set(entityRows.filter((e) => e.typeKey === CHARACTER).map((e) => e.id));
  if (!rows) {
    for (const entityId of characters) tx.insert(progression).values({ systemId, entityId, kind: 'start', level: 0, userId: '', at: Date.now() }).run();
    return;
  }
  for (const { change, sessionFromLog, ...r } of rows) {
    // A file can be edited by hand: an entry of something that is not a character of the file is left out.
    if (!characters.has(r.entityId)) continue;
    tx.insert(progression)
      .values({ ...r, session: sessionFromLog ? null : r.session, kind: r.kind as ProgressionKind, systemId, changeId: change === null ? null : (changeIds[change] ?? null) })
      .run();
  }
}

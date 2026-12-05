// Memorization (task U12, PLAN 15.4): how many spells a character can put on today's list, which
// class a spell counts against, and what Cast, Regain and "New day" write.
//
// The limit comes from the class document: its "Spells prepared" field holds a formula in the
// sheet's formula language, or says that the class does not prepare. The DM can give one
// character an own number, which wins over the formulas.
//
// The slots stay the pools they were (`slots_1`…: free of maximum), so the DM table and the class
// tables keep filling them. What a used slot holds stands beside the pool, on the `knows` link of
// the spell: `cast` lists the circle of every slot the spell fills today.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { CLASS_MODULE, picksOf } from './classes';
import type { DB } from './db';
import { entities, links } from './db/schema';
import { checkFormula, evaluate } from './formula';
import { computeAll, ruleTables, schemaOf, writeField, writeLinkData } from './routers/entity';
import { allFields, findField } from './schemas/types';
import { checkKnowsData, KNOWS, SLOT_FIELD } from './spells-known';
import { canSeeEntity, type Viewer } from './visibility';

type EntityRow = typeof entities.$inferSelect;
type LinkRow = typeof links.$inferSelect;
type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Data = Record<string, unknown>;

/** The field of a class document that holds its rule. */
export const PREPARED = 'spells_prepared';
/** The two values of that field that are not a formula. */
export const DOES_NOT_PREPARE = 'does not prepare';
export const NO_LIMIT = 'no limit';
/** The own number of one character, set by the DM. */
export const OWN_NUMBER = 'memorize_own';
/** In a "Spells prepared" formula: the character's level in that class. */
export const CLASS_LEVEL = 'class_level';

export type PreparedRule = { mode: 'formula'; formula: string } | { mode: 'none' } | { mode: 'unlimited' };

/** Classic 5E, for a class whose field is empty and whose name says which class it is. */
const START: { names: RegExp; rule: PreparedRule }[] = [
  { names: /\bwizard\b/i, rule: { mode: 'formula', formula: `mod(int) + ${CLASS_LEVEL}` } },
  { names: /\b(cleric|druid)\b/i, rule: { mode: 'formula', formula: `mod(wis) + ${CLASS_LEVEL}` } },
  { names: /\bpaladin\b/i, rule: { mode: 'formula', formula: `mod(cha) + floor(${CLASS_LEVEL} / 2)` } },
  { names: /\b(sorcerer|bard|warlock|ranger)\b/i, rule: { mode: 'none' } },
];

/**
 * The rule of a class: what its field says, or, while the field is empty, the start value by the
 * name of the class (`start`). A class with an empty field and another name has no limit.
 */
export function preparedRule(name: string, stored: unknown): PreparedRule & { start: boolean } {
  const text = typeof stored === 'string' ? stored.trim() : '';
  if (text.toLowerCase() === DOES_NOT_PREPARE) return { mode: 'none', start: false };
  if (text.toLowerCase() === NO_LIMIT) return { mode: 'unlimited', start: false };
  if (text) return { mode: 'formula', formula: text, start: false };
  const found = START.find((s) => s.names.test(name));
  return found ? { ...found.rule, start: true } : { mode: 'unlimited', start: true };
}

/** Refuses a "Spells prepared" value that is neither one of the two words nor a readable formula. */
export function checkPrepared(value: unknown): void {
  if (value === null || value === undefined) return;
  const rule = typeof value === 'string' ? preparedRule('', value) : null;
  if (!rule) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Spells prepared must be a formula or “does not prepare”' });
  if (rule.mode !== 'formula') return;
  try {
    checkFormula(rule.formula);
  } catch (err) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: `Spells prepared: ${(err as Error).message}` });
  }
}

/** One limit of a character: a class, the own number, or (key '') a character without classes. */
export type Bucket = {
  key: string;
  doc: EntityRow | null;
  name: string;
  /** 'none': the class does not prepare, so its spells are on the list every day. */
  mode: 'formula' | 'none' | 'unlimited' | 'own';
  formula: string | null;
  /** The rule is the start value by the name of the class, not one the DM stored. */
  start: boolean;
  /** The formula gave no number. */
  broken: boolean;
  level: number | null;
  limit: number | null;
};

const OWN = 'own';

/** Whether a source text names the class: its English or Russian name as whole words, whatever the case. */
function namesClass(source: string, doc: EntityRow): boolean {
  const hay = source.toLowerCase();
  const letter = /[\p{L}\p{N}]/u;
  for (const raw of [doc.name, doc.nameRu ?? '']) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    for (let at = hay.indexOf(name); at >= 0; at = hay.indexOf(name, at + 1)) {
      const before = hay[at - 1];
      const after = hay[at + name.length];
      if (!(before && letter.test(before)) && !(after && letter.test(after))) return true;
    }
  }
  return false;
}

/** The limits of a character as they stand now, and which of them a spell with a given source counts against. */
function limitsOf(db: DB, row: EntityRow) {
  const schema = schemaOf(row);
  const tables = ruleTables(db, row.systemId);
  const get = computeAll(schema, row.values, tables);
  const classes: Bucket[] = [];
  for (const pick of picksOf(row.values.classes)) {
    if (classes.some((c) => c.key === pick.classId)) continue;
    const doc = db.select().from(entities).where(and(eq(entities.id, pick.classId), isNull(entities.deletedAt))).get();
    if (!doc || doc.systemId !== row.systemId || doc.typeKey !== 'rule' || !doc.modules.includes(CLASS_MODULE)) continue;
    const rule = preparedRule(doc.name, doc.values[PREPARED]);
    let limit: number | null = null;
    if (rule.mode === 'formula') {
      const result = evaluate(rule.formula, (id) => (id === CLASS_LEVEL ? pick.level : get(id)), tables);
      // Never less than 1, whatever the formula gives.
      if (typeof result === 'number') limit = Math.max(1, Math.floor(result));
    }
    classes.push({
      key: pick.classId,
      doc,
      name: doc.name,
      mode: rule.mode,
      formula: rule.mode === 'formula' ? rule.formula : null,
      start: rule.start,
      broken: rule.mode === 'formula' && limit === null,
      level: pick.level,
      limit,
    });
  }
  const typed = row.values[OWN_NUMBER];
  const own: Bucket | null =
    findField(schema, OWN_NUMBER) && typeof typed === 'number'
      ? { key: OWN, doc: null, name: '', mode: 'own', formula: null, start: false, broken: false, level: null, limit: Math.max(0, Math.floor(typed)) }
      : null;
  const noClass: Bucket = { key: '', doc: null, name: '', mode: 'unlimited', formula: null, start: true, broken: false, level: null, limit: null };
  /**
   * A spell counts against the class its source names; one whose source names no class of the
   * character counts against the first class that prepares. A spell of a class that does not
   * prepare is on the list every day. The own number is one limit for all the others.
   */
  const bucketFor = (source: unknown): Bucket => {
    const text = typeof source === 'string' ? source : '';
    const named = classes.find((c) => namesClass(text, c.doc!)) ?? classes.find((c) => c.mode !== 'none') ?? classes[0];
    if (named?.mode === 'none') return named;
    return own ?? named ?? noClass;
  };
  const prepares = !classes.length || classes.some((c) => c.mode !== 'none');
  const buckets = own ? [...(prepares ? [own] : []), ...classes.filter((c) => c.mode === 'none')] : classes.length ? classes : [noClass];
  return { buckets, bucketFor };
}

const circleOf = (spell: EntityRow): number | null => (typeof spell.values.circle === 'number' ? spell.values.circle : null);
const castOf = (data: Data): number[] => (Array.isArray(data.cast) ? data.cast.filter((c): c is number => typeof c === 'number') : []);

/** The spells a character knows: each `knows` link with its spell. A deleted spell is not among them. */
function knownSpells(db: DB | Tx, row: EntityRow): { link: LinkRow; spell: EntityRow }[] {
  const out: { link: LinkRow; spell: EntityRow }[] = [];
  for (const link of db.select().from(links).where(and(eq(links.fromId, row.id), eq(links.kind, KNOWS))).all()) {
    const spell = db.select().from(entities).where(and(eq(entities.id, link.toId), isNull(entities.deletedAt))).get();
    if (spell) out.push({ link, spell });
  }
  return out;
}

/** Whether the spell takes a place on today's list: ticked, above a cantrip, of a class that prepares. */
const takesPlace = (data: Data, spell: EntityRow, bucket: Bucket) => data.memorized === true && circleOf(spell) !== 0 && bucket.mode !== 'none';

const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

/**
 * Called before the data of a `knows` link is written (a new link has no id and empty `before`).
 * A "Today" tick that would go over the limit of its class is refused, with the limit in the message.
 */
export function checkToday(db: DB, from: EntityRow, linkId: string | null, before: Data, after: Data, spell: EntityRow): void {
  if (from.typeKey !== 'character' || spell.typeKey !== 'spell' || after.memorized !== true) return;
  const { bucketFor } = limitsOf(db, from);
  const bucket = bucketFor(after.source);
  if (!takesPlace(after, spell, bucket) || bucket.limit === null) return;
  // A spell that already has its place in this limit keeps it, also above a limit that was lowered since.
  if (takesPlace(before, spell, bucketFor(before.source)) && bucketFor(before.source).key === bucket.key) return;
  const taken = knownSpells(db, from).filter((k) => k.link.id !== linkId && takesPlace(k.link.data, k.spell, bucketFor(k.link.data.source)) && bucketFor(k.link.data.source).key === bucket.key).length;
  if (taken < bucket.limit) return;
  const whose = bucket.mode === 'own' || !bucket.name ? '' : ` as ${bucket.name}`;
  throw bad(`The limit is reached: this character can memorize ${bucket.limit} ${bucket.limit === 1 ? 'spell' : 'spells'}${whose} for a day. Untick another spell first.`);
}

/**
 * What the two spell pages need beside the spells and the sheet: the limits with their counts, and
 * for each spell the caller may see, which limit it counts against and whether it needs no tick.
 */
export function memorizationView(db: DB, row: EntityRow, viewer: Viewer) {
  const { buckets, bucketFor } = limitsOf(db, row);
  const known = knownSpells(db, row);
  const count = (key: string) => known.filter((k) => bucketFor(k.link.data.source).key === key && takesPlace(k.link.data, k.spell, bucketFor(k.link.data.source))).length;
  return {
    limits: buckets.map((b) => {
      const open = !b.doc || canSeeEntity(viewer, b.doc);
      return {
        key: b.key,
        classId: b.doc && open ? b.doc.id : null,
        // A class document hidden from the caller gives neither its name nor its formula.
        name: open ? b.name : '',
        nameRu: b.doc && open ? b.doc.nameRu : null,
        mode: b.mode,
        formula: open ? b.formula : null,
        start: b.start,
        broken: b.broken,
        level: b.level,
        limit: b.limit,
        count: b.mode === 'none' ? 0 : count(b.key),
      };
    }),
    spells: known
      .filter((k) => canSeeEntity(viewer, k.spell))
      .map((k) => {
        const bucket = bucketFor(k.link.data.source);
        return { linkId: k.link.id, limit: bucket.key, always: bucket.mode === 'none' };
      }),
  };
}

type Pool = { fieldId: string; circle: number; cur: number; max: number };

/** The spell slot pools of the sheet, by circle. */
function slotPools(row: EntityRow): Pool[] {
  return allFields(schemaOf(row))
    .filter((f) => f.type === 'pool' && SLOT_FIELD.test(f.id))
    .map((f) => {
      const pool = row.values[f.id] as { cur?: unknown; max?: unknown } | undefined;
      const max = typeof pool?.max === 'number' ? pool.max : 0;
      return { fieldId: f.id, circle: Number(f.id.slice(-1)), cur: typeof pool?.cur === 'number' ? Math.min(pool.cur, max) : 0, max };
    });
}

function poolOf(row: EntityRow, circle: number, editable: Set<string>): Pool {
  const pool = slotPools(row).find((p) => p.circle === circle);
  if (!pool || pool.max <= 0) throw bad(`This character has no slots of circle ${circle}`);
  if (!editable.has(pool.fieldId)) throw new TRPCError({ code: 'FORBIDDEN' });
  return pool;
}

/** A `knows` link of this character whose spell the caller may see; anything else answers like a link that does not exist. */
function ownSpell(db: DB, row: EntityRow, viewer: Viewer, linkId: string): { link: LinkRow; spell: EntityRow } {
  const link = db.select().from(links).where(eq(links.id, linkId)).get();
  const spell = link && link.fromId === row.id && link.kind === KNOWS ? db.select().from(entities).where(and(eq(entities.id, link.toId), isNull(entities.deletedAt))).get() : undefined;
  if (!link || !spell || !canSeeEntity(viewer, spell)) throw new TRPCError({ code: 'NOT_FOUND' });
  return { link, spell };
}

/**
 * Cast: a spell of today's list takes one free slot of its own circle or a higher one, and the
 * slot shows its name. Two logged changes: the pool and the spell. `editable` is the set of
 * fields the caller may change on this sheet.
 */
export function castSpell(db: DB, row: EntityRow, viewer: Viewer, editable: Set<string>, input: { linkId: string; circle: number }, userId: string): void {
  const { link, spell } = ownSpell(db, row, viewer, input.linkId);
  const own = circleOf(spell);
  if (own === 0) throw bad('A cantrip uses no slot');
  if (link.data.memorized !== true && limitsOf(db, row).bucketFor(link.data.source).mode !== 'none') throw bad(`“${spell.name}” is not on today’s list`);
  if (own !== null && input.circle < own) throw bad(`A spell of circle ${own} cannot go into a slot of circle ${input.circle}`);
  const pool = poolOf(row, input.circle, editable);
  if (pool.cur <= 0) throw bad(`No free slot of circle ${input.circle}`);
  db.transaction((tx) => {
    writeField(tx, row.id, pool.fieldId, { cur: pool.cur - 1, max: pool.max }, userId);
    writeLinkData(tx, row, link, checkKnowsData({ ...link.data, cast: [...castOf(link.data), input.circle] }), userId);
  });
}

/** `data` without one slot of the circle. */
function withoutSlot(data: Data, circle: number): Data {
  const cast = castOf(data);
  cast.splice(cast.indexOf(circle), 1);
  return checkKnowsData({ ...data, cast });
}

/**
 * Regain: one used slot of a circle is free again. With `linkId` it is a slot that holds that
 * spell; without, a used slot that holds no spell the caller may see (one used before the slots
 * kept names, or changed by hand).
 */
export function regainSlot(db: DB, row: EntityRow, viewer: Viewer, editable: Set<string>, input: { circle: number; linkId?: string }, userId: string): void {
  const pool = poolOf(row, input.circle, editable);
  const used = pool.max - pool.cur;
  const holders = knownSpells(db, row).filter((k) => castOf(k.link.data).includes(input.circle));
  const named = holders.reduce((n, k) => n + castOf(k.link.data).filter((c) => c === input.circle).length, 0);
  if (input.linkId) {
    const { link } = ownSpell(db, row, viewer, input.linkId);
    if (!castOf(link.data).includes(input.circle)) throw bad(`That spell is in no slot of circle ${input.circle}`);
    db.transaction((tx) => {
      // More names than used slots: the pool was changed by hand, so only the name goes.
      if (named <= used && pool.cur < pool.max) writeField(tx, row.id, pool.fieldId, { cur: pool.cur + 1, max: pool.max }, userId);
      writeLinkData(tx, row, link, withoutSlot(link.data, input.circle), userId);
    });
    return;
  }
  const hidden = holders.filter((k) => !canSeeEntity(viewer, k.spell));
  const hiddenNamed = hidden.reduce((n, k) => n + castOf(k.link.data).filter((c) => c === input.circle).length, 0);
  if (used - (named - hiddenNamed) <= 0) throw bad(`No used slot of circle ${input.circle} without a spell`);
  db.transaction((tx) => {
    writeField(tx, row.id, pool.fieldId, { cur: pool.cur + 1, max: pool.max }, userId);
    // The freed slot was one that holds a spell hidden from the caller: that spell leaves it.
    if (named > used - 1 && hidden[0]) writeLinkData(tx, row, hidden[0].link, withoutSlot(hidden[0].link.data, input.circle), userId);
  });
}

/**
 * A new day: every spell slot pool the caller may change is set to its maximum and no slot holds a
 * spell any more. Today's list stays. Each change is logged on its own. Made to be called by
 * other day buttons as well (a long rest). Returns how many pools were refilled.
 */
export function startNewDay(tx: Tx, row: EntityRow, editable: Set<string>, userId: string): number {
  let refilled = 0;
  for (const pool of slotPools(row)) {
    if (!editable.has(pool.fieldId) || pool.cur === pool.max) continue;
    if (writeField(tx, row.id, pool.fieldId, { cur: pool.max, max: pool.max }, userId)) refilled++;
  }
  for (const link of tx.select().from(links).where(and(eq(links.fromId, row.id), eq(links.kind, KNOWS))).all()) {
    if (!castOf(link.data).length) continue;
    const { cast: _cast, ...rest } = link.data;
    writeLinkData(tx, row, link, rest, userId);
  }
  return refilled;
}

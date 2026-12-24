// Class abilities taken by hand (task C6, PLAN 13). A character has a class ability only as a
// Character –has→ Feature link; the data of the link names the class it came from and the level it was
// gained at. The same feature can be linked several times, once per level it is given at. What the
// classes of a character still offer is worked out here, for the Add panel of the DM.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { CLASS_MODULE, picksOf } from './classes';
import type { DB } from './db';
import { entities, links } from './db/schema';
import { CLASS_FEATURE, LINK_KIND, OPTION_OF } from './schemas/library';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type EntityRow = typeof entities.$inferSelect;
type Data = Record<string, unknown>;

export const HAS = LINK_KIND.feature!;
const MAX_LEVEL = 40;

const sameText = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
const isLevel = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_LEVEL;

/** A feature on a character: only the DM adds and removes it (PLAN 13.3). */
export const isFeatureOfCharacter = (fromType: string, toType: string | undefined) => fromType === 'character' && toType === 'feature';

/** The keys of a `has` link that say where an ability came from. Only the DM writes them. */
export const GAINED_KEYS = ['classId', 'level'] as const;

const gained = z.object({ classId: z.string().min(1).max(40).optional(), level: z.number().int().min(1).max(MAX_LEVEL).optional() });

/** Checks the class and the level gained in the data of a feature link. Everything else in it stays free-form. */
export function checkHasData(data: Data): void {
  if (!gained.safeParse(data).success) throw new TRPCError({ code: 'BAD_REQUEST', message: 'A feature of a character names its class by id and the level gained as a number from 1 to 40' });
}

/**
 * The levels a feature is given at, lowest first: its Level gained and its Levels gained together.
 * A feature with neither is given at level 1.
 */
export function levelsOf(values: Data): number[] {
  const found = new Set<number>();
  if (isLevel(values.tier)) found.add(values.tier);
  if (Array.isArray(values.levels))
    for (const line of values.levels) {
      // A line of the list may hold several numbers: "4, 8".
      for (const word of String(line).split(/[^0-9]+/)) {
        const n = Number.parseInt(word, 10);
        if (isLevel(n)) found.add(n);
      }
    }
  return found.size ? [...found].sort((a, b) => a - b) : [1];
}

export type OfferedAbility = { featureId: string; name: string; nameRu: string | null; level: number };
export type OfferedBlock = {
  classId: string;
  name: string;
  nameRu: string | null;
  /** The chosen subclass, in a block of Subclass Abilities. */
  subclass: string | null;
  /** The level of the character in this class: nothing above it is offered. */
  level: number;
  abilities: OfferedAbility[];
};

/**
 * What the classes of a character offer and it does not have yet: one block per class, and one per
 * chosen subclass. An ability given at several levels is offered once per level, up to the level of
 * the character in that class. A link without a level (added with "+ Add feature", or by an import)
 * counts as the lowest level of its feature that is not taken otherwise.
 *
 * Everything is read as it is stored, with nothing filtered: the result is for the DM only.
 */
export function offeredAbilities(db: DB | Tx, row: EntityRow): { class: OfferedBlock[]; subclass: OfferedBlock[] } {
  const out = { class: [] as OfferedBlock[], subclass: [] as OfferedBlock[] };
  if (row.typeKey !== 'character') return out;
  const picks = picksOf(row.values.classes);
  if (!picks.length) return out;
  const features = db
    .select()
    .from(entities)
    .where(and(eq(entities.systemId, row.systemId), eq(entities.typeKey, 'feature'), isNull(entities.deletedAt)))
    .all()
    .filter((f) => sameText(f.values.ftype, CLASS_FEATURE));
  // An option of an ability is chosen inside it, and is no line of its own (C7).
  const options = new Set(db.select({ fromId: links.fromId }).from(links).where(and(eq(links.systemId, row.systemId), eq(links.kind, OPTION_OF))).all().map((l) => l.fromId));
  const taken = new Map<string, { levels: Set<number>; plain: number }>();
  for (const l of db.select().from(links).where(and(eq(links.fromId, row.id), eq(links.kind, HAS))).all()) {
    const t = taken.get(l.toId) ?? { levels: new Set<number>(), plain: 0 };
    if (isLevel(l.data.level)) t.levels.add(l.data.level);
    else t.plain += 1;
    taken.set(l.toId, t);
  }
  const seen = new Set<string>();
  for (const pick of picks) {
    if (seen.has(pick.classId)) continue;
    seen.add(pick.classId);
    const doc = db.select().from(entities).where(and(eq(entities.id, pick.classId), isNull(entities.deletedAt))).get();
    if (!doc || doc.systemId !== row.systemId || doc.typeKey !== 'rule' || !doc.modules.includes(CLASS_MODULE)) continue;
    const block = (subclass: string | null): OfferedBlock => ({
      classId: doc.id,
      name: doc.name,
      nameRu: doc.nameRu,
      subclass,
      level: pick.level,
      abilities: features
        .filter((f) => !options.has(f.id) && sameText(f.values.class, doc.name) && (subclass === null ? !text(f.values.subclass) : sameText(f.values.subclass, subclass)))
        .flatMap((f) => {
          const has = taken.get(f.id);
          const open = levelsOf(f.values).filter((level) => level <= pick.level && !has?.levels.has(level));
          return open.slice(has?.plain ?? 0).map((level) => ({ featureId: f.id, name: f.name, nameRu: f.nameRu, level }));
        })
        .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)),
    });
    out.class.push(block(null));
    // No block while no subclass is chosen (Class-abilities-plan.md, section 9).
    if (pick.subclass) out.subclass.push(block(pick.subclass));
  }
  return out;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * For Progression History: the class and the level gained of a feature link, with the name of the
 * class as it is now. Empty for a link that names neither.
 */
export function gainedDetail(db: DB | Tx, data: Data | undefined): { classId?: string; className?: string; gained?: number } {
  const out: { classId?: string; className?: string; gained?: number } = {};
  if (typeof data?.classId === 'string') {
    const name = db.select({ name: entities.name }).from(entities).where(eq(entities.id, data.classId)).get()?.name;
    if (name) {
      out.classId = data.classId;
      out.className = name;
    }
  }
  if (isLevel(data?.level)) out.gained = data.level;
  return out;
}

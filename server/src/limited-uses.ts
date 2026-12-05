// Limited uses of a feature (task C8, PLAN 13.2, Class-abilities-plan.md 4.3). A feature has Uses (a
// number or a formula of the character sheet) and Recharge (short rest, long rest, or by hand only).
// The counter of one character is kept in the data of its `has` link: `used`, and `max`, the DM's own
// maximum for that character, which wins over the feature's Uses. A feature linked twice has two counters.
//
// A rest resets the counters it recharges as ONE logged change (target `rest`), undone as a whole.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { HAS } from './class-abilities';
import type { DB } from './db';
import { entities, links, type ChangeTarget } from './db/schema';
import { evaluate, type Lookup, type Tables } from './formula';
import type { Recharge } from './schemas/library';
import { canSeeEntity, type Viewer } from './visibility';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type EntityRow = typeof entities.$inferSelect;
type LinkRow = typeof links.$inferSelect;
type Data = Record<string, unknown>;
type Log = (tx: Tx, row: EntityRow, target: ChangeTarget, key: string | null, oldValue: unknown, newValue: unknown) => void;

/** The keys of a feature link that hold its counter. `used` is the owner's and the DM's, `max` the DM's. */
export const USED = 'used';
export const OWN_MAX = 'max';
export const MAX_USES = 999;

export type RestKind = 'short' | 'long';
/** Which Recharge a rest resets: a long rest resets the short-rest counters too. */
export const RESETS: Record<RestKind, Recharge[]> = { short: ['short'], long: ['short', 'long'] };

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_USES;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** The Recharge of a feature as stored; empty or unknown counts as "by hand only". */
export const rechargeOf = (values: Data): Recharge => (values.recharge === 'short' || values.recharge === 'long' ? values.recharge : 'none');

/** The counter of one link as the sheet shows it. Null when the feature has no Uses and the DM set no own maximum. */
export type Counter = {
  used: number;
  /** Null when the Uses formula cannot be worked out: the counter cannot be ticked until it is fixed. */
  max: number | null;
  /** The maximum is the DM's own for this character. */
  own: boolean;
  /** The Uses of the feature as written: "2" or "prof_bonus". */
  formula: string | null;
  recharge: Recharge;
};

/** The maximum the Uses of a feature give a character: a number, or a formula read with the character's values. */
export function usesMax(uses: unknown, lookup: Lookup, tables?: Tables): number | null {
  const formula = text(uses);
  if (!formula) return null;
  const v = evaluate(formula, lookup, tables);
  if (typeof v !== 'number') return null;
  return Math.min(MAX_USES, Math.max(0, Math.floor(v)));
}

/**
 * The counter of a feature link. `feature` is the feature's values as the viewer received them;
 * `lookup` reads the character's values as the viewer received them, computed fields included.
 */
export function counterOf(data: Data, feature: Data, lookup: Lookup, tables?: Tables): Counter | null {
  const own = isCount(data[OWN_MAX]) ? (data[OWN_MAX] as number) : null;
  const formula = text(feature.uses) || null;
  if (own === null && formula === null) return null;
  const max = own ?? usesMax(formula, lookup, tables);
  const stored = isCount(data[USED]) ? (data[USED] as number) : 0;
  return { used: max === null ? stored : Math.min(stored, max), max, own: own !== null, formula, recharge: rechargeOf(feature) };
}

/** Checks `used` and `max` in the data of a feature link, when they are there. */
export function checkCounterData(data: Data): void {
  for (const key of [USED, OWN_MAX])
    if (key in data && data[key] !== null && !isCount(data[key]))
      throw new TRPCError({ code: 'BAD_REQUEST', message: `The ${key === USED ? 'used count' : 'own maximum'} of a feature is a whole number from 0 to ${MAX_USES}` });
}

/** The `has` link of a character to a feature, or a refusal for any other link. */
export function featureLinkOf(link: LinkRow, from: EntityRow, to: EntityRow): void {
  if (link.kind !== HAS || from.typeKey !== 'character' || to.typeKey !== 'feature')
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only a feature of a character has a use counter' });
}

/** A rest: every counter of the character that the rest recharges and that has uses spent goes back to 0. */
export function takeRest(tx: Tx, row: EntityRow, viewer: Viewer, kind: RestKind, log: Log): number {
  const reset: { id: string; used: number }[] = [];
  for (const link of tx.select().from(links).where(and(eq(links.fromId, row.id), eq(links.kind, HAS))).all()) {
    if (!isCount(link.data[USED]) || link.data[USED] === 0) continue;
    const feature = tx.select().from(entities).where(and(eq(entities.id, link.toId), isNull(entities.deletedAt))).get();
    // A feature hidden from the caller keeps its counter: the caller never received it.
    if (!feature || feature.typeKey !== 'feature' || !canSeeEntity(viewer, feature)) continue;
    if (!RESETS[kind].includes(rechargeOf(feature.values))) continue;
    tx.update(links).set({ data: { ...link.data, [USED]: 0 } }).where(eq(links.id, link.id)).run();
    reset.push({ id: link.id, used: link.data[USED] as number });
  }
  if (reset.length) log(tx, row, 'rest', kind, { links: reset }, { links: reset.map((r) => ({ id: r.id, used: 0 })) });
  return reset.length;
}

/** Whether a logged change is a rest that can be undone (not the undoing of one). */
export const isRest = (change: { target: string; key: string | null }) => change.target === 'rest' && (change.key === 'short' || change.key === 'long');

/** Undoes a rest as a whole: each counter it reset that is still on the character gets its count back. Logged as one change. */
export function undoRest(tx: Tx, row: EntityRow, change: { oldValue: unknown }, log: Log): void {
  const before = (change.oldValue as { links?: unknown } | null)?.links;
  const back: { id: string; used: number }[] = [];
  const now: { id: string; used: number }[] = [];
  for (const entry of Array.isArray(before) ? before : []) {
    const { id, used } = (entry ?? {}) as { id?: unknown; used?: unknown };
    if (typeof id !== 'string' || !isCount(used)) continue;
    const link = tx.select().from(links).where(eq(links.id, id)).get();
    if (!link || link.fromId !== row.id || link.kind !== HAS) continue;
    tx.update(links).set({ data: { ...link.data, [USED]: used } }).where(eq(links.id, link.id)).run();
    now.push({ id, used: isCount(link.data[USED]) ? link.data[USED] : 0 });
    back.push({ id, used });
  }
  if (!back.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'None of the counters of this rest is on the character any more' });
  log(tx, row, 'rest', 'undo', { links: now }, { links: back });
}

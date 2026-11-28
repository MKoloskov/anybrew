// Story beats (task W4, PLAN.md section 4.5): their order inside a System and the entries they involve.
//
// The order is a number in the server-only field `order`. A new beat goes to the end; a moved beat
// takes a number between its new neighbours, so moving one beat writes that beat alone. Only when
// two neighbours are too close for a number between them are the beats numbered afresh.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from './db';
import { changes, entities, links } from './db/schema';

export const STORYBEAT = 'storybeat';
export const INVOLVES = 'involves';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Reader = Pick<DB, 'select'>;
type Row = typeof entities.$inferSelect;

const refuse = (message: string) => {
  throw new TRPCError({ code: 'BAD_REQUEST', message });
};

const orderOf = (row: { values: Record<string, unknown> }) => (typeof row.values.order === 'number' ? row.values.order : 0);

/** The beats of a System in their order; deleted ones are left out. Equal numbers fall back to the time made. */
export function beatsInOrder(db: Reader, systemId: string): Row[] {
  return db
    .select()
    .from(entities)
    .where(and(eq(entities.systemId, systemId), eq(entities.typeKey, STORYBEAT), isNull(entities.deletedAt)))
    .all()
    .sort((a, b) => orderOf(a) - orderOf(b) || a.createdAt - b.createdAt);
}

/** The values a new beat starts with: planned, after every beat there is (deleted ones too, so a restored beat keeps its place). */
export function newBeatValues(db: Reader, systemId: string): Record<string, unknown> {
  const all = db
    .select({ values: entities.values })
    .from(entities)
    .where(and(eq(entities.systemId, systemId), eq(entities.typeKey, STORYBEAT)))
    .all();
  const last = all.reduce((max, r) => Math.max(max, orderOf(r)), 0);
  return { status: 'planned', order: Math.floor(last) + 1 };
}

function writeOrder(tx: Tx, row: Row, order: number, userId: string) {
  const fresh = tx.select().from(entities).where(eq(entities.id, row.id)).get()!;
  const old = fresh.values.order ?? null;
  if (old === order) return;
  tx.update(entities).set({ values: { ...fresh.values, order }, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
  tx.insert(changes)
    .values({ systemId: row.systemId, entityId: row.id, target: 'field', key: 'order', oldValue: old, newValue: order, userId, at: Date.now() })
    .run();
}

/**
 * Puts a beat directly after another one, or first when `afterId` is null. Returns how many beats
 * were written: one, or all of them when the numbers had to be made afresh.
 */
export function moveBeat(db: DB, beat: Row, afterId: string | null, userId: string): number {
  if (afterId === beat.id) refuse('A beat cannot follow itself');
  const others = beatsInOrder(db, beat.systemId).filter((b) => b.id !== beat.id);
  const at = afterId === null ? 0 : others.findIndex((b) => b.id === afterId) + 1;
  if (at === 0 && afterId !== null) refuse('That beat is not in this System');
  const before = others[at - 1];
  const after = others[at];
  const low = before ? orderOf(before) : null;
  const high = after ? orderOf(after) : null;
  const order = low === null ? (high === null ? 1 : high - 1) : high === null ? low + 1 : (low + high) / 2;
  return db.transaction((tx) => {
    if ((low === null || order > low) && (high === null || order < high)) {
      writeOrder(tx, beat, order, userId);
      return 1;
    }
    // No room between the neighbours: number every beat afresh, the moved one in its new place.
    const list = [...others.slice(0, at), beat, ...others.slice(at)];
    list.forEach((b, i) => writeOrder(tx, b, i + 1, userId));
    return list.length;
  });
}

/**
 * Refuses an `involves` link that is not from a story beat to another entry, or that is there already.
 * The caller has checked that the DM makes it and that both ends are in one System.
 */
export function checkInvolves(db: Reader, from: Row, to: Row): void {
  if (from.typeKey !== STORYBEAT) refuse('Only a story beat involves entries');
  if (to.typeKey === STORYBEAT) refuse('A story beat cannot involve another story beat');
  const twice = db
    .select({ id: links.id })
    .from(links)
    .where(and(eq(links.fromId, from.id), eq(links.kind, INVOLVES), eq(links.toId, to.id)))
    .get();
  if (twice) refuse('This entry is involved already');
}

/** What the Story tab shows and sorts by, from the values the viewer may see. */
export function beatInfo(seen: Record<string, unknown>) {
  return {
    status: typeof seen.status === 'string' ? seen.status : 'planned',
    session: typeof seen.session === 'number' ? seen.session : null,
    order: typeof seen.order === 'number' ? seen.order : 0,
  };
}

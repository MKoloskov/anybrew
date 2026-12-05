import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db';
import { progression } from '../db/schema';
import { editableEntry, readProgression } from '../progression';
import { authedProcedure, router } from '../trpc';
import { loadVisible } from './entity';

/** An entry the caller receives and may change. Anything else answers like an entry that does not exist. */
function entryFor(db: DB, userId: string, id: number) {
  const found = editableEntry(db, id, (entityId) => loadVisible(db, userId, entityId));
  if (!found) throw new TRPCError({ code: 'NOT_FOUND' });
  if (!found.canEdit) throw new TRPCError({ code: 'FORBIDDEN' });
  return found;
}

// The recorded Progression History of a character (task U8). The entries are written by the entity
// routes (progression.ts); here they are read, and the owner or the DM adds what only a person knows.
export const progressionRouter = router({
  /** The entries of a character, for whoever receives its Progression History page. */
  list: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    const page = readProgression(ctx.db, row, viewer);
    if (!page) throw new TRPCError({ code: 'NOT_FOUND' });
    return page;
  }),

  /** The session an entry belongs to, set by hand; null goes back to the session worked out by date. */
  setSession: authedProcedure.input(z.object({ id: z.number().int(), session: z.number().int().min(0).max(9999).nullable() })).mutation(({ ctx, input }) => {
    const { entry } = entryFor(ctx.db, ctx.user.id, input.id);
    ctx.db.update(progression).set({ session: input.session }).where(eq(progression.id, entry.id)).run();
    return { ok: true };
  }),

  /** A note in plain words next to an entry; empty removes it. */
  setNote: authedProcedure.input(z.object({ id: z.number().int(), note: z.string().trim().max(2000) })).mutation(({ ctx, input }) => {
    const { entry } = entryFor(ctx.db, ctx.user.id, input.id);
    ctx.db.update(progression).set({ note: input.note || null }).where(eq(progression.id, entry.id)).run();
    return { ok: true };
  }),

  /** Hides an entry that was a mistake. It is kept: the DM still receives it and can show it again. */
  setHidden: authedProcedure.input(z.object({ id: z.number().int(), hidden: z.boolean() })).mutation(({ ctx, input }) => {
    const { entry, viewer } = entryFor(ctx.db, ctx.user.id, input.id);
    if (!input.hidden && viewer.role !== 'dm') throw new TRPCError({ code: 'FORBIDDEN' });
    ctx.db.update(progression).set({ hiddenAt: input.hidden ? (entry.hiddenAt ?? Date.now()) : null }).where(eq(progression.id, entry.id)).run();
    return { ok: true };
  }),
});

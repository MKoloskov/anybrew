import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { entities } from '../db/schema';
import { moveBeat, STORYBEAT } from '../storybeats';
import { authedProcedure, router, viewerFor } from '../trpc';

// Story beats (task W4). Beats are made, edited and linked through the entity routes; only their
// order has a route of its own.
export const storyRouter = router({
  /** The DM puts a beat directly after another one, or first when `afterId` is null. */
  move: authedProcedure.input(z.object({ id: z.string(), afterId: z.string().nullable() })).mutation(({ ctx, input }) => {
    const beat = ctx.db.select().from(entities).where(and(eq(entities.id, input.id), isNull(entities.deletedAt))).get();
    // A player is not told whether a beat they may not see exists: the same answer as for none.
    if (!beat || beat.typeKey !== STORYBEAT || viewerFor(ctx.db, ctx.user.id, beat.systemId).role !== 'dm') throw new TRPCError({ code: 'NOT_FOUND' });
    return { written: moveBeat(ctx.db, beat, input.afterId, ctx.user.id) };
  }),
});

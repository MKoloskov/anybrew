import { z } from 'zod';
import { searchSystem } from '../search';
import { authedProcedure, router, viewerFor } from '../trpc';

export const searchRouter = router({
  /** The global search of a System: entries and the texts of their fields that the caller may see. */
  system: authedProcedure
    .input(z.object({ systemId: z.string(), query: z.string().max(200), typeKey: z.string().optional() }))
    .query(({ ctx, input }) => searchSystem(ctx.db, input.systemId, viewerFor(ctx.db, ctx.user.id, input.systemId), input.query, input.typeKey)),
});

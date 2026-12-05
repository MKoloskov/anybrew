import { z } from 'zod';
import { charactersWithOwners } from '../owners';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';

/**
 * Giving a character to a player (task U14). The giving itself is `entity.setOwner`; this is what
 * the People tab of the DM lists: every character of the System with its owner.
 */
export const ownerRouter = router({
  characters: authedProcedure.input(z.object({ systemId: z.string() })).query(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    return charactersWithOwners(ctx.db, input.systemId);
  }),
});

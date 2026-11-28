import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { entities } from '../db/schema';
import { mentionedIn } from '../mentions';
import { authedProcedure, router, viewerFor } from '../trpc';
import { canSeeEntity } from '../visibility';

// @mentions (task W2): what the `@` choice of the editor offers, and the "Mentioned in" list of a page.
// The texts themselves are resolved where they are sent (server/src/mentions.ts).

export const mentionRouter = router({
  /** The entries a writer may mention: every entry of the System the caller may see, with its type. */
  choices: authedProcedure.input(z.object({ systemId: z.string() })).query(({ ctx, input }) => {
    const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
    return ctx.db
      .select()
      .from(entities)
      .where(and(eq(entities.systemId, input.systemId), isNull(entities.deletedAt)))
      .orderBy(entities.name)
      .all()
      .filter((row) => canSeeEntity(viewer, row))
      .map((row) => ({ id: row.id, name: row.name, nameRu: row.nameRu, typeKey: row.typeKey }));
  }),

  /** The entries whose texts mention this one, as far as the caller may see them and the field the mention is in. */
  in: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const row = ctx.db.select().from(entities).where(and(eq(entities.id, input.id), isNull(entities.deletedAt))).get();
    // Hidden and missing entries give the same answer.
    if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
    const viewer = viewerFor(ctx.db, ctx.user.id, row.systemId);
    if (!canSeeEntity(viewer, row)) throw new TRPCError({ code: 'NOT_FOUND' });
    return mentionedIn(ctx.db, row, viewer);
  }),
});

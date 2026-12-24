import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { entities } from '../db/schema';
import { handbookPage, parseHandbook, prepareHandbook, reviewHandbook, writeHandbook } from '../handbooks';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';
import { loadVisible } from './entity';

// Handbooks (task M4, handbooks.ts): the import of a handbook file through its review screen, and what
// the page of an entry shows of handbooks.
export const handbookRouter = router({
  /**
   * The DM's import of a handbook file. A dry run checks the whole file and returns the review (every
   * entry "new" or "update") and writes nothing; the import writes all of it in one transaction, without
   * the entries whose keys are in `skip`.
   */
  import: authedProcedure
    .input(z.object({ systemId: z.string(), data: z.unknown(), dryRun: z.boolean(), skip: z.array(z.string().max(1000)).max(20_000).default([]) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      const data = parseHandbook(input.data);
      const all = ctx.db.select().from(entities).where(and(eq(entities.systemId, input.systemId), isNull(entities.deletedAt))).all();
      const review = reviewHandbook(ctx.db, input.systemId, all, data);
      const values = prepareHandbook(ctx.db, input.systemId, data);
      if (input.dryRun) return { ...review, handbookId: null as string | null };
      const env = { systemId: input.systemId, userId: ctx.user.id, now: Date.now() };
      const handbookId = ctx.db.transaction((tx) => writeHandbook(tx, env, all, data, values, new Set(input.skip)));
      return { ...review, handbookId: handbookId as string | null };
    }),

  /** On the page of an entry: what a handbook lists, and the handbooks the entry is in, as far as the reader may see them. */
  page: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    return handbookPage(ctx.db, viewer, row);
  }),
});

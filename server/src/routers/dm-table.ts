import { z } from 'zod';
import { dmTableColumnOptions, dmTableColumnsOf, dmTableRows, setDmTableColumns } from '../dm-table';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';

// The DM summary table of the Characters page (D2). Only the DM reads or changes it; a player is
// refused. A cell is edited with entity.setField, the same edit as on the sheet.

const systemId = z.string();

export const dmTableRouter = router({
  /** The chosen columns, what there is to choose from, and the cells of every character. */
  get: authedProcedure.input(z.object({ systemId })).query(({ ctx, input }) => {
    const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
    requireDm(viewer);
    const columns = dmTableColumnsOf(ctx.db, input.systemId);
    return { columns, options: dmTableColumnOptions(), rows: dmTableRows(ctx.db, input.systemId, viewer, columns) };
  }),

  /** The columns of the table, in order. One choice for the System, like the inventory columns. */
  setColumns: authedProcedure
    .input(z.object({ systemId, columns: z.array(z.string()).max(400) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      setDmTableColumns(ctx.db, input.systemId, input.columns);
      return { ok: true };
    }),
});

import { z } from 'zod';
import { dmTableColumnOptions, dmTableColumnsOf, dmTableRows, knownColumns, setDmTableColumns } from '../dm-table';
import { deleteDmTableView, dmTableViewInput, dmTableViewName, dmTableViewsOf, overwriteDmTableView, renameDmTableView, saveDmTableView } from '../dm-table-views';
import { applyBulk, bulkAction } from '../dm-bulk';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';

// The DM summary table of the Characters page (D2), its saved views (D3) and bulk actions (D4). Only the DM reads or
// changes it; a player is refused. A cell is edited with entity.setField, the same edit as on the sheet.

const systemId = z.string();
const viewId = z.string().min(1).max(40);

export const dmTableRouter = router({
  /**
   * The chosen columns, what there is to choose from, the saved views and the cells of every character.
   * With `columns` (those of a view) the cells are of these columns; a column that no longer exists is left out.
   */
  get: authedProcedure.input(z.object({ systemId, columns: z.array(z.string().max(100)).max(400).optional() })).query(({ ctx, input }) => {
    const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
    requireDm(viewer);
    const columns = dmTableColumnsOf(ctx.db, input.systemId);
    const cellColumns = input.columns ? knownColumns(input.columns) : columns;
    return {
      columns,
      options: dmTableColumnOptions(),
      views: dmTableViewsOf(ctx.db, input.systemId),
      // The columns the cells below are of.
      cellColumns,
      rows: dmTableRows(ctx.db, input.systemId, viewer, cellColumns),
    };
  }),

  /** The columns of the table without a view, in order. One choice for the System, like the inventory columns. */
  setColumns: authedProcedure
    .input(z.object({ systemId, columns: z.array(z.string()).max(400) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      setDmTableColumns(ctx.db, input.systemId, input.columns);
      return { ok: true };
    }),

  /** Saves the table as it stands (columns and filters) as a new view, for all DMs of the System. */
  saveView: authedProcedure.input(z.object({ systemId, view: dmTableViewInput })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    return { id: saveDmTableView(ctx.db, input.systemId, input.view) };
  }),

  renameView: authedProcedure.input(z.object({ systemId, id: viewId, name: dmTableViewName })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    renameDmTableView(ctx.db, input.systemId, input.id, input.name);
    return { ok: true };
  }),

  /** Puts the columns and filters of the table into a saved view, which keeps its name. */
  overwriteView: authedProcedure
    .input(z.object({ systemId, id: viewId, view: dmTableViewInput.omit({ name: true }) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      overwriteDmTableView(ctx.db, input.systemId, input.id, input.view);
      return { ok: true };
    }),

  deleteView: authedProcedure.input(z.object({ systemId, id: viewId })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    deleteDmTableView(ctx.db, input.systemId, input.id);
    return { ok: true };
  }),

  /**
   * A bulk action (D4): one action on one column, for every ticked character that has the field, each
   * a change of its own in its History. All or nothing. Says how many were changed and skipped.
   */
  bulk: authedProcedure
    .input(z.object({ systemId, ids: z.array(z.string().max(64)).min(1).max(1000), column: z.string().max(100), action: bulkAction }))
    .mutation(({ ctx, input }) => {
      const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
      requireDm(viewer);
      return applyBulk(ctx.db, input.systemId, viewer, input.ids, input.column, input.action);
    }),
});

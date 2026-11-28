import { z } from 'zod';
import { changeSpellView, saveSpellView, spellViewInput, spellViewName } from '../spell-table';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';

// The saved views of the spell table (S2): the DM saves, renames and deletes them for the whole
// System; everyone reads them with the System (system.get). A built-in view cannot be changed.

const systemId = z.string();
const viewId = z.string().min(1).max(40);

export const spellViewRouter = router({
  save: authedProcedure.input(z.object({ systemId, view: spellViewInput })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    return { id: saveSpellView(ctx.db, input.systemId, input.view) };
  }),

  rename: authedProcedure.input(z.object({ systemId, id: viewId, name: spellViewName })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    changeSpellView(ctx.db, input.systemId, input.id, input.name);
    return { ok: true };
  }),

  delete: authedProcedure.input(z.object({ systemId, id: viewId })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    changeSpellView(ctx.db, input.systemId, input.id, null);
    return { ok: true };
  }),
});

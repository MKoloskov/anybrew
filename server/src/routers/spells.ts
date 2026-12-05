import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { entities, links } from '../db/schema';
import { castSpell, memorizationView, regainSlot, startNewDay } from '../memorization';
import { checkKnowsData, KNOWS } from '../spells-known';
import { authedProcedure, router } from '../trpc';
import { canEditEntity, canSeeEntity } from '../visibility';
import { loadVisible, toDto, writeLinkData } from './entity';

const circle = z.number().int().min(1).max(9);

// The spell pages of a character (tasks S4, U7 and U12): the limits of today's list, Cast and
// Regain, and the two day buttons. Spells are linked, changed and removed through the entity
// routes. All of it is for the owner and the DM, in Read mode too; every change here is its own
// logged change, so the DM undoes each from the History, like the fills of the class tables.
export const spellsRouter = router({
  /** The limits of today's list with their counts, and which limit each spell counts against. */
  memorization: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    return memorizationView(ctx.db, row, viewer);
  }),

  /** Cast: the spell takes one free slot of the circle, which is its own or a higher one. */
  cast: authedProcedure.input(z.object({ id: z.string(), linkId: z.string(), circle })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    castSpell(ctx.db, row, viewer, new Set(toDto(ctx.db, row, viewer).editableFields), input, ctx.user.id);
    return { ok: true };
  }),

  /** Regain: one used slot of the circle is free again; `linkId` names the spell it holds, if it holds one. */
  regain: authedProcedure.input(z.object({ id: z.string(), circle, linkId: z.string().optional() })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    regainSlot(ctx.db, row, viewer, new Set(toDto(ctx.db, row, viewer).editableFields), input, ctx.user.id);
    return { ok: true };
  }),

  /** A new day: every spell slot the caller may change is free again. Today's list stays. */
  newDay: authedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    const editable = new Set(toDto(ctx.db, row, viewer).editableFields);
    return { refilled: ctx.db.transaction((tx) => startNewDay(tx, row, editable, ctx.user.id)) };
  }),

  /** "Clear the list": unticks every memorized spell of the character that the caller may see. */
  clearMemorized: authedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    let cleared = 0;
    ctx.db.transaction((tx) => {
      for (const link of tx.select().from(links).where(and(eq(links.fromId, row.id), eq(links.kind, KNOWS))).all()) {
        if (link.data.memorized !== true) continue;
        // A spell hidden from the caller keeps its mark: the caller never received it.
        const spell = tx.select().from(entities).where(and(eq(entities.id, link.toId), isNull(entities.deletedAt))).get();
        if (!spell || !canSeeEntity(viewer, spell)) continue;
        writeLinkData(tx, row, link, checkKnowsData({ ...link.data, memorized: false }), ctx.user.id);
        cleared++;
      }
    });
    return { cleared };
  }),
});

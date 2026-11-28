import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { entities, links } from '../db/schema';
import { checkKnowsData, KNOWS, SLOT_FIELD } from '../spells-known';
import { allFields } from '../schemas/types';
import { authedProcedure, router } from '../trpc';
import { canEditEntity, canSeeEntity } from '../visibility';
import { loadVisible, schemaOf, toDto, writeField, writeLinkData } from './entity';

// The Spells Known page (tasks S4 and U7): the two day buttons. Spells are linked, changed and
// removed through the entity routes; slots are fields. Every change here is its own logged change,
// so the DM undoes each from the History, like the fills of the class tables.
export const spellsRouter = router({
  /** A new day: every spell slot pool the caller may change is set to its maximum. Memorized marks stay. */
  newDay: authedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    const editable = new Set(toDto(ctx.db, row, viewer).editableFields);
    let refilled = 0;
    ctx.db.transaction((tx) => {
      for (const field of allFields(schemaOf(row))) {
        if (field.type !== 'pool' || !SLOT_FIELD.test(field.id) || !editable.has(field.id)) continue;
        const pool = row.values[field.id] as { cur?: unknown; max?: unknown } | undefined;
        if (!pool || typeof pool.max !== 'number' || pool.cur === pool.max) continue;
        if (writeField(tx, row.id, field.id, { cur: pool.max, max: pool.max }, ctx.user.id)) refilled++;
      }
    });
    return { refilled };
  }),

  /** Unticks every memorized spell of the character that the caller may see. */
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

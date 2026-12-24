import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { applyHp, cleanConditionList, conditionList, CONDITIONS_5E, CONDITIONS_EXTRA_MAX, modifiersOf } from '../combat';
import type { DB } from '../db';
import { systems } from '../db/schema';
import { findField } from '../schemas/types';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';
import { loadVisible, toDto, writeField } from './entity';

// The buttons of the Combat page that work in Read mode (task U9). Each writes the character's own
// fields through writeField, so it is a logged change like any field change and the DM can undo it.
// Whoever may change the field on the sheet (the owner and the DM) may press its button; a hidden
// character answers like one that does not exist. The plain counters of the page (hit dice,
// exhaustion, death saves, inspiration, concentration) are saved with entity.setField.

/** The character, for someone who may change the named fields on its sheet. */
function editable(db: DB, userId: string, id: string, fieldIds: string[]) {
  const { row, viewer } = loadVisible(db, userId, id);
  const dto = toDto(db, row, viewer);
  if (row.typeKey !== 'character' || fieldIds.some((f) => !dto.editableFields.includes(f))) throw new TRPCError({ code: 'FORBIDDEN' });
  return { row, viewer, dto };
}

const extraOf = (db: DB, systemId: string) => db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings.conditions;

/**
 * The conditions of a character as they are stored when it should have `wanted`: only names from
 * the list of the System, or ones it already has; in the order of the list, so the value reads the
 * same however it was ticked; null for none. Also used by the bulk actions of the DM table (dm-bulk.ts).
 */
export function conditionsToStore(db: DB, row: { systemId: string; values: Record<string, unknown> }, wanted: string[]): string[] | null {
  const had = Array.isArray(row.values.conditions) ? (row.values.conditions as string[]) : [];
  const list = conditionList(extraOf(db, row.systemId));
  const known = [...list, ...had.filter((c) => !list.includes(c))];
  if (wanted.some((c) => !known.includes(c))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a condition of this system' });
  const next = known.filter((c) => wanted.includes(c));
  return next.length ? next : null;
}

export const combatRouter = router({
  /** Damage, Heal and Temp on the hit points (the rules are in applyHp). */
  hp: authedProcedure
    .input(z.object({ id: z.string(), action: z.enum(['damage', 'heal', 'temp']), amount: z.number().int().min(1).max(9999) }))
    .mutation(({ ctx, input }) => {
      const { row } = editable(ctx.db, ctx.user.id, input.id, ['hp', 'hp_temp']);
      const next = applyHp(row.values, input.action, input.amount);
      ctx.db.transaction((tx) => {
        if ('hp_temp' in next) writeField(tx, row.id, 'hp_temp', next.hp_temp ?? null, ctx.user.id);
        if (next.hp !== undefined) writeField(tx, row.id, 'hp', next.hp, ctx.user.id);
      });
      return { ok: true };
    }),

  /** The Active tick of one combat modifier. Only the tick changes, so a row someone else just edited is not written over. */
  setActive: authedProcedure
    .input(z.object({ id: z.string(), modifierId: z.string().max(16), active: z.boolean() }))
    .mutation(({ ctx, input }) => {
      const { row } = editable(ctx.db, ctx.user.id, input.id, ['combat_modifiers']);
      ctx.db.transaction((tx) => {
        const modifiers = modifiersOf(row.values.combat_modifiers);
        if (!modifiers.some((m) => m.id === input.modifierId)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This modifier is no longer on the character' });
        const next = modifiers.map((m) => (m.id === input.modifierId ? { ...m, active: input.active } : m));
        writeField(tx, row.id, 'combat_modifiers', next, ctx.user.id);
      });
      return { ok: true };
    }),

  /**
   * The conditions of a character: only names from the list of the System (5E and what the DM
   * added). A condition the character already has may stay after the DM took it off the list.
   */
  setConditions: authedProcedure
    .input(z.object({ id: z.string(), conditions: z.array(z.string().max(60)).max(60) }))
    .mutation(({ ctx, input }) => {
      const { row, dto } = editable(ctx.db, ctx.user.id, input.id, []);
      // The field is written by this procedure only, so it is not among the editable fields: who may
      // change the sheet and receives the field may set it.
      if (!dto.canEdit || !findField(dto.schema, 'conditions')) throw new TRPCError({ code: 'FORBIDDEN' });
      const next = conditionsToStore(ctx.db, row, input.conditions);
      ctx.db.transaction((tx) => {
        writeField(tx, row.id, 'conditions', next, ctx.user.id);
      });
      return { ok: true };
    }),

  /** The conditions offered in this System: the 5E list and what the DM added to it. */
  conditionList: authedProcedure.input(z.object({ systemId: z.string() })).query(({ ctx, input }) => {
    viewerFor(ctx.db, ctx.user.id, input.systemId);
    return { base: CONDITIONS_5E, extra: cleanConditionList(extraOf(ctx.db, input.systemId) ?? []) };
  }),

  /** The DM's own conditions, in order. One list for the System. */
  setConditionList: authedProcedure
    .input(z.object({ systemId: z.string(), extra: z.array(z.string().trim().min(1).max(60)).max(CONDITIONS_EXTRA_MAX) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      const system = ctx.db.select().from(systems).where(eq(systems.id, input.systemId)).get()!;
      ctx.db.update(systems).set({ settings: { ...system.settings, conditions: cleanConditionList(input.extra) } }).where(eq(systems.id, input.systemId)).run();
      return { ok: true };
    }),
});

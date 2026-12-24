import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { chooseOf } from '../choices';
import { HAS, offeredAbilities } from '../class-abilities';
import { entities, links } from '../db/schema';
import { recordLink } from '../progression';
import { authedProcedure, requireDm, router } from '../trpc';
import { loadVisible, logChange } from './entity';

const part = z.enum(['class', 'subclass']);

// The Add panel of Class Abilities and Subclass Abilities (task C6): what the classes of a character
// still offer, and adding it. Both are the DM's; a player is refused and receives nothing of the list.
export const classAbilityRouter = router({
  /** What each class and each chosen subclass of the character offers up to its level and is not taken yet. */
  offered: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    requireDm(viewer);
    return offeredAbilities(ctx.db, row);
  }),

  /**
   * Adds abilities of one block of the panel: the one named by `only`, or all of the block ("Add all up
   * to level N"). Only what the block offers can be added here. Each ability is a link of its own with
   * its own change-log entry, so each can be undone in History, and its own Progression History entry.
   * `ask` are the new links whose ability holds a choice, in the order added: the panel asks for each (C7).
   */
  add: authedProcedure
    .input(
      z.object({
        id: z.string(),
        classId: z.string(),
        part,
        only: z.object({ featureId: z.string(), level: z.number().int() }).optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      requireDm(viewer);
      return ctx.db.transaction((tx) => {
        // Worked out again inside the transaction: two presses in a row must not add an ability twice.
        const block = offeredAbilities(tx, row)[input.part].find((b) => b.classId === input.classId);
        if (!block) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The character does not have this class' });
        const { only } = input;
        const wanted = only ? block.abilities.filter((a) => a.featureId === only.featureId && a.level === only.level) : block.abilities;
        if (only && !wanted.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This ability is not offered: it is taken already, or above the level' });
        const now = Date.now();
        const features = wanted.length ? tx.select().from(entities).where(inArray(entities.id, [...new Set(wanted.map((a) => a.featureId))])).all() : [];
        const asks = new Set(features.filter((f) => chooseOf(f.values)).map((f) => f.id));
        const ask: string[] = [];
        for (const a of wanted) {
          const id = nanoid();
          const data = { classId: block.classId, level: a.level };
          tx.insert(links).values({ id, systemId: row.systemId, fromId: row.id, kind: HAS, toId: a.featureId, data, createdAt: now }).run();
          const changeId = logChange(tx, row, ctx.user.id, 'link', id, null, { kind: HAS, toId: a.featureId, data });
          recordLink(tx, row, { kind: HAS, toId: a.featureId, data }, true, ctx.user.id, changeId);
          if (asks.has(a.featureId)) ask.push(id);
        }
        return { added: wanted.length, ask };
      });
    }),
});

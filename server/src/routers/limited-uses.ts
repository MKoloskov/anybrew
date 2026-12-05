import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { links } from '../db/schema';
import { counterOf, featureLinkOf, MAX_USES, OWN_MAX, takeRest, USED } from '../limited-uses';
import { authedProcedure, requireDm, router } from '../trpc';
import { canEditEntity } from '../visibility';
import { loadVisible, logChange, ruleTables, toDto, writeLinkData } from './entity';

const count = z.number().int().min(0).max(MAX_USES);

// Limited uses of a character's features (task C8): the counter of one ability, the DM's own maximum
// and the two rests. The counter is ticked and the rests are taken by the owner of the character and
// the DM, in Read mode as well; the own maximum is the DM's. Everyone else is refused.
export const limitedUsesRouter = router({
  /** Sets how many uses of one ability are spent: from 0 up to its maximum, not past it. */
  use: authedProcedure.input(z.object({ linkId: z.string(), used: count })).mutation(({ ctx, input }) => {
    const { link, from, to } = loadFeatureLink(ctx.db, ctx.user.id, input.linkId);
    if (!canEditEntity(from.viewer, from.row)) throw new TRPCError({ code: 'FORBIDDEN' });
    featureLinkOf(link, from.row, to.row);
    // Worked out as the caller sees the character and the feature.
    const character = toDto(ctx.db, from.row, from.viewer).values;
    const counter = counterOf(link.data, toDto(ctx.db, to.row, to.viewer).values, (id) => character[id], ruleTables(ctx.db, from.row.systemId));
    if (!counter || counter.max === null) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This ability has no uses to count' });
    if (input.used > counter.max) throw new TRPCError({ code: 'BAD_REQUEST', message: `This ability has ${counter.max} uses` });
    if (link.data[USED] === input.used || (input.used === 0 && link.data[USED] === undefined)) return { used: input.used };
    ctx.db.transaction((tx) => writeLinkData(tx, from.row, link, { ...link.data, [USED]: input.used }, ctx.user.id));
    return { used: input.used };
  }),

  /** The DM's own maximum of one ability on one character, which wins over the feature's Uses; null goes back to the feature's. */
  setMax: authedProcedure.input(z.object({ linkId: z.string(), max: count.nullable() })).mutation(({ ctx, input }) => {
    const { link, from, to } = loadFeatureLink(ctx.db, ctx.user.id, input.linkId);
    requireDm(from.viewer);
    featureLinkOf(link, from.row, to.row);
    const { [OWN_MAX]: _old, ...rest } = link.data;
    const data: Record<string, unknown> = input.max === null ? rest : { ...rest, [OWN_MAX]: input.max };
    // Spent uses above a lower own maximum come down to it.
    if (input.max !== null && typeof data[USED] === 'number' && data[USED] > input.max) data[USED] = input.max;
    if (JSON.stringify(data) !== JSON.stringify(link.data)) ctx.db.transaction((tx) => writeLinkData(tx, from.row, link, data, ctx.user.id));
    return { ok: true };
  }),

  /**
   * "Short rest" and "Long rest": the counters of the character's abilities that recharge on such a rest
   * go back to 0 (a long rest resets the short-rest ones too). Nothing else: hit points and hit dice are
   * the Combat page's, spell slots the "New day" of the spell pages. One logged change, undone as a whole.
   */
  rest: authedProcedure.input(z.object({ id: z.string(), kind: z.enum(['short', 'long']) })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    if (row.typeKey !== 'character') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only a character rests' });
    const reset = ctx.db.transaction((tx) =>
      takeRest(tx, row, viewer, input.kind, (t, r, target, key, oldValue, newValue) => logChange(t, r, ctx.user.id, target, key, oldValue, newValue)),
    );
    return { reset };
  }),
});

/** A link and both of its ends as the caller sees them. A link the caller cannot see answers like one that does not exist. */
function loadFeatureLink(db: Parameters<typeof loadVisible>[0], userId: string, linkId: string) {
  const link = db.select().from(links).where(eq(links.id, linkId)).get();
  if (!link) throw new TRPCError({ code: 'NOT_FOUND' });
  const from = loadVisible(db, userId, link.fromId);
  const to = loadVisible(db, userId, link.toId);
  return { link, from, to };
}

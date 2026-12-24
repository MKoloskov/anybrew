import { TRPCError } from '@trpc/server';
import { eq, inArray } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { abilityOf, candidatesOf, checkOptionOf, CHOICE_TEXT, choiceLinks, chooseOf, MAX_CHOICE_TEXT, MAX_CHOICES, OPTION_OF, optionsOf, setChoices } from '../choices';
import type { DB } from '../db';
import { entities, links } from '../db/schema';
import { OPTION_TYPE } from '../schemas/library';
import { authedProcedure, requireDm, router } from '../trpc';
import { loadVisible, logChange } from './entity';

/** The ability link of a character for the DM. A link on a character the caller cannot see answers like one that does not exist. */
function loadAbility(db: DB, userId: string, linkId: string) {
  const link = db.select().from(links).where(eq(links.id, linkId)).get();
  if (!link) throw new TRPCError({ code: 'NOT_FOUND' });
  const { row, viewer } = loadVisible(db, userId, link.fromId);
  requireDm(viewer);
  return { link, row, feature: abilityOf(db, link, row) };
}

// Choices inside an ability (task C7): what a character chose under one of its abilities, and the
// options of a feature. All of it is the DM's: a player is refused and receives nothing here. What the
// owner of a character sees of its choices travels with the links of the character (`entity.links`).
export const choiceRouter = router({
  /** For "Choose…": what the ability asks for, what can be chosen, and what is chosen now. */
  get: authedProcedure.input(z.object({ linkId: z.string() })).query(({ ctx, input }) => {
    const { link, row, feature } = loadAbility(ctx.db, ctx.user.id, input.linkId);
    const choose = chooseOf(feature.values);
    const picked = choiceLinks(ctx.db, row.id, link.id).map((l) => l.toId);
    const offered = choose ? candidatesOf(ctx.db, feature, choose) : [];
    // What is chosen stays in the list while it is chosen, even when the ability offers it no longer.
    const known = new Set(offered.map((e) => e.id));
    const extra = picked.filter((id) => !known.has(id));
    const others = extra.length ? ctx.db.select().from(entities).where(inArray(entities.id, extra)).all().filter((e) => e.systemId === row.systemId && e.deletedAt === null) : [];
    return {
      name: feature.name,
      nameRu: feature.nameRu,
      level: typeof link.data.level === 'number' ? link.data.level : null,
      choose,
      candidates: [...offered, ...others].map((e) => ({
        id: e.id,
        name: e.name,
        nameRu: e.nameRu,
        typeKey: e.typeKey,
        circle: e.typeKey === 'spell' && typeof e.values.circle === 'number' ? e.values.circle : null,
      })),
      picked,
      text: typeof link.data[CHOICE_TEXT] === 'string' ? link.data[CHOICE_TEXT] : null,
    };
  }),

  /**
   * Sets the choices of one ability of a character as a whole: the chosen options, feats or spells,
   * and the typed choice. More than the ability lets choose and the same entry twice are refused.
   */
  set: authedProcedure
    .input(z.object({ linkId: z.string(), picks: z.array(z.string().min(1).max(40)).max(MAX_CHOICES).default([]), text: z.string().trim().max(MAX_CHOICE_TEXT).nullable().default(null) }))
    .mutation(({ ctx, input }) => {
      const { link, row, feature } = loadAbility(ctx.db, ctx.user.id, input.linkId);
      ctx.db.transaction((tx) => {
        // Read again inside the transaction: two saves in a row must not choose past the count.
        const now = tx.select().from(links).where(eq(links.id, link.id)).get();
        if (!now) throw new TRPCError({ code: 'NOT_FOUND' });
        setChoices(tx, row, now, feature, { picks: input.picks, text: input.text }, ctx.user.id, nanoid);
      });
      return { ok: true };
    }),

  /**
   * Makes a new option of a feature: a feature of its own, filed with the class of its parent, seen
   * by whoever sees the parent, and tied to it. An option is taken away again with `entity.unlink`
   * on its link (the feature itself stays in the library).
   */
  addOption: authedProcedure.input(z.object({ parentId: z.string(), name: z.string().trim().min(1).max(200) })).mutation(({ ctx, input }) => {
    const { row: parent, viewer } = loadVisible(ctx.db, ctx.user.id, input.parentId);
    requireDm(viewer);
    const now = Date.now();
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const values: Record<string, unknown> = { ftype: OPTION_TYPE };
    if (text(parent.values.class)) values.class = text(parent.values.class);
    if (text(parent.values.subclass)) values.subclass = text(parent.values.subclass);
    const option = {
      id: nanoid(),
      systemId: parent.systemId,
      typeKey: 'feature',
      name: input.name,
      nameRu: null,
      ownerId: null,
      campaignIds: [],
      visibility: parent.visibility,
      fieldVisibility: {},
      modules: [],
      customSchema: [],
      values,
      createdAt: now,
      updatedAt: now,
    };
    const linkId = nanoid();
    ctx.db.transaction((tx) => {
      checkOptionOf(tx, { ...option, deletedAt: null }, parent);
      if (optionsOf(tx, parent).some((o) => o.name.trim().toLowerCase() === input.name.toLowerCase()))
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'This feature has an option of that name already' });
      tx.insert(entities).values(option).run();
      logChange(tx, option, ctx.user.id, 'create', null, null, { name: option.name, typeKey: option.typeKey });
      tx.insert(links).values({ id: linkId, systemId: parent.systemId, fromId: option.id, kind: OPTION_OF, toId: parent.id, data: {}, createdAt: now }).run();
      logChange(tx, option, ctx.user.id, 'link', linkId, null, { kind: OPTION_OF, toId: parent.id, data: {} });
    });
    return { id: option.id, linkId };
  }),
});

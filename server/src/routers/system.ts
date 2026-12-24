import { TRPCError } from '@trpc/server';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { destroyUserSessions, hashPassword, newToken, NO_PASSWORD } from '../auth';
import type { DB } from '../db';
import { IMAGE_TYPES, MAX_MESSAGE_PICTURES } from '../images';
import { INVENTORY_COLUMN_KEYS, inventoryColumnOptions, inventoryColumnsOf } from '../inventory-columns';
import {
  campaignMembers,
  campaigns,
  changes,
  entities,
  files,
  invites,
  links,
  members,
  parties,
  partyMembers,
  requestFiles,
  requestMessages,
  requests,
  systems,
  translations,
  users,
} from '../db/schema';
import { CARD_FIELDS } from '../schemas/character';
import { assertKnownVersion, migrateSystem } from '../schemas/migrate';
import { currentSchemaVersion } from '../schemas/versions';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';
import { settleSystem } from '../mentions';
import { characterIn, checkInviteCharacter } from '../owners';
import { exportProgression, importProgression, progressionExport } from '../progression';
import { cleanHtmlNoMentions } from '../richtext';
import { cardFieldsOf } from './entity';
import { PREVIEW_FIELD_KEYS, previewFieldsOf, setPreviewFields } from '../preview';
import { PREVIEW_FIELDS, previewChoice } from '../schemas/preview';
import { spellPropertiesFor, spellViewSetting, spellViewsFor } from '../spell-table';
import { dmTableViewSetting } from '../dm-table-views';

const INVITE_DAYS = 14;
const EXPORT_FORMAT = 'anybrew-cm-export';
const EXPORT_VERSION = 2;

const systemId = z.string();
const systemName = z.string().trim().min(1).max(80);
const groupName = z.string().trim().min(1).max(60);

export const importMode = z.enum(['copy', 'restore']);
export type ImportMode = z.infer<typeof importMode>;

type Reader = Pick<DB, 'select'>;

function campaignIn(db: Reader, sysId: string, campaignId: string) {
  const row = db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.systemId, sysId)))
    .get();
  if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
  return row;
}

export const systemRouter = router({
  list: authedProcedure.query(({ ctx }) =>
    ctx.db
      .select({ id: systems.id, name: systems.name, role: members.role })
      .from(members)
      .innerJoin(systems, eq(systems.id, members.systemId))
      .where(eq(members.userId, ctx.user.id))
      .orderBy(systems.createdAt)
      .all(),
  ),

  /** A new, empty rule system. Only someone who already runs a system may create another. */
  create: authedProcedure.input(z.object({ name: systemName })).mutation(({ ctx, input }) => {
    const runsOne = ctx.db
      .select({ systemId: members.systemId })
      .from(members)
      .where(and(eq(members.userId, ctx.user.id), eq(members.role, 'dm')))
      .get();
    if (!runsOne) throw new TRPCError({ code: 'FORBIDDEN' });
    const id = nanoid();
    ctx.db.transaction((tx) => {
      tx.insert(systems).values({ id, name: input.name, schemaVersion: currentSchemaVersion(), createdAt: Date.now() }).run();
      tx.insert(members).values({ systemId: id, userId: ctx.user.id, role: 'dm' }).run();
    });
    return { systemId: id };
  }),

  get: authedProcedure.input(z.object({ systemId })).query(({ ctx, input }) => {
    const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
    const isDm = viewer.role === 'dm';
    const system = ctx.db.select().from(systems).where(eq(systems.id, input.systemId)).get()!;
    const memberRows = ctx.db
      .select({ userId: users.id, displayName: users.displayName, username: users.username, role: members.role, passwordHash: users.passwordHash })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.systemId, input.systemId))
      .all();

    // A player is told only about their own campaigns, the parties in them and the people they share them with.
    const campaignList = loadCampaigns(ctx.db, input.systemId).filter((c) => isDm || viewer.campaignIds.includes(c.id));
    const partyList = loadParties(ctx.db, input.systemId).filter((p) => isDm || viewer.campaignIds.includes(p.campaignId));
    const known = new Set<string>([viewer.userId, ...campaignList.flatMap((c) => c.memberIds)]);

    return {
      id: system.id,
      name: system.name,
      role: viewer.role,
      members: memberRows
        .filter((m) => isDm || m.role === 'dm' || known.has(m.userId))
        .map((m) => ({
          userId: m.userId,
          displayName: m.displayName,
          role: m.role,
          // Login names are shown to the DM only.
          username: isDm ? m.username : undefined,
          // An account that a restore made again has no password until the DM sets one.
          needsPassword: isDm && m.passwordHash === NO_PASSWORD ? true : undefined,
        })),
      campaigns: campaignList,
      parties: partyList,
      // What the DM chose to show on the cards of the character list, and what there is to choose from.
      cardFields: cardFieldsOf(ctx.db, input.systemId),
      cardFieldOptions: CARD_FIELDS.map((f) => ({ key: f.key, label: f.label })),
      // What other players receive of a character beyond portrait, name and kind, and what there is to choose from.
      previewFields: previewFieldsOf(ctx.db, input.systemId),
      previewFieldOptions: PREVIEW_FIELDS.map((f) => ({ key: f.key, label: f.label })),
      // The item fields the DM chose as columns of the inventory table, and what there is to choose from.
      inventoryColumns: inventoryColumnsOf(ctx.db, input.systemId),
      inventoryColumnOptions: inventoryColumnOptions(),
      // The spell properties the viewer may see as columns and filters, and the views of the spell table (S2).
      spellTable: { properties: spellPropertiesFor(viewer), views: spellViewsFor(ctx.db, input.systemId, viewer) },
    };
  }),

  /** The fields shown on every character card, beyond portrait, name and allegiance. One choice for everyone. */
  setCardFields: authedProcedure
    .input(z.object({ systemId, fields: z.array(z.enum(CARD_FIELDS.map((f) => f.key))) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      const system = ctx.db.select().from(systems).where(eq(systems.id, input.systemId)).get()!;
      const cardFields = CARD_FIELDS.map((f) => f.key).filter((key) => input.fields.includes(key));
      ctx.db.update(systems).set({ settings: { ...system.settings, cardFields } }).where(eq(systems.id, system.id)).run();
      return { ok: true };
    }),

  /**
   * "Preview fields": what another player receives of every character, beyond portrait, name and kind
   * (PLAN.md 15.2). One choice for the System; a field that is not ticked is not sent to them at all.
   */
  setPreviewFields: authedProcedure.input(z.object({ systemId, fields: z.array(z.enum(PREVIEW_FIELD_KEYS)) })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    setPreviewFields(ctx.db, input.systemId, input.fields);
    return { ok: true };
  }),

  /** The item fields shown as columns of every inventory table. One choice for everyone, like the card fields. */
  setInventoryColumns: authedProcedure
    .input(z.object({ systemId, columns: z.array(z.enum(INVENTORY_COLUMN_KEYS)) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      const system = ctx.db.select().from(systems).where(eq(systems.id, input.systemId)).get()!;
      const inventoryColumns = INVENTORY_COLUMN_KEYS.filter((key) => input.columns.includes(key));
      ctx.db.update(systems).set({ settings: { ...system.settings, inventoryColumns } }).where(eq(systems.id, system.id)).run();
      return { ok: true };
    }),

  rename: authedProcedure.input(z.object({ systemId, name: systemName })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    ctx.db.update(systems).set({ name: input.name }).where(eq(systems.id, input.systemId)).run();
    return { ok: true };
  }),

  // ---- Invites ----

  createInvite: authedProcedure
    .input(z.object({ systemId, role: z.enum(['dm', 'player']), campaignId: z.string().nullish(), characterId: z.string().nullish() }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      // A DM sees every campaign anyway, so only a player invite carries one.
      const campaignId = input.role === 'player' && input.campaignId ? campaignIn(ctx.db, input.systemId, input.campaignId).id : null;
      // So does a character: one without an owner, which whoever joins owns at once (task U14).
      const characterId = input.role === 'player' && input.characterId ? checkInviteCharacter(ctx.db, input.systemId, input.characterId) : null;
      const token = newToken();
      const now = Date.now();
      ctx.db
        .insert(invites)
        .values({
          token,
          systemId: input.systemId,
          role: input.role,
          campaignId,
          characterId,
          createdBy: ctx.user.id,
          createdAt: now,
          expiresAt: now + INVITE_DAYS * 24 * 60 * 60 * 1000,
        })
        .run();
      return { token };
    }),

  listInvites: authedProcedure.input(z.object({ systemId })).query(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    return ctx.db
      .select({ token: invites.token, role: invites.role, campaignId: invites.campaignId, characterId: invites.characterId, expiresAt: invites.expiresAt })
      .from(invites)
      .where(and(eq(invites.systemId, input.systemId), isNull(invites.usedBy)))
      .all()
      .filter((i) => i.expiresAt > Date.now())
      .map(({ characterId, ...i }) => {
        // The character the link gives, by its name now; one that is gone or has an owner by now is given to nobody.
        const character = characterId ? characterIn(ctx.db, input.systemId, characterId) : undefined;
        return { ...i, character: characterId ? { name: character?.name ?? null, owned: !!character?.ownerId } : null };
      });
  }),

  revokeInvite: authedProcedure.input(z.object({ systemId, token: z.string() })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    ctx.db
      .delete(invites)
      .where(and(eq(invites.token, input.token), eq(invites.systemId, input.systemId)))
      .run();
    return { ok: true };
  }),

  // ---- Members ----

  removeMember: authedProcedure.input(z.object({ systemId, userId: z.string() })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    if (input.userId === ctx.user.id) throw new TRPCError({ code: 'BAD_REQUEST', message: 'You cannot remove yourself' });
    ctx.db.transaction((tx) => {
      const partyIds = tx.select({ id: parties.id }).from(parties).where(eq(parties.systemId, input.systemId)).all();
      if (partyIds.length)
        tx.delete(partyMembers)
          .where(and(eq(partyMembers.userId, input.userId), inArray(partyMembers.partyId, partyIds.map((p) => p.id))))
          .run();
      const campaignIds = tx.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.systemId, input.systemId)).all();
      if (campaignIds.length)
        tx.delete(campaignMembers)
          .where(and(eq(campaignMembers.userId, input.userId), inArray(campaignMembers.campaignId, campaignIds.map((c) => c.id))))
          .run();
      tx.delete(members)
        .where(and(eq(members.systemId, input.systemId), eq(members.userId, input.userId)))
        .run();
      // The invite links they made and nobody used end with them: a removed DM does not come back through one.
      tx.delete(invites)
        .where(and(eq(invites.systemId, input.systemId), eq(invites.createdBy, input.userId), isNull(invites.usedBy)))
        .run();
    });
    return { ok: true };
  }),

  /** The DM sets a new password for a player who forgot theirs. */
  resetPassword: authedProcedure
    .input(z.object({ systemId, userId: z.string(), newPassword: z.string().min(8).max(200) }))
    .mutation(async ({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      const target = ctx.db
        .select()
        .from(members)
        .where(and(eq(members.systemId, input.systemId), eq(members.userId, input.userId)))
        .get();
      // Never another DM: a DM changes their own password themselves. The one exception is a DM
      // whose account a restore made again: it has no password, so nobody could log in to change it.
      const account = target && ctx.db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, input.userId)).get();
      // An account is one person in every System they are in, and whoever sets its password can log in as
      // them. So the caller must run every System the account belongs to: a DM's word ends where another
      // DM's System begins (an import can add any account to a new System, so being its DM here proves little).
      const theirs = ctx.db.select({ systemId: members.systemId, role: members.role }).from(members).where(eq(members.userId, input.userId)).all();
      const mine = new Set(
        ctx.db
          .select({ systemId: members.systemId })
          .from(members)
          .where(and(eq(members.userId, ctx.user.id), eq(members.role, 'dm')))
          .all()
          .map((m) => m.systemId),
      );
      const passwordless = account?.passwordHash === NO_PASSWORD;
      if (!target || theirs.some((m) => !mine.has(m.systemId) || (m.role !== 'player' && !passwordless))) throw new TRPCError({ code: 'FORBIDDEN' });
      const passwordHash = await hashPassword(input.newPassword);
      ctx.db.update(users).set({ passwordHash }).where(eq(users.id, input.userId)).run();
      destroyUserSessions(ctx.db, input.userId);
      return { ok: true };
    }),

  // ---- Campaigns ----

  createCampaign: authedProcedure.input(z.object({ systemId, name: groupName })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    const id = nanoid();
    ctx.db.insert(campaigns).values({ id, systemId: input.systemId, name: input.name, createdAt: Date.now() }).run();
    return { id };
  }),

  updateCampaign: authedProcedure
    .input(
      z.object({
        systemId,
        campaignId: z.string(),
        name: groupName.optional(),
        memberIds: z.array(z.string()).optional(),
        // Formatted text; cleaned like every formatted text. Empty clears it.
        overview: z.string().max(100_000).optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      ctx.db.transaction((tx) => {
        const campaign = campaignIn(tx, input.systemId, input.campaignId);
        if (input.name) tx.update(campaigns).set({ name: input.name }).where(eq(campaigns.id, campaign.id)).run();
        if (input.overview !== undefined)
          tx.update(campaigns).set({ overview: cleanHtmlNoMentions(input.overview) }).where(eq(campaigns.id, campaign.id)).run();
        if (input.memberIds) {
          const systemMembers = new Set(
            tx.select({ userId: members.userId }).from(members).where(eq(members.systemId, input.systemId)).all().map((m) => m.userId),
          );
          const next = [...new Set(input.memberIds)].filter((u) => systemMembers.has(u));
          tx.delete(campaignMembers).where(eq(campaignMembers.campaignId, campaign.id)).run();
          for (const userId of next) tx.insert(campaignMembers).values({ campaignId: campaign.id, userId }).run();
          // Someone who left the campaign also leaves its parties.
          const partyIds = tx.select({ id: parties.id }).from(parties).where(eq(parties.campaignId, campaign.id)).all().map((p) => p.id);
          if (partyIds.length)
            for (const row of tx.select().from(partyMembers).where(inArray(partyMembers.partyId, partyIds)).all())
              if (!next.includes(row.userId))
                tx.delete(partyMembers)
                  .where(and(eq(partyMembers.partyId, row.partyId), eq(partyMembers.userId, row.userId)))
                  .run();
        }
      });
      return { ok: true };
    }),

  /**
   * Refused while any content is tagged with the campaign: dropping the tag would open
   * that content to players of other campaigns.
   */
  deleteCampaign: authedProcedure.input(z.object({ systemId, campaignId: z.string() })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    const campaign = campaignIn(ctx.db, input.systemId, input.campaignId);
    const tagged = ctx.db
      .select({ campaignIds: entities.campaignIds })
      .from(entities)
      .where(eq(entities.systemId, input.systemId))
      .all()
      .filter((e) => e.campaignIds.includes(campaign.id)).length;
    if (tagged)
      throw new TRPCError({
        code: 'CONFLICT',
        message: `${tagged} item(s) still belong to this campaign, including deleted ones. Move or untag them first.`,
      });
    ctx.db.delete(campaigns).where(eq(campaigns.id, campaign.id)).run();
    return { ok: true };
  }),

  // ---- Parties ----

  createParty: authedProcedure
    .input(z.object({ systemId, campaignId: z.string(), name: groupName }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      const campaign = campaignIn(ctx.db, input.systemId, input.campaignId);
      const id = nanoid();
      ctx.db.insert(parties).values({ id, systemId: input.systemId, campaignId: campaign.id, name: input.name }).run();
      return { id };
    }),

  updateParty: authedProcedure
    .input(z.object({ systemId, partyId: z.string(), name: groupName.optional(), memberIds: z.array(z.string()).optional() }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      ctx.db.transaction((tx) => {
        const party = tx
          .select()
          .from(parties)
          .where(and(eq(parties.id, input.partyId), eq(parties.systemId, input.systemId)))
          .get();
        if (!party) throw new TRPCError({ code: 'NOT_FOUND' });
        if (input.name) tx.update(parties).set({ name: input.name }).where(eq(parties.id, party.id)).run();
        if (input.memberIds) {
          // Only players of the party's campaign can be in it.
          const allowed = new Set(
            tx
              .select({ userId: campaignMembers.userId })
              .from(campaignMembers)
              .where(eq(campaignMembers.campaignId, party.campaignId))
              .all()
              .map((m) => m.userId),
          );
          tx.delete(partyMembers).where(eq(partyMembers.partyId, party.id)).run();
          for (const userId of new Set(input.memberIds))
            if (allowed.has(userId)) tx.insert(partyMembers).values({ partyId: party.id, userId }).run();
        }
      });
      return { ok: true };
    }),

  deleteParty: authedProcedure.input(z.object({ systemId, partyId: z.string() })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    ctx.db
      .delete(parties)
      .where(and(eq(parties.id, input.partyId), eq(parties.systemId, input.systemId)))
      .run();
    return { ok: true };
  }),

  // ---- Export and import ----

  /** Everything in the system as one JSON document. DM only. */
  export: authedProcedure.input(z.object({ systemId })).query(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    return buildExport(ctx.db, input.systemId);
  }),

  /**
   * Creates a system from an export. The caller becomes its DM.
   * "copy" gives everything new ids; "restore" keeps the ids of the file (see importSystem).
   */
  import: authedProcedure.input(z.object({ data: z.unknown(), mode: importMode.default('copy') })).mutation(({ ctx, input }) => {
    const parsed = exportSchema.safeParse(input.data);
    if (!parsed.success) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This is not a system export file' });
    return { systemId: importSystem(ctx.db, parsed.data, ctx.user.id, undefined, input.mode) };
  }),
});

function loadCampaigns(db: DB, sysId: string) {
  const rows = db.select().from(campaigns).where(eq(campaigns.systemId, sysId)).orderBy(campaigns.createdAt).all();
  if (!rows.length) return [];
  const memberRows = db
    .select()
    .from(campaignMembers)
    .where(inArray(campaignMembers.campaignId, rows.map((c) => c.id)))
    .all();
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    overview: c.overview,
    memberIds: memberRows.filter((m) => m.campaignId === c.id).map((m) => m.userId),
  }));
}

function loadParties(db: DB, sysId: string) {
  const rows = db.select().from(parties).where(eq(parties.systemId, sysId)).all();
  if (!rows.length) return [];
  const memberRows = db
    .select()
    .from(partyMembers)
    .where(inArray(partyMembers.partyId, rows.map((p) => p.id)))
    .all();
  return rows.map((p) => ({
    id: p.id,
    campaignId: p.campaignId,
    name: p.name,
    memberIds: memberRows.filter((m) => m.partyId === p.id).map((m) => m.userId),
  }));
}

const audience = z.object({ all: z.boolean(), players: z.array(z.string()), parties: z.array(z.string()) });

export const exportSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exportedAt: z.string(),
  // The version of the schemas the data fits (schemas/versions.ts). Files from before versioning are at 0.
  schemaVersion: z.number().int().min(0).default(0),
  // Settings arrived after the first exports were made, so a file without them still imports.
  system: z.object({
    id: z.string(),
    name: z.string(),
    createdAt: z.number(),
    settings: z
      .object({
        cardFields: z.array(z.string()).optional(),
        previewFields: z.array(z.string()).optional(),
        inventoryColumns: z.array(z.string()).optional(),
        spellViews: z.array(spellViewSetting).optional(),
        dmTable: z.object({ columns: z.array(z.string()) }).optional(),
        dmTableViews: z.array(dmTableViewSetting).max(200).optional(),
        conditions: z.array(z.string().max(60)).max(100).optional(),
      })
      .default({}),
  }),
  members: z.array(z.object({ userId: z.string(), username: z.string(), displayName: z.string(), role: z.enum(['dm', 'player']) })),
  campaigns: z.array(z.object({ id: z.string(), name: z.string(), overview: z.string().default(''), memberIds: z.array(z.string()) })),
  parties: z.array(z.object({ id: z.string(), campaignId: z.string(), name: z.string(), memberIds: z.array(z.string()) })),
  entities: z.array(
    z.object({
      id: z.string(),
      typeKey: z.string(),
      name: z.string(),
      ownerId: z.string().nullable(),
      campaignIds: z.array(z.string()),
      modules: z.array(z.string()).default([]),
      nameRu: z.string().nullable().default(null),
      customSchema: z.array(z.any()).default([]),
      visibility: audience,
      fieldVisibility: z.record(z.string(), audience),
      values: z.record(z.string(), z.unknown()),
      createdAt: z.number(),
      updatedAt: z.number(),
      deletedAt: z.number().nullable(),
    }),
  ),
  links: z.array(
    z.object({
      id: z.string(),
      fromId: z.string(),
      kind: z.string(),
      toId: z.string(),
      data: z.record(z.string(), z.unknown()),
      createdAt: z.number(),
    }),
  ),
  translations: z
    .array(
      z.object({
        entityId: z.string(),
        fieldId: z.string(),
        lang: z.enum(['en', 'ru']),
        text: z.string(),
        sourceSnapshot: z.string(),
        updatedBy: z.string(),
        updatedAt: z.number(),
      }),
    )
    .default([]),
  // The list of uploaded pictures. Their bytes travel only in the ZIP export (see archive.ts);
  // a plain JSON export lists them too, but its import has no bytes and leaves them out.
  files: z
    .array(
      z.object({
        id: z.string(),
        entityId: z.string(),
        fieldId: z.string(),
        mime: z.string(),
        size: z.number(),
        createdBy: z.string(),
        createdAt: z.number(),
      }),
    )
    .default([]),
  // Player Requests arrived after the first exports were made, so a file without them still imports.
  requests: z
    .array(
      z.object({
        id: z.string(),
        playerId: z.string(),
        subject: z.string(),
        status: z.enum(['open', 'resolved']),
        createdBy: z.string(),
        createdAt: z.number(),
        updatedAt: z.number(),
        resolvedAt: z.number().nullable(),
        messages: z.array(
          z.object({
            id: z.string(),
            authorId: z.string(),
            body: z.string(),
            createdAt: z.number(),
            // The pictures attached to the message, in their order. Like `files`, their bytes travel only in the ZIP.
            files: z.array(z.object({ id: z.string(), mime: z.string(), size: z.number(), createdBy: z.string(), createdAt: z.number() })).default([]),
          }),
        ),
      }),
    )
    .default([]),
  changes: z.array(
    z.object({
      entityId: z.string(),
      target: z.string(),
      key: z.string().nullable(),
      oldValue: z.unknown(),
      newValue: z.unknown(),
      userId: z.string(),
      at: z.number(),
    }),
  ),
  // The recorded Progression History (progression.ts). A file from before it has no list.
  progression: progressionExport.optional(),
});

export type SystemExport = z.infer<typeof exportSchema>;

export function buildExport(db: DB, id: string): SystemExport {
  const system = db.select().from(systems).where(eq(systems.id, id)).get()!;
  const strip = <T extends { systemId: string }>({ systemId: _c, ...rest }: T) => rest;
  const entityRows = db.select().from(entities).where(eq(entities.systemId, id)).all();
  const requestRows = db.select().from(requests).where(eq(requests.systemId, id)).orderBy(requests.createdAt).all();
  const changeRows = db.select().from(changes).where(eq(changes.systemId, id)).orderBy(changes.id).all();
  const messageRows = requestRows.length
    ? db
        .select()
        .from(requestMessages)
        .where(inArray(requestMessages.requestId, requestRows.map((r) => r.id)))
        .orderBy(requestMessages.createdAt, sql`rowid`)
        .all()
    : [];
  // Pictures that belong to no message (uploaded and never sent) are not part of the System.
  const pictureRows = db
    .select()
    .from(requestFiles)
    .where(and(eq(requestFiles.systemId, id), isNotNull(requestFiles.messageId)))
    .orderBy(requestFiles.position, sql`rowid`)
    .all();
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    schemaVersion: system.schemaVersion,
    system,
    members: db
      .select({ userId: users.id, username: users.username, displayName: users.displayName, role: members.role })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.systemId, id))
      .all(),
    campaigns: loadCampaigns(db, id),
    parties: loadParties(db, id),
    entities: entityRows.map(strip),
    links: db.select().from(links).where(eq(links.systemId, id)).all().map(strip),
    translations: entityRows.length
      ? db.select().from(translations).where(inArray(translations.entityId, entityRows.map((e) => e.id))).all()
      : [],
    files: db.select().from(files).where(eq(files.systemId, id)).orderBy(files.createdAt).all().map(strip),
    requests: requestRows.map((r) => ({
      ...strip(r),
      messages: messageRows
        .filter((m) => m.requestId === r.id)
        .map(({ requestId: _r, ...rest }) => ({
          ...rest,
          files: pictureRows
            .filter((f) => f.messageId === rest.id)
            .map((f) => ({ id: f.id, mime: f.mime, size: f.size, createdBy: f.createdBy, createdAt: f.createdAt })),
        })),
    })),
    changes: changeRows.map(({ id: _id, systemId: _c, ...rest }) => rest),
    progression: exportProgression(db, id, changeRows.map((c) => c.id)),
  };
}

/** The ids a restore keeps are used in page addresses and file names, so only plain ones are taken. */
const PLAIN_ID = /^[\w-]{1,64}$/;
const LOGIN_NAME = /^[\p{L}\p{N}_.-]{2,32}$/u;

type NewAccount = { id: string; username: string; displayName: string };

/**
 * Imports an export file as a System, in one of two ways.
 *
 * "copy" (the default): a brand-new System. Every system, campaign, party, entity, link, request,
 * message and picture id is replaced with a fresh one across the whole document, so references
 * inside values stay consistent and nothing collides with the System the export came from.
 * A member comes in only when their account is on this server.
 *
 * "restore": the same System again, for a server that does not hold it (a move to another server,
 * or a return from an export). Every id is kept, so page addresses and later imports point at the
 * same objects. It is refused, with nothing written, when the server already holds the System or
 * any object of the file. Only someone who already runs a System here may restore. Members come
 * back as people: an account with the same login name on this server is taken as the same person,
 * and a missing account is made again under its old id, without a password, for the DM to set one.
 *
 * Pictures come in only when their bytes are given (from a ZIP export): each is written to the
 * uploads folder under its id. A picture without bytes, or of a type we do not accept, is left
 * out, and a field that held it shows an empty frame.
 */
export function importSystem(
  db: DB,
  source: SystemExport,
  importerId: string,
  pictures?: { dir: string; bytes: Map<string, Uint8Array> },
  mode: ImportMode = 'copy',
): string {
  const restore = mode === 'restore';
  // The file as it came, for the check of a restore, which looks at every id the file names.
  const asSent = source;
  source = ownOnly(source);
  // Both kinds of import are for someone who already runs a System (same rule as system.create).
  if (!runsASystem(db, importerId))
    throw new TRPCError({ code: 'FORBIDDEN', message: restore ? 'Only a DM can restore a System' : 'Only a DM can import a System' });
  // A file from a newer version of the app holds data this version has no schemas for.
  try {
    assertKnownVersion(source.schemaVersion, 'This export');
  } catch (e) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: (e as Error).message });
  }
  const hasBytes = (f: { id: string; mime: string }) => !!IMAGE_TYPES[f.mime] && !!pictures?.bytes.has(f.id);
  const picturesIn = source.files.filter(hasBytes);
  // Pictures of request messages, at most as many per message as a message may carry.
  const messagePicturesIn = (m: SystemExport['requests'][number]['messages'][number]) => m.files.filter(hasBytes).slice(0, MAX_MESSAGE_PICTURES);
  const requestPictureIds = source.requests.flatMap((r) => r.messages.flatMap((m) => messagePicturesIn(m).map((f) => f.id)));
  const oldIds = [
    source.system.id,
    ...source.campaigns.map((c) => c.id),
    ...source.parties.map((p) => p.id),
    ...source.entities.map((e) => e.id),
    ...source.links.map((l) => l.id),
    ...source.requests.flatMap((r) => [r.id, ...r.messages.map((m) => m.id)]),
    ...picturesIn.map((f) => f.id),
    ...requestPictureIds,
  ];

  // Which ids change: all of them for a copy; for a restore only those of people who have
  // another account id on this server.
  const newIds = new Map<string, string>();
  let accounts: NewAccount[] = [];
  if (restore) {
    if (new Set(oldIds).size !== oldIds.length || !oldIds.every((id) => PLAIN_ID.test(id)))
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'This export file cannot be restored: its ids are damaged' });
    assertNotHere(db, asSent, [...asSent.files.filter(hasBytes).map((f) => f.id), ...requestPictureIds]);
    accounts = matchPeople(db, source, newIds);
  } else {
    for (const oldId of oldIds) newIds.set(oldId, nanoid());
  }
  let text = JSON.stringify(source);
  for (const [oldId, newId] of newIds) text = text.split(JSON.stringify(oldId)).join(JSON.stringify(newId));
  // A mention holds the id of its entry inside a text, where the pass above does not reach.
  text = text.replace(/data-mention=\\"([\w-]{1,64})\\"/g, (whole, id: string) => (newIds.has(id) ? `data-mention=\\"${newIds.get(id)}\\"` : whole));
  // So does a secret block: the players and parties of its audience (secret-html.ts).
  text = text.replace(/data-secret=\\"([\w:\- ]*)\\"/g, (_whole, value: string) => {
    const tokens = value.split(' ').map((token) => {
      const at = token.indexOf(':') + 1;
      return newIds.has(token.slice(at)) ? token.slice(0, at) + newIds.get(token.slice(at)) : token;
    });
    return `data-secret=\\"${tokens.join(' ')}\\"`;
  });
  const data = JSON.parse(text) as SystemExport;
  const newSystemId = data.system.id;

  const targetOf = (f: { id: string; mime: string }) => {
    const id = newIds.get(f.id) ?? f.id;
    return { id, bytes: pictures!.bytes.get(f.id)!, target: path.join(pictures!.dir, `${id}.${IMAGE_TYPES[f.mime]}`) };
  };
  const entityTargets = picturesIn.map(targetOf);
  // A request that is left out (see requestsComingIn) brings no pictures: nothing of it is written to disk.
  const coming = requestsComingIn(db, data, importerId, accounts);
  const requestTargets: (ReturnType<typeof targetOf> & { row: typeof requestFiles.$inferInsert })[] = [];
  source.requests.forEach((r, i) => {
    const request = data.requests[i]!;
    if (!coming.has(request.id)) return;
    r.messages.forEach((m, j) => {
      // The rows of the rewritten document, so the ids in them (picture, message, uploader) are the new ones.
      const byId = new Map(request.messages[j]!.files.map((f) => [f.id, f]));
      messagePicturesIn(m).forEach((f, position) => {
        const t = targetOf(f);
        const { createdBy, createdAt } = byId.get(t.id)!;
        requestTargets.push({
          ...t,
          row: { id: t.id, systemId: newSystemId, messageId: request.messages[j]!.id, position, mime: f.mime, size: t.bytes.length, createdBy, createdAt },
        });
      });
    });
  });
  const targets = [...entityTargets, ...requestTargets];
  // A restore writes pictures under ids that were used before, so a file may already lie there
  // (the uploads folder was copied over, say). The same picture is left as it is; another one stops the restore.
  const alreadyThere = new Set<string>();
  for (const t of targets) {
    if (!restore || !fs.existsSync(t.target)) continue;
    if (!Buffer.from(t.bytes).equals(fs.readFileSync(t.target)))
      throw new TRPCError({ code: 'CONFLICT', message: 'Not restored: another picture with the same id is already on this server. Nothing was changed.' });
    alreadyThere.add(t.target);
  }

  // The bytes are written first and taken away again if the database part fails.
  const rewritten = new Map(data.files.map((row) => [row.id, row]));
  const written: string[] = [];
  try {
    for (const { bytes, target } of targets) {
      if (alreadyThere.has(target)) continue;
      fs.mkdirSync(pictures!.dir, { recursive: true });
      fs.writeFileSync(target, bytes);
      written.push(target);
    }
    // The row of the rewritten document, so the ids in it (entity, uploader) are the new ones.
    const fileRows = entityTargets.map(({ id, bytes }) => ({ ...rewritten.get(id)!, systemId: newSystemId, size: bytes.length }));
    insertImport(db, data, importerId, fileRows, restore, accounts, coming, requestTargets.map((t) => t.row));
  } catch (e) {
    for (const f of written) fs.rmSync(f, { force: true });
    throw e;
  }
  return newSystemId;
}

/**
 * An export file can be edited by hand. Whatever in it points at an entry the file itself does not
 * hold (a link, a Russian text, a picture, a logged change) is left out, so that nothing of another
 * System on this server can be reached or written through an import. The recorded progression names
 * its change by its place in the list, so the places follow.
 */
function ownOnly(source: SystemExport): SystemExport {
  const own = new Set(source.entities.map((e) => e.id));
  const place = new Map<number, number>();
  const kept: SystemExport['changes'] = [];
  source.changes.forEach((c, i) => {
    if (!own.has(c.entityId)) return;
    place.set(i, kept.length);
    kept.push(c);
  });
  return {
    ...source,
    links: source.links.filter((l) => own.has(l.fromId) && own.has(l.toId)),
    translations: source.translations.filter((t) => own.has(t.entityId)),
    files: source.files.filter((f) => own.has(f.entityId)),
    changes: kept,
    progression: source.progression?.map((p) => ({ ...p, change: p.change === null ? null : (place.get(p.change) ?? null) })),
  };
}

/**
 * The requests of an import file that come in. A request belongs to a player's account: it comes in
 * when that account is on this server (or is made by this restore) and is not a DM of the new System
 * (the importer is one); otherwise it is left out, like the membership. `data` is the rewritten document.
 */
function requestsComingIn(db: Reader, data: SystemExport, importerId: string, accounts: NewAccount[]): Set<string> {
  const knownUsers = new Set([...db.select({ id: users.id }).from(users).all().map((u) => u.id), ...accounts.map((a) => a.id)]);
  const dms = new Set([importerId, ...data.members.filter((m) => m.role === 'dm' && knownUsers.has(m.userId)).map((m) => m.userId)]);
  return new Set(data.requests.filter((r) => knownUsers.has(r.playerId) && !dms.has(r.playerId)).map((r) => r.id));
}

export function runsASystem(db: Reader, userId: string) {
  return !!db
    .select({ systemId: members.systemId })
    .from(members)
    .where(and(eq(members.userId, userId), eq(members.role, 'dm')))
    .get();
}

/** Stops a restore when the server already holds the System or any object of the file. */
function assertNotHere(db: Reader, source: SystemExport, pictureIds: string[]) {
  const system = db.select().from(systems).where(eq(systems.id, source.system.id)).get();
  if (system)
    throw new TRPCError({
      code: 'CONFLICT',
      message: `Not restored: this System is already on this server, as "${system.name}". A restore keeps every id, so it works only on a server that does not hold the System. To get a second one beside it, import the file as a copy. Nothing was changed.`,
    });

  const holders = new Set<string>();
  // Looked up in parts: SQLite takes a limited number of values in one query.
  const find = (ids: string[], inSystems: (part: string[]) => string[]) => {
    for (let i = 0; i < ids.length; i += 500) for (const id of inSystems(ids.slice(i, i + 500))) holders.add(id);
  };
  const owned = (table: typeof campaigns | typeof parties | typeof entities | typeof links | typeof requests | typeof files | typeof requestFiles) =>
    (part: string[]) => db.select({ systemId: table.systemId }).from(table).where(inArray(table.id, part)).all().map((r) => r.systemId);
  find(source.campaigns.map((c) => c.id), owned(campaigns));
  find(source.parties.map((p) => p.id), owned(parties));
  find(source.entities.map((e) => e.id), owned(entities));
  find(source.links.map((l) => l.id), owned(links));
  find(source.requests.map((r) => r.id), owned(requests));
  // Entity pictures and request pictures lie in one folder under their ids, so both tables are asked for every picture.
  find(pictureIds, owned(files));
  find(pictureIds, owned(requestFiles));
  find(source.requests.flatMap((r) => r.messages.map((m) => m.id)), (part) =>
    db
      .select({ systemId: requests.systemId })
      .from(requestMessages)
      .innerJoin(requests, eq(requests.id, requestMessages.requestId))
      .where(inArray(requestMessages.id, part))
      .all()
      .map((r) => r.systemId),
  );
  if (!holders.size) return;
  const names = db.select({ name: systems.name }).from(systems).where(inArray(systems.id, [...holders])).all().map((s) => `"${s.name}"`);
  throw new TRPCError({
    code: 'CONFLICT',
    message: `Not restored: parts of this file are already on this server, in ${names.join(', ')}. A restore keeps every id, so it works only where none of them exists. Nothing was changed.`,
  });
}

/**
 * The people of a restored System. A member whose account id is on this server is that account.
 * Otherwise an account with the same login name is taken as the same person, and their old id is
 * mapped to it. Otherwise the account is made again under its old id. Returns the accounts to make.
 */
function matchPeople(db: Reader, source: SystemExport, newIds: Map<string, string>): NewAccount[] {
  const all = db.select({ id: users.id, username: users.username }).from(users).all();
  const ids = new Set(all.map((u) => u.id));
  const byName = new Map(all.map((u) => [u.username, u.id]));
  const accounts: NewAccount[] = [];
  for (const m of source.members) {
    if (ids.has(m.userId)) continue;
    const username = m.username.trim().toLowerCase();
    const same = byName.get(username);
    if (same) newIds.set(m.userId, same);
    else if (PLAIN_ID.test(m.userId) && LOGIN_NAME.test(username)) {
      accounts.push({ id: m.userId, username, displayName: m.displayName.trim().slice(0, 60) || username });
      ids.add(m.userId);
      byName.set(username, m.userId);
    }
  }
  return accounts;
}

function insertImport(
  db: DB,
  data: SystemExport,
  importerId: string,
  fileRows: (typeof files.$inferInsert)[],
  restore: boolean,
  accounts: NewAccount[],
  /** Ids of the requests that come in (requestsComingIn), and the rows of their pictures. */
  coming: Set<string>,
  requestFileRows: (typeof requestFiles.$inferInsert)[],
) {
  const newSystemId = data.system.id;
  db.transaction((tx) => {
    // An account made by a restore has no password: nobody can log in to it until a DM sets one.
    for (const a of accounts) tx.insert(users).values({ ...a, passwordHash: NO_PASSWORD, createdAt: Date.now() }).run();
    const knownUsers = new Set(tx.select({ id: users.id }).from(users).all().map((u) => u.id));
    const nameTaken = tx.select({ id: systems.id }).from(systems).where(eq(systems.name, data.system.name)).get();
    tx.insert(systems)
      .values({
        id: newSystemId,
        name: nameTaken ? `${data.system.name} (${restore ? 'restored' : 'imported'})` : data.system.name,
        schemaVersion: data.schemaVersion,
        settings: {
          cardFields: data.system.settings.cardFields ?? [],
          // A file from before the choice existed has none: the System then starts with the first choice.
          ...(data.system.settings.previewFields ? { previewFields: previewChoice(data.system.settings.previewFields) } : {}),
          ...(data.system.settings.inventoryColumns ? { inventoryColumns: data.system.settings.inventoryColumns } : {}),
          ...(data.system.settings.spellViews ? { spellViews: data.system.settings.spellViews } : {}),
          ...(data.system.settings.dmTable ? { dmTable: { columns: data.system.settings.dmTable.columns } } : {}),
          ...(data.system.settings.dmTableViews ? { dmTableViews: data.system.settings.dmTableViews } : {}),
          ...(data.system.settings.conditions ? { conditions: data.system.settings.conditions } : {}),
        },
        // A restored System is the same System, so it keeps its age; a copy is new.
        createdAt: restore ? data.system.createdAt : Date.now(),
      })
      .run();

    tx.insert(members).values({ systemId: newSystemId, userId: importerId, role: 'dm' }).run();
    for (const m of data.members)
      if (m.userId !== importerId && knownUsers.has(m.userId))
        tx.insert(members).values({ systemId: newSystemId, userId: m.userId, role: m.role }).onConflictDoNothing().run();

    for (const c of data.campaigns) {
      tx.insert(campaigns).values({ id: c.id, systemId: newSystemId, name: c.name, overview: cleanHtmlNoMentions(c.overview), createdAt: Date.now() }).run();
      for (const userId of c.memberIds)
        if (knownUsers.has(userId)) tx.insert(campaignMembers).values({ campaignId: c.id, userId }).onConflictDoNothing().run();
    }
    for (const p of data.parties) {
      tx.insert(parties).values({ id: p.id, systemId: newSystemId, campaignId: p.campaignId, name: p.name }).run();
      for (const userId of p.memberIds)
        if (knownUsers.has(userId)) tx.insert(partyMembers).values({ partyId: p.id, userId }).onConflictDoNothing().run();
    }
    for (const e of data.entities)
      tx.insert(entities)
        .values({ ...e, systemId: newSystemId, ownerId: e.ownerId && knownUsers.has(e.ownerId) ? e.ownerId : null })
        .run();
    for (const l of data.links) tx.insert(links).values({ ...l, systemId: newSystemId }).run();
    for (const t of data.translations) tx.insert(translations).values(t).run();
    const changeIds = data.changes.map(
      (c) =>
        tx
          .insert(changes)
          .values({ ...c, target: c.target as (typeof changes.$inferInsert)['target'], systemId: newSystemId })
          .returning({ id: changes.id })
          .get().id,
    );
    importProgression(tx, newSystemId, data.progression, changeIds, data.entities);
    for (const f of fileRows) tx.insert(files).values(f).run();
    // The file may be older than the schemas in the code: its data is brought up to date like any System.
    migrateSystem(tx, newSystemId, data.schemaVersion);
    // Mentions of what the file does not hold become plain text, and the index of mentions is written.
    settleSystem(tx, newSystemId);

    for (const { messages, ...r } of data.requests) {
      if (!coming.has(r.id)) continue;
      tx.insert(requests).values({ ...r, systemId: newSystemId }).run();
      // Cleaned again: an export file can be edited by hand, and message text is shown as it is stored.
      for (const { files: _pictures, ...m } of messages) tx.insert(requestMessages).values({ ...m, requestId: r.id, body: cleanHtmlNoMentions(m.body) }).run();
    }
    for (const f of requestFileRows) tx.insert(requestFiles).values(f).run();
  });
}

import { initTRPC, TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import type { DB } from './db';
import { campaignMembers, campaigns, members, partyMembers, parties, systems } from './db/schema';
import { previewOutside } from './schemas/preview';
import type { SessionUser } from './auth';
import { afterMutation, beforeMutation } from './live-updates';
import type { Viewer } from './visibility';

export type Ctx = {
  db: DB;
  user: SessionUser | null;
  /** The raw cookie token of the current session, if any. */
  token: string | null;
  /** Sets the session cookie, or clears it when given null. */
  setSession: (token: string | null) => void;
  /** The address of the caller, for the limit on failed logins (limits.ts). The tests' callers have none. */
  ip?: string;
  /** The log of the request (the server's own, at warn); the tests' callers have none. */
  log?: { warn: (fields: Record<string, unknown>, message: string) => void };
};

// isDev: false keeps server stack traces out of error responses in every environment.
const t = initTRPC.context<Ctx>().create({ isDev: false });

export const router = t.router;

/**
 * Live updates (task D1): every mutation passes here, so what it committed is told to the open
 * connections that may know (live-updates.ts). Nothing of it can fail or change the mutation.
 */
const base = t.procedure.use(async ({ ctx, type, path, getRawInput, next }) => {
  if (type !== 'mutation') return next();
  const was = await beforeMutation(ctx.db, path, getRawInput);
  const result = await next();
  afterMutation(ctx.db, path, was, result.ok ? result.data : undefined);
  return result;
});

export const publicProcedure = base;

export const authedProcedure = base.use(({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED' });
  return next({ ctx: { ...ctx, user: ctx.user } });
});

/**
 * Resolves the caller's role, campaigns and parties in a system.
 * A non-member gets NOT_FOUND, the same answer as for a system that does not exist.
 */
export function viewerFor(db: DB, userId: string, systemId: string): Viewer {
  const member = db
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.systemId, systemId), eq(members.userId, userId)))
    .get();
  if (!member) throw new TRPCError({ code: 'NOT_FOUND' });
  const partyIds = db
    .select({ id: parties.id })
    .from(partyMembers)
    .innerJoin(parties, eq(parties.id, partyMembers.partyId))
    .where(and(eq(parties.systemId, systemId), eq(partyMembers.userId, userId)))
    .all()
    .map((p) => p.id);
  const campaignIds = db
    .select({ id: campaigns.id })
    .from(campaignMembers)
    .innerJoin(campaigns, eq(campaigns.id, campaignMembers.campaignId))
    .where(and(eq(campaigns.systemId, systemId), eq(campaignMembers.userId, userId)))
    .all()
    .map((c) => c.id);
  // What another player receives of a character is the DM's choice for the System ("Preview fields").
  const settings = db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings;
  return { userId, role: member.role, campaignIds, partyIds, outside: { character: previewOutside(settings?.previewFields) } };
}

export function requireDm(viewer: Viewer): void {
  if (viewer.role !== 'dm') throw new TRPCError({ code: 'FORBIDDEN' });
}

// Giving a character to a player (task U14, PLAN.md 15.8). Who owns a character changes in three
// places besides `entity.setOwner`: when the DM makes a character for someone, when the DM puts a
// character on a player's invite link, and when someone joins with that link. Each change is one
// entry of the change log, like `entity.setOwner`, so the history shows it and live updates tell
// the former and the new owner at once. Nothing else about who may see the character changes.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from './db';
import { changes, entities, members } from './db/schema';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Reader = Pick<DB, 'select'>;

export const CHARACTER = 'character';

/** Only a member of the System may own one of its characters. */
export function checkOwner(db: Reader, systemId: string, ownerId: string): void {
  const member = db
    .select()
    .from(members)
    .where(and(eq(members.systemId, systemId), eq(members.userId, ownerId)))
    .get();
  if (!member) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a member of this system' });
}

/** A character of this System that is not deleted, or nothing. */
export function characterIn(db: Reader, systemId: string, id: string) {
  const row = db
    .select()
    .from(entities)
    .where(and(eq(entities.id, id), eq(entities.systemId, systemId), isNull(entities.deletedAt)))
    .get();
  return row && row.typeKey === CHARACTER ? row : undefined;
}

/** The character an invite link may carry: one of this System without an owner. */
export function checkInviteCharacter(db: Reader, systemId: string, id: string): string {
  const row = characterIn(db, systemId, id);
  if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
  if (row.ownerId) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This character already has an owner' });
  return row.id;
}

/**
 * Whoever joined with an invite link owns its character, if the character is still there and still
 * has no owner; otherwise the join works and gives nothing. The change is logged in the name of the
 * DM who made the link. Returns whether the character was given.
 */
export function giveOnJoin(tx: Tx, invite: { systemId: string; characterId: string | null; createdBy: string }, userId: string): boolean {
  if (!invite.characterId) return false;
  const row = characterIn(tx, invite.systemId, invite.characterId);
  if (!row || row.ownerId) return false;
  tx.update(entities).set({ ownerId: userId, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
  // As `logChange` of the entity routes writes it (not imported from there, which imports this file).
  tx.insert(changes)
    .values({ systemId: row.systemId, entityId: row.id, target: 'owner', key: null, oldValue: null, newValue: userId, userId: invite.createdBy, at: Date.now() })
    .run();
  return true;
}

/** Every character of the System with its owner, for the People tab of the DM. */
export function charactersWithOwners(db: Reader, systemId: string) {
  return db
    .select()
    .from(entities)
    .where(and(eq(entities.systemId, systemId), eq(entities.typeKey, CHARACTER), isNull(entities.deletedAt)))
    .orderBy(entities.name)
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      nameRu: row.nameRu,
      ownerId: row.ownerId,
      kind: typeof row.values.kind === 'string' ? row.values.kind : null,
    }));
}

// Spell lists (task S3). A spell is in a list through a link of kind `lists` from the list to the
// spell (PLAN.md section 2: relations are links).

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from './db';
import { entities, links } from './db/schema';
import { canSeeEntity, type Viewer } from './visibility';

export const SPELL_LIST = 'spelllist';
export const LISTS = 'lists';

type Reader = Pick<DB, 'select'>;
type Node = { id: string; systemId: string; typeKey: string };

const refuse = (message: string) => {
  throw new TRPCError({ code: 'BAD_REQUEST', message });
};

/** Refuses a link that is not a list to one of its spells, and a spell that is already in the list. */
export function checkListLink(db: Reader, kind: string, from: Node, to: Node): void {
  if (kind !== LISTS && from.typeKey !== SPELL_LIST && to.typeKey !== SPELL_LIST) return;
  if (kind !== LISTS) refuse('A spell list is linked to its spells with the kind "lists"');
  if (from.typeKey !== SPELL_LIST || to.typeKey !== 'spell') refuse('Only a spell list can list a spell');
  if (db.select().from(links).where(and(eq(links.fromId, from.id), eq(links.kind, LISTS), eq(links.toId, to.id))).get())
    refuse('This spell is already in the list');
}

/**
 * The lists each spell is in, as one viewer may know them: a list the viewer may not see (or that
 * is deleted) is not named, and nothing of it is returned.
 */
export function listsFor(db: Reader, systemId: string, viewer: Viewer): (spellId: string) => string[] {
  const visible = new Set(
    db
      .select()
      .from(entities)
      .where(and(eq(entities.systemId, systemId), eq(entities.typeKey, SPELL_LIST), isNull(entities.deletedAt)))
      .all()
      .filter((l) => canSeeEntity(viewer, l))
      .map((l) => l.id),
  );
  const bySpell = new Map<string, string[]>();
  for (const l of db.select().from(links).where(and(eq(links.systemId, systemId), eq(links.kind, LISTS))).all())
    if (visible.has(l.fromId)) bySpell.set(l.toId, [...(bySpell.get(l.toId) ?? []), l.fromId]);
  return (spellId) => bySpell.get(spellId) ?? [];
}

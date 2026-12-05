// The Preview of a character (PLAN.md 15.2): the DM's choice of what other players receive, and
// the two parts of it that are not sheet fields. The sheet fields of the choice are opened and
// closed by the visibility filter itself (visibility.ts, through `viewer.outside`).

import { eq } from 'drizzle-orm';
import { picksOf } from './classes';
import type { DB } from './db';
import { systems, users } from './db/schema';
import { PREVIEW_FIELDS, previewChoice, type PreviewFieldKey } from './schemas/preview';

export const PREVIEW_FIELD_KEYS = PREVIEW_FIELDS.map((f) => f.key) as [PreviewFieldKey, ...PreviewFieldKey[]];

/** The Preview fields the DM chose for a System, in the order of the list of possible ones. */
export function previewFieldsOf(db: Pick<DB, 'select'>, systemId: string): PreviewFieldKey[] {
  return previewChoice(db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings.previewFields);
}

/** Stores the choice. Whether the caller is the DM is checked by the caller of this function. */
export function setPreviewFields(db: DB, systemId: string, keys: readonly string[]): void {
  const system = db.select().from(systems).where(eq(systems.id, systemId)).get()!;
  db.update(systems).set({ settings: { ...system.settings, previewFields: previewChoice(keys) } }).where(eq(systems.id, systemId)).run();
}

/**
 * "Class and level" as plain text, for example "Wizard 5 / Rogue 2": the names of the classes and
 * their levels, never a subclass, a link or a class detail. A class the viewer may not see is not
 * named (`nameOf` answers null for it); when none can be named the level alone is told. A character
 * without chosen classes gives its typed-in Class, with the level when the text names none.
 */
export function classAndLevel(values: Record<string, unknown>, nameOf: (classId: string) => string | null): string | null {
  const level = typeof values.level === 'number' && Number.isFinite(values.level) ? values.level : null;
  const picks = picksOf(values.classes);
  if (picks.length) {
    const named = picks.flatMap((p) => {
      const name = nameOf(p.classId);
      return name ? [`${name} ${p.level}`] : [];
    });
    return named.length ? named.join(' / ') : `Level ${picks.reduce((sum, p) => sum + p.level, 0)}`;
  }
  const typed = typeof values.class === 'string' ? values.class.trim() : '';
  if (!typed) return level === null ? null : `Level ${level}`;
  // A typed class that already holds a number of its own ("Bard 3 / Monk 1") is left as it is.
  return level === null || /\b\d+\b/.test(typed) ? typed : `${typed} ${level}`;
}

/**
 * The parts of the Preview that are not sheet fields. It is the same for every viewer who may see
 * the character: what the DM ticked, so the owner and the DM see on the Preview page what others
 * receive. A part that is not ticked is not in the answer.
 */
export function previewOf(
  db: DB,
  row: { systemId: string; ownerId: string | null; values: Record<string, unknown> },
  nameOf: (classId: string) => string | null,
) {
  const fields = previewFieldsOf(db, row.systemId);
  const out: { fields: PreviewFieldKey[]; playerName?: string | null; classLevel?: string | null } = { fields };
  // The display name of the owner's account, and nothing else of the account.
  if (fields.includes('player'))
    out.playerName = row.ownerId ? (db.select({ name: users.displayName }).from(users).where(eq(users.id, row.ownerId)).get()?.name ?? null) : null;
  if (fields.includes('class')) out.classLevel = classAndLevel(row.values, nameOf);
  return out;
}

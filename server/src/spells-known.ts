// The spells a character knows (tasks S4 and U7): the data of Character –knows→ Spell links, and
// what the Spells Known page reads of each spell. Like the inventory (inventory.ts), the data lives
// on the link and every change is one logged, undoable link change.

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { entities } from './db/schema';
import { allFields, type EntitySchema } from './schemas/types';
import { filterSchema, type Viewer } from './visibility';

type EntityRow = typeof entities.$inferSelect;
type Data = Record<string, unknown>;

export const KNOWS = 'knows';

/** The pages of the character sheet that belong to the spells: the full list, and today's list with the slots (U12). */
export const SPELL_PAGES = ['spells', 'memorization'];

/** The spell slot pools of the Spellcasting module: `slots_1`, `slots_2`… */
export const SLOT_FIELD = /^slots_[1-9]$/;

const knowsData = z
  .object({
    // Absent means known: a spell on the list is known unless it is marked otherwise.
    known: z.boolean().optional(),
    memorized: z.boolean().optional(),
    // The class, feature or item the spell comes from.
    source: z.string().trim().max(80).optional(),
    // `note`, as on an owned item: the Chronica import already wrote it on known spells.
    note: z.string().max(2000).optional(),
    // The slots this spell fills today: one circle per slot it was cast into (U12). Written by Cast,
    // Regain and "New day" only (memorization.ts), never through a change of the link.
    cast: z.array(z.number().int().min(1).max(9)).max(99).optional(),
  })
  .strict();

export type KnowsData = z.infer<typeof knowsData>;

/** The data of a `knows` link after a change, checked; defaults and empty texts are not stored. */
export function checkKnowsData(next: Data): Data {
  const parsed = knowsData.safeParse(next);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new TRPCError({ code: 'BAD_REQUEST', message: `Spell data: ${issue?.path.join('.') || issue?.code}: ${issue?.message}` });
  }
  const data: Data = { ...parsed.data };
  if (data.known === true) delete data.known;
  if (data.memorized === false) delete data.memorized;
  if (Array.isArray(data.cast)) {
    if (data.cast.length) data.cast = [...(data.cast as number[])].sort((a, b) => a - b);
    else delete data.cast;
  }
  for (const key of ['source', 'note'] as const) if (typeof data[key] === 'string' && !(data[key] as string).trim()) delete data[key];
  return data;
}

/**
 * What a row of the Spells Known page shows beside the name: casting time, Concentration and
 * Ritual. Built from the values the viewer may see, so a closed field is null or empty.
 */
export function knownSpellInfo(values: Data) {
  const castingTime = Array.isArray(values.casting_time) ? values.casting_time.filter((t): t is string => typeof t === 'string') : [];
  const concentration = values.concentration === 'Yes' ? true : values.concentration === 'No' ? false : null;
  const ritual = typeof values.ritual === 'boolean' ? values.ritual : null;
  return { castingTime, concentration, ritual };
}

/**
 * Whether another player who sees a character from outside may see its spell pages: the DM opened
 * a part of Spells Known or Memorization to them on this character. Only then do they receive its spells.
 */
export function spellsPageOpen(schema: EntitySchema, row: EntityRow, viewer: Viewer): boolean {
  const outside = new Set(schema.outside ?? []);
  const { schema: seen } = filterSchema(schema, row, viewer);
  const page = { ...seen, groups: seen.groups.filter((g) => !!g.page && SPELL_PAGES.includes(g.page)) };
  return allFields(page).some((f) => !outside.has(f.id));
}

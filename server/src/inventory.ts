// The data of a character's items (Character –owns→ Item links, PLAN 4.2): how many, equipped,
// attuned, which container, notes, and the overrides of this one copy. Known spells have their own
// check (spells-known.ts); link data of other kinds stays free-form.

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { entities } from './db/schema';
import { checkValue } from './routers/entity';
import { effectiveSchema } from './schemas';
import { allFields, type SchemaField } from './schemas/types';
import { checkKnowsData, KNOWS } from './spells-known';
import { filterSchema, type Viewer } from './visibility';

type EntityRow = typeof entities.$inferSelect;
type Data = Record<string, unknown>;

export const OWNS = 'owns';

/** The fields of an item that one copy may give its own value: what a person types in, not pictures or formulas. */
const OVERRIDABLE = new Set(['text', 'longtext', 'richtext', 'number', 'boolean', 'select', 'list']);

const overrides = z
  .object({
    name: z.string().trim().max(200).optional(),
    nameRu: z.string().trim().max(200).optional(),
    values: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const ownsData = z
  .object({
    quantity: z.number().int().min(0).max(9999).optional(),
    equipped: z.boolean().optional(),
    attuned: z.boolean().optional(),
    container: z.string().trim().max(80).optional(),
    note: z.string().max(2000).optional(),
    overrides: overrides.optional(),
  })
  .strict();

export type OwnsData = z.infer<typeof ownsData>;

const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

/** The fields of the item this viewer may see. */
function visibleItemFields(item: EntityRow, viewer: Viewer): SchemaField[] {
  const schema = effectiveSchema(item.typeKey, item.modules, item.customSchema);
  return schema ? filterSchema(schema, item, viewer).visibleFields : [];
}

/**
 * The data of a link after a change. `patch` names only what changes; a key set to null is
 * removed. For an `owns` link the result is checked: its shape, and each overridden value
 * against the field of the item it overrides, which must be one the caller may see. Overrides
 * of fields hidden from the caller stay as they were, as the caller never received them.
 */
export function nextLinkData(kind: string, stored: Data, patch: Data, item: EntityRow, viewer: Viewer): Data {
  const next: Data = { ...stored };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  // A known spell has its own data (spells-known.ts).
  if (kind === KNOWS) {
    // Which slots a spell fills is written by Cast, Regain and "New day" (memorization.ts).
    if ('cast' in patch) throw bad('A spell goes into a slot with Cast and leaves it with Regain');
    return checkKnowsData(next);
  }
  if (kind !== OWNS) return next;

  if ('overrides' in patch) {
    const parsed = overrides.safeParse(patch.overrides ?? {});
    if (!parsed.success) throw bad('Overrides must hold a name, a Russian name and field values only');
    const visible = new Map(visibleItemFields(item, viewer).filter((f) => !f.serverOnly).map((f) => [f.id, f]));
    const values: Data = {};
    for (const [id, raw] of Object.entries(parsed.data.values ?? {})) {
      const field = visible.get(id);
      if (!field || !OVERRIDABLE.has(field.type)) throw bad(`The item has no field ${id}`);
      const empty = raw === null || raw === '' || (Array.isArray(raw) && !raw.length);
      const value = empty ? null : checkValue(field, raw);
      if (value !== null) values[id] = value;
    }
    const known = new Set(allFields(effectiveSchema(item.typeKey, item.modules, item.customSchema)!).map((f) => f.id));
    const old = (stored.overrides as OwnsData['overrides'])?.values ?? {};
    for (const [id, value] of Object.entries(old)) if (!visible.has(id) && known.has(id)) values[id] = value;
    const out: NonNullable<OwnsData['overrides']> = {};
    if (parsed.data.name) out.name = parsed.data.name;
    if (parsed.data.nameRu) out.nameRu = parsed.data.nameRu;
    if (Object.keys(values).length) out.values = values;
    if (Object.keys(out).length) next.overrides = out;
    else delete next.overrides;
  }

  const parsed = ownsData.safeParse(next);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw bad(`Item data: ${issue?.path.join('.') || issue?.code}: ${issue?.message}`);
  }
  const data: Data = { ...parsed.data };
  // An empty container or note is no container or note.
  for (const key of ['container', 'note'] as const) if (data[key] === '') delete data[key];
  return data;
}

/** The data of a link as this viewer may receive it: no override of an item field the viewer may not see. */
export function linkDataFor(kind: string, data: Data, item: EntityRow, viewer: Viewer): Data {
  const values = kind === OWNS ? (data.overrides as OwnsData['overrides'])?.values : undefined;
  if (!values) return data;
  const visible = new Set(visibleItemFields(item, viewer).map((f) => f.id));
  const seen = Object.fromEntries(Object.entries(values).filter(([id]) => visible.has(id)));
  const { values: _all, ...rest } = data.overrides as NonNullable<OwnsData['overrides']>;
  const shown = Object.keys(seen).length ? { ...rest, values: seen } : rest;
  const { overrides: _o, ...others } = data;
  return Object.keys(shown).length ? { ...others, overrides: shown } : others;
}

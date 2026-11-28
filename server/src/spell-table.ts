// The spell table (task S2, PLAN 4.3): the spell properties the table can show as columns and filter
// by, and the saved views. A view is a name, the columns in order, the filters, the sort order and
// optionally a grouping. Three views are built in (from the owner's Obsidian file
// `Spell Compendium.base`); the DM saves more for the whole System, kept in its settings like the
// card fields and the inventory columns, so they travel with the export.

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { DB } from './db';
import { systems, type SpellViewSetting } from './db/schema';
import { spell } from './schemas/library';
import { allFields } from './schemas/types';
import { EVERYONE, filterSchema, type Viewer } from './visibility';

/**
 * The spell fields the table shows beside the columns every viewer has (Circle, Casting, School,
 * Available to, Characters), in the order of the spell page. Each key is the id of a spell field.
 */
export const SPELL_TABLE_KEYS = [
  'domain',
  'access_tier',
  'casting_time',
  'ritual',
  'components',
  'range',
  'duration',
  'concentration',
  'drop_effect',
  'attack_save',
  'result_template',
  'incapacitation',
  'caster_check',
  'dodge_parry',
  'specialization',
  'l33tness',
  'scarcity',
  'legality',
  'scroll_cost',
  'status',
] as const;
type SpellTableKey = (typeof SPELL_TABLE_KEYS)[number];

/** The columns and filters of the browser that are not spell properties (web/src/components/libraries.tsx). */
const BASE_COLUMNS = ['circle', 'action', 'school', 'available_to', 'holders'];
const BASE_FILTERS = ['circle', 'action', 'school', 'available_to', 'list', 'character'];
const GROUPINGS = ['circle', 'school', 'list'] as const;

/** A property of the table: its label, type and, for a choice, its options in the order of the scale. */
export type SpellProperty = { key: SpellTableKey; label: string; type: string; options: string[] };

const PROPERTIES: SpellProperty[] = (() => {
  const fields = new Map(allFields(spell).map((f) => [f.id, f]));
  return SPELL_TABLE_KEYS.map((key) => {
    const f = fields.get(key)!;
    return { key, label: f.label, type: f.type, options: (f.options ?? []).map((o) => o.value) };
  });
})();

/**
 * The properties this viewer may see on a spell as the schema sets them (L33tness and Status are
 * DM-only). Only these become columns or filters for the viewer. A field the DM closed on one spell
 * only is absent from that spell's row (spellTableValues), so its cell is simply empty.
 */
export function spellPropertiesFor(viewer: Viewer): SpellProperty[] {
  const open = new Set(filterSchema(spell, { ownerId: null, campaignIds: [], visibility: EVERYONE, fieldVisibility: {} }, viewer).visibleFields.map((f) => f.id));
  return PROPERTIES.filter((p) => open.has(p.key));
}

/**
 * The values of the table properties of a spell, read from the values this viewer may see (the
 * output of the visibility filter), so a field hidden from the viewer is simply absent.
 */
export function spellTableValues(seen: Record<string, unknown>): Partial<Record<SpellTableKey, string | string[] | boolean>> {
  const out: Partial<Record<SpellTableKey, string | string[] | boolean>> = {};
  for (const key of SPELL_TABLE_KEYS) {
    const v = seen[key];
    if (typeof v === 'boolean') out[key] = v;
    else if (typeof v === 'string' && v.trim()) out[key] = v.trim();
    else if (Array.isArray(v)) {
      const several = v.filter((x): x is string => typeof x === 'string' && !!x);
      if (several.length) out[key] = several;
    }
  }
  return out;
}

// ---------- Views ----------

export type SpellView = SpellViewSetting & { builtIn: boolean };

type BuiltIn = Omit<SpellViewSetting, 'id'> & { id: string; dmOnly?: boolean };

/** The views of `Spell Compendium.base`. Their ids cannot be taken by a saved view (saved ids are nanoids). */
const BUILT_IN: BuiltIn[] = [
  {
    id: 'all',
    name: 'All spells',
    columns: [
      'circle',
      'school',
      'domain',
      'l33tness',
      'scarcity',
      'available_to',
      'casting_time',
      'ritual',
      'components',
      'duration',
      'concentration',
      'range',
      'attack_save',
      'specialization',
      'scroll_cost',
      'status',
    ],
    filters: {},
    // L33tness ascends from S, the first option of its scale.
    sort: [
      { key: 'l33tness', down: false },
      { key: 'circle', down: false },
    ],
    grouping: null,
  },
  {
    id: 'by-level',
    name: 'By level',
    columns: ['school', 'l33tness', 'casting_time', 'duration', 'range', 'status'],
    filters: {},
    sort: [],
    grouping: 'circle',
  },
  {
    id: 'drafts',
    name: 'Drafts to assess',
    dmOnly: true,
    columns: [
      'circle',
      'school',
      'available_to',
      'legality',
      'access_tier',
      'casting_time',
      'concentration',
      'drop_effect',
      'result_template',
      'incapacitation',
      'caster_check',
      'dodge_parry',
    ],
    filters: { status: 'draft' },
    sort: [{ key: 'circle', down: false }],
    grouping: null,
  },
];

function storedViews(db: Pick<DB, 'select'>, systemId: string): SpellViewSetting[] {
  return db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings.spellViews ?? [];
}

/**
 * The views this viewer may use: the built-in ones, then those the DM saved, by name. A column,
 * filter or sort on a property the viewer may not see is left out of every view sent to them.
 */
export function spellViewsFor(db: Pick<DB, 'select'>, systemId: string, viewer: Viewer): SpellView[] {
  const hidden = new Set<string>(SPELL_TABLE_KEYS.filter((k) => !spellPropertiesFor(viewer).some((p) => p.key === k)));
  const narrow = (v: SpellViewSetting, builtIn: boolean): SpellView => ({
    id: v.id,
    name: v.name,
    builtIn,
    columns: v.columns.filter((c) => !hidden.has(c)),
    filters: Object.fromEntries(Object.entries(v.filters).filter(([k]) => !hidden.has(k))),
    sort: v.sort.filter((s) => !hidden.has(s.key)),
    grouping: v.grouping,
  });
  const saved = [...storedViews(db, systemId)].sort((a, b) => a.name.localeCompare(b.name));
  return [
    ...BUILT_IN.filter((v) => !v.dmOnly || viewer.role === 'dm').map(({ dmOnly: _dmOnly, ...v }) => narrow(v, true)),
    ...saved.map((v) => narrow(v, false)),
  ];
}

const COLUMN_KEYS = [...BASE_COLUMNS, ...SPELL_TABLE_KEYS];
const FILTER_KEYS = [...BASE_FILTERS, ...SPELL_TABLE_KEYS];
const SORT_KEYS = ['name', ...COLUMN_KEYS];

const viewName = z.string().trim().min(1).max(60);
/** What the DM saves: the current columns, filters, sort and grouping of the table. */
export const spellViewInput = z.object({
  name: viewName,
  columns: z
    .array(z.string().refine((k) => COLUMN_KEYS.includes(k)))
    .max(COLUMN_KEYS.length)
    .transform((cols) => [...new Set(cols)]),
  filters: z
    .record(z.string(), z.string().min(1).max(200))
    .refine((f) => Object.keys(f).every((k) => FILTER_KEYS.includes(k)) && Object.keys(f).length <= FILTER_KEYS.length),
  sort: z
    .array(z.object({ key: z.string().refine((k) => SORT_KEYS.includes(k)), down: z.boolean() }))
    .max(5),
  grouping: z.enum(GROUPINGS).nullable(),
});

/** The views of an export file: what a saved view was when it was stored. */
export const spellViewSetting = spellViewInput.extend({ id: z.string().min(1).max(40) });

function writeViews(db: DB, systemId: string, change: (views: SpellViewSetting[]) => SpellViewSetting[]) {
  const system = db.select().from(systems).where(eq(systems.id, systemId)).get()!;
  const spellViews = change(system.settings.spellViews ?? []);
  db.update(systems).set({ settings: { ...system.settings, spellViews } }).where(eq(systems.id, systemId)).run();
}

export function saveSpellView(db: DB, systemId: string, view: z.infer<typeof spellViewInput>): string {
  const id = nanoid();
  writeViews(db, systemId, (views) => [...views, { id, ...view }]);
  return id;
}

/** Renames or removes a saved view; a built-in view is no saved view, so it is not found. */
export function changeSpellView(db: DB, systemId: string, id: string, name: string | null) {
  if (!storedViews(db, systemId).some((v) => v.id === id)) throw new TRPCError({ code: 'NOT_FOUND' });
  writeViews(db, systemId, (views) => (name === null ? views.filter((v) => v.id !== id) : views.map((v) => (v.id === id ? { ...v, name } : v))));
}

export { viewName as spellViewName };

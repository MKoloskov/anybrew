// The saved views of the DM summary table (task D3, PLAN 4.6). A view is a name, the columns in their
// order and the rows: the filters of the Characters page (the kind tab, the ticked tags, the campaign
// and "No owner"; not the name search). The views are kept in the System's settings like those of the
// spell table (spell-table.ts), are shared by all DMs of the System and travel with the export. While
// none is saved, three start views are offered. Only the DM reads or changes them: the procedures check
// the role, and nothing of them is in what a player receives.

import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import type { DB } from './db';
import { systems, type DmTableViewSetting } from './db/schema';
import { dmTableColumnOptions } from './dm-table';

export type DmTableView = DmTableViewSetting & { start: boolean };

const ALL_ROWS: DmTableViewSetting['filters'] = { tab: 'all', tags: [], campaign: '', noOwner: false };
const PCS: DmTableViewSetting['filters'] = { ...ALL_ROWS, tab: 'pc' };

/**
 * The start views, offered while no view is saved. Their ids are no nanoids, so no saved view takes one.
 * Combat: every character, as foes fight too; Travel and Downtime: the player characters.
 */
export const START_VIEWS: DmTableViewSetting[] = [
  {
    id: 'combat',
    name: 'Combat',
    columns: ['hp', 'hp_max', 'hp_temp', 'ac', 'initiative', 'conditions', 'concentration', 'death_success', 'death_fail'],
    filters: ALL_ROWS,
  },
  {
    id: 'travel',
    name: 'Travel',
    columns: ['level', 'hp', 'hp_max', 'speed_walk', 'passive_perception', 'skill_survival', 'hit_dice', 'exhaustion'],
    filters: PCS,
  },
  {
    id: 'downtime',
    name: 'Downtime',
    columns: ['level', 'status', 'money', 'hit_dice', 'inspiration', 'attuned', 'exhaustion'],
    filters: PCS,
  },
];

const known = () => new Set(dmTableColumnOptions().map((c) => c.key));

function stored(db: Pick<DB, 'select'>, systemId: string): DmTableViewSetting[] {
  return db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings.dmTableViews ?? [];
}

/**
 * The views of a System: those saved, by name, or the start views while none is saved. A column whose
 * field no longer exists is left out. Only for the DM: the caller checks the role before.
 */
export function dmTableViewsOf(db: Pick<DB, 'select'>, systemId: string): DmTableView[] {
  const keys = known();
  const saved = [...stored(db, systemId)].sort((a, b) => a.name.localeCompare(b.name));
  const views = saved.length ? saved.map((v) => ({ ...v, start: false })) : START_VIEWS.map((v) => ({ ...v, start: true }));
  return views.map((v) => ({ ...v, columns: v.columns.filter((key) => keys.has(key)) }));
}

const viewName = z.string().trim().min(1).max(60);

/** What the DM saves: the columns of the table and the filters of the page as they stand. */
export const dmTableViewInput = z.object({
  name: viewName,
  columns: z
    .array(z.string().max(100))
    .max(400)
    .transform((cols) => [...new Set(cols)]),
  filters: z.object({
    tab: z.enum(['all', 'pc', 'npc', 'aux']),
    tags: z.array(z.string().max(500)).max(100),
    // A campaign id, "none" for the characters outside every campaign, or "" for all.
    campaign: z.string().max(64),
    noOwner: z.boolean(),
  }),
});

/** The views of an export file: what a saved view was when it was stored. */
export const dmTableViewSetting = dmTableViewInput.extend({ id: z.string().min(1).max(40) });

function checkColumns(columns: string[]) {
  const keys = known();
  if (columns.some((key) => !keys.has(key))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a column of the table' });
}

function writeViews(db: DB, systemId: string, change: (views: DmTableViewSetting[]) => DmTableViewSetting[]) {
  const system = db.select().from(systems).where(eq(systems.id, systemId)).get()!;
  const dmTableViews = change(system.settings.dmTableViews ?? []);
  db.update(systems).set({ settings: { ...system.settings, dmTableViews } }).where(eq(systems.id, systemId)).run();
}

/** Saves the table as a new view; returns its id. */
export function saveDmTableView(db: DB, systemId: string, view: z.infer<typeof dmTableViewInput>): string {
  checkColumns(view.columns);
  const id = nanoid();
  writeViews(db, systemId, (views) => [...views, { id, ...view }]);
  return id;
}

/** A saved view, or NOT_FOUND: a start view is no saved view, so it cannot be renamed, overwritten or deleted. */
function assertSaved(db: DB, systemId: string, id: string) {
  if (!stored(db, systemId).some((v) => v.id === id)) throw new TRPCError({ code: 'NOT_FOUND' });
}

export function renameDmTableView(db: DB, systemId: string, id: string, name: string) {
  assertSaved(db, systemId, id);
  writeViews(db, systemId, (views) => views.map((v) => (v.id === id ? { ...v, name } : v)));
}

/** Puts the table as it stands now into a saved view, under its own name. */
export function overwriteDmTableView(db: DB, systemId: string, id: string, view: Omit<z.infer<typeof dmTableViewInput>, 'name'>) {
  assertSaved(db, systemId, id);
  checkColumns(view.columns);
  writeViews(db, systemId, (views) => views.map((v) => (v.id === id ? { ...v, columns: view.columns, filters: view.filters } : v)));
}

export function deleteDmTableView(db: DB, systemId: string, id: string) {
  assertSaved(db, systemId, id);
  writeViews(db, systemId, (views) => views.filter((v) => v.id !== id));
}

export { viewName as dmTableViewName };

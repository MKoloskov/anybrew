// The columns of the inventory table (task I2, PLAN 4.2): which item fields show beside the name of
// each item a character owns. One choice of the DM for the whole System, kept in its settings like
// the card fields of the character list.

import { eq } from 'drizzle-orm';
import type { DB } from './db';
import { systems } from './db/schema';
import { item } from './schemas/library';
import { allFields } from './schemas/types';

/** What the DM can show as a column, in the order the columns appear. Each key is the id of an item field. */
export const INVENTORY_COLUMNS = [
  { key: 'weight', label: 'Weight' },
  { key: 'value', label: 'Value' },
  { key: 'scarcity', label: 'Scarcity' },
  { key: 'itype', label: 'Type' },
] as const;
export type InventoryColumnKey = (typeof INVENTORY_COLUMNS)[number]['key'];
export const INVENTORY_COLUMN_KEYS = INVENTORY_COLUMNS.map((c) => c.key) as [InventoryColumnKey, ...InventoryColumnKey[]];

/** The columns the DM chose for a System, in the order of the list of possible ones. */
export function inventoryColumnsOf(db: Pick<DB, 'select'>, systemId: string): InventoryColumnKey[] {
  const chosen = db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings.inventoryColumns ?? [];
  return INVENTORY_COLUMN_KEYS.filter((key) => chosen.includes(key));
}

/** The choices of the DM, with the labels of the options of a choice field (Scarcity) so the browser can name a value. */
export function inventoryColumnOptions() {
  const fields = new Map(allFields(item).map((f) => [f.id, f]));
  return INVENTORY_COLUMNS.map((c) => ({ key: c.key, label: c.label, type: fields.get(c.key)!.type, options: fields.get(c.key)!.options ?? [] }));
}

/**
 * The values of the column fields of an item, read from the values this viewer may see (the output
 * of the visibility filter), so a field hidden from the viewer is simply absent. The weight is sent
 * even when it is not a column: the carried weight is counted from it.
 */
export function itemColumnValues(seen: Record<string, unknown>): Partial<Record<InventoryColumnKey, number | string>> {
  const out: Partial<Record<InventoryColumnKey, number | string>> = {};
  for (const key of INVENTORY_COLUMN_KEYS) {
    const v = seen[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (typeof v === 'string' && v.trim()) out[key] = v.trim();
  }
  return out;
}

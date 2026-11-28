// Class table values that feed sheet fields (task C1). On a class document the DM says which column
// of the class table fills which field of the character sheet; when a character's classes or levels
// change, each mapped field is set from the line of the table for the new level.

import { tableRowFor } from './classes';
import { listModules, getSchema } from './schemas';
import { allFields, findField, type EntitySchema, type SchemaGroup } from './schemas/types';

/** The field of a class document that holds its mapping: a table of (column heading, sheet field id). */
export const CLASS_FILLS = 'class_fills';
export const CLASS_FILLS_COLUMNS = ['Table column', 'Sheet field'];

/** Fields that classes already set in their own way, so a table column cannot fill them. */
const OWN_WAY = new Set(['level', 'hit_dice']);

export type FillableField = { id: string; label: string; type: 'number' | 'pool'; module: string | null };

const fieldsOf = (groups: SchemaGroup[], module: string | null): FillableField[] =>
  allFields({ key: '', name: '', plural: '', playerCreatable: false, groups })
    .filter((f) => (f.type === 'number' || f.type === 'pool') && !OWN_WAY.has(f.id))
    .map((f) => ({ id: f.id, label: f.label, type: f.type as 'number' | 'pool', module }));

/** The number and pool fields of the character sheet and its modules that a class table may fill. */
export function fillableFields(): FillableField[] {
  return [
    ...fieldsOf(getSchema('character')!.groups, null),
    ...listModules('character').flatMap((m) => fieldsOf(m.groups, m.name)),
  ];
}

/** The mapping stored on a class document, without rows that name no column or no fillable field. */
export function fillsOf(values: Record<string, unknown>): { column: string; field: string }[] {
  const table = values[CLASS_FILLS] as { rows?: unknown } | undefined;
  if (!table || !Array.isArray(table.rows)) return [];
  const known = new Set(fillableFields().map((f) => f.id));
  return (table.rows as unknown[])
    .filter((r): r is string[] => Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string')
    .map((r) => ({ column: r[0]!.trim(), field: r[1]!.trim() }))
    .filter((r) => r.column && known.has(r.field));
}

/**
 * What a DM with an empty mapping is offered: columns headed like spell slot columns
 * ("1st", "2nd-circle slots", "3rd level"…) for the spell slot field of that circle, when the sheet has one.
 */
export function proposeFills(table: unknown): { column: string; field: string }[] {
  const columns = (table as { columns?: unknown } | null)?.columns;
  if (!Array.isArray(columns)) return [];
  const known = new Set(fillableFields().map((f) => f.id));
  const out: { column: string; field: string }[] = [];
  for (const column of columns.slice(1)) {
    const m = typeof column === 'string' ? /^\s*([1-9])(st|nd|rd|th)\b/i.exec(column) : null;
    const field = m ? `slots_${m[1]}` : '';
    if (m && known.has(field) && !out.some((o) => o.field === field)) out.push({ column: column.trim(), field });
  }
  return out;
}

const NUMBER = /^[+-]?\d+(\.\d+)?$/;

/**
 * The fields a character's classes fill, and the new value of each: a number field gets the number,
 * a pool gets it as its maximum, with the current value kept or lowered to the new maximum. Several
 * classes that fill the same field add up. A field the sheet does not have, a cell that is not a
 * number, and a column that no class maps change nothing.
 */
export function classFills(
  schema: EntitySchema,
  values: Record<string, unknown>,
  classes: { values: Record<string, unknown>; level: number }[],
): { fieldId: string; value: unknown }[] {
  const sums = new Map<string, number>();
  for (const c of classes) {
    const line = tableRowFor(c.values.table, c.level);
    for (const fill of fillsOf(c.values)) {
      const cell = line.find((l) => l.column.trim().toLowerCase() === fill.column.toLowerCase())?.value;
      if (cell === undefined || !NUMBER.test(cell)) continue;
      sums.set(fill.field, (sums.get(fill.field) ?? 0) + Number(cell));
    }
  }
  const out: { fieldId: string; value: unknown }[] = [];
  for (const [fieldId, sum] of sums) {
    const field = findField(schema, fieldId);
    if (field?.type === 'number') out.push({ fieldId, value: sum });
    else if (field?.type === 'pool') {
      // A pool holds whole numbers from 0 to 999.
      if (!Number.isInteger(sum) || sum < 0 || sum > 999) continue;
      const pool = values[fieldId] as { cur?: number } | undefined;
      out.push({ fieldId, value: { cur: typeof pool?.cur === 'number' ? Math.min(pool.cur, sum) : sum, max: sum } });
    }
  }
  return out;
}

/** The fields that the classes of a character fill, for the "from class" mark of the sheet. */
export function filledBy(values: Record<string, unknown>): string[] {
  return [...new Set(fillsOf(values).map((f) => f.field))];
}

// The DM summary table of the Characters page (task D2, PLAN 4.6): one row per character, one column
// per chosen field of the character sheet or of its modules. Each cell is the field itself, edited
// through entity.setField like on the sheet; the table holds no copy of the data. The DM's choice of
// columns is one value in the System's settings, like the inventory columns, and travels with the
// export. It is the table without a view; the saved views (D3) are in dm-table-views.ts.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import type { ShownStat } from './combat';
import type { DB } from './db';
import { entities, systems, type DmTableSetting } from './db/schema';
import { getSchema, listModules } from './schemas';
import { findField, type FieldType, type SchemaField, type SchemaGroup } from './schemas/types';
import type { Viewer } from './visibility';
import { toDto } from './routers/entity';

/** The kinds of fields that fit in a cell: numbers, short texts, choices, tick boxes, pools and computed values. */
const CELL_TYPES = new Set<FieldType>(['number', 'text', 'select', 'boolean', 'pips', 'pool', 'computed']);

/** The columns of a System whose DM has not chosen yet: level, hit points, armor class and the six abilities. */
export const DEFAULT_DM_TABLE_COLUMNS = ['level', 'hp', 'hp_max', 'ac', 'str', 'dex', 'con', 'int', 'wis', 'cha'];

export type DmTableColumn = {
  key: string;
  /** The full name, as the column chooser shows it. */
  label: string;
  /** A short heading for the table, such as "STR" or "AC". */
  short: string;
  /** Where the field lives: the section of the sheet, or the module that brings it. */
  section: string;
  /** The module a character needs to have the field, or null for the base sheet. */
  module: string | null;
  type: FieldType;
  options?: { value: string; label: string }[];
  max?: number;
  signed?: boolean;
  /** A field of several fixed options (the Conditions): shown as text, changed by adding or removing one. */
  several?: boolean;
};

/** The conditions of a character (combat.ts), the one field of several fixed options of the sheet. */
export const CONDITIONS = 'conditions';

const GENERIC = new Set(['Value', 'Total']);

/** The cell-sized fields of a group, with names that make sense out of their row ("Strength (STR)", "Speed – Walk"). */
function columnsOf(group: SchemaGroup, section: string, module: string | null, parent: SchemaGroup | null, out: DmTableColumn[]) {
  for (const node of group.children) {
    if (node.kind === 'group') {
      columnsOf(node, section, module, node.layout === 'row' ? node : null, out);
      continue;
    }
    // The conditions are a list written only by their own procedure: a read-only column, changed by a bulk action (D4).
    if (node.id === CONDITIONS) {
      out.push({ ...column(node, section, module, parent, group), several: true });
      continue;
    }
    if (!CELL_TYPES.has(node.type) || node.serverOnly) continue;
    out.push(column(node, section, module, parent, group));
  }
}

function column(field: SchemaField, section: string, module: string | null, row: SchemaGroup | null, group: SchemaGroup): DmTableColumn {
  // A field named only by its place ("1st Circle" of the Spell Slots) takes the name of its group.
  const own = !row && /^\d/.test(field.label) ? `${group.label} – ${field.label}` : field.label;
  const label = !row ? own : GENERIC.has(field.label) ? row.label : `${row.label} – ${field.label}`;
  // A row such as "Strength (STR)" or "Hit Points (HP)" gives its heading the short form in its brackets.
  const abbreviation = row ? /\(([A-Z]{2,4})\)$/.exec(row.label)?.[1] : undefined;
  const short = !abbreviation
    ? label
    : GENERIC.has(field.label)
      ? abbreviation
      : field.label.includes(abbreviation)
        ? field.label
        : `${abbreviation} ${field.label}`;
  return {
    key: field.id,
    label,
    short,
    section,
    module,
    type: field.type,
    ...(field.options ? { options: field.options } : {}),
    ...(field.max !== undefined ? { max: field.max } : {}),
    ...(field.signed ? { signed: true } : {}),
  };
}

let options: DmTableColumn[] | null = null;

/** Every field the DM can show as a column: the base sheet first, then the modules, each in sheet order. */
export function dmTableColumnOptions(): DmTableColumn[] {
  if (options) return options;
  const out: DmTableColumn[] = [];
  for (const g of getSchema('character')!.groups) columnsOf(g, g.label, null, null, out);
  for (const m of listModules('character')) for (const g of m.groups) columnsOf(g, m.name, m.key, null, out);
  options = out;
  return out;
}

/** The setting as stored: the DM's choice, or nothing yet. */
function stored(db: Pick<DB, 'select'>, systemId: string): DmTableSetting | undefined {
  return db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings.dmTable;
}

/** The given column keys that are columns of the table, in their order and without doubles. */
export function knownColumns(columns: string[]): string[] {
  const known = new Set(dmTableColumnOptions().map((c) => c.key));
  return [...new Set(columns)].filter((key) => known.has(key));
}

/** The keys of the columns of a System, in the DM's order. A field that no longer exists is left out. */
export function dmTableColumnsOf(db: Pick<DB, 'select'>, systemId: string): string[] {
  return knownColumns(stored(db, systemId)?.columns ?? DEFAULT_DM_TABLE_COLUMNS);
}

/** Stores the DM's choice of columns, in the given order and without doubles. */
export function setDmTableColumns(db: DB, systemId: string, columns: string[]) {
  const known = new Set(dmTableColumnOptions().map((c) => c.key));
  if (columns.some((key) => !known.has(key))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a column of the table' });
  const system = db.select().from(systems).where(eq(systems.id, systemId)).get()!;
  const dmTable: DmTableSetting = { ...system.settings.dmTable, columns: [...new Set(columns)] };
  db.update(systems).set({ settings: { ...system.settings, dmTable } }).where(eq(systems.id, systemId)).run();
}

/**
 * One cell: the value as the sheet shows it, and whether the viewer may change it there. `shown` is
 * there while active combat modifiers change the stat (combat.ts): the value stays the stored one.
 */
export type DmTableCell = { value: unknown; editable: boolean; shown?: ShownStat };

/**
 * The cells of every character of the System, for the chosen columns. Each row is cut from the same
 * output as the sheet (toDto), so a value is exactly what the sheet shows, computed fields included.
 * A column whose field the character lacks (a module it does not have) has no cell in its row.
 * Only for the DM: the caller checks the role before.
 */
export function dmTableRows(db: DB, systemId: string, viewer: Viewer, columns: string[]) {
  return db
    .select()
    .from(entities)
    .where(and(eq(entities.systemId, systemId), eq(entities.typeKey, 'character'), isNull(entities.deletedAt)))
    .all()
    .map((row) => {
      const dto = toDto(db, row, viewer);
      const cells: Record<string, DmTableCell> = {};
      for (const key of columns) {
        if (!findField(dto.schema, key)) continue;
        const shown = dto.combat?.stats[key];
        cells[key] = { value: dto.values[key] ?? null, editable: dto.editableFields.includes(key), ...(shown ? { shown } : {}) };
      }
      return { id: row.id, cells };
    });
}

// The bulk actions of the DM summary table (task D4, PLAN 4.6): one value or one change applied to the
// ticked characters, in one column of the table. Each character is written through the same code as
// entity.setField (setFieldIn), with its own change-log entry, so its History shows the change and can
// undo it; the Conditions go through the same rule as combat.setConditions. Everything happens in one
// transaction: when one value does not fit, nobody is changed. A character without the field (a module
// it does not have) or on which the field cannot be changed is skipped and counted.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from './db';
import { entities } from './db/schema';
import { CONDITIONS, dmTableColumnOptions, type DmTableColumn } from './dm-table';
import { conditionsToStore } from './routers/combat';
import { schemaOf, setFieldIn, toDto, writeField } from './routers/entity';
import { findField, type SchemaField } from './schemas/types';
import type { Viewer } from './visibility';

const LIMIT = 1_000_000;

export const bulkAction = z.discriminatedUnion('kind', [
  /** A number, a pool's current value, a tick box, a choice or a short text: this value (null empties it). */
  z.object({ kind: z.literal('set'), value: z.unknown() }),
  /** A number or a pool's current value: so much more, or less (−8 on hit points). */
  z.object({ kind: z.literal('change'), by: z.number().finite().min(-LIMIT).max(LIMIT) }),
  /** A field of several fixed options (the Conditions): one option added or taken away. */
  z.object({ kind: z.literal('add'), option: z.string().min(1).max(60) }),
  z.object({ kind: z.literal('remove'), option: z.string().min(1).max(60) }),
]);
export type BulkAction = z.infer<typeof bulkAction>;

/** Which actions each kind of column takes. A computed field takes none. */
const ACTIONS: Partial<Record<DmTableColumn['type'], BulkAction['kind'][]>> = {
  number: ['set', 'change'],
  pool: ['set', 'change'],
  pips: ['set', 'change'],
  boolean: ['set'],
  select: ['set'],
  text: ['set'],
};

const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

/** The column, when the action fits it; BAD_REQUEST otherwise, before anything is written. */
function checkAction(columnKey: string, action: BulkAction): DmTableColumn {
  const column = dmTableColumnOptions().find((c) => c.key === columnKey);
  if (!column) throw bad('Not a column of the table');
  const kinds: BulkAction['kind'][] = column.several ? ['add', 'remove'] : (ACTIONS[column.type] ?? []);
  if (!kinds.includes(action.kind)) throw bad(`This column takes no "${action.kind}"`);
  if ((column.type === 'pool' || column.type === 'pips') && action.kind === 'change' && !Number.isInteger(action.by)) throw bad('A whole number is needed');
  if ((column.type === 'pool' || column.type === 'pips') && action.kind === 'set' && !(Number.isInteger(action.value) || action.value === null))
    throw bad('A whole number is needed');
  if (column.type === 'boolean' && typeof (action as { value?: unknown }).value !== 'boolean') throw bad('A tick box is set or cleared');
  return column;
}

/** The value one character's field gets: worked out from its own value, as the cell of the table does. */
function nextValue(field: SchemaField, old: unknown, action: BulkAction): unknown {
  if (action.kind === 'add' || action.kind === 'remove') return null; // the Conditions, written apart
  switch (field.type) {
    case 'number':
      return action.kind === 'set' ? action.value : (typeof old === 'number' ? old : 0) + action.by;
    case 'pool': {
      // The current value stays within 0 and the maximum, as the field keeps it.
      const pool = old && typeof old === 'object' ? (old as { cur: number; max: number }) : { cur: 0, max: 0 };
      const cur = action.kind === 'set' ? ((action.value as number | null) ?? 0) : pool.cur + action.by;
      // A pool never filled in stays empty: it has no maximum to fill.
      return old === null && pool.max === 0 ? null : { cur: clamp(cur, pool.max), max: pool.max };
    }
    case 'pips': {
      const ticked = action.kind === 'set' ? ((action.value as number | null) ?? 0) : (typeof old === 'number' ? old : 0) + action.by;
      const n = clamp(ticked, field.max ?? 0);
      return n === 0 ? null : n;
    }
    default:
      // A tick box, a choice or a short text: the value as given; the field's own check judges it.
      return action.kind === 'set' ? action.value : old;
  }
}

/**
 * Applies the action to every ticked character of the System that has the field. Only for the DM: the
 * caller checks the role before. Returns how many were changed, how many already had the value, and
 * how many were skipped.
 */
export function applyBulk(db: DB, systemId: string, viewer: Viewer, ids: string[], columnKey: string, action: BulkAction) {
  checkAction(columnKey, action);
  const result = { changed: 0, unchanged: 0, skipped: 0 };
  db.transaction((tx) => {
    for (const id of [...new Set(ids)]) {
      const row = tx
        .select()
        .from(entities)
        .where(and(eq(entities.id, id), eq(entities.systemId, systemId), eq(entities.typeKey, 'character'), isNull(entities.deletedAt)))
        .get();
      const field = row ? findField(schemaOf(row), columnKey) : undefined;
      if (!row || !field) {
        result.skipped++;
        continue;
      }
      let changed: boolean;
      if (columnKey === CONDITIONS) {
        const had = Array.isArray(row.values[CONDITIONS]) ? (row.values[CONDITIONS] as string[]) : [];
        const { option } = action as { option: string };
        const wanted = action.kind === 'add' ? [...had, option] : had.filter((c) => c !== option);
        changed = writeField(tx, row.id, CONDITIONS, conditionsToStore(db, row, wanted), viewer.userId);
      } else {
        // A field the sheet does not let the DM change here (a Class written from the class list) is skipped.
        if (!toDto(db, row, viewer).editableFields.includes(columnKey)) {
          result.skipped++;
          continue;
        }
        changed = setFieldIn(db, tx, row, viewer, columnKey, nextValue(field, row.values[columnKey] ?? null, action), viewer.userId);
      }
      if (changed) result.changed++;
      else result.unchanged++;
    }
  });
  return result;
}

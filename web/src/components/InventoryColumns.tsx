import { trpc, type Out, type System } from '../trpc';
import { useInOrder, useSavedChoice } from '../saved-choice';

// The item fields shown as columns of the inventory table (task I2) and the carried weight with
// encumbrance (task I4). The values come from the server, already cut to the fields the viewer may
// see: an item field hidden from the viewer is simply absent here.

type LinkRow = Out['entity']['links'][number];
type ColumnKey = System['inventoryColumns'][number];

/** What this one copy holds of an item field: its own value where it has one, else the library value. */
export function columnValue(l: LinkRow, key: ColumnKey): unknown {
  const own = (l.data as { overrides?: { values?: Record<string, unknown> } }).overrides?.values?.[key];
  return own !== undefined && own !== null && own !== '' ? own : l.other.item?.[key];
}

const quantityOf = (l: LinkRow) => (typeof l.data.quantity === 'number' ? l.data.quantity : 1);
const round = (n: number) => Math.round(n * 100) / 100;

/** The weight of one of this item, or null when it has none (or the viewer may not see it). */
function weightOf(l: LinkRow): number | null {
  const v = columnValue(l, 'weight');
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** The weight of all copies on these rows; an item without a weight counts as 0. */
export function carried(rows: LinkRow[]): { total: number; missing: number } {
  let total = 0;
  let missing = 0;
  for (const l of rows) {
    const w = weightOf(l);
    if (w === null) missing++;
    else total += w * quantityOf(l);
  }
  return { total: round(total), missing };
}

/** A column value in words: the label of a Scarcity choice, a number as it is. */
export function columnText(system: System, key: ColumnKey, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  const option = system.inventoryColumnOptions.find((o) => o.key === key)?.options.find((o) => o.value === value);
  return option ? option.label : String(value);
}

/** The columns the DM chose, for the inventory table: shown beside the counters on a wide screen. */
export function fieldColumns(system: System) {
  return system.inventoryColumns.map((key) => ({
    key,
    label: system.inventoryColumnOptions.find((o) => o.key === key)?.label ?? key,
    width: key === 'weight' || key === 'value' ? 'w-14' : 'w-20',
    cell: (l: LinkRow) => (
      <span className="truncate text-center tabular-nums" data-cell={key}>
        {columnText(system, key, columnValue(l, key)) || <span className="text-muted">–</span>}
      </span>
    ),
  }));
}

/** On a phone the column values are a quiet second line under the name, so the row keeps its width. */
export function PhoneColumns({ system, row }: { system: System; row: LinkRow }) {
  const parts = system.inventoryColumns
    .map((key) => ({ key, label: system.inventoryColumnOptions.find((o) => o.key === key)?.label ?? key, text: columnText(system, key, columnValue(row, key)) }))
    .filter((p) => p.text);
  if (!parts.length) return null;
  return (
    <div className="text-xs text-muted sm:hidden" data-phone-columns>
      {parts.map((p, i) => (
        <span key={p.key} data-phone-cell={p.key}>
          {i > 0 && ' · '}
          {p.label} {p.text}
        </span>
      ))}
    </div>
  );
}

/** The weight of the items in one container, beside its heading. */
export function Subtotal({ rows }: { rows: LinkRow[] }) {
  const { total } = carried(rows);
  return (
    <span className="ml-1.5 font-normal tracking-normal normal-case" data-subtotal={total}>
      · {total} lb
    </span>
  );
}

const STATES = {
  light: { words: 'Not encumbered', className: 'text-muted' },
  encumbered: { words: 'Encumbered', className: 'text-amber-700 dark:text-amber-400' },
  heavy: { words: 'Heavily encumbered', className: 'text-orange-700 dark:text-orange-400' },
  over: { words: 'Over the most carried', className: 'text-red-600 dark:text-red-400' },
} as const;

/**
 * Under the list: the carried weight of all items, how many have no weight, and, where the sheet
 * has a Strength, the encumbrance thresholds of the character schema and the state they give.
 */
export function CarriedWeight({ entityId, rows }: { entityId: string; rows: LinkRow[] }) {
  // The same query as the sheet around it, so nothing more is fetched. Computed values arrive only where the viewer may see them.
  const character = trpc.entity.get.useQuery({ id: entityId });
  const { total, missing } = carried(rows);
  const v = (character.data?.values ?? {}) as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);
  const medium = num(v.enc_medium);
  const heavy = num(v.enc_heavy);
  const most = num(v.enc_max);
  const state =
    medium === null ? null : most !== null && total > most ? 'over' : heavy !== null && total > heavy ? 'heavy' : total > medium ? 'encumbered' : 'light';
  return (
    <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-line pt-2" data-carried={total} data-missing={missing} data-encumbrance={state ?? 'none'}>
      <span className="font-semibold">
        Carried: <span className="tabular-nums">{total} lb</span>
      </span>
      {missing > 0 && (
        <span className="text-xs text-muted" data-no-weight>
          {missing} {missing === 1 ? 'item has' : 'items have'} no weight
        </span>
      )}
      {state && (
        <>
          <span className={`font-semibold ${STATES[state].className}`} data-encumbrance-state>
            {STATES[state].words}
          </span>
          <span className="text-xs text-muted">
            encumbered over {medium} lb{heavy !== null && ` · heavily over ${heavy} lb`}
            {most !== null && ` · most carried ${most} lb`}
          </span>
        </>
      )}
    </div>
  );
}

/** The DM's choice of item fields shown as columns: one choice for everyone in the System, like the card fields. */
export function ColumnChooser({ system }: { system: System }) {
  const utils = trpc.useUtils();
  const save = trpc.system.setInventoryColumns.useMutation({
    onSuccess: () => utils.system.get.invalidate({ systemId: system.id }),
    onError: (err) => alert(err.message),
  });
  // The tick shows at once; the saved choice from the server replaces it when it arrives.
  const saved = system.inventoryColumns as string[];
  // An older answer of the server does not undo a newer tick (saved-choice.ts).
  const [chosen, setChosen] = useSavedChoice(saved);
  const inOrder = useInOrder();
  const toggle = (key: string) => {
    const next = chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key];
    setChosen(next);
    inOrder(() => save.mutateAsync({ systemId: system.id, columns: next as ColumnKey[] }));
  };
  return (
    <fieldset className="mb-3 rounded-md border border-line bg-surface-2 p-2" data-inventory-columns>
      <legend className="px-1 text-sm font-medium">Columns</legend>
      <p className="mb-2 text-xs text-muted">
        Tick the item fields every inventory shows as columns, for everyone. A viewer sees a value only where they may see the field.
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {system.inventoryColumnOptions.map((o) => (
          <label key={o.key} className="flex cursor-pointer items-center gap-1.5 text-sm">
            <input type="checkbox" className="accent-accent" checked={chosen.includes(o.key)} onChange={() => toggle(o.key)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

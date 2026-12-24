import { useState } from 'react';
import { trpc, type Out, type System } from '../trpc';

// The bulk actions of the DM summary table (task D4, PLAN 4.6): with rows ticked, one action on one
// column of the table, for all of them at once (−8 on hit points, "Poisoned" added). The server
// applies it to each ticked character that has the field, through the same code as a cell, each a
// change of its own in its History; all or nothing. Open sheets follow through the live notices.

type DmColumn = Out['dmTable']['get']['options'][number];
type Action = { key: string; label: string };

const NUMBER_ACTIONS: Action[] = [
  { key: 'change', label: 'Change by' },
  { key: 'set', label: 'Set to' },
];

/** What can be done to a column; a computed one takes nothing. */
function actionsOf(column: DmColumn): Action[] {
  if (column.several)
    return [
      { key: 'add', label: 'Add' },
      { key: 'remove', label: 'Remove' },
    ];
  switch (column.type) {
    case 'number':
    case 'pool':
    case 'pips':
      return NUMBER_ACTIONS;
    case 'boolean':
      return [
        { key: 'tick', label: 'Tick' },
        { key: 'clear', label: 'Clear' },
      ];
    case 'select':
    case 'text':
      return [{ key: 'set', label: 'Set to' }];
    default:
      return [];
  }
}

type Props = { system: System; columns: DmColumn[]; ids: string[]; clear: () => void };

export function DmTableBulkBar({ system, columns, ids, clear }: Props) {
  const utils = trpc.useUtils();
  const offered = columns.filter((c) => actionsOf(c).length > 0);
  const [columnKey, setColumnKey] = useState('');
  const column = offered.find((c) => c.key === columnKey) ?? offered[0];
  const actions = column ? actionsOf(column) : [];
  const [actionKey, setActionKey] = useState('');
  const action = actions.find((a) => a.key === actionKey) ?? actions[0];
  const [value, setValue] = useState('');
  const [result, setResult] = useState<{ text: string; failed?: boolean } | null>(null);
  const conditions = trpc.combat.conditionList.useQuery({ systemId: system.id }, { enabled: !!column?.several });
  const bulk = trpc.dmTable.bulk.useMutation({
    onSuccess: (r) => {
      const parts = [`${r.changed} changed`];
      if (r.unchanged) parts.push(`${r.unchanged} already so`);
      if (r.skipped) parts.push(`${r.skipped} skipped (no such field)`);
      setResult({ text: parts.join(', ') });
      // What a cell refreshes after an edit, for every ticked character.
      void utils.dmTable.get.invalidate({ systemId: system.id });
      void utils.entity.get.invalidate();
      void utils.entity.list.invalidate();
      void utils.entity.history.invalidate();
      void utils.progression.list.invalidate();
    },
    onError: (err) => setResult({ text: `Nothing changed: ${err.message}`, failed: true }),
  });

  if (!column || !action) return null;
  const numeric = !column.several && ['number', 'pool', 'pips'].includes(column.type);
  const choices: { value: string; label: string }[] | null = column.several
    ? [...(conditions.data?.base ?? []), ...(conditions.data?.extra ?? [])].map((c) => ({ value: c, label: c }))
    : column.type === 'select'
      ? [{ value: '', label: '–' }, ...(column.options ?? [])]
      : null;

  /** The action as the server takes it, or a reason why not. */
  const payload = ():
    | { kind: 'set'; value: unknown }
    | { kind: 'change'; by: number }
    | { kind: 'add' | 'remove'; option: string }
    | string => {
    if (action.key === 'tick' || action.key === 'clear') return { kind: 'set', value: action.key === 'tick' };
    if (action.key === 'add' || action.key === 'remove') return value ? { kind: action.key, option: value } : 'Choose one';
    if (numeric) {
      const text = value.trim().replace('−', '-').replace(',', '.');
      const n = Number(text);
      if (!text || !Number.isFinite(n)) return 'A number is needed';
      return action.key === 'change' ? { kind: 'change', by: n } : { kind: 'set', value: n };
    }
    if (column.type === 'select') return { kind: 'set', value: value || null };
    return { kind: 'set', value: value.trim() === '' ? null : value };
  };
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const p = payload();
    if (typeof p === 'string') return setResult({ text: p, failed: true });
    setResult(null);
    bulk.mutate({ systemId: system.id, ids, column: column.key, action: p });
  };

  const needsValue = action.key !== 'tick' && action.key !== 'clear';
  return (
    <form className="card mb-2 flex flex-wrap items-center gap-2 p-2" data-bulk-bar onSubmit={apply}>
      <span className="text-sm font-medium" data-bulk-count>
        {ids.length} ticked
      </span>
      <select
        className="input w-auto"
        aria-label="Bulk column"
        value={column.key}
        onChange={(e) => {
          setColumnKey(e.target.value);
          setActionKey('');
          setValue('');
          setResult(null);
        }}
      >
        {offered.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
      <select className="input w-auto" aria-label="Bulk action" value={action.key} onChange={(e) => (setActionKey(e.target.value), setResult(null))}>
        {actions.map((a) => (
          <option key={a.key} value={a.key}>
            {a.label}
          </option>
        ))}
      </select>
      {needsValue &&
        (choices ? (
          <select className="input w-auto" aria-label="Bulk value" value={value} onChange={(e) => setValue(e.target.value)}>
            {column.several && <option value="">Choose…</option>}
            {choices.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            className={`input ${numeric ? 'w-20 tabular-nums' : 'w-48'}`}
            aria-label="Bulk value"
            inputMode={numeric ? 'decimal' : undefined}
            placeholder={numeric && action.key === 'change' ? '−8' : ''}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        ))}
      <button className="btn btn-primary" disabled={bulk.isPending}>
        Apply
      </button>
      <button type="button" className="cursor-pointer text-sm text-accent underline" onClick={clear}>
        Untick all
      </button>
      {result && (
        <span className={`text-sm ${result.failed ? 'text-red-600 dark:text-red-400' : 'text-muted'}`} role="status" data-bulk-result>
          {result.text}
        </span>
      )}
    </form>
  );
}

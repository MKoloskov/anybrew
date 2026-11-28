import { useState } from 'react';
import { trpc } from '../trpc';

// Class table values that feed sheet fields (task C1): the mapping on a class document, the
// "Fill from class tables" button on a character's class list, and the "from class" mark of the sheet.

type Fill = { column: string; field: string };
const COLUMNS = ['Table column', 'Sheet field'];

/**
 * On a class document: which column of its class table fills which number or pool field of a
 * character's sheet. While the list is empty, the spell slot columns are proposed and the DM confirms.
 */
export function ClassFillsInput({
  entityId,
  table,
  disabled,
  onSave,
}: {
  entityId: string;
  table: unknown;
  disabled: boolean;
  onSave: (value: unknown) => void;
}) {
  const options = trpc.entity.classFillOptions.useQuery({ id: entityId });
  const [column, setColumn] = useState('');
  const [field, setField] = useState('');
  const fields = options.data?.fields ?? [];
  const fills = options.data?.fills ?? [];
  const proposal = options.data?.proposal ?? [];
  const columns = ((table as { columns?: string[] } | null)?.columns ?? []).slice(1).filter((c) => c.trim());
  const labelOf = (id: string) => {
    const f = fields.find((x) => x.id === id);
    return f ? `${f.label} (${f.module ?? 'sheet'})` : id;
  };
  const save = (next: Fill[]) => onSave(next.length ? { columns: COLUMNS, rows: next.map((f) => [f.column, f.field]) } : null);

  return (
    <div data-class-fills>
      {fills.length > 0 ? (
        <ul className="mb-2 space-y-1 text-sm">
          {fills.map((f, i) => (
            <li key={`${f.column}|${f.field}`} className="flex flex-wrap items-center gap-2" data-fill={f.column}>
              <span className="font-medium">{f.column}</span>
              <span className="text-muted">→</span>
              <span>{labelOf(f.field)}</span>
              {!disabled && (
                <button type="button" className="btn ml-auto px-2 py-0.5 text-xs" aria-label={`Remove mapping of ${f.column}`} onClick={() => save(fills.filter((_, j) => j !== i))}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-2 text-sm text-muted">No column of the class table fills a sheet field yet.</p>
      )}
      {!disabled && proposal.length > 0 && (
        <div className="mb-2 rounded-md border border-line p-2 text-sm" data-fill-proposal>
          <p className="mb-1">
            Proposed: {proposal.map((p) => `${p.column} → ${labelOf(p.field)}`).join(', ')}
          </p>
          <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => save(proposal)}>
            Use the proposed mapping
          </button>
        </div>
      )}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-auto" aria-label="Table column to map" value={column} onChange={(ev) => setColumn(ev.target.value)}>
            <option value="">Column…</option>
            {columns.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select className="input w-auto" aria-label="Sheet field to fill" value={field} onChange={(ev) => setField(ev.target.value)}>
            <option value="">Sheet field…</option>
            {fields.map((f) => (
              <option key={f.id} value={f.id}>
                {labelOf(f.id)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn px-2 py-0.5 text-xs"
            disabled={!column || !field}
            onClick={() => {
              save([...fills.filter((f) => !(f.column === column && f.field === field)), { column, field }]);
              setColumn('');
              setField('');
            }}
          >
            Add mapping
          </button>
        </div>
      )}
      <p className="mt-1 text-xs text-muted">
        When a character’s classes or levels change, each mapped field is set from the line of this table for the new level: a number field gets the
        number, a pool gets it as its maximum. Only characters with the field’s module get it. A character with several classes that fill the same field
        gets their values added up; the multiclass spell slot rules of your system may differ, so check such sheets by hand.
      </p>
    </div>
  );
}

/** On a character's class list: sets the mapped fields from the class tables now, for classes chosen before the mapping existed. */
export function FillFromTables({ entityId }: { entityId: string }) {
  const utils = trpc.useUtils();
  const [message, setMessage] = useState<string | null>(null);
  const fill = trpc.entity.fillFromClasses.useMutation({
    onSuccess: (r) => {
      setMessage(r.changed ? `${r.changed} field${r.changed === 1 ? '' : 's'} filled.` : 'Nothing to change.');
      void utils.entity.get.invalidate({ id: entityId });
      void utils.entity.history.invalidate({ id: entityId });
    },
    onError: (e) => setMessage(e.message),
  });
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <button type="button" className="btn px-2 py-0.5 text-xs" disabled={fill.isPending} onClick={() => fill.mutate({ id: entityId })}>
        Fill from class tables
      </button>
      {message && (
        <span className="text-xs text-muted" data-fill-result>
          {message}
        </span>
      )}
    </div>
  );
}

/** The fields of a character that its classes fill from their tables. */
export function useClassFilled(entityId: string, enabled: boolean): Set<string> {
  const info = trpc.entity.classInfo.useQuery({ id: entityId }, { enabled });
  return new Set((info.data ?? []).flatMap((c) => (c.found ? c.fills : [])));
}

/** The mark beside the label of a field that the classes fill. */
export function FromClass({ fieldId }: { fieldId: string }) {
  return (
    <span className="ml-1 text-xs text-muted" data-from-class={fieldId} title="Set from the class table when the classes or levels change">
      · from class
    </span>
  );
}

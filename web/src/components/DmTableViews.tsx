import { useState } from 'react';
import type { DmTableView, TableFilters } from '../dm-table-view';
import { trpc, type System } from '../trpc';

// The saved views of the DM summary table (task D3, PLAN 4.6). A view is a name, the columns in order
// and the rows: the filters of the Characters page (kind tab, tags, campaign, "No owner"; not the name
// search). The views are kept on the server for all DMs of the System; the view last used is
// remembered in this browser (dm-table-view.ts). Without a view the table shows the System's own
// choice of columns.

type Props = {
  system: System;
  views: DmTableView[];
  /** The view in use, or null. */
  current: DmTableView | null;
  /** Whether the columns or the filters were changed since the view was chosen. */
  changed: boolean;
  columns: string[];
  filters: TableFilters;
  choose: (view: DmTableView | null) => void;
  /** The table stays as it is, now as the view just saved. */
  keep: (id: string) => void;
};

/**
 * The view bar: choose a view, see that it was changed and save it, save the table as a new view,
 * rename or delete a saved one. A start view ("Combat", "Travel", "Downtime", offered while none is
 * saved) cannot be renamed or deleted; saving it makes it a saved view of its own.
 */
export function DmTableViewBar({ system, views, current, changed, columns, filters, choose, keep }: Props) {
  const utils = trpc.useUtils();
  const [panel, setPanel] = useState<'save' | 'rename' | null>(null);
  const [name, setName] = useState('');
  const refresh = () => utils.dmTable.get.invalidate({ systemId: system.id });
  const onError = (err: { message: string }) => alert(err.message);
  const save = trpc.dmTable.saveView.useMutation({
    onSuccess: async ({ id }) => {
      await refresh();
      keep(id);
      setPanel(null);
    },
    onError,
  });
  const overwrite = trpc.dmTable.overwriteView.useMutation({
    onSuccess: async (_, input) => {
      await refresh();
      keep(input.id);
    },
    onError,
  });
  const rename = trpc.dmTable.renameView.useMutation({ onSuccess: async () => (await refresh(), setPanel(null)), onError });
  const remove = trpc.dmTable.deleteView.useMutation({
    onSuccess: async () => {
      choose(null);
      await refresh();
    },
    onError,
  });
  const busy = save.isPending || overwrite.isPending || rename.isPending || remove.isPending;

  const saveCurrent = () => {
    if (!current) return;
    if (current.start) save.mutate({ systemId: system.id, view: { name: current.name, columns, filters } });
    else overwrite.mutate({ systemId: system.id, id: current.id, view: { columns, filters } });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (panel === 'rename' && current) rename.mutate({ systemId: system.id, id: current.id, name });
    else save.mutate({ systemId: system.id, view: { name, columns, filters } });
  };

  const button = 'cursor-pointer rounded-[3px] border border-line bg-surface px-2.5 py-1 text-sm hover:bg-surface-2 disabled:opacity-50';
  return (
    <div className="mb-2" data-dm-views>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="input w-auto"
          aria-label="Table view"
          value={current?.id ?? ''}
          onChange={(e) => {
            choose(views.find((v) => v.id === e.target.value) ?? null);
            setPanel(null);
          }}
        >
          <option value="">No view: the System's columns</option>
          {views.map((v) => (
            <option key={v.id} value={v.id}>
              View: {v.name}
              {v.start ? ' (start view)' : ''}
            </option>
          ))}
        </select>
        {current && changed && (
          <>
            <span className="text-xs text-changed" data-view-changed>
              Changed
            </span>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={saveCurrent}>
              Save
            </button>
          </>
        )}
        <button type="button" className={button} aria-expanded={panel === 'save'} onClick={() => (setName(''), setPanel(panel === 'save' ? null : 'save'))}>
          Save as new view…
        </button>
        {current && !current.start && (
          <>
            <button type="button" className={button} aria-expanded={panel === 'rename'} onClick={() => (setName(current.name), setPanel(panel === 'rename' ? null : 'rename'))}>
              Rename view…
            </button>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => confirm(`Delete the view "${current.name}" for every DM of the System?`) && remove.mutate({ systemId: system.id, id: current.id })}
            >
              Delete view
            </button>
          </>
        )}
      </div>
      {panel && (
        <form className="mt-2 flex max-w-md gap-2" onSubmit={submit} data-view-form={panel}>
          <input className="input min-w-0 flex-1" aria-label="View name" placeholder="Name of the view…" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-primary" disabled={!name.trim() || busy}>
            {panel === 'rename' ? 'Rename' : 'Save view'}
          </button>
        </form>
      )}
      {panel === 'save' && <p className="mt-1 text-xs text-muted">Saves the columns and the filters the table shows now (not the name search), for every DM of the System.</p>}
    </div>
  );
}

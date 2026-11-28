import { useState } from 'react';
import { trpc, type System } from '../trpc';
import { NONE, type LibraryColumn, type LibraryFilter, type LibraryGrouping, type ListRow } from './Lists';

// The spell table (task S2): the spell properties as columns and filters, and the saved views.
// The server sends only the properties the viewer may see (system.spellTable.properties) and only
// their values in the rows, so a hidden property is never a column or a filter here.

type Property = System['spellTable']['properties'][number];
export type TableView = System['spellTable']['views'][number];
export type SortKey = { key: string; down: boolean };

/** The table as shown now: what a view sets. `columns` null is the standard columns of the section. */
export type TableState = { columns: string[] | null; filters: Record<string, string>; sort: SortKey[]; grouping: string | null };

/** The view of the section's own columns, before any view is chosen. */
export const STANDARD = 'standard';
export const standardState: TableState = { columns: null, filters: {}, sort: [{ key: 'name', down: false }], grouping: null };

export function stateOf(view: TableView): TableState {
  return { columns: view.columns, filters: view.filters, sort: view.sort.length ? view.sort : [{ key: 'name', down: false }], grouping: view.grouping };
}

const valueOf = (e: ListRow, key: string) => (e.info.spell as Record<string, string | string[] | boolean | undefined>)[key];

/** The chosen values of a choice in the order of its scale. */
function chosen(p: Property, v: string | string[] | boolean | undefined): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return [...v].sort((a, b) => p.options.indexOf(a) - p.options.indexOf(b));
  return [];
}

function shown(p: Property, e: ListRow): string {
  const v = valueOf(e, p.key);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return chosen(p, v).join(', ');
}

/** A choice sorts by its place on the scale (L33tness S first, Scarcity Common first); a text alphabetically. */
function sortValue(p: Property, e: ListRow): string | number | null {
  const v = valueOf(e, p.key);
  if (v === undefined) return null;
  if (p.options.length) {
    const first = chosen(p, v)[0];
    return first === undefined ? null : p.options.indexOf(first);
  }
  return shown(p, e) || null;
}

/** A column for every spell property the viewer may see. */
export function propertyColumns(system: System): LibraryColumn[] {
  return system.spellTable.properties.map((p) => ({
    key: p.key,
    title: p.label,
    className: p.type === 'text' ? 'w-28' : 'w-24',
    value: (e) => sortValue(p, e),
    show: (e) => shown(p, e),
    tooltip: (e) => shown(p, e) || undefined,
  }));
}

/** A filter for every spell property with fixed values the viewer may see; free texts have none. */
export function propertyFilters(system: System): LibraryFilter[] {
  return system.spellTable.properties
    .filter((p) => p.type !== 'text')
    .map((p) => ({
      key: p.key,
      label: p.label,
      withNone: true,
      // The label goes with the value, so a chosen "Yes" says what it is about.
      options: () =>
        (p.type === 'boolean' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] : p.options.map((o) => ({ value: o, label: o }))).map((o) => ({
          ...o,
          label: `${p.label}: ${o.label}`,
        })),
      match: (e, wanted) => {
        const v = valueOf(e, p.key);
        if (wanted === NONE) return v === undefined;
        if (typeof v === 'boolean') return String(v) === wanted;
        return chosen(p, v).includes(wanted);
      },
    }));
}

/** Where the view last used in this browser is remembered. */
export const viewStore = (viewKey: string) => `${viewKey}:table-view`;

type ViewBarProps = {
  system: System;
  viewKey: string;
  viewId: string;
  state: TableState;
  /** Every column the viewer may choose, in the order of the section, and the standard ones. */
  columns: { key: string; title: string }[];
  standardColumns: string[];
  groupings: LibraryGrouping[];
  choose: (id: string) => void;
  /** The table stays as it is, now as the view just saved. */
  keep: (id: string) => void;
  change: (next: Partial<TableState>) => void;
};

/**
 * The views of the table: choose one, choose the columns and their order, group the rows. The DM
 * saves what the table shows as a new view for the whole System, and renames or deletes a saved one.
 */
export function ViewBar({ system, viewKey, viewId, state, columns, standardColumns, groupings, choose, keep, change }: ViewBarProps) {
  const utils = trpc.useUtils();
  const views = system.spellTable.views;
  const current = views.find((v) => v.id === viewId);
  const isDm = system.role === 'dm';
  const [panel, setPanel] = useState<'columns' | 'save' | 'rename' | null>(null);
  const [name, setName] = useState('');
  const refresh = () => utils.system.get.invalidate({ systemId: system.id });
  const save = trpc.spellView.save.useMutation({
    onSuccess: async ({ id }) => {
      await refresh();
      localStorage.setItem(viewStore(viewKey), id);
      keep(id);
      setPanel(null);
    },
    onError: (err) => alert(err.message),
  });
  const rename = trpc.spellView.rename.useMutation({ onSuccess: async () => (await refresh(), setPanel(null)), onError: (err) => alert(err.message) });
  const remove = trpc.spellView.delete.useMutation({
    onSuccess: async () => {
      localStorage.setItem(viewStore(viewKey), STANDARD);
      choose(STANDARD);
      await refresh();
    },
    onError: (err) => alert(err.message),
  });

  const chosenColumns = state.columns ?? standardColumns;
  const setColumns = (next: string[]) => change({ columns: next });
  const move = (key: string, by: number) => {
    const i = chosenColumns.indexOf(key);
    const next = [...chosenColumns];
    next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + by)), 0, key);
    setColumns(next);
  };
  const title = (key: string) => columns.find((c) => c.key === key)?.title ?? key;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (panel === 'rename' && current) rename.mutate({ systemId: system.id, id: current.id, name });
    else
      save.mutate({
        systemId: system.id,
        view: {
          name,
          columns: chosenColumns,
          filters: Object.fromEntries(Object.entries(state.filters).filter(([, v]) => v)),
          sort: (state.sort.length === 1 && state.sort[0]!.key === 'name' && !state.sort[0]!.down ? [] : state.sort).slice(0, 5),
          grouping: (state.grouping as 'circle' | 'school' | 'list' | null) ?? null,
        },
      });
  };

  const small = 'input w-auto min-w-0 px-2 py-1 text-xs';
  const button = 'cursor-pointer rounded-md border border-line px-2 py-1 text-xs hover:bg-surface-2';
  return (
    <div className="mb-2" data-view-bar>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${small} flex-1`}
          aria-label="View"
          value={viewId}
          onChange={(e) => {
            localStorage.setItem(viewStore(viewKey), e.target.value);
            choose(e.target.value);
            setPanel(null);
          }}
        >
          <option value={STANDARD}>View: standard</option>
          {views.map((v) => (
            <option key={v.id} value={v.id}>
              View: {v.name}
            </option>
          ))}
        </select>
        <select className={small} aria-label="Group by" value={state.grouping ?? ''} onChange={(e) => change({ grouping: e.target.value || null })}>
          <option value="">No groups</option>
          {groupings.map((g) => (
            <option key={g.key} value={g.key}>
              Group by {g.label}
            </option>
          ))}
        </select>
        <button type="button" className={button} aria-expanded={panel === 'columns'} onClick={() => setPanel(panel === 'columns' ? null : 'columns')}>
          Columns
        </button>
        {isDm && (
          <button type="button" className={button} aria-expanded={panel === 'save'} onClick={() => (setName(''), setPanel(panel === 'save' ? null : 'save'))}>
            Save as view
          </button>
        )}
        {isDm && current && !current.builtIn && (
          <>
            <button type="button" className={button} aria-expanded={panel === 'rename'} onClick={() => (setName(current.name), setPanel(panel === 'rename' ? null : 'rename'))}>
              Rename view
            </button>
            <button type="button" className={button} disabled={remove.isPending} onClick={() => remove.mutate({ systemId: system.id, id: current.id })}>
              Delete view
            </button>
          </>
        )}
      </div>

      {(panel === 'save' || panel === 'rename') && (
        <form className="mt-2 flex gap-2" onSubmit={submit} data-view-form={panel}>
          <input className="input min-w-0 flex-1 px-2 py-1 text-sm" aria-label="View name" placeholder="Name of the view…" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-primary" disabled={!name.trim() || save.isPending || rename.isPending}>
            Save
          </button>
        </form>
      )}
      {panel === 'save' && <p className="mt-1 text-xs text-muted">Saves the columns, filters, sort and groups the table shows now, for everyone in the System.</p>}

      {panel === 'columns' && (
        <fieldset className="mt-2 rounded-md border border-line bg-surface-2 p-2" data-columns-panel>
          <legend className="px-1 text-sm font-medium">Columns</legend>
          <ol className="space-y-0.5">
            {chosenColumns.map((key, i) => (
              <li key={key} className="flex items-center gap-1.5 text-sm">
                <label className="flex flex-1 cursor-pointer items-center gap-1.5">
                  <input type="checkbox" className="accent-accent" checked onChange={() => setColumns(chosenColumns.filter((k) => k !== key))} />
                  {title(key)}
                </label>
                <button type="button" className="cursor-pointer px-1 text-xs text-muted hover:text-fg disabled:opacity-30" aria-label={`Move ${title(key)} left`} disabled={i === 0} onClick={() => move(key, -1)}>
                  ▲
                </button>
                <button
                  type="button"
                  className="cursor-pointer px-1 text-xs text-muted hover:text-fg disabled:opacity-30"
                  aria-label={`Move ${title(key)} right`}
                  disabled={i === chosenColumns.length - 1}
                  onClick={() => move(key, 1)}
                >
                  ▼
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2">
            {columns
              .filter((c) => !chosenColumns.includes(c.key))
              .map((c) => (
                <label key={c.key} className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input type="checkbox" className="accent-accent" checked={false} onChange={() => setColumns([...chosenColumns, c.key])} />
                  {c.title}
                </label>
              ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}

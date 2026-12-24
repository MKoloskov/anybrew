import { keepPreviousData } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { sameFilters, useRememberedView, type DmTableView, type TableFilters } from '../dm-table-view';
import { liveInterval } from '../live';
import { DmTableBulkBar } from './DmTableBulk';
import { DmTableViewBar } from './DmTableViews';
import { useInOrder } from '../saved-choice';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { trpc, type Out, type System } from '../trpc';
import { Pips } from './EntityEditor';
import { EmptyState } from './Icons';
import type { ListRow } from './Lists';
import { shownHint, shownNumber } from '../shown-stat';
import { ShownInline } from './ShownStat';
import { entityMark } from './Visibility';

// The DM summary table of the Characters page (task D2, PLAN 4.6). One row per character the page's
// filters leave, one column per field the DM chose. Each cell edits the character's own field with
// entity.setField, the same edit as on the sheet (same checks, same History entry, same undo); the
// table keeps no copy. The server sends the table to the DM only.

type TableData = Out['dmTable']['get'];
export type DmColumn = TableData['options'][number];
type CellData = TableData['rows'][number]['cells'][string];
type Saver = (value: unknown) => Promise<unknown>;

/**
 * The table. `rows` are the characters in the order of the page. Every row carries its id in
 * `data-row-id` and a tick box; with rows ticked, the bulk bar acts on them (D4). The view bar (D3)
 * chooses the columns and the filters.
 */
type DmTableProps = {
  system: System;
  rows: ListRow[];
  choosing: boolean;
  /** The filters of the page that a view keeps (D3), and how a view sets them. */
  filters: TableFilters;
  setFilters: (filters: TableFilters) => void;
};

export function DmTable({ system, rows, choosing, filters, setFilters }: DmTableProps) {
  const utils = trpc.useUtils();
  const bilingual = useBilingual();
  // The view in use (D3): its columns, as changed here since it was chosen (draft), are asked for.
  const [viewId, rememberView] = useRememberedView(system.id);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [views, setViews] = useState<DmTableView[] | null>(null);
  // The ticked rows (D4). A ticked row that the filters no longer show is not acted on.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const known = views?.find((v) => v.id === viewId) ?? null;
  const viewColumns = known ? (draft ?? known.columns) : undefined;
  const table = trpc.dmTable.get.useQuery(
    { systemId: system.id, ...(viewColumns ? { columns: viewColumns } : {}) },
    { refetchInterval: liveInterval, placeholderData: keepPreviousData },
  );
  const setField = trpc.entity.setField.useMutation();
  // The views of the last answer, for the question above; taken over only when they change.
  if (table.data && JSON.stringify(table.data.views) !== JSON.stringify(views)) setViews(table.data.views);

  if (!table.data) return <p className="muted">Loading…</p>;
  const { options } = table.data;
  // A remembered view that was deleted meanwhile: the table without a view.
  const current = table.data.views.find((v) => v.id === viewId) ?? null;
  const shownKeys = current ? (draft ?? current.columns) : table.data.columns;
  const columns = shownKeys.map((key) => options.find((o) => o.key === key)).filter((c): c is DmColumn => !!c);
  const changed = !!current && (shownKeys.join(',') !== current.columns.join(',') || !sameFilters(filters, current.filters));
  const fetched = new Set(table.data.cellColumns);
  const cellsOf = new Map(table.data.rows.map((r) => [r.id, r.cells]));
  const choose = (view: DmTableView | null) => {
    rememberView(view?.id ?? null);
    setDraft(null);
    if (view) setFilters(view.filters);
  };
  const keep = (id: string) => {
    rememberView(id);
    setDraft(null);
  };
  const tickedIds = rows.filter((e) => ticked.has(e.id)).map((e) => e.id);
  const allTicked = rows.length > 0 && tickedIds.length === rows.length;
  const tick = (id: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const saverFor = (entityId: string, fieldId: string): Saver => async (value) => {
    await setField.mutateAsync({ id: entityId, fieldId, value });
    // What the sheet refreshes after an edit, so an open sheet, the cards and the History follow.
    void utils.dmTable.get.invalidate({ systemId: system.id });
    void utils.entity.get.invalidate({ id: entityId });
    void utils.entity.list.invalidate();
    void utils.entity.history.invalidate({ id: entityId });
    void utils.progression.list.invalidate();
  };

  return (
    <div data-dm-table>
      <DmTableViewBar system={system} views={table.data.views} current={current} changed={changed} columns={shownKeys} filters={filters} choose={choose} keep={keep} />
      {choosing &&
        (current ? (
          <DmTableColumns options={options} chosen={shownKeys} onChange={setDraft} note={`The columns of the view "${current.name}". Save keeps them in the view.`} />
        ) : (
          <SystemColumns system={system} options={options} saved={table.data.columns} />
        ))}
      {rows.length === 0 ? (
        <EmptyState>Nothing matches.</EmptyState>
      ) : (
        <>
          {tickedIds.length > 0 && <DmTableBulkBar system={system} columns={columns} ids={tickedIds} clear={() => setTicked(new Set())} />}
          <div className="max-h-[calc(100dvh-14rem)] min-h-48 max-w-full overflow-auto rounded-[4px] border border-line bg-surface" onKeyDown={moveBetweenCells}>
            <table className="border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className="sticky top-0 left-0 z-20 border-r border-b border-line bg-surface-2 px-2 py-1.5 text-left font-semibold">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="accent-accent"
                        aria-label="Tick all rows shown"
                        data-tick-all
                        checked={allTicked}
                        onChange={(e) => setTicked(new Set(e.target.checked ? rows.map((r) => r.id) : []))}
                      />
                      Name
                    </span>
                  </th>
                  {columns.map((c) => (
                    <th
                      key={c.key}
                      data-column={c.key}
                      title={c.module ? `${c.label} (${c.section})` : c.label}
                      className="sticky top-0 z-10 max-w-28 border-b border-line bg-surface-2 px-2 py-1.5 text-center text-xs leading-tight font-semibold"
                    >
                      {c.short}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((e, r) => {
                  const cells = cellsOf.get(e.id);
                  return (
                    <tr key={e.id} data-row-id={e.id} data-entity={e.name} className="group">
                      <th
                        scope="row"
                        data-r={r}
                        data-c={0}
                        className={`sticky left-0 z-[5] border-r border-b border-line bg-surface px-2 py-1 text-left font-normal group-hover:bg-surface-2 ${entityMark(system, e) ? 'secret' : ''}`}
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            className="accent-accent"
                            aria-label={`Tick ${e.name}`}
                            data-tick={e.id}
                            checked={ticked.has(e.id)}
                            onChange={(ev) => tick(e.id, ev.target.checked)}
                          />
                          <Link href={`/s/${system.id}/characters/${e.id}`} className="flex max-w-44 items-center gap-2 hover:text-accent sm:max-w-60">
                            <Portrait row={e} />
                            <span className="truncate" data-row-name>
                              {bilingual(e.name, e.nameRu)}
                            </span>
                          </Link>
                        </span>
                      </th>
                      {columns.map((c, i) => {
                        const cell = cells?.[c.key];
                        const at = { 'data-r': r, 'data-c': i + 1, 'data-cell': c.key };
                        // A column of a view whose cells are still on their way.
                        if (!fetched.has(c.key)) return <td key={c.key} {...at} data-loading className="border-b border-line" />;
                        // A field the character lacks (a module it does not have): an empty cell that takes no input.
                        if (!cell) return <td key={c.key} {...at} data-missing aria-disabled className="border-b border-line bg-surface-2/60" />;
                        return (
                          <TableCell
                            key={c.key}
                            at={at}
                            column={c}
                            cell={cell}
                            label={`${c.label} of ${e.name}`}
                            save={saverFor(e.id, c.key)}
                          />
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-1.5 text-xs text-muted">
            A click or Tab edits a cell; Enter or leaving it saves, Escape gives the old value back. Ctrl (⌘) and the arrow keys move between cells.
          </p>
        </>
      )}
    </div>
  );
}

function Portrait({ row: e }: { row: ListRow }) {
  const src = e.card?.portrait;
  return src ? (
    <img src={`/api/file/${src}`} alt="" loading="lazy" className="size-7 shrink-0 rounded-[3px] object-cover" />
  ) : (
    <span className="display flex size-7 shrink-0 items-center justify-center rounded-[3px] bg-surface-2 text-sm text-muted" aria-hidden>
      {e.name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

const FOCUSABLE = 'input:not(:disabled), select:not(:disabled), button:not(:disabled), a[href]';
const STEP: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/** Ctrl (or ⌘) and an arrow key move to the next cell in that direction that can take the focus. */
function moveBetweenCells(e: React.KeyboardEvent<HTMLElement>) {
  const step = STEP[e.key];
  if (!step || !(e.ctrlKey || e.metaKey)) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
  if (!from) return;
  e.preventDefault();
  let r = Number(from.dataset.r);
  let c = Number(from.dataset.c);
  for (;;) {
    r += step[0];
    c += step[1];
    const next = e.currentTarget.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);
    if (!next) return;
    const target = next.querySelector<HTMLElement>(FOCUSABLE);
    if (target) {
      target.focus();
      if (target instanceof HTMLInputElement && target.type !== 'checkbox') target.select();
      return;
    }
  }
}

type CellProps = { at: Record<string, unknown>; column: DmColumn; cell: CellData; label: string; save: Saver };

/**
 * One cell: the character's field, edited in place. A change builds on the value as it is here, not
 * as the server last sent it, and an older value from the server is not taken while a save is awaited
 * (for five seconds at most), so values typed quickly one after another are not lost (as F24 did for
 * the table fields of the sheet).
 */
function TableCell({ at, column, cell, label, save }: CellProps) {
  const serverJson = JSON.stringify(cell.value ?? null);
  const [value, setValue] = useState<unknown>(cell.value ?? null);
  const awaited = useRef<{ json: string; at: number } | null>(null);
  const pending = useRef(0);
  const [state, setState] = useState<{ status: 'idle' | 'saving' | 'failed'; message?: string }>({ status: 'idle' });

  useEffect(() => {
    const a = awaited.current;
    if (a && serverJson !== a.json && Date.now() - a.at < 5000) return;
    awaited.current = null;
    setValue(JSON.parse(serverJson));
  }, [serverJson]);

  const send = (next: unknown) => {
    awaited.current = { json: JSON.stringify(next ?? null), at: Date.now() };
    setValue(next);
    pending.current++;
    setState({ status: 'saving' });
    save(next).then(
      () => {
        if (--pending.current === 0) setState((s) => (s.status === 'saving' ? { status: 'idle' } : s));
      },
      (err: Error) => {
        pending.current--;
        awaited.current = null;
        setState({ status: 'failed', message: err.message });
      },
    );
  };

  const disabled = !cell.editable;
  let editor: React.ReactNode;
  switch (column.several ? 'several' : column.type) {
    case 'several': {
      // The Conditions: shown here, changed on the Combat page or by a bulk action (D4).
      const list = Array.isArray(value) ? (value as string[]) : [];
      editor = (
        <output className="block min-w-24 px-1 text-xs" title={list.join(', ')}>
          {list.length ? list.join(', ') : <span className="text-muted">–</span>}
        </output>
      );
      break;
    }
    case 'computed': {
      const text = value === null || value === undefined ? '–' : column.signed && typeof value === 'number' && value >= 0 ? `+${value}` : String(value);
      // A stat changed by active combat modifiers (U9): the changed value, in its colour.
      editor = cell.shown ? (
        <output className="block px-1 text-center font-semibold whitespace-nowrap text-changed" title={`Changed by active combat modifiers: ${shownHint(cell.shown, column.signed)}`} data-changed>
          {shownNumber(cell.shown, column.signed)}
          {cell.shown.dice.length > 0 && ` ${cell.shown.dice.join(' ')}`}
        </output>
      ) : (
        <output className="block px-1 text-center font-semibold text-muted" title="Worked out automatically">
          {text}
        </output>
      );
      break;
    }
    case 'boolean':
      editor = <input type="checkbox" aria-label={label} className="block h-4 w-4 mx-auto" checked={value === true} disabled={disabled} onChange={(e) => send(e.target.checked)} />;
      break;
    case 'select':
      editor = (
        <select className={CELL_INPUT} aria-label={label} value={typeof value === 'string' ? value : ''} disabled={disabled} onChange={(e) => send(e.target.value || null)}>
          <option value="">–</option>
          {column.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case 'pips':
      editor = <Pips ticked={typeof value === 'number' ? value : 0} max={column.max ?? 0} disabled={disabled} onChange={(n) => send(n === 0 ? null : n)} />;
      break;
    case 'pool': {
      const pool = value && typeof value === 'object' ? (value as { cur: number; max: number }) : { cur: 0, max: 0 };
      const count = (text: string) => Math.max(0, Math.min(999, Math.floor(Number(text.replace(',', '.')) || 0)));
      editor = (
        <span className="flex items-center justify-center gap-1" data-pool>
          <TextInput
            label={`${label}, current`}
            text={String(pool.cur)}
            numeric
            disabled={disabled}
            onCommit={(text) => send({ cur: Math.min(count(text), pool.max), max: pool.max })}
          />
          <span className="text-muted">/</span>
          <TextInput
            label={`${label}, maximum`}
            text={String(pool.max)}
            numeric
            disabled={disabled}
            onCommit={(text) => {
              const max = count(text);
              send({ cur: Math.min(pool.cur, max), max });
            }}
          />
        </span>
      );
      break;
    }
    default: {
      const numeric = column.type === 'number';
      editor = (
        <TextInput
          label={label}
          text={value === null || value === undefined ? '' : String(value)}
          numeric={numeric}
          wide={!numeric}
          disabled={disabled}
          onCommit={(text) => {
            if (text.trim() === '') return send(null);
            if (!numeric) return send(text);
            const n = Number(text.replace(',', '.'));
            return Number.isFinite(n) ? send(n) : false;
          }}
        />
      );
    }
  }

  return (
    <td
      {...at}
      data-state={state.status}
      title={state.status === 'failed' ? `Not saved: ${state.message}` : undefined}
      className={`relative border-b border-line px-1 py-0.5 ${state.status === 'failed' ? 'outline-2 -outline-offset-2 outline-red-600 dark:outline-red-400' : ''}`}
    >
      {/* A stored number that active combat modifiers change (U9): the cell edits the stored value, the changed one stands beside it. */}
      {cell.shown && column.type !== 'computed' ? (
        <span className="flex items-center gap-1">
          {editor}
          <span className="text-muted" aria-hidden>
            →
          </span>
          <ShownInline shown={cell.shown} className="pr-1" />
        </span>
      ) : (
        editor
      )}
      {state.status === 'saving' && <span className="absolute top-0.5 right-0.5 size-1.5 animate-pulse rounded-full bg-accent" aria-label="Saving" />}
      {state.status === 'failed' && (
        <span className="sr-only" role="alert">
          Not saved: {state.message}
        </span>
      )}
    </td>
  );
}

const CELL_INPUT = 'w-full min-w-0 rounded-[3px] border border-transparent bg-transparent px-1 py-0.5 text-sm outline-none hover:border-line focus:border-accent focus:bg-surface focus:ring-1 focus:ring-accent disabled:text-muted';

type TextInputProps = { label: string; text: string; numeric?: boolean; wide?: boolean; disabled: boolean; onCommit: (text: string) => unknown };

/**
 * A text or number in a cell. Enter or leaving saves; Escape gives the saved value back. While the
 * cell has the focus, a value arriving from the server does not overwrite what is being typed. A
 * commit that returns false was refused here (not a number), and the saved value comes back.
 */
function TextInput({ label, text, numeric, wide, disabled, onCommit }: TextInputProps) {
  const [draft, setDraft] = useState(text);
  const focused = useRef(false);
  const sent = useRef<string | null>(null);
  useEffect(() => {
    sent.current = null;
  }, [text]);
  // Out of the focus the cell shows the value; in it, what is being typed.
  useEffect(() => {
    if (!focused.current && draft !== text) setDraft(text);
  }, [draft, text]);
  /** Saves what was typed; true when something was sent. */
  const commit = (now: string): boolean => {
    if (now === text || now === sent.current) return false;
    sent.current = now;
    if (onCommit(now) !== false) return true;
    sent.current = null;
    setDraft(text);
    return false;
  };
  return (
    <input
      className={`${CELL_INPUT} ${numeric ? 'w-12 text-center tabular-nums' : wide ? 'w-36' : ''}`}
      aria-label={label}
      inputMode={numeric ? 'decimal' : undefined}
      value={draft}
      disabled={disabled}
      onFocus={() => (focused.current = true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        focused.current = false;
        if (!commit(e.currentTarget.value)) setDraft(text);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit(e.currentTarget.value);
        else if (e.key === 'Escape') {
          sent.current = null;
          setDraft(text);
        }
      }}
    />
  );
}

/** The columns of the table without a view: one choice for the whole System, saved at once. */
function SystemColumns({ system, options, saved }: { system: System; options: DmColumn[]; saved: string[] }) {
  const utils = trpc.useUtils();
  const save = trpc.dmTable.setColumns.useMutation({
    onSuccess: () => utils.dmTable.get.invalidate({ systemId: system.id }),
    onError: (err) => alert(err.message),
  });
  // The change shows at once; the saved choice from the server replaces it when it arrives.
  const [chosen, setChosen] = useState(saved);
  const savedKey = saved.join(',');
  // Not while a save is on its way: the answer to an earlier save would undo a newer tick (the
  // fault of F24, here for the list of columns). The last answer always arrives after the last save.
  const pending = useRef(0);
  const inOrder = useInOrder();
  useEffect(() => {
    if (pending.current === 0) setChosen(savedKey ? savedKey.split(',') : []);
  }, [savedKey]);
  const change = (next: string[]) => {
    setChosen(next);
    pending.current += 1;
    inOrder(() =>
      save.mutateAsync({ systemId: system.id, columns: next }).finally(() => {
        pending.current -= 1;
      }),
    );
  };
  return <DmTableColumns options={options} chosen={chosen} onChange={change} note="One choice for the whole System, for the table without a view." />;
}

/**
 * A choice of columns: the chosen ones in order, to move or take away, and every field of the sheet
 * and its modules to add. For the table without a view (SystemColumns) or for the view in use.
 */
function DmTableColumns({ options, chosen, onChange: change, note }: { options: DmColumn[]; chosen: string[]; onChange: (next: string[]) => void; note: string }) {
  const move = (i: number, by: number) => {
    const next = [...chosen];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    change(next);
  };
  const byKey = new Map(options.map((o) => [o.key, o]));
  const sections = [...new Set(options.map((o) => o.section))];
  return (
    <fieldset className="card mb-3 p-3" data-dm-table-columns>
      <legend className="px-1 text-sm font-medium">Columns</legend>
      <p className="mb-2 text-xs text-muted">
        {note} A character without the module of a field shows an empty cell.
      </p>
      <ol className="mb-3 flex flex-wrap gap-1.5" aria-label="Chosen columns">
        {chosen.map((key, i) => (
          <li key={key} className="chip gap-0.5 pr-0.5" data-chosen-column={key}>
            {byKey.get(key)?.label ?? key}
            <button type="button" className="cursor-pointer px-1 disabled:opacity-30" aria-label={`Move ${byKey.get(key)?.label ?? key} left`} disabled={i === 0} onClick={() => move(i, -1)}>
              ‹
            </button>
            <button
              type="button"
              className="cursor-pointer px-1 disabled:opacity-30"
              aria-label={`Move ${byKey.get(key)?.label ?? key} right`}
              disabled={i === chosen.length - 1}
              onClick={() => move(i, 1)}
            >
              ›
            </button>
          </li>
        ))}
        {chosen.length === 0 && <li className="text-xs text-muted">No columns chosen.</li>}
      </ol>
      <div className="grid max-h-80 grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4 gap-y-3 overflow-y-auto">
        {sections.map((s) => (
          <div key={s}>
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">{s}</h3>
            {options
              .filter((o) => o.section === s)
              .map((o) => (
                <label key={o.key} className="flex cursor-pointer items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    data-column-option={o.key}
                    checked={chosen.includes(o.key)}
                    onChange={() => change(chosen.includes(o.key) ? chosen.filter((k) => k !== o.key) : [...chosen, o.key])}
                  />
                  {o.label}
                </label>
              ))}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

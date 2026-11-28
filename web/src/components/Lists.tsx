import { Fragment, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useBilingual } from '../lang';
import { trpc, type Out, type System } from '../trpc';
import { entityMark, VisChip } from './Visibility';

export type ListRow = Out['entity']['list'][number];

/** A folder of a list: a heading that opens and closes. Open or closed is remembered per browser. */
function Folder(props: { id: string; title: string; count: number; depth?: number; children: React.ReactNode }) {
  const key = `folder-open:${props.id}`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== '0');
  const toggle = () => {
    localStorage.setItem(key, open ? '0' : '1');
    setOpen(!open);
  };
  return (
    <div className={props.depth ? 'ml-3' : ''} data-folder={props.title}>
      <button
        type="button"
        className={`flex w-full cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-left ${
          props.depth ? 'text-xs font-semibold tracking-wide text-muted uppercase' : 'text-sm font-semibold'
        } hover:bg-surface-2`}
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="w-3 text-xs text-muted">{open ? '▼' : '▶'}</span>
        {props.title}
        <span className="font-normal text-muted">{props.count}</span>
      </button>
      {open && <div className="mb-1">{props.children}</div>}
    </div>
  );
}

// ---------- The library browser: a table with search, filters and sorting, or folders ----------

/** What a section's columns, filters, search and folders may read besides the row itself. */
export type LibraryContext = {
  /** The names of the characters that have the entry, as far as the viewer may see them, sorted. */
  holders: (e: ListRow) => string[];
  /** The characters the viewer may see. */
  characters: { id: string; name: string }[];
  /** The spell lists the viewer may see. */
  spellLists: { id: string; name: string }[];
  bilingual: (name: string, nameRu: string | null) => React.ReactNode;
};

/** A column of the table after Name, which every section has. */
export type LibraryColumn = {
  key: string;
  title: string;
  /** Width and alignment of the column. */
  className: string;
  /** The value the column sorts by; null or '' is an empty cell, which goes last either way. */
  value: (e: ListRow, ctx: LibraryContext) => string | number | null;
  /** What the cell shows; the value itself when left out. */
  show?: (e: ListRow, ctx: LibraryContext) => React.ReactNode;
  /** The tooltip of the cell. */
  tooltip?: (e: ListRow, ctx: LibraryContext) => string | undefined;
  /** The look of the cell; quiet small text when left out. */
  cellClassName?: string;
};

/** A filter above the table: a choice of one value, or "all". */
export type LibraryFilter = {
  key: string;
  label: string;
  options: (rows: ListRow[], ctx: LibraryContext) => { value: string; label: string }[];
  /** Whether the row has the chosen value; `NONE` is chosen for "Label: none". */
  match: (e: ListRow, wanted: string, ctx: LibraryContext) => boolean;
  /** Offers "Label: none" for rows without a value. */
  withNone?: boolean;
};

/** A folder of the folder view: rows, or folders inside it. */
export type LibraryFolder = { id: string; title: string; rows?: ListRow[]; children?: LibraryFolder[] };

/** One way to file the rows into folders. A section with several offers a choice. */
export type LibraryGrouping = { key: string; label: string; folders: (shown: ListRow[], ctx: LibraryContext) => LibraryFolder[] };

/** How one section of the library is browsed. */
export type LibraryConfig = {
  /** "features": the search box, the count line and the data attributes of the browser. */
  plural: string;
  /** "feature": the data attribute of a table row (data-feature="Alert"). */
  noun: string;
  /** The localStorage key that remembers Table or Folders in this browser. */
  viewKey: string;
  columns: LibraryColumn[];
  filters: LibraryFilter[];
  /** The texts the search box looks in. */
  search: (e: ListRow) => (string | null | undefined)[];
  groupings: LibraryGrouping[];
  /** What a row of the folder view shows besides its link, tint and chip. */
  folderRow: (e: ListRow, ctx: LibraryContext) => React.ReactNode;
};

export const NONE = '(none)';

/** The distinct values, sorted: numbers by size, texts alphabetically. */
export function distinct<T extends string | number>(values: (T | null | undefined)[]): T[] {
  const set = [...new Set(values.filter((v): v is T => v !== null && v !== undefined && v !== ''))];
  return set.sort((a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))));
}

/** A filter on one value of the row, with the values in use as its options. */
export function valueFilter(
  key: string,
  label: string,
  read: (e: ListRow) => string | number | null,
  opts: { show?: (v: string | number) => string; withNone?: boolean } = {},
): LibraryFilter {
  return {
    key,
    label,
    withNone: opts.withNone,
    options: (rows) => distinct(rows.map(read)).map((v) => ({ value: String(v), label: opts.show ? opts.show(v) : String(v) })),
    match: (e, wanted) => {
      const v = read(e);
      return wanted === NONE ? v === null || v === '' : v !== null && String(v) === wanted;
    },
  };
}

/** The "Characters" column: who has the entry, by first name; the full names as the tooltip. */
export const holdersColumn: LibraryColumn = {
  key: 'holders',
  title: 'Characters',
  className: 'w-28',
  value: (e, ctx) => ctx.holders(e).join(', '),
  show: (e, ctx) =>
    ctx
      .holders(e)
      .map((n) => n.split(' ')[0])
      .join(', '),
  tooltip: (e, ctx) => ctx.holders(e).join(', '),
};

/** The "Character" filter: entries a chosen character has. */
export const characterFilter: LibraryFilter = {
  key: 'character',
  label: 'Character',
  options: (rows, ctx) => ctx.characters.filter((c) => rows.some((e) => e.holderIds.includes(c.id))).map((c) => ({ value: c.id, label: c.name })),
  match: (e, wanted) => e.holderIds.includes(wanted),
};

type LibraryBrowserProps = { system: System; library: LibraryConfig; rows: ListRow[]; selectedId?: string; href: (id: string) => string };

/**
 * One section of the library as a table: search, filters, sorting by any column. The chosen entry
 * opens beside the table. "Folders" shows the same entries filed into folders, in one of the ways
 * the section offers. What each section shows is set by its LibraryConfig (see libraries.tsx).
 */
export function LibraryBrowser({ system, library, rows, selectedId, href }: LibraryBrowserProps) {
  const [, navigate] = useLocation();
  const bilingual = useBilingual();
  const characters = trpc.entity.list.useQuery({ systemId: system.id, typeKey: 'character' }, { refetchInterval: 10_000 });
  const [view, setView] = useState<'table' | 'folders'>(() => (localStorage.getItem(library.viewKey) === 'folders' ? 'folders' : 'table'));
  const groupingKey = `${library.viewKey}:folders`;
  const [grouping, setGrouping] = useState(() => localStorage.getItem(groupingKey) ?? '');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<{ key: string; down: boolean }>({ key: 'name', down: false });

  const spellLists = trpc.entity.list.useQuery({ systemId: system.id, typeKey: 'spelllist' }, { enabled: library.noun === 'spell', refetchInterval: 10_000 });
  const characterName = useMemo(() => new Map((characters.data ?? []).map((c) => [c.id, c.name])), [characters.data]);
  const ctx: LibraryContext = {
    holders: (e) =>
      e.holderIds
        .map((id) => characterName.get(id))
        .filter((n): n is string => !!n)
        .sort(),
    characters: (characters.data ?? []).map((c) => ({ id: c.id, name: c.name })),
    spellLists: (spellLists.data ?? []).map((l) => ({ id: l.id, name: l.name })),
    bilingual,
  };

  const q = search.trim().toLowerCase();
  const shown = rows.filter(
    (e) =>
      library.filters.every((f) => !filters[f.key] || f.match(e, filters[f.key]!, ctx)) &&
      (!q || library.search(e).some((t) => t?.toLowerCase().includes(q))),
  );
  const filtered = shown.length !== rows.length;

  const column = library.columns.find((c) => c.key === sort.key);
  const sortValue = (e: ListRow): string | number | null => (column ? column.value(e, ctx) : e.name);
  const compare = (a: string | number, b: string | number) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)));
  // Empty cells go last whichever way the column is sorted.
  const sorted = [...shown].sort((a, b) => {
    const [x, y] = [sortValue(a), sortValue(b)];
    const [emptyX, emptyY] = [x === null || x === '', y === null || y === ''];
    if (emptyX !== emptyY) return emptyX ? 1 : -1;
    return (emptyX ? 0 : (sort.down ? -1 : 1) * compare(x!, y!)) || a.name.localeCompare(b.name);
  });

  const select = (label: string, value: string, set: (v: string) => void, options: { value: string; label: string }[], withNone: boolean) => (
    <select className="input w-auto min-w-0 flex-1 px-2 py-1 text-xs" aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{label}: all</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {withNone && <option value={NONE}>{label}: none</option>}
    </select>
  );

  // Only the DM receives who can see an entry; one that players cannot see is tinted, with its chip.
  const folderRow = (e: ListRow, secret = entityMark(system, e)) => (
    <li key={e.id}>
      <Link
        href={href(e.id)}
        className={`block rounded-md px-2 py-1 text-sm ${secret ? 'secret-row' : ''} ${e.id === selectedId ? 'bg-accent/15' : 'hover:bg-surface-2'}`}
      >
        {library.folderRow(e, ctx)}
        {secret && <VisChip mark={secret} className="ml-1.5" />}
      </Link>
    </li>
  );
  const count = (f: LibraryFolder): number => (f.rows?.length ?? 0) + (f.children ?? []).reduce((n, c) => n + count(c), 0);
  const folder = (f: LibraryFolder, depth = 0): React.ReactNode => (
    <Folder key={f.id} id={f.id} title={f.title} count={count(f)} depth={depth}>
      {f.children?.map((c) => folder(c, depth + 1))}
      {f.rows && <ul className="ml-3">{f.rows.map((e) => folderRow(e))}</ul>}
    </Folder>
  );
  const chosenGrouping = library.groupings.find((g) => g.key === grouping) ?? library.groupings[0];

  const data = { [`data-${library.plural}`]: view };
  return (
    <div {...data}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input
          className="input min-w-0 flex-1 px-2 py-1"
          type="search"
          placeholder={`Search ${library.plural}…`}
          aria-label={`Search ${library.plural}`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="flex overflow-hidden rounded-md border border-line text-xs">
          {(['table', 'folders'] as const).map((v) => (
            <button
              key={v}
              type="button"
              className={`cursor-pointer px-2 py-1 ${view === v ? 'bg-accent text-accent-ink' : 'hover:bg-surface-2'}`}
              aria-pressed={view === v}
              onClick={() => {
                localStorage.setItem(library.viewKey, v);
                setView(v);
              }}
            >
              {v === 'table' ? 'Table' : 'Folders'}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-2 flex flex-wrap gap-2">
        {library.filters.map((f) => (
          <Fragment key={f.key}>
            {select(f.label, filters[f.key] ?? '', (v) => setFilters({ ...filters, [f.key]: v }), f.options(rows, ctx), !!f.withNone)}
          </Fragment>
        ))}
        {view === 'folders' && library.groupings.length > 1 && (
          <select
            className="input w-auto min-w-0 flex-1 px-2 py-1 text-xs"
            aria-label="Folders by"
            value={chosenGrouping?.key}
            onChange={(e) => {
              localStorage.setItem(groupingKey, e.target.value);
              setGrouping(e.target.value);
            }}
          >
            {library.groupings.map((g) => (
              <option key={g.key} value={g.key}>
                Folders by {g.label}
              </option>
            ))}
          </select>
        )}
      </div>
      <p className="mb-1 flex items-center gap-2 text-xs text-muted">
        {filtered ? `${shown.length} of ${rows.length} ${library.plural}` : `${rows.length} ${library.plural}`}
        {filtered && (
          <button
            type="button"
            className="cursor-pointer text-accent underline"
            onClick={() => {
              setSearch('');
              setFilters({});
            }}
          >
            Reset filters
          </button>
        )}
      </p>

      {view === 'table' ? (
        <table className="w-full table-fixed border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              {[{ key: 'name', title: 'Name', className: '' }, ...library.columns].map((c) => (
                <th key={c.key} className={`p-0 font-semibold ${c.className}`} aria-sort={sort.key === c.key ? (sort.down ? 'descending' : 'ascending') : undefined}>
                  <button
                    type="button"
                    className="w-full cursor-pointer px-1 py-1 text-inherit hover:text-fg"
                    style={{ textAlign: 'inherit' }}
                    onClick={() => setSort({ key: c.key, down: sort.key === c.key ? !sort.down : false })}
                  >
                    {c.title}
                    {sort.key === c.key ? (sort.down ? ' ▼' : ' ▲') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((e) => {
              const secret = entityMark(system, e);
              const rowData = { [`data-${library.noun}`]: e.name };
              return (
                <tr
                  key={e.id}
                  {...rowData}
                  className={`cursor-pointer border-b border-line ${secret ? 'secret-row' : ''} ${
                    e.id === selectedId ? 'bg-accent/15' : 'hover:bg-surface-2'
                  }`}
                  onClick={() => navigate(href(e.id))}
                >
                  <td className="px-1 py-1 font-medium">
                    {/* The table has little room: the chip is its icon, with who can see it as the tooltip. */}
                    <span className="flex items-center gap-1">
                      <Link href={href(e.id)} className="truncate">
                        {bilingual(e.name, e.nameRu)}
                      </Link>
                      {secret && <VisChip mark={secret} iconOnly className="shrink-0" />}
                    </span>
                  </td>
                  {library.columns.map((c) => (
                    <td key={c.key} className={`truncate px-1 py-1 text-xs ${c.cellClassName ?? 'text-muted'}`} title={c.tooltip?.(e, ctx)}>
                      {c.show ? c.show(e, ctx) : (c.value(e, ctx) ?? '')}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="space-y-1">{chosenGrouping?.folders(shown, ctx).map((f) => folder(f))}</div>
      )}
      {rows.length > 0 && shown.length === 0 && <p className="muted mt-2">Nothing matches.</p>}
    </div>
  );
}

import { keepPreviousData } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useBilingual, useLang } from '../lang';
import { ENTITY_TABS, SESSION_TAB, tabOfType } from '../tabs';
import { trpc, type Out, type System } from '../trpc';

// The search of the whole System, in the header of every page (task W7, PLAN 4.8).
// The server sends only what this reader may see; the panel just shows it.

type Hit = Out['search']['system']['hits'][number];

const MIN = 2;

/** Where a result leads: the entry's page; a character on the sheet page that holds the field. */
function hrefOf(systemId: string, hit: Hit): string {
  const tab = tabOfType(hit.typeKey)?.key ?? 'notes';
  const base = `/s/${systemId}/${tab}/${hit.id}`;
  return hit.typeKey === 'character' && hit.page ? `${base}/${hit.page}` : base;
}

/** The piece of text with the match marked. */
function Snippet({ snippet }: { snippet: NonNullable<Hit['snippet']> }) {
  const { text, start, length } = snippet;
  return (
    <span className="block truncate text-xs text-muted">
      {text.slice(0, start)}
      <mark data-search-mark className="rounded-sm bg-accent/25 px-0.5 text-fg">
        {text.slice(start, start + length)}
      </mark>
      {text.slice(start + length)}
    </span>
  );
}

export function GlobalSearch({ system }: { system: System }) {
  const bilingual = useBilingual();
  const lang = useLang();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // On a phone the field hides behind an icon; on a wide screen it is always there.
  const [open, setOpen] = useState(false);
  // Whether the panel of results shows.
  const [active, setActive] = useState(false);
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState('');
  const [typeKey, setTypeKey] = useState('');

  // The server is asked once typing pauses.
  useEffect(() => {
    const t = setTimeout(() => setAsked(query.trim()), 200);
    return () => clearTimeout(t);
  }, [query]);
  const enabled = asked.length >= MIN;
  const result = trpc.search.system.useQuery(
    { systemId: system.id, query: asked, typeKey: typeKey || undefined },
    { enabled, placeholderData: keepPreviousData },
  );

  const close = () => {
    setActive(false);
    setOpen(false);
    input.current?.blur();
  };

  // Ctrl+K (⌘K), or "/" outside a text field, opens the search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        e.preventDefault();
        setOpen(true);
        setActive(true);
        // The field shows on this render on a phone, so it is focused right after.
        requestAnimationFrame(() => input.current?.focus());
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Escape and a click elsewhere close it.
  useEffect(() => {
    if (!active && !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [active, open]);

  const data = enabled ? result.data : undefined;
  // Grouped by type, in the order of the tabs; inside a group the server's order (name matches first).
  const groups = [...ENTITY_TABS, SESSION_TAB].map((t) => ({ tab: t, hits: data?.hits.filter((h) => h.typeKey === t.typeKey) ?? [] })).filter((g) => g.hits.length);
  const total = data ? Object.values(data.byType).reduce((n, c) => n + c, 0) : 0;
  const where = (hit: Hit) => {
    if (hit.where.kind === 'name') return 'name';
    if (hit.where.kind === 'nameRu') return 'Russian name';
    const label = lang === 'ru' && hit.where.labelRu ? `${hit.where.label} (${hit.where.labelRu})` : hit.where.label;
    return hit.where.translated ? `${label}, Russian text` : label;
  };

  return (
    <div ref={root} data-global-search className={`relative mb-2.5 ${open ? 'basis-full md:basis-auto' : ''}`}>
      {!open && (
        <button
          className="btn px-2 py-1 md:hidden"
          aria-label="Search"
          title="Search the System (Ctrl+K)"
          onClick={() => {
            setOpen(true);
            setActive(true);
            requestAnimationFrame(() => input.current?.focus());
          }}
        >
          <Search className="size-4" aria-hidden />
        </button>
      )}
      <div className={`${open ? 'flex' : 'hidden md:flex'} items-center gap-1`}>
        <input
          ref={input}
          type="search"
          className="input md:w-56"
          aria-label="Search the System"
          title="Search names and texts of the whole System (Ctrl+K)"
          placeholder="Search… (Ctrl+K)"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(true);
          }}
          onFocus={() => setActive(true)}
        />
        {open && (
          <button className="btn px-2 py-1 md:hidden" aria-label="Close search" onClick={close}>
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {active && query.trim().length >= MIN && (
        <div
          data-search-panel
          className="card absolute top-full right-0 left-0 z-50 mt-1 max-h-[70vh] overflow-y-auto p-2 text-fg shadow-lg md:right-auto md:w-[32rem]"
        >
          {data && total > 0 && (
            <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label="Filter by type">
              <button
                className={`chip cursor-pointer ${typeKey === '' ? 'border-accent text-fg' : ''}`}
                aria-pressed={typeKey === ''}
                data-search-type=""
                onClick={() => setTypeKey('')}
              >
                All {total}
              </button>
              {[...ENTITY_TABS, SESSION_TAB].filter((t) => data.byType[t.typeKey]).map((t) => (
                <button
                  key={t.typeKey}
                  className={`chip cursor-pointer ${typeKey === t.typeKey ? 'border-accent text-fg' : ''}`}
                  aria-pressed={typeKey === t.typeKey}
                  data-search-type={t.typeKey}
                  onClick={() => setTypeKey(t.typeKey)}
                >
                  {t.label} {data.byType[t.typeKey]}
                </button>
              ))}
            </div>
          )}
          {!data ? (
            <p className="muted px-2 py-1">Searching…</p>
          ) : data.hits.length === 0 ? (
            <p data-search-empty className="muted px-2 py-1">
              Nothing found.
            </p>
          ) : (
            groups.map((g) => (
              <section key={g.tab.typeKey} data-search-group={g.tab.typeKey} className="mb-2">
                <h3 className="label px-2">{g.tab.label}</h3>
                <ul>
                  {g.hits.map((hit) => (
                    <li key={hit.id} data-search-hit={hit.name}>
                      <Link href={hrefOf(system.id, hit)} className="block rounded-md px-2 py-1 hover:bg-surface-2" onClick={close}>
                        <span className="text-sm font-medium">{bilingual(hit.name, hit.nameRu)}</span>
                        <span className="ml-1.5 text-xs text-muted">in {where(hit)}</span>
                        {hit.snippet && <Snippet snippet={hit.snippet} />}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
          {data && data.more > 0 && (
            <p data-search-more className="muted px-2 py-1">
              {data.more} more. Type more of the word or filter by type.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

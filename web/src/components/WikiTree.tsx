// The Wiki tab (task W1): the pages as a tree on the left, the open page on the right.
// The server sends each page's parent only when the viewer may see that parent, so the tree is built
// from what arrived: a page whose parent is hidden is simply at the top level.
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useBilingual } from '../lang';
import { trpc, type System } from '../trpc';
import { liveInterval } from '../live';
import { EntityEditor, markNew } from './EntityEditor';
import { EmptyState } from './Icons';
import type { ListRow } from './Lists';
import { entityMark, VisChip } from './Visibility';

const TYPE = 'wiki';
const PARENT = 'parent';

const byName = (a: ListRow, b: ListRow) => a.name.localeCompare(b.name);

/** Children of each page among the given rows; a page whose parent is not among them is at the top. */
function treeOf(rows: ListRow[]) {
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<string, ListRow[]>();
  const roots: ListRow[] = [];
  for (const r of [...rows].sort(byName)) {
    if (r.parentId && ids.has(r.parentId)) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
    else roots.push(r);
  }
  return { roots, children };
}

/** Open or closed branches, remembered per browser. A branch starts open. */
function useBranches() {
  const read = () => {
    try {
      return new Set<string>(JSON.parse(localStorage.getItem('wiki-closed') ?? '[]') as string[]);
    } catch {
      return new Set<string>();
    }
  };
  const [closed, setClosed] = useState(read);
  const toggle = (id: string) => {
    const next = new Set(closed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    try {
      localStorage.setItem('wiki-closed', JSON.stringify([...next]));
    } catch {
      // Without storage the branch still opens and closes, only it is not remembered.
    }
    setClosed(next);
  };
  return { isOpen: (id: string) => !closed.has(id), toggle };
}

export function WikiTab({ system, entityId }: { system: System; entityId?: string }) {
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const bilingual = useBilingual();
  const isDm = system.role === 'dm';
  const list = trpc.entity.list.useQuery({ systemId: system.id, typeKey: TYPE }, { refetchInterval: liveInterval });
  const types = trpc.entity.types.useQuery({ systemId: system.id });
  const canCreate = types.data?.find((t) => t.key === TYPE)?.canCreate ?? false;
  const create = trpc.entity.create.useMutation();
  const link = trpc.entity.link.useMutation();
  const unlink = trpc.entity.unlink.useMutation();
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  // The campaign filter only narrows the list. '' shows everything, 'none' what is outside campaigns.
  const [filter, setFilter] = useState('');
  const branches = useBranches();
  const chosen = system.campaigns.find((c) => c.id === filter);
  const href = (id: string) => `/s/${system.id}/wiki/${id}`;

  const rows = useMemo(() => list.data ?? [], [list.data]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const categories = useMemo(() => [...new Set(rows.flatMap((r) => r.wiki?.categories ?? []))].sort((a, b) => a.localeCompare(b)), [rows]);
  const q = query.trim().toLowerCase();
  const narrowed = q !== '' || category !== '' || filter !== '';
  const shown = rows.filter((r) => {
    if (filter && (filter === 'none' ? r.campaignIds.length > 0 : !r.campaignIds.includes(filter))) return false;
    if (category && !r.wiki?.categories.includes(category)) return false;
    if (!q) return true;
    return [r.name, r.nameRu ?? '', r.wiki?.summary ?? '', ...(r.wiki?.categories ?? [])].some((t) => t.toLowerCase().includes(q));
  });
  const tree = treeOf(shown);
  // The whole tree, for the trail, the child list and the choice of parent on the page.
  const full = useMemo(() => treeOf(rows), [rows]);

  const refresh = async () => {
    await utils.entity.list.invalidate();
    await utils.entity.links.invalidate();
  };
  /** Makes a page, under a parent when one is given, and opens it in Edit. */
  const makePage = async (pageName: string, campaignIds: string[], parentId?: string) => {
    try {
      const { id } = await create.mutateAsync({ systemId: system.id, typeKey: TYPE, name: pageName, campaignIds });
      if (parentId) await link.mutateAsync({ fromId: id, kind: PARENT, toId: parentId });
      markNew(id);
      await refresh();
      navigate(href(id));
      return true;
    } catch {
      // The error of the mutation is shown beside the form.
      return false;
    }
  };

  const campaignNames = (ids: string[]) => system.campaigns.filter((c) => ids.includes(c.id)).map((c) => c.name).join(', ');

  const branch = (r: ListRow, depth: number): React.ReactNode => {
    const kids = tree.children.get(r.id) ?? [];
    const open = narrowed || branches.isOpen(r.id);
    // Only the DM receives who can see a page; a page players cannot see is tinted, with its chip.
    const secret = entityMark(system, r);
    return (
      <li key={r.id} data-wiki-row={r.name}>
        <div className="flex items-start gap-0.5" style={{ paddingLeft: `${depth * 0.9}rem` }}>
          {kids.length > 0 ? (
            <button
              type="button"
              className="mt-2 shrink-0 cursor-pointer rounded text-muted hover:text-fg"
              aria-expanded={open}
              aria-label={`${open ? 'Close' : 'Open'} ${r.name}`}
              disabled={narrowed}
              onClick={() => branches.toggle(r.id)}
            >
              {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <Link
            href={href(r.id)}
            className={`block min-w-0 flex-1 rounded-md px-2 py-1.5 text-sm ${secret ? 'secret-row' : ''} ${r.id === entityId ? 'bg-accent/15' : 'hover:bg-surface-2'}`}
          >
            <span className="font-medium">{bilingual(r.name, r.nameRu)}</span>
            {(secret || r.campaignIds.length > 0) && (
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">
                {secret && <VisChip mark={secret} />}
                {r.campaignIds.length > 0 && campaignNames(r.campaignIds)}
              </span>
            )}
          </Link>
        </div>
        {open && kids.length > 0 && <ul className="space-y-0.5">{kids.map((k) => branch(k, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <div className="grid flex-1 md:grid-cols-[20rem_1fr]">
      {/* On a phone the tree and the page are separate screens. */}
      <aside className={`border-line p-4 md:border-r ${entityId ? 'hidden md:block' : ''}`} data-wiki-tree>
        {canCreate && (
          <form
            className="mb-3 flex gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (!name.trim()) return;
              void makePage(name, chosen ? [chosen.id] : []).then((ok) => ok && setName(''));
            }}
          >
            <input className="input" placeholder="New wiki page…" aria-label="New wiki page" value={name} onChange={(ev) => setName(ev.target.value)} />
            <button className="btn btn-primary" disabled={!name.trim() || create.isPending}>
              Add
            </button>
          </form>
        )}
        <div className="mb-3 space-y-2">
          <input
            className="input"
            type="search"
            placeholder="Search the wiki…"
            aria-label="Search the wiki"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
          />
          {categories.length > 0 && (
            <select className="input" aria-label="Category filter" value={category} onChange={(ev) => setCategory(ev.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
          {system.campaigns.length > 0 && (
            <div>
              <select className="input" aria-label="Campaign filter" value={filter} onChange={(ev) => setFilter(ev.target.value)}>
                <option value="">Everything</option>
                {system.campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    Campaign: {c.name}
                  </option>
                ))}
                <option value="none">Outside campaigns</option>
              </select>
              {chosen && <p className="mt-1 text-xs text-muted">New wiki pages are filed under {chosen.name}.</p>}
            </div>
          )}
        </div>
        {create.error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">Not saved: {create.error.message}</p>}
        {list.data?.length === 0 && <EmptyState>No wiki pages yet.</EmptyState>}
        {rows.length > 0 && shown.length === 0 && <EmptyState>Nothing here.</EmptyState>}
        <ul className="space-y-0.5">{tree.roots.map((r) => branch(r, 0))}</ul>
      </aside>
      <main className={`min-w-0 ${entityId ? '' : 'hidden md:block'}`}>
        {entityId ? (
          <EntityEditor
            key={entityId}
            entityId={entityId}
            system={system}
            noun="wiki page"
            onClose={() => navigate(`/s/${system.id}/wiki`)}
            above={() => <Trail id={entityId} byId={byId} href={href} />}
            below={(editing) => (
              <PageTree
                id={entityId}
                editing={editing}
                isDm={isDm}
                canCreate={canCreate}
                rows={rows}
                byId={byId}
                childrenOf={(id) => full.children.get(id) ?? []}
                href={href}
                busy={create.isPending || link.isPending || unlink.isPending}
                error={(create.error ?? link.error ?? unlink.error)?.message ?? null}
                onChild={(childName) => makePage(childName, byId.get(entityId)?.campaignIds ?? [], entityId)}
                onParent={async (parentId, linkId) => {
                  try {
                    if (linkId) await unlink.mutateAsync({ linkId });
                    if (parentId) await link.mutateAsync({ fromId: entityId, kind: PARENT, toId: parentId });
                  } catch {
                    // The error of the mutation is shown under the choice.
                  }
                  await refresh();
                }}
              />
            )}
          />
        ) : (
          <p className="muted p-6">Choose a wiki page, or add one.</p>
        )}
      </main>
    </div>
  );
}

/** The pages above this one, from the top down, as links. */
function Trail({ id, byId, href }: { id: string; byId: Map<string, ListRow>; href: (id: string) => string }) {
  const bilingual = useBilingual();
  const trail: ListRow[] = [];
  const seen = new Set([id]);
  for (let p = byId.get(id)?.parentId; p && !seen.has(p) && byId.has(p); p = byId.get(p)?.parentId) {
    seen.add(p);
    trail.unshift(byId.get(p)!);
  }
  if (!trail.length) return null;
  return (
    <nav aria-label="Parent pages" className="mb-1 flex flex-wrap items-center gap-x-1 text-sm text-muted" data-wiki-trail>
      {trail.map((p, i) => (
        <span key={p.id} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="size-3.5" aria-hidden />}
          <Link href={href(p.id)} className="hover:text-fg hover:underline">
            {bilingual(p.name, p.nameRu)}
          </Link>
        </span>
      ))}
      <ChevronRight className="size-3.5" aria-hidden />
    </nav>
  );
}

type PageTreeProps = {
  id: string;
  editing: boolean;
  isDm: boolean;
  canCreate: boolean;
  rows: ListRow[];
  byId: Map<string, ListRow>;
  childrenOf: (id: string) => ListRow[];
  href: (id: string) => string;
  busy: boolean;
  error: string | null;
  onChild: (name: string) => Promise<boolean>;
  onParent: (parentId: string | null, linkId: string | null) => Promise<void>;
};

/** Under the text of a page: its child pages, and in Edit the choice of parent and "+ Child page". */
function PageTree({ id, editing, isDm, canCreate, rows, byId, childrenOf, href, busy, error, onChild, onParent }: PageTreeProps) {
  const bilingual = useBilingual();
  const [childName, setChildName] = useState('');
  // The parent link itself, to clear it. Only the DM arranges the tree.
  const links = trpc.entity.links.useQuery({ id }, { enabled: isDm && editing });
  const parentLink = links.data?.find((l) => l.kind === PARENT && l.direction === 'out') ?? null;
  const kids = childrenOf(id);
  // Pages of its own branch are not offered as a parent: that would make a loop.
  const branch = new Set<string>();
  const walk = (pageId: string) => {
    branch.add(pageId);
    for (const k of childrenOf(pageId)) if (!branch.has(k.id)) walk(k.id);
  };
  walk(id);
  const offered = rows.filter((r) => !branch.has(r.id)).sort(byName);
  const parentId = byId.get(id)?.parentId ?? '';

  if (!editing && !kids.length) return null;
  return (
    <section className="mt-4 mb-3" data-wiki-children>
      {kids.length > 0 && (
        <>
          <h2 className="display mb-2 text-base">Child pages</h2>
          <ul className="mb-3 space-y-1 text-sm">
            {kids.map((k) => (
              <li key={k.id} data-wiki-child={k.name}>
                <Link href={href(k.id)} className="font-medium hover:underline">
                  {bilingual(k.name, k.nameRu)}
                </Link>
                {k.wiki?.summary && <span className="text-muted"> · {k.wiki.summary}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && isDm && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-2">
            <span className="muted">Parent page:</span>
            <select
              className="input w-auto"
              aria-label="Parent page"
              value={parentId}
              disabled={busy || links.isLoading}
              onChange={(ev) => void onParent(ev.target.value || null, parentLink?.id ?? null)}
            >
              <option value="">None (top level)</option>
              {offered.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          {canCreate && (
            <form
              className="flex gap-2"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (childName.trim()) void onChild(childName).then((ok) => ok && setChildName(''));
              }}
            >
              <input
                className="input w-48"
                placeholder="Name of the child page…"
                aria-label="Name of the child page"
                value={childName}
                onChange={(ev) => setChildName(ev.target.value)}
              />
              <button className="btn" disabled={!childName.trim() || busy}>
                + Child page
              </button>
            </form>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">Not saved: {error}</p>}
    </section>
  );
}

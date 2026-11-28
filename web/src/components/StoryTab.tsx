// The Story tab (task W4): the story beats in their order on the left, the open beat on the right.
// The DM adds beats, moves them up and down (or drags them), and sets the status from the list.
// The server sends only the beats the viewer may see, so the list shows what arrived.
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useBilingual } from '../lang';
import { trpc, type Out, type System } from '../trpc';
import { EntityEditor, markNew } from './EntityEditor';
import { EmptyState } from './Icons';
import { BEAT_STATUSES, InvolvedPanel, inStoryOrder, STORYBEAT, StatusMark } from './StoryBeats';
import { entityMark, VisChip } from './Visibility';

type ListRow = Out['entity']['list'][number];

export function StoryTab({ system, entityId }: { system: System; entityId?: string }) {
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const bilingual = useBilingual();
  const isDm = system.role === 'dm';
  const list = trpc.entity.list.useQuery({ systemId: system.id, typeKey: STORYBEAT }, { refetchInterval: 10_000 });
  const types = trpc.entity.types.useQuery({ systemId: system.id });
  const canCreate = types.data?.find((t) => t.key === STORYBEAT)?.canCreate ?? false;
  const refresh = async () => {
    await utils.entity.list.invalidate();
    await utils.entity.get.invalidate();
  };
  const create = trpc.entity.create.useMutation({
    onSuccess: async ({ id }) => {
      setName('');
      markNew(id);
      await utils.entity.list.invalidate();
      navigate(href(id));
    },
  });
  const move = trpc.story.move.useMutation({ onSuccess: refresh });
  const setField = trpc.entity.setField.useMutation({ onSuccess: refresh });
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  // The campaign filter only narrows the list. '' shows everything, 'none' what is outside campaigns.
  const [filter, setFilter] = useState('');
  const [dragged, setDragged] = useState<string | null>(null);
  const chosen = system.campaigns.find((c) => c.id === filter);
  const href = (id: string) => `/s/${system.id}/story/${id}`;
  const campaignNames = (ids: string[]) => system.campaigns.filter((c) => ids.includes(c.id)).map((c) => c.name).join(', ');

  const ordered = useMemo(() => inStoryOrder(list.data ?? []), [list.data]);
  const q = query.trim().toLowerCase();
  const shown = ordered.filter((r) => {
    if (filter && (filter === 'none' ? r.campaignIds.length > 0 : !r.campaignIds.includes(filter))) return false;
    if (status && r.beat?.status !== status) return false;
    if (!q) return true;
    return [r.name, r.nameRu ?? '', r.info.summary ?? ''].some((t) => t.toLowerCase().includes(q));
  });

  // Moves work on the whole story, so a beat hidden by a filter keeps its place.
  const beforeOf = (id: string) => {
    const i = ordered.findIndex((r) => r.id === id);
    return i > 0 ? ordered[i - 1]!.id : null;
  };
  const moveUp = (i: number) => move.mutate({ id: shown[i]!.id, afterId: beforeOf(shown[i - 1]!.id) });
  const moveDown = (i: number) => move.mutate({ id: shown[i]!.id, afterId: shown[i + 1]!.id });
  const dropOn = (target: string) => {
    if (!dragged || dragged === target) return;
    const from = ordered.findIndex((r) => r.id === dragged);
    const to = ordered.findIndex((r) => r.id === target);
    move.mutate({ id: dragged, afterId: from < to ? target : beforeOf(target) });
  };

  const row = (r: ListRow, i: number) => {
    // Only the DM receives who can see a beat; a beat players cannot see is tinted, with its chip.
    const secret = entityMark(system, r);
    return (
      <li
        key={r.id}
        data-beat-row={r.name}
        className={`flex items-start gap-1 rounded-md ${secret ? 'secret-row' : ''} ${r.id === entityId ? 'bg-accent/15' : ''} ${dragged === r.id ? 'opacity-50' : ''}`}
        draggable={isDm}
        onDragStart={(ev) => {
          setDragged(r.id);
          ev.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => setDragged(null)}
        onDragOver={(ev) => isDm && dragged && ev.preventDefault()}
        onDrop={(ev) => {
          ev.preventDefault();
          dropOn(r.id);
          setDragged(null);
        }}
      >
        {isDm && <GripVertical className="mt-2.5 size-4 shrink-0 cursor-grab text-muted" aria-hidden />}
        <Link href={href(r.id)} className={`block min-w-0 flex-1 rounded-md px-2 py-1.5 text-sm ${r.id === entityId ? '' : 'hover:bg-surface-2'}`}>
          <span className="font-medium">{bilingual(r.name, r.nameRu)}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
            {!isDm && <StatusMark status={r.beat?.status} />}
            {r.beat?.session != null && <span data-beat-session>Session {r.beat.session}</span>}
            {secret && <VisChip mark={secret} />}
            {r.campaignIds.length > 0 && <span>{campaignNames(r.campaignIds)}</span>}
          </span>
          {r.info.summary && <span className="block truncate text-xs text-muted">{r.info.summary}</span>}
        </Link>
        {isDm && (
          <div className="flex shrink-0 flex-col items-end gap-1 py-1">
            <div className="flex items-center gap-1">
              <StatusMark status={r.beat?.status} />
              <select
                className="input w-auto px-1 py-0 text-xs"
                aria-label={`Status of ${r.name}`}
                value={r.beat?.status ?? 'planned'}
                disabled={setField.isPending}
                onChange={(ev) => setField.mutate({ id: r.id, fieldId: 'status', value: ev.target.value })}
              >
                {BEAT_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex gap-1">
              <button type="button" className="btn px-1 py-0" aria-label={`Move ${r.name} up`} title="Move up" disabled={i === 0 || move.isPending} onClick={() => moveUp(i)}>
                <ArrowUp className="size-3.5" aria-hidden />
              </button>
              <button
                type="button"
                className="btn px-1 py-0"
                aria-label={`Move ${r.name} down`}
                title="Move down"
                disabled={i === shown.length - 1 || move.isPending}
                onClick={() => moveDown(i)}
              >
                <ArrowDown className="size-3.5" aria-hidden />
              </button>
            </div>
          </div>
        )}
      </li>
    );
  };

  const error = create.error ?? move.error ?? setField.error;
  return (
    <div className="grid flex-1 md:grid-cols-[24rem_1fr]">
      {/* On a phone the list and the beat are separate screens. */}
      <aside className={`border-line p-4 md:border-r ${entityId ? 'hidden md:block' : ''}`} data-story-list>
        {canCreate && (
          <form
            className="mb-3 flex gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (name.trim()) create.mutate({ systemId: system.id, typeKey: STORYBEAT, name, campaignIds: chosen ? [chosen.id] : [] });
            }}
          >
            <input className="input" placeholder="New story beat…" aria-label="New story beat" value={name} onChange={(ev) => setName(ev.target.value)} />
            <button className="btn btn-primary" disabled={!name.trim() || create.isPending}>
              Add
            </button>
          </form>
        )}
        <div className="mb-3 space-y-2">
          <input
            className="input"
            type="search"
            placeholder="Search the story…"
            aria-label="Search the story"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
          />
          <select className="input" aria-label="Status filter" value={status} onChange={(ev) => setStatus(ev.target.value)}>
            <option value="">All statuses</option>
            {BEAT_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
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
              {chosen && <p className="mt-1 text-xs text-muted">New story beats are filed under {chosen.name}.</p>}
            </div>
          )}
        </div>
        {error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">Not saved: {error.message}</p>}
        {list.data?.length === 0 && <EmptyState>No story beats yet.</EmptyState>}
        {ordered.length > 0 && shown.length === 0 && <EmptyState>Nothing here.</EmptyState>}
        <ol className="space-y-1">{shown.map(row)}</ol>
      </aside>
      <main className={`min-w-0 ${entityId ? '' : 'hidden md:block'}`}>
        {entityId ? (
          <EntityEditor
            key={entityId}
            entityId={entityId}
            system={system}
            noun="story beat"
            onClose={() => navigate(`/s/${system.id}/story`)}
            below={(editing) => <InvolvedPanel system={system} beatId={entityId} editing={editing} />}
          />
        ) : (
          <p className="muted p-6">Choose a story beat{canCreate ? ', or add one' : ''}.</p>
        )}
      </main>
    </div>
  );
}

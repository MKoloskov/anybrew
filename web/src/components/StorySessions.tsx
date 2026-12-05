// Session logs and the campaign summary (task W5): the Sessions list and the Summary page of the Story tab,
// the beats a log touched (on the log's page) and the logs that touched a beat (on the beat's page).
// The server sends only what the reader may see, so everything here shows what arrived.
import { useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { trpc, type Out, type System } from '../trpc';
import { liveInterval } from '../live';
import { showDay } from '../dates';
import { EmptyState } from './Icons';
import { RichTextEditor, RichTextView } from './RichText';
import { BEAT_STATUSES, inStoryOrder, STORYBEAT, StatusMark } from './StoryBeats';
import { entityMark, VisChip } from './Visibility';

export const SESSION = 'session';
export const TOUCHES = 'touches';

type ListRow = Out['entity']['list'][number];

/** The logs newest first: by session number, then by the time made. A log without a number yet is the newest. */
export const newestFirst = (rows: ListRow[]) =>
  [...rows].sort((a, b) => {
    const x = a.log?.number ?? Infinity;
    const y = b.log?.number ?? Infinity;
    return x === y ? (b.log?.made ?? 0) - (a.log?.made ?? 0) : y > x ? 1 : -1;
  });

/** Narrows rows to a campaign: '' keeps everything, 'none' keeps what is outside campaigns. */
export const inCampaign = (r: { campaignIds: string[] }, filter: string) =>
  !filter || (filter === 'none' ? r.campaignIds.length === 0 : r.campaignIds.includes(filter));

const logTitle = (r: ListRow) => [r.log?.number != null ? `Session ${r.log.number}` : '', r.log?.date ? showDay(r.log.date) : ''].filter(Boolean).join(' · ');

export function CampaignSelect({ system, value, onChange }: { system: System; value: string; onChange: (v: string) => void }) {
  if (!system.campaigns.length) return null;
  return (
    <select className="input" aria-label="Campaign filter" value={value} onChange={(ev) => onChange(ev.target.value)}>
      <option value="">Everything</option>
      {system.campaigns.map((c) => (
        <option key={c.id} value={c.id}>
          Campaign: {c.name}
        </option>
      ))}
      <option value="none">Outside campaigns</option>
    </select>
  );
}

/** The left column of the Sessions view: new log, search, campaign filter and the logs, newest first. */
export function SessionsList({
  system,
  logs,
  openId,
  filter,
  onFilter,
  canCreate,
  create,
  creating,
  error,
  hrefOf,
}: {
  system: System;
  logs: ListRow[] | undefined;
  openId?: string;
  filter: string;
  onFilter: (v: string) => void;
  canCreate: boolean;
  create: (name: string) => void;
  creating: boolean;
  error?: string;
  hrefOf: (id: string) => string;
}) {
  const bilingual = useBilingual();
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const chosen = system.campaigns.find((c) => c.id === filter);
  const q = query.trim().toLowerCase();
  const shown = newestFirst(logs ?? []).filter(
    (r) => inCampaign(r, filter) && (!q || [r.name, r.nameRu ?? '', r.log?.date ?? '', r.log?.date ? showDay(r.log.date) : '', r.log?.excerpt ?? ''].some((t) => t.toLowerCase().includes(q))),
  );
  return (
    <div data-sessions-list>
      {canCreate && (
        <form
          className="mb-3 flex gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (name.trim()) {
              create(name);
              setName('');
            }
          }}
        >
          <input className="input min-w-0" placeholder="New session log…" aria-label="New session log" value={name} onChange={(ev) => setName(ev.target.value)} />
          <button className="btn btn-primary" disabled={!name.trim() || creating}>
            Add
          </button>
        </form>
      )}
      <div className="mb-3 space-y-2">
        <input className="input" type="search" placeholder="Search the sessions…" aria-label="Search the sessions" value={query} onChange={(ev) => setQuery(ev.target.value)} />
        <CampaignSelect system={system} value={filter} onChange={onFilter} />
        {chosen && canCreate && <p className="text-xs text-muted">New session logs are filed under {chosen.name}.</p>}
      </div>
      {error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">Not saved: {error}</p>}
      {logs?.length === 0 && <EmptyState>No session logs yet.</EmptyState>}
      {(logs?.length ?? 0) > 0 && shown.length === 0 && <EmptyState>Nothing here.</EmptyState>}
      <ol className="space-y-1">
        {shown.map((r) => {
          const secret = entityMark(system, r);
          return (
            <li key={r.id} data-session-row={r.name} className={`rounded-md ${secret ? 'secret-row' : ''} ${r.id === openId ? 'bg-accent/15' : ''}`}>
              <Link href={hrefOf(r.id)} className={`block min-w-0 rounded-md px-2 py-1.5 text-sm ${r.id === openId ? '' : 'hover:bg-surface-2'}`}>
                <span className="font-medium break-words">{bilingual(r.name, r.nameRu)}</span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  {logTitle(r) && <span data-session-title>{logTitle(r)}</span>}
                  {secret && <VisChip mark={secret} />}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const SHORT = 8;

/** The campaign summary: the overview, the beats by status and the last five logs, for the chosen campaign (or everything). */
export function SummaryView({
  system,
  beats,
  logs,
  filter,
  onFilter,
  beatHref,
  logHref,
}: {
  system: System;
  beats: ListRow[] | undefined;
  logs: ListRow[] | undefined;
  filter: string;
  onFilter: (v: string) => void;
  beatHref: (id: string) => string;
  logHref: (id: string) => string;
}) {
  const utils = trpc.useUtils();
  const bilingual = useBilingual();
  const isDm = system.role === 'dm';
  const save = trpc.system.updateCampaign.useMutation({ onSuccess: () => utils.system.get.invalidate() });
  const chosen = system.campaigns.find((c) => c.id === filter);
  const inBeats = inStoryOrder((beats ?? []).filter((r) => inCampaign(r, filter)));
  const last = newestFirst((logs ?? []).filter((r) => inCampaign(r, filter))).slice(0, 5);
  // With no campaign chosen the overviews of all the campaigns the reader belongs to are shown, read-only.
  const overviews = chosen ? [] : system.campaigns.filter((c) => c.overview);

  return (
    <div data-summary data-summary-campaign={chosen?.name ?? ''}>
      <div className="mb-3">
        <CampaignSelect system={system} value={filter} onChange={onFilter} />
      </div>
      {chosen ? (
        <section className="card mb-3 p-3 text-sm" data-overview>
          <h2 className="display mb-2 text-base">Overview</h2>
          {isDm ? (
            <RichTextEditor key={chosen.id} value={chosen.overview} disabled={false} label="Campaign overview" plain onSave={(html) => save.mutate({ systemId: system.id, campaignId: chosen.id, overview: html ?? '' })} />
          ) : chosen.overview ? (
            <RichTextView html={chosen.overview} glossary />
          ) : (
            <p className="muted">Nothing written yet.</p>
          )}
          {save.error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">Not saved: {save.error.message}</p>}
        </section>
      ) : (
        <>
          {isDm && system.campaigns.length > 0 && <p className="muted mb-3 text-sm">Choose a campaign to write its overview.</p>}
          {overviews.map((c) => (
            <section key={c.id} className="card mb-3 p-3 text-sm" data-overview={c.name}>
              <h2 className="display mb-2 text-base">{c.name}</h2>
              <RichTextView html={c.overview} glossary />
            </section>
          ))}
        </>
      )}

      {BEAT_STATUSES.map((s) => {
        const rows = inBeats.filter((r) => (r.beat?.status ?? 'planned') === s.value);
        return (
          <section key={s.value} className="card mb-3 p-3 text-sm" data-summary-status={s.value}>
            <h3 className="mb-1 font-semibold">
              {s.label} <span className="font-normal text-muted" data-count>{rows.length}</span>
            </h3>
            {rows.length === 0 ? (
              <p className="muted">None.</p>
            ) : (
              <ul className="space-y-0.5">
                {rows.slice(0, SHORT).map((r) => (
                  <li key={r.id} data-summary-beat={r.name}>
                    <Link href={beatHref(r.id)} className="text-accent underline break-words">
                      {bilingual(r.name, r.nameRu)}
                    </Link>
                  </li>
                ))}
                {rows.length > SHORT && <li className="muted">and {rows.length - SHORT} more</li>}
              </ul>
            )}
          </section>
        );
      })}

      <section className="card mb-3 p-3 text-sm" data-summary-sessions>
        <h3 className="mb-1 font-semibold">Last sessions</h3>
        {last.length === 0 && <p className="muted">No session logs yet.</p>}
        <ul className="space-y-2">
          {last.map((r) => (
            <li key={r.id} data-summary-session={r.name}>
              <Link href={logHref(r.id)} className="text-accent underline break-words">
                {bilingual(r.name, r.nameRu)}
              </Link>
              {logTitle(r) && <span className="text-xs text-muted"> · {logTitle(r)}</span>}
              {r.log?.excerpt && <p className="line-clamp-3 text-xs text-muted">{r.log.excerpt}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** On the page of a log: the beats it touched, in story order; in Edit the DM adds and removes them. */
export function TouchedPanel({ system, logId, editing, beatHref }: { system: System; logId: string; editing: boolean; beatHref: (id: string) => string }) {
  const utils = trpc.useUtils();
  const bilingual = useBilingual();
  const isDm = system.role === 'dm';
  const links = trpc.entity.links.useQuery({ id: logId }, { refetchInterval: liveInterval });
  const beats = trpc.entity.list.useQuery({ systemId: system.id, typeKey: STORYBEAT }, { refetchInterval: liveInterval });
  const refresh = () => {
    void utils.entity.links.invalidate();
    void utils.entity.history.invalidate({ id: logId });
  };
  const link = trpc.entity.link.useMutation({ onSuccess: refresh });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });
  const [chosen, setChosen] = useState('');
  const rows = inStoryOrder(beats.data ?? []);
  const place = (id: string) => {
    const i = rows.findIndex((r) => r.id === id);
    return i < 0 ? rows.length : i;
  };
  const touched = (links.data ?? []).filter((l) => l.kind === TOUCHES && l.direction === 'out').sort((a, b) => place(a.other.id) - place(b.other.id));
  const canChange = editing && isDm;
  if (!touched.length && !canChange) return null;
  const taken = new Set(touched.map((l) => l.other.id));
  const free = rows.filter((r) => !taken.has(r.id));
  const error = link.error ?? unlink.error;

  return (
    <section className="card mt-4 mb-3 p-3 text-sm" data-touched>
      <h2 className="display mb-2 text-base">
        Story beats touched <span className="font-sans text-sm text-muted">· {touched.length}</span>
      </h2>
      {!touched.length && <p className="muted mb-2">None yet.</p>}
      <ul className="space-y-1">
        {touched.map((l) => {
          const secret = l.other.seenBy ? entityMark(system, l.other.seenBy) : null;
          const beat = rows.find((r) => r.id === l.other.id)?.beat;
          return (
            <li key={l.id} className={`flex items-baseline justify-between gap-2 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`} data-touched-beat={l.other.name}>
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <Link href={beatHref(l.other.id)} className="text-accent underline break-words">
                  {bilingual(l.other.name, l.other.nameRu)}
                </Link>
                {beat && <StatusMark status={beat.status} />}
                {secret && <VisChip mark={secret} />}
              </span>
              {canChange && (
                <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Remove ${l.other.name}`} disabled={unlink.isPending} onClick={() => unlink.mutate({ linkId: l.id })}>
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {canChange && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (chosen) link.mutate({ fromId: logId, kind: TOUCHES, toId: chosen }, { onSuccess: () => setChosen('') });
          }}
        >
          <select className="input w-auto max-w-full" aria-label="Story beat to add" value={chosen} onChange={(ev) => setChosen(ev.target.value)}>
            <option value="">{beats.data ? 'Choose a story beat…' : 'Loading…'}</option>
            {free.map((r) => (
              <option key={r.id} value={r.id}>
                {bilingual(r.name, r.nameRu)}
              </option>
            ))}
          </select>
          <button className="btn btn-primary px-2 py-0.5 text-xs" disabled={!chosen || link.isPending}>
            Add beat
          </button>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">Not saved: {error.message}</p>}
    </section>
  );
}

/** On the page of a beat: the logs that touched it, newest first. Nothing when there are none. */
export function SessionsOfBeat({ system, beatId, logs, logHref }: { system: System; beatId: string; logs: ListRow[] | undefined; logHref: (id: string) => string }) {
  const bilingual = useBilingual();
  const links = trpc.entity.links.useQuery({ id: beatId }, { refetchInterval: liveInterval });
  const mine = new Set((links.data ?? []).filter((l) => l.kind === TOUCHES && l.direction === 'in').map((l) => l.other.id));
  const rows = newestFirst((logs ?? []).filter((r) => mine.has(r.id)));
  if (!rows.length) return null;
  return (
    <section className="card mt-4 mb-3 p-3 text-sm" data-sessions-of>
      <h3 className="mb-2 font-semibold">
        Sessions <span className="font-normal text-muted">· {rows.length}</span>
      </h3>
      <ul className="space-y-1">
        {rows.map((r) => {
          const secret = entityMark(system, r);
          return (
            <li key={r.id} className={`flex flex-wrap items-baseline gap-x-2 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`} data-session-of={r.name}>
              <Link href={logHref(r.id)} className="text-accent underline break-words">
                {bilingual(r.name, r.nameRu)}
              </Link>
              {logTitle(r) && <span className="text-xs text-muted">{logTitle(r)}</span>}
              {secret && <VisChip mark={secret} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

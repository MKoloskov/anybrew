// Story beats (task W4): the pieces shared by the Story tab, the pages of other entries and, later,
// the campaign summary and the session logs: the status mark, the entries a beat involves, and the
// beats an entry is involved in. The server sends a link only when the viewer may see both ends.
import { useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { tabOfType } from '../tabs';
import { trpc, type Out, type System } from '../trpc';
import { liveInterval } from '../live';
import { entityMark, VisChip } from './Visibility';

export const STORYBEAT = 'storybeat';
export const INVOLVES = 'involves';

export const BEAT_STATUSES = [
  { value: 'planned', label: 'Planned', dot: 'bg-muted' },
  { value: 'in_play', label: 'In play', dot: 'bg-accent' },
  { value: 'done', label: 'Done', dot: 'bg-emerald-600 dark:bg-emerald-400' },
  { value: 'dropped', label: 'Dropped', dot: 'bg-red-600 dark:bg-red-400' },
] as const;

const statusOf = (value: string | null | undefined) => BEAT_STATUSES.find((s) => s.value === value) ?? BEAT_STATUSES[0];

type LinkRow = Out['entity']['links'][number];
type ListRow = Out['entity']['list'][number];

/** The beats of a System in their order. */
export const inStoryOrder = (rows: ListRow[]) =>
  [...rows].sort((a, b) => (a.beat?.order ?? 0) - (b.beat?.order ?? 0) || a.name.localeCompare(b.name));

/** The status of a beat: a coloured dot and its word, so it reads without the colour. */
export function StatusMark({ status }: { status: string | null | undefined }) {
  const s = statusOf(status);
  return (
    <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap" data-status={s.value}>
      <span className={`size-2 shrink-0 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

const hrefOf = (systemId: string, other: { id: string; typeKey: string }) => `/s/${systemId}/${tabOfType(other.typeKey)?.key ?? 'notes'}/${other.id}`;

/** On the page of a beat: the entries it involves; in Edit the DM adds and removes them. */
export function InvolvedPanel({ system, beatId, editing }: { system: System; beatId: string; editing: boolean }) {
  const utils = trpc.useUtils();
  const bilingual = useBilingual();
  const isDm = system.role === 'dm';
  const links = trpc.entity.links.useQuery({ id: beatId }, { refetchInterval: liveInterval });
  const all = trpc.entity.list.useQuery({ systemId: system.id }, { enabled: editing && isDm });
  const refresh = () => {
    void utils.entity.links.invalidate();
    void utils.entity.history.invalidate({ id: beatId });
  };
  const link = trpc.entity.link.useMutation({ onSuccess: refresh });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });
  const [chosen, setChosen] = useState('');
  const involved = (links.data ?? [])
    .filter((l) => l.kind === INVOLVES && l.direction === 'out')
    .sort((a, b) => a.other.name.localeCompare(b.other.name));
  const canChange = editing && isDm;
  if (!involved.length && !canChange) return null;

  // What may be added: every entry not involved yet, grouped by its tab. Beats do not involve beats.
  const taken = new Set(involved.map((l) => l.other.id));
  const free = (all.data ?? []).filter((r) => r.typeKey !== STORYBEAT && !taken.has(r.id) && !r.oneOff);
  const groups = new Map<string, ListRow[]>();
  for (const r of free) {
    const label = tabOfType(r.typeKey)?.label ?? 'Other';
    groups.set(label, [...(groups.get(label) ?? []), r]);
  }
  const error = link.error ?? unlink.error;

  return (
    <section className="card mt-4 mb-3 p-3 text-sm" data-involved>
      <h2 className="display mb-2 text-base">
        Involved <span className="font-sans text-sm text-muted">· {involved.length}</span>
      </h2>
      {!involved.length && <p className="muted mb-2">Nobody and nothing yet.</p>}
      <ul className="space-y-1">
        {involved.map((l: LinkRow) => {
          // Only the DM receives who can see the other end; an entry players cannot see is tinted, with its chip.
          const secret = l.other.seenBy ? entityMark(system, l.other.seenBy) : null;
          return (
            <li key={l.id} className={`flex items-baseline justify-between gap-2 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`} data-involved-entry={l.other.name}>
              <span>
                <Link href={hrefOf(system.id, l.other)} className="text-accent underline">
                  {bilingual(l.other.name, l.other.nameRu)}
                </Link>
                <span className="text-muted"> · {tabOfType(l.other.typeKey)?.noun ?? 'entry'}</span>
                {secret && <VisChip mark={secret} className="ml-1.5" />}
              </span>
              {canChange && (
                <button
                  type="button"
                  className="btn px-2 py-0.5 text-xs"
                  aria-label={`Remove ${l.other.name}`}
                  disabled={unlink.isPending}
                  onClick={() => unlink.mutate({ linkId: l.id })}
                >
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
            if (chosen) link.mutate({ fromId: beatId, kind: INVOLVES, toId: chosen }, { onSuccess: () => setChosen('') });
          }}
        >
          <select className="input w-auto max-w-xs" aria-label="Entry to involve" value={chosen} onChange={(ev) => setChosen(ev.target.value)}>
            <option value="">{all.data ? 'Choose a character, page or entry…' : 'Loading…'}</option>
            {[...groups.entries()].map(([label, rows]) => (
              <optgroup key={label} label={label}>
                {rows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {bilingual(r.name, r.nameRu)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button className="btn btn-primary px-2 py-0.5 text-xs" disabled={!chosen || link.isPending}>
            Involve
          </button>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">Not saved: {error.message}</p>}
    </section>
  );
}

/** On the page of any other entry: the story beats it is involved in, in story order. Nothing when there are none. */
export function StoryBeatsOf({ system, entityId }: { system: System; entityId: string }) {
  const bilingual = useBilingual();
  const links = trpc.entity.links.useQuery({ id: entityId }, { refetchInterval: liveInterval });
  const mine = (links.data ?? []).filter((l) => l.kind === INVOLVES && l.direction === 'in');
  const beats = trpc.entity.list.useQuery({ systemId: system.id, typeKey: STORYBEAT }, { enabled: mine.length > 0 });
  if (!mine.length) return null;
  const rows = inStoryOrder(beats.data ?? []);
  const place = (id: string) => {
    const i = rows.findIndex((r) => r.id === id);
    return i < 0 ? rows.length : i;
  };
  return (
    <section className="card mt-4 mb-3 p-3 text-sm" data-story-beats>
      <h3 className="mb-2 font-semibold">
        Story beats <span className="font-normal text-muted">· {mine.length}</span>
      </h3>
      <ul className="space-y-1">
        {[...mine]
          .sort((a, b) => place(a.other.id) - place(b.other.id))
          .map((l) => {
            const secret = l.other.seenBy ? entityMark(system, l.other.seenBy) : null;
            const beat = rows.find((r) => r.id === l.other.id)?.beat;
            return (
              <li key={l.id} className={`flex flex-wrap items-baseline gap-x-2 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`} data-story-beat={l.other.name}>
                <Link href={`/s/${system.id}/story/${l.other.id}`} className="text-accent underline">
                  {bilingual(l.other.name, l.other.nameRu)}
                </Link>
                {beat && <StatusMark status={beat.status} />}
                {beat?.session != null && <span className="text-xs text-muted">Session {beat.session}</span>}
                {secret && <VisChip mark={secret} />}
              </li>
            );
          })}
      </ul>
    </section>
  );
}

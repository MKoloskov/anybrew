// Progression History recorded by the app (task U8): what happened to a character, grouped by the
// session it belongs to (task U13), or by its total level. The server writes the entries and sends only
// what the viewer may read: an entry about a feature, spell or class the viewer may not see arrives
// without its name, and of a session log the viewer may not see only the number and the date arrive.
// The session of an entry is worked out by the server from the dates of the logs each time the page is
// asked for; the owner and the DM may set it by hand instead, add a note, and hide an entry that was a mistake.
import { useState } from 'react';
import { Link } from 'wouter';
import { trpc, type Out } from '../trpc';
import { liveInterval } from '../live';
import { showDay } from '../dates';

type Entry = Out['progression']['list']['entries'][number];
type Session = NonNullable<Entry['session']>;

const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** What an entry says: the words before the name, the kind of thing for when the name is not sent, the words after, and the tab its page is on. */
const WORDS: Record<Entry['kind'], { verb: string; thing: string; tab: string }> = {
  class_taken: { verb: 'Took the class', thing: 'a class', tab: 'rules' },
  class_dropped: { verb: 'Dropped the class', thing: 'a class', tab: 'rules' },
  level_up: { verb: 'Level up in', thing: 'a class', tab: 'rules' },
  level_down: { verb: 'Level down in', thing: 'a class', tab: 'rules' },
  feature_added: { verb: 'Gained the feature', thing: 'a feature', tab: 'features' },
  feature_removed: { verb: 'Lost the feature', thing: 'a feature', tab: 'features' },
  spell_added: { verb: 'Learned the spell', thing: 'a spell', tab: 'spells' },
  spell_removed: { verb: 'Lost the spell', thing: 'a spell', tab: 'spells' },
  talent_taken: { verb: 'Took the talent', thing: 'a talent', tab: '' },
  talent_returned: { verb: 'Gave back the talent', thing: 'a talent', tab: '' },
};

/** "Took a class", "Gained a feature": the same sentence without the name. */
const unnamed = (kind: Entry['kind']) => `${WORDS[kind].verb.replace(/ the \w+$/, '')} ${WORDS[kind].thing}`;

/** The level in the class, after a class entry: "level 1", "level 2 → 3". */
function classLevels(e: Entry): string {
  const { classLevel, from } = e.detail;
  if (e.kind === 'class_dropped') return from !== undefined ? `was level ${from}` : '';
  if (classLevel === undefined) return '';
  return from !== undefined ? `level ${from} → ${classLevel}` : `level ${classLevel}`;
}

/** After a feature taken from a class (C6): the class and the level gained, "Alternate Wizard, level 4". */
function gainedFrom(e: Entry): string {
  const { className, gained } = e.detail;
  return [className ?? '', gained !== undefined ? `level ${gained}` : ''].filter(Boolean).join(', ');
}

/** The buttons above the entries: which kinds they show. */
const SHOW = [
  { key: 'all', label: 'All', kinds: null },
  { key: 'levels', label: 'Level-ups', kinds: ['class_taken', 'class_dropped', 'level_up', 'level_down'] },
  { key: 'features', label: 'Features', kinds: ['feature_added', 'feature_removed'] },
  { key: 'spells', label: 'Spells', kinds: ['spell_added', 'spell_removed'] },
  { key: 'talents', label: 'Talents', kinds: ['talent_taken', 'talent_returned'] },
] as const;

/** "Session 14", or the title of a log without a number. */
const sessionName = (s: Session) => (s.number !== null ? `Session ${s.number}` : (s.title ?? 'Session log'));

/** One group per session log: the same log is the same session whether it was worked out or set by hand. */
const sessionKey = (s: Session | null) => (s === null ? 'none' : (s.id ?? `${s.number ?? ''}|${s.date ?? ''}`));

/** Newest session first: by date, then by number; a number set by hand without a log after the dated ones. */
const newerFirst = (a: Session, b: Session) => (b.date ?? '').localeCompare(a.date ?? '') || (b.number ?? -1) - (a.number ?? -1);

type Props = { entityId: string; systemId: string; isDm: boolean; editing: boolean };

export function Progression({ entityId, systemId, isDm, editing }: Props) {
  const utils = trpc.useUtils();
  const page = trpc.progression.list.useQuery({ id: entityId }, { refetchInterval: liveInterval });
  const refresh = () => void utils.progression.list.invalidate({ id: entityId });
  const setSession = trpc.progression.setSession.useMutation({ onSuccess: refresh });
  const setNote = trpc.progression.setNote.useMutation({ onSuccess: refresh });
  const setHidden = trpc.progression.setHidden.useMutation({ onSuccess: refresh });
  const [show, setShow] = useState<(typeof SHOW)[number]['key']>('all');
  const [bySession, setBySession] = useState(true);
  if (!page.data) return null;
  const { since, sessions } = page.data;
  const kinds = SHOW.find((s) => s.key === show)!.kinds as readonly string[] | null;
  const entries = page.data.entries.filter((e) => !kinds || kinds.includes(e.kind));
  const canChange = page.data.canEdit && editing;
  const error = setSession.error ?? setNote.error ?? setHidden.error;

  const row = (e: Entry) => (
    <EntryRow
      key={e.id}
      entry={e}
      systemId={systemId}
      isDm={isDm}
      canChange={canChange}
      bySession={bySession}
      sessions={sessions}
      onSession={(session) => setSession.mutate({ id: e.id, session })}
      onNote={(note) => setNote.mutate({ id: e.id, note })}
      onHidden={(hidden) => setHidden.mutate({ id: e.id, hidden })}
    />
  );

  // By session: the newest session first, "No session" last; inside a session the newest entry first (as the server sends them).
  const groups = new Map<string, { session: Session | null; entries: Entry[] }>();
  for (const e of entries) {
    const key = sessionKey(e.session);
    if (!groups.has(key)) groups.set(key, { session: e.session, entries: [] });
    groups.get(key)!.entries.push(e);
  }
  const bySessions = [...groups.values()].sort((a, b) => (!a.session ? 1 : !b.session ? -1 : newerFirst(a.session, b.session)));
  // By level: the highest first.
  const levels = [...new Set(entries.map((e) => e.level))].sort((a, b) => b - a);

  return (
    <div className="mb-3 text-sm" data-progression>
      <h2 className="display mb-1 text-base">Recorded by the app</h2>
      <p className="muted mb-3" data-progression-since>
        Recorded automatically since {when(since)}. Anything earlier is only in the table written by hand below.
      </p>
      <section className="card mb-3 bg-surface-2 p-3" data-progression-rule>
        <h3 className="display mb-1 text-base">How the session is filled</h3>
        <p className="max-w-[75ch]">
          Nothing is stamped on an entry. Each time the page is shown, an entry takes the session log of the character&rsquo;s campaigns whose date is the
          latest on or before the entry&rsquo;s own date. A log written later, or a corrected log date, moves the entries by itself. A session chosen by hand
          wins and is marked &ldquo;by hand&rdquo;. An entry older than every log shows &ldquo;No session&rdquo;.
        </p>
      </section>
      {!page.data.entries.length ? (
        <p className="muted mb-3 italic">Nothing recorded yet: a level, a class, a feature, a spell or a talent will show here when it changes.</p>
      ) : (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
            {SHOW.map((s) => (
              <button
                key={s.key}
                type="button"
                className={`btn ${show === s.key ? 'border-accent bg-surface-2 font-semibold' : ''}`}
                aria-pressed={show === s.key}
                onClick={() => setShow(s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <label className="ml-auto flex min-h-9 items-center gap-2">
            <input type="checkbox" className="h-4 w-4" checked={bySession} onChange={(ev) => setBySession(ev.target.checked)} />
            Group by session
          </label>
        </div>
      )}
      {bySession
        ? bySessions.map(({ session: s, entries: list }) => (
            <section
              key={sessionKey(s)}
              className="card mb-3 p-3"
              data-progression-session={s === null ? 'none' : (s.number ?? '')}
              data-session-date={s?.date ?? ''}
              data-session-title={s?.title ?? ''}
            >
              <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="display text-base">{s ? sessionName(s) : 'No session'}</h3>
                {s ? (
                  <span className="text-xs text-muted" data-session-about>
                    {[s.number !== null ? s.title : null, s.date ? showDay(s.date) : null].filter(Boolean).join(' · ')}
                  </span>
                ) : (
                  <span className="text-xs text-muted">Older than every dated session log of the character&rsquo;s campaigns. A log with an earlier date picks these up by itself.</span>
                )}
                {s?.id && (
                  <Link href={`/s/${systemId}/story/sessions/${s.id}`} className="ml-auto text-accent underline" data-session-link>
                    Open the session log →
                  </Link>
                )}
              </div>
              <ul>{list.map(row)}</ul>
            </section>
          ))
        : levels.map((level) => (
            <section key={level} className="card mb-3 p-3" data-progression-level={level}>
              <h3 className="display mb-1 text-base">{level > 0 ? `Level ${level}` : 'No level yet'}</h3>
              <ul>{entries.filter((e) => e.level === level).map(row)}</ul>
            </section>
          ))}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">Not saved: {error.message}</p>}
    </div>
  );
}

type RowProps = {
  entry: Entry;
  systemId: string;
  isDm: boolean;
  canChange: boolean;
  bySession: boolean;
  sessions: Session[];
  onSession: (session: number | null) => void;
  onNote: (note: string) => void;
  onHidden: (hidden: boolean) => void;
};

function EntryRow({ entry: e, systemId, isDm, canChange, bySession, sessions, onSession, onNote, onHidden }: RowProps) {
  const words = WORDS[e.kind];
  const levels = words.thing === 'a class' ? classLevels(e) : words.thing === 'a feature' ? gainedFrom(e) : '';
  const said = e.name === null ? unnamed(e.kind) : `${words.verb} ${e.name}`;
  // The typed text of the note; null while it shows what the server holds.
  const [note, setNote] = useState<string | null>(null);
  const saveNote = () => {
    if (note === null) return;
    if (note.trim() !== (e.note ?? '')) onNote(note);
    setNote(null);
  };
  // The sessions to choose from by hand: the logs the reader may open, and the number set by hand if it is not one of them.
  const choices = e.sessionByHand && e.session && !sessions.some((s) => s.number === e.session!.number) ? [...sessions, e.session] : sessions;
  const mark = e.sessionByHand ? 'by hand' : e.session ? 'auto' : 'none';
  return (
    <li
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0 ${e.hidden ? 'secret-row -mx-1 rounded-md px-1' : ''}`}
      data-progression-entry={e.kind}
      data-entry-name={e.name ?? ''}
      data-level={e.level}
      data-session={e.session?.number ?? ''}
      data-session-by-hand={e.sessionByHand || undefined}
      data-note={e.note ?? ''}
      data-hidden={e.hidden || undefined}
      data-undone={e.undone || undefined}
    >
      <span className="chip">{e.level > 0 ? `Level ${e.level}` : 'No level'}</span>
      <div className="min-w-0 flex-[1_1_16rem]">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className={e.undone ? 'text-muted line-through' : ''} data-entry-text>
            {e.name === null ? (
              unnamed(e.kind)
            ) : (
              <>
                {words.verb}{' '}
                {e.subjectId && words.tab ? (
                  <Link href={`/s/${systemId}/${words.tab}/${e.subjectId}`} className="text-accent underline">
                    {e.name}
                  </Link>
                ) : (
                  <span className="font-medium">{e.name}</span>
                )}
              </>
            )}
            {levels && <span className="text-muted"> ({levels})</span>}
          </span>
          {e.undone && <span className="chip">undone in History</span>}
          {e.hidden && <span className="chip chip-secret">hidden</span>}
          {!bySession && !canChange && e.session && (
            <span className="text-xs text-muted" data-entry-session>
              {e.session.id ? (
                <Link href={`/s/${systemId}/story/sessions/${e.session.id}`} className="text-accent underline">
                  {sessionName(e.session)}
                </Link>
              ) : (
                sessionName(e.session)
              )}
            </span>
          )}
          {!canChange && e.sessionByHand && <span className="chip border-accent text-accent">by hand</span>}
        </div>
        <div className="text-xs text-muted">
          {when(e.at)}
          {e.by ? ` · ${e.by}` : ''}
        </div>
        {!canChange && e.note && <p className="mt-0.5 whitespace-pre-wrap" data-entry-note>{e.note}</p>}
      </div>
      {canChange && (
        <>
          <select
            className="input w-auto max-w-full min-w-0 flex-[0_1_15rem]"
            aria-label={`Session of: ${said}`}
            value={e.sessionByHand && e.session ? String(e.session.number) : ''}
            onChange={(ev) => onSession(ev.target.value === '' ? null : Number(ev.target.value))}
          >
            <option value="">Auto: {e.autoSession ? sessionName(e.autoSession) : 'No session'}</option>
            {choices.map((s) => (
              <option key={sessionKey(s)} value={String(s.number)}>
                {sessionName(s)}
                {s.date ? ` · ${showDay(s.date)}` : ''}
              </option>
            ))}
          </select>
          <span className={`chip ${e.sessionByHand ? 'border-accent text-accent' : ''}`} data-session-mark={mark}>
            {mark}
          </span>
          {e.sessionByHand && (
            <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Back to auto: ${said}`} onClick={() => onSession(null)}>
              Back to auto
            </button>
          )}
          <div className="flex w-full flex-wrap items-center gap-2">
            <input
              className="input min-w-40 flex-1 px-1.5 py-0.5"
              type="text"
              maxLength={2000}
              placeholder="Note"
              aria-label={`Note to: ${said}`}
              value={note ?? e.note ?? ''}
              onChange={(ev) => setNote(ev.target.value)}
              onBlur={saveNote}
            />
            {!e.hidden ? (
              <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Hide: ${said}`} title="Hide an entry that was a mistake. The DM can show it again." onClick={() => onHidden(true)}>
                Hide
              </button>
            ) : (
              isDm && (
                <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Show again: ${said}`} onClick={() => onHidden(false)}>
                  Show again
                </button>
              )
            )}
          </div>
        </>
      )}
    </li>
  );
}

// Progression History recorded by the app (task U8): what happened to a character, grouped by its
// total level. The server writes the entries and sends only what the viewer may read: an entry about
// a feature, spell or class the viewer may not see arrives without its name. The owner and the DM
// add a session number and a note, and hide an entry that was a mistake.
import { useState } from 'react';
import { Link } from 'wouter';
import { trpc, type Out } from '../trpc';
import { liveInterval } from '../live';

type Entry = Out['progression']['list']['entries'][number];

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

type Props = { entityId: string; systemId: string; isDm: boolean; editing: boolean };

export function Progression({ entityId, systemId, isDm, editing }: Props) {
  const utils = trpc.useUtils();
  const page = trpc.progression.list.useQuery({ id: entityId }, { refetchInterval: liveInterval });
  const refresh = () => void utils.progression.list.invalidate({ id: entityId });
  const setSession = trpc.progression.setSession.useMutation({ onSuccess: refresh });
  const setNote = trpc.progression.setNote.useMutation({ onSuccess: refresh });
  const setHidden = trpc.progression.setHidden.useMutation({ onSuccess: refresh });
  if (!page.data) return null;
  const { entries, since } = page.data;
  const canChange = page.data.canEdit && editing;
  const error = setSession.error ?? setNote.error ?? setHidden.error;

  // Grouped by the total level, the highest first; inside a level the newest entry first (as the server sends them).
  const levels = [...new Set(entries.map((e) => e.level))].sort((a, b) => b - a);

  return (
    <section className="card mb-3 p-3 text-sm" data-progression>
      <h2 className="display mb-1 text-base">Recorded by the app</h2>
      <p className="muted mb-3" data-progression-since>
        Recorded automatically since {when(since)}. Anything earlier is only in the table written by hand below.
      </p>
      {!entries.length && <p className="muted italic">Nothing recorded yet: a level, a class, a feature, a spell or a talent will show here when it changes.</p>}
      {levels.map((level) => (
        <div key={level} className="mb-3 last:mb-0" data-progression-level={level}>
          <h3 className="mb-1 border-b border-line pb-0.5 font-semibold">{level > 0 ? `Level ${level}` : 'No level yet'}</h3>
          <ul className="space-y-2">
            {entries
              .filter((e) => e.level === level)
              .map((e) => (
                <EntryRow
                  key={e.id}
                  entry={e}
                  systemId={systemId}
                  isDm={isDm}
                  canChange={canChange}
                  onSession={(session) => setSession.mutate({ id: e.id, session })}
                  onNote={(note) => setNote.mutate({ id: e.id, note })}
                  onHidden={(hidden) => setHidden.mutate({ id: e.id, hidden })}
                />
              ))}
          </ul>
        </div>
      ))}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">Not saved: {error.message}</p>}
    </section>
  );
}

type RowProps = {
  entry: Entry;
  systemId: string;
  isDm: boolean;
  canChange: boolean;
  onSession: (session: number | null) => void;
  onNote: (note: string) => void;
  onHidden: (hidden: boolean) => void;
};

function EntryRow({ entry: e, systemId, isDm, canChange, onSession, onNote, onHidden }: RowProps) {
  const words = WORDS[e.kind];
  const levels = words.thing === 'a class' ? classLevels(e) : words.thing === 'a feature' ? gainedFrom(e) : '';
  const said = e.name === null ? unnamed(e.kind) : `${words.verb} ${e.name}`;
  // The typed text of the two inputs; null while it shows what the server holds.
  const [session, setSession] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const saveSession = () => {
    if (session === null) return;
    const text = session.trim();
    const n = Number(text);
    if (text === '') onSession(null);
    else if (Number.isInteger(n) && n >= 0 && n <= 9999) onSession(n);
    setSession(null);
  };
  const saveNote = () => {
    if (note === null) return;
    if (note.trim() !== (e.note ?? '')) onNote(note);
    setNote(null);
  };
  return (
    <li
      className={`rounded-md ${e.hidden ? 'secret-row -mx-1 px-1' : ''}`}
      data-progression-entry={e.kind}
      data-entry-name={e.name ?? ''}
      data-session={e.session ?? ''}
      data-session-from-log={e.sessionFromLog || undefined}
      data-note={e.note ?? ''}
      data-hidden={e.hidden || undefined}
      data-undone={e.undone || undefined}
    >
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
        {!canChange && e.session !== null && <span className="text-xs text-muted">Session {e.session}{e.sessionFromLog ? ' (from the session log)' : ''}</span>}
      </div>
      <div className="text-xs text-muted">
        {when(e.at)}
        {e.by ? ` · ${e.by}` : ''}
      </div>
      {!canChange && e.note && <p className="mt-0.5 whitespace-pre-wrap" data-entry-note>{e.note}</p>}
      {canChange && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-muted">
            Session
            <input
              className="input w-16 px-1.5 py-0.5"
              type="number"
              inputMode="numeric"
              min={0}
              max={9999}
              aria-label={`Session of: ${said}`}
              value={session ?? (e.session === null ? '' : String(e.session))}
              onChange={(ev) => setSession(ev.target.value)}
              onBlur={saveSession}
            />
            {e.sessionFromLog && session === null && <span data-session-note>from the session log</span>}
          </label>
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
      )}
    </li>
  );
}

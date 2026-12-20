import { useEffect, useState } from 'react';

// F31: one save at a time per field. A field that saves its whole value at every change (a table, the
// list of combat modifiers, the class list, the tick boxes of "several of a fixed list") sent each
// change as its own request; two such requests can reach the server in the other order, and the older
// value then won. Here every field of an entry has a queue: while a save is on its way, later changes
// wait, and only the newest of them is sent when the answer is back. A refused save keeps its value
// as the newest one, so the next change (or leaving the page) sends it again; it never blocks the
// queue. The queue lives outside the components, so a save still waiting when its editor goes away
// (another page of the sheet, Done, another entry) is sent all the same.

/** Sends a value; the promise settles with the server's answer. */
export type Send = (value: unknown) => Promise<unknown>;
/** Sends a value as the browser tab closes or reloads: a request the browser finishes without the page. */
export type SendLast = (value: unknown) => void;
type Entry = { value: unknown; send: Send; last: SendLast };

export type SaveQueue = {
  /** Sends the value now, or after the save on its way has been answered (then only the newest waits). */
  save(entry: Entry): void;
  /** A value typed but not yet saved (a cell still being typed in), sent if the editor goes away first. */
  draft(entry: Entry | null): void;
  /**
   * The editor is going away: the draft, if there is one, is saved; a refused value is forgotten (its
   * error was shown, and the editor drawn anew shows the server's value).
   */
  close(): void;
  /** The newest value the server has not confirmed: on its way, waiting, or refused. */
  unconfirmed(): { value: unknown } | null;
  /** The page is closing: the newest value not yet confirmed (or typed) leaves with the request for that. */
  leave(): void;
  idle(): boolean;
};

/** One queue. A plain function, with `send` given by the caller, so it does not depend on React. */
export function saveQueue(onIdle?: () => void): SaveQueue {
  let flying: Entry | null = null;
  let waiting: Entry | null = null;
  let failed: Entry | null = null;
  let typed: Entry | null = null;
  const start = (entry: Entry) => {
    flying = entry;
    const done = (ok: boolean) => {
      flying = null;
      if (!ok && !waiting) failed = entry;
      const next = waiting;
      waiting = null;
      if (next) start(next);
      else onIdle?.();
    };
    let answer: Promise<unknown>;
    try {
      answer = entry.send(entry.value);
    } catch (err) {
      answer = Promise.reject(err);
    }
    answer.then(
      () => done(true),
      () => done(false),
    );
  };
  const queue: SaveQueue = {
    save(entry) {
      typed = null;
      failed = null;
      if (flying) waiting = entry;
      else start(entry);
    },
    draft(entry) {
      typed = entry;
    },
    close() {
      if (typed) queue.save(typed);
      failed = null;
    },
    unconfirmed() {
      const e = waiting ?? flying ?? failed;
      return e ? { value: e.value } : null;
    },
    leave() {
      const e = typed ?? waiting ?? flying ?? failed;
      typed = waiting = failed = null;
      if (e) e.last(e.value);
    },
    idle: () => !flying && !waiting && !failed && !typed,
  };
  return queue;
}

const queues = new Map<string, SaveQueue>();

function queueOf(key: string): SaveQueue {
  let q = queues.get(key);
  if (!q) {
    // A queue with nothing left to do is dropped; the next change of the field makes a new one.
    const made = saveQueue(() => {
      if (made.idle() && queues.get(key) === made) queues.delete(key);
    });
    queues.set(key, made);
    q = made;
  }
  return q;
}

// A tab that closes or reloads gives no answer to wait for: what is still unconfirmed leaves at once.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => queues.forEach((q) => q.leave()));

/** The save of one field, as editors receive it: a plain `(value) => void`, which also names its queue. */
export type FieldSave = ((value: unknown) => void) & { key: string; send: Send; last: SendLast };

type SetField = (input: { id: string; fieldId: string; value: unknown }) => Promise<unknown>;

/** The save of a field of an entry, one request at a time. `mutate` is `setField.mutateAsync`, so its error shows as before. */
export function saveField(entityId: string, fieldId: string, mutate: SetField): FieldSave {
  const key = `${entityId}:${fieldId}`;
  const send: Send = (value) => mutate({ id: entityId, fieldId, value });
  const last: SendLast = (value) => sendOnLeaving('entity.setField', { id: entityId, fieldId, value });
  return Object.assign((value: unknown) => queueOf(key).save({ value, send, last }), { key, send, last });
}

/**
 * A request the browser still sends after the tab has closed: `fetch` with `keepalive`, which carries the
 * session cookie like every request of the site. The browser refuses one larger than 64 KB; such a
 * value is then lost, as it was before.
 */
function sendOnLeaving(path: string, input: unknown) {
  try {
    void fetch(`/trpc/${path}`, {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }).catch(() => undefined);
  } catch {
    /* refused by the browser */
  }
}

const keyOf = (save: (value: never) => void): string | undefined => (save as Partial<FieldSave>).key;

/**
 * What a field shows in Read mode: the newest value still on its way (Done pressed just after a change),
 * else the stored one. Each answer refreshes the entry, so the page is drawn again as the saves arrive.
 */
export function newestOf(save: (value: never) => void, stored: unknown): unknown {
  const key = keyOf(save);
  const own = key ? queues.get(key)?.unconfirmed() : null;
  return own ? own.value : stored;
}

/**
 * The value an editor shows and changes: its own newest value while a save of the field is waiting,
 * on its way or refused; the stored value from the server otherwise. Each change builds on the newest
 * value, so quick changes do not undo each other, and an older answer of the server does not move the
 * editor back while saves wait. Also when the editor is drawn anew meanwhile (Edit, Done, Edit).
 *
 * Returns the value, the change (shown at once and saved through `save`), and `draft`, for a value typed
 * but not yet saved: it is saved if the editor goes away before (another page of the sheet, another
 * entry), and sent with the last request if the tab closes.
 */
export function useNewest<T>(save: (value: T) => void, stored: T): [T, (next: T) => void, (typed: T | undefined) => void] {
  const key = keyOf(save);
  const [value, setValue] = useState<T>(() => {
    const own = key ? queues.get(key)?.unconfirmed() : null;
    return own ? (own.value as T) : stored;
  });
  const storedJson = JSON.stringify(stored ?? null);
  useEffect(() => {
    if (key && queues.get(key)?.unconfirmed()) return;
    setValue(JSON.parse(storedJson) as T);
  }, [key, storedJson]);
  useEffect(() => {
    if (!key) return;
    return () => {
      const q = queues.get(key);
      q?.close();
      if (q?.idle()) queues.delete(key);
    };
  }, [key]);
  const change = (next: T) => {
    setValue(next);
    save(next);
  };
  const draft = (typed: T | undefined) => {
    const f = save as Partial<FieldSave>;
    if (!key || !f.send || !f.last) return;
    if (typed !== undefined) return queueOf(key).draft({ value: typed, send: f.send, last: f.last });
    const q = queues.get(key);
    q?.draft(null);
    if (q?.idle()) queues.delete(key);
  };
  return [value, change, draft];
}

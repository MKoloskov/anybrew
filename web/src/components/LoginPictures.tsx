import { useCallback, useEffect, useRef, useState } from 'react';

type Picture = { id: string; title: string };

// The server enforces all of these (server/src/login-pictures.ts).
const MAX_PICTURES = 20;
const MAX_TITLE = 120;
const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** The Data tab's card where the DM chooses the pictures of the login page (PLAN.md section 11.5). */
export function LoginPicturesCard({ systemId }: { systemId: string }) {
  const [pictures, setPictures] = useState<Picture[] | null>(null);
  // The titles as the server has them, to save a title only when it was changed.
  const saved = useRef(new Map<string, string>());
  const [newTitle, setNewTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const base = `/api/login-pictures/${encodeURIComponent(systemId)}`;

  const load = useCallback(async () => {
    const response = await fetch(base);
    if (!response.ok) return;
    const list = (await response.json()) as Picture[];
    saved.current = new Map(list.map((p) => [p.id, p.title]));
    setPictures(list);
  }, [base]);
  useEffect(() => {
    setPictures(null);
    void load();
  }, [load]);

  /** Sends one change, shows the server's reason when it is refused, and reads the list again. */
  const change = async (url: string, init: RequestInit, fallback: string, quiet = false) => {
    setMessage(null);
    // Saving a title does not lock the buttons: a click on one of them is what ended the typing.
    if (!quiet) setBusy(true);
    try {
      const response = await fetch(url, init);
      if (!response.ok) {
        const answer = (await response.json().catch(() => ({}))) as { error?: string };
        setMessage(response.status === 413 ? 'The picture is larger than 8 MB.' : (answer.error ?? fallback));
      }
      await load();
      return response.ok;
    } catch {
      setMessage(fallback);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const upload = async (file: File) => {
    if (!TYPES.includes(file.type)) return setMessage('Not added. Use a PNG, JPEG, WebP or GIF picture.');
    if (file.size > MAX_BYTES) return setMessage('Not added: a picture may be 8 MB at most.');
    const added = await change(
      `${base}?title=${encodeURIComponent(newTitle)}`,
      { method: 'POST', headers: { 'content-type': file.type }, body: file },
      'The picture could not be added.',
    );
    if (added) setNewTitle('');
  };
  // The file field is made when it is asked for and never put on the page: the Import card beside
  // this one owns the only file field of the Data tab.
  const choose = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = TYPES.join(',');
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) void upload(file);
    };
    input.click();
  };
  const move = (from: number, to: number) => {
    const ids = (pictures ?? []).map((p) => p.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    return change(`${base}/order`, json('PUT', { ids }), 'The order could not be changed.');
  };
  const saveTitle = (id: string, title: string) => {
    if (saved.current.get(id) === title) return;
    void change(`/api/login-picture/${id}`, json('PATCH', { title }), 'The title could not be saved.', true);
  };
  const setLocalTitle = (id: string, title: string) => setPictures((list) => list?.map((p) => (p.id === id ? { ...p, title } : p)) ?? null);

  const full = (pictures?.length ?? 0) >= MAX_PICTURES;
  return (
    <section className="card p-4 lg:col-span-2" data-login-pictures>
      <h2 className="display mb-1 text-lg">Login page pictures</h2>
      <p className="muted mb-1">
        These pictures fill the background of the login page and change every few seconds, each with its title. The login page shows the
        pictures of every system on this server together.
      </p>
      <p className="mb-3 text-sm font-medium" data-login-pictures-public>
        Anyone who has the address of this site can see these pictures and their titles, without logging in.
      </p>

      {pictures?.length === 0 && <p className="muted mb-3">No pictures yet: the login page shows its stone background.</p>}
      <ol className="mb-3 divide-y divide-line">
        {pictures?.map((p, i) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 py-2" data-login-picture={p.id}>
            <img src={`/api/login-picture/${p.id}`} alt="" className="h-12 w-20 shrink-0 rounded-sm border border-line object-cover" />
            <input
              className="input min-w-40 flex-1"
              aria-label="Title"
              placeholder="Title"
              maxLength={MAX_TITLE}
              value={p.title}
              onChange={(e) => setLocalTitle(p.id, e.target.value)}
              onBlur={(e) => saveTitle(p.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
            <button className="btn px-2 py-0.5 text-xs" aria-label="Move up" title="Move up" disabled={busy || i === 0} onClick={() => void move(i, i - 1)}>
              ↑
            </button>
            <button
              className="btn px-2 py-0.5 text-xs"
              aria-label="Move down"
              title="Move down"
              disabled={busy || i === pictures.length - 1}
              onClick={() => void move(i, i + 1)}
            >
              ↓
            </button>
            <button
              className="btn px-2 py-0.5 text-xs"
              disabled={busy}
              onClick={() => void change(`/api/login-picture/${p.id}`, { method: 'DELETE' }, 'The picture could not be removed.')}
            >
              Remove
            </button>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-40 flex-1">
          <span className="label">Title of the new picture</span>
          <input className="input" maxLength={MAX_TITLE} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
        </label>
        <button className="btn" disabled={busy || full || !pictures} onClick={choose}>
          Add picture…
        </button>
        <span className="muted text-xs">
          {pictures?.length ?? 0} of {MAX_PICTURES} · PNG, JPEG, WebP or GIF, up to 8 MB
        </span>
      </div>
      {message && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {message}
        </p>
      )}
    </section>
  );
}

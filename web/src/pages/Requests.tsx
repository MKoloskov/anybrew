import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { PictureViewer } from '../components/Gallery';
import { EmptyState } from '../components/Icons';
import { RichTextEditor, RichTextView } from '../components/RichText';
import { trpc, type Out, type System } from '../trpc';
import { liveInterval } from '../live';

// Player Requests (PLAN.md 10.4): a player writes to the DM in a thread, the DM answers and resolves it.
// Two folders for both sides: Open and Archive. The server sends a player only their own requests.

type Row = Out['request']['list'][number];
type Folder = 'open' | 'archive';

const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const folderOf = (status: Row['status']): Folder => (status === 'open' ? 'open' : 'archive');

/** A message carries 10 pictures at most, each up to 8 MB (the server enforces both). */
const MAX_PICTURES = 10;
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const requestPicture = (id: string) => `/api/request-file/${id}`;

/** A picture chosen for a message. It goes to the server when the message is sent; `id` is set once it is there. */
type Chosen = { key: number; file: File; url: string; id?: string };
let nextKey = 0;

/**
 * A message box with a Send button, and pictures to send with the text: chosen with the button,
 * dropped onto the box, or pasted. It empties itself after a successful send.
 */
function Composer({
  systemId,
  label,
  sendLabel,
  disabled,
  onSend,
}: {
  systemId: string;
  label: string;
  sendLabel: string;
  disabled: boolean;
  onSend: (html: string, fileIds: string[], done: () => void) => void;
}) {
  const [draft, setDraft] = useState('');
  // A new key gives a fresh, empty editor.
  const [round, setRound] = useState(0);
  const [pictures, setPictures] = useState<Chosen[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // The previews are freed when the box goes away.
  const shown = useRef<Chosen[]>([]);
  shown.current = pictures;
  useEffect(() => () => shown.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const add = (files: File[]) => {
    const images = files.filter((f) => PICTURE_TYPES.includes(f.type));
    const fitting = images.filter((f) => f.size <= MAX_PICTURE_BYTES);
    const taken = fitting.slice(0, Math.max(0, MAX_PICTURES - pictures.length));
    setMessage(
      images.length < files.length
        ? 'Not added. Use PNG, JPEG, WebP or GIF pictures.'
        : fitting.length < images.length
          ? 'Not added: a picture may be 8 MB at most.'
          : taken.length < fitting.length
            ? `A message carries ${MAX_PICTURES} pictures at most. ${fitting.length - taken.length} not added.`
            : null,
    );
    if (taken.length) setPictures((now) => [...now, ...taken.map((file) => ({ key: nextKey++, file, url: URL.createObjectURL(file) }))]);
  };
  const removePicture = (p: Chosen) => {
    URL.revokeObjectURL(p.url);
    setPictures((now) => now.filter((x) => x.key !== p.key));
    setMessage(null);
  };

  // The pictures go up one after another, in their order; then the message is sent with their ids.
  // A picture that is already on the server is not sent again when the send is tried a second time.
  const send = async () => {
    setUploading(true);
    setMessage(null);
    const ids: string[] = [];
    for (const [i, p] of pictures.entries()) {
      if (!p.id) {
        setMessage(`Uploading picture ${i + 1} of ${pictures.length}…`);
        let response: Response | undefined;
        try {
          response = await fetch(`/api/request-upload?systemId=${encodeURIComponent(systemId)}`, { method: 'POST', headers: { 'content-type': p.file.type }, body: p.file });
        } catch {
          // No connection: reported below.
        }
        if (!response?.ok) {
          setUploading(false);
          // A 429 is one of two limits (pictures waiting to be sent, uploads in a day): the server says which.
          const said = response?.status === 429 ? ((await response.json().catch(() => ({}))) as { error?: string }).error : undefined;
          const reason = response?.status === 413 ? 'it is larger than 8 MB' : 'the server did not take it';
          return setMessage(said ? `Not sent: picture ${i + 1} was not uploaded. ${said}` : `Not sent: picture ${i + 1} was not uploaded (${reason}).`);
        }
        p.id = ((await response.json()) as { id: string }).id;
      }
      ids.push(p.id);
    }
    setUploading(false);
    setMessage(null);
    onSend(draft, ids, () => {
      pictures.forEach((p) => URL.revokeObjectURL(p.url));
      setPictures([]);
      setDraft('');
      setRound((n) => n + 1);
    });
  };

  return (
    <div
      className={`space-y-2 rounded-md ${dragging ? 'outline-2 outline-offset-4 outline-accent outline-dashed' : ''}`}
      data-composer
      onDragOver={(ev) => {
        if (!ev.dataTransfer.types.includes('Files')) return;
        ev.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(ev) => {
        ev.preventDefault();
        setDragging(false);
        add([...ev.dataTransfer.files]);
      }}
      // A pasted picture (a screenshot, say) is attached; pasted text goes into the editor as usual.
      onPasteCapture={(ev) => {
        const files = [...ev.clipboardData.files];
        if (!files.some((f) => f.type.startsWith('image/'))) return;
        ev.preventDefault();
        ev.stopPropagation();
        add(files);
      }}
    >
      <RichTextEditor key={round} value={draft} disabled={false} label={label} onSave={() => {}} onChange={setDraft} plain />
      {pictures.length > 0 && (
        <ul className="flex flex-wrap gap-2" data-chosen-pictures>
          {pictures.map((p, i) => (
            <li key={p.key} className="relative">
              <img src={p.url} alt={`Picture ${i + 1} to send`} className="size-20 rounded-sm border border-line object-cover" />
              <button
                type="button"
                className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-line bg-surface text-xs leading-none hover:bg-surface-2"
                aria-label={`Remove picture ${i + 1}`}
                disabled={uploading}
                onClick={() => removePicture(p)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" disabled={disabled || uploading || (!draft && !pictures.length)} onClick={() => void send()}>
          {sendLabel}
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={PICTURE_TYPES.join(',')}
          className="hidden"
          onChange={(ev) => {
            add([...(ev.target.files ?? [])]);
            ev.target.value = '';
          }}
        />
        <button type="button" className="btn" disabled={uploading || pictures.length >= MAX_PICTURES} onClick={() => fileInput.current?.click()}>
          Add pictures…
        </button>
        <span className="muted text-xs">{pictures.length ? `${pictures.length} of ${MAX_PICTURES}` : 'or drop or paste them here'}</span>
      </div>
      {message && (
        <p className="muted text-sm" data-composer-message>
          {message}
        </p>
      )}
    </div>
  );
}

export function RequestsTab({ system, requestId }: { system: System; requestId?: string }) {
  const isDm = system.role === 'dm';
  const list = trpc.request.list.useQuery({ systemId: system.id }, { refetchInterval: liveInterval });
  const [folder, setFolder] = useState<Folder>('open');
  const rows = list.data ?? [];
  const selected = rows.find((r) => r.id === requestId);
  // Opening a request shows the folder it lies in, also after it was resolved or reopened.
  const selectedFolder = selected ? folderOf(selected.status) : undefined;
  useEffect(() => {
    if (selectedFolder) setFolder(selectedFolder);
  }, [selected?.id, selectedFolder]);

  const inFolder = (f: Folder) => rows.filter((r) => folderOf(r.status) === f);
  const shown = inFolder(folder);
  const base = `/s/${system.id}/requests`;

  return (
    <div className="grid flex-1 md:grid-cols-[22rem_1fr]" data-requests>
      {/* On a phone the list and the thread are separate screens. */}
      <aside className={`border-line p-4 md:border-r ${requestId ? 'hidden md:block' : ''}`}>
        <Link href={`${base}/new`} className="btn btn-primary mb-3 w-full">
          New request
        </Link>
        <div className="mb-3 flex border-b border-line" role="tablist" aria-label="Request folders">
          {(['open', 'archive'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={folder === f}
              data-folder={f}
              onClick={() => setFolder(f)}
              className={`-mb-px flex-1 border-b-2 px-3 py-1.5 text-sm font-medium ${
                folder === f ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg'
              }`}
            >
              {f === 'open' ? 'Open' : 'Archive'} <span className="text-muted">{inFolder(f).length}</span>
            </button>
          ))}
        </div>
        {list.data && shown.length === 0 && (
          <EmptyState>{folder === 'open' ? 'No open requests.' : 'Nothing in the archive yet.'}</EmptyState>
        )}
        <ul className="space-y-1" data-request-list>
          {shown.map((r) => (
            <li key={r.id} data-request={r.subject}>
              <Link href={`${base}/${r.id}`} className={`block rounded-md px-3 py-2 text-sm ${r.id === requestId ? 'bg-accent/15' : 'hover:bg-surface-2'}`}>
                <span className="flex items-baseline gap-2">
                  {r.waiting && <span className="size-2 shrink-0 self-center rounded-full bg-accent" aria-hidden />}
                  <span className={`min-w-0 flex-1 truncate ${r.waiting ? 'font-semibold' : 'font-medium'}`}>{r.subject}</span>
                </span>
                <span className="block text-xs text-muted">
                  {isDm && (
                    <>
                      {r.playerName}
                      {r.playerFormer && ' (former member)'} ·{' '}
                    </>
                  )}
                  <span data-request-state>{stateText(r, isDm)}</span> · {when(r.updatedAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </aside>
      <main className={`min-w-0 ${requestId ? '' : 'hidden md:block'}`}>
        {requestId === 'new' ? (
          <NewRequest system={system} />
        ) : requestId ? (
          <Thread key={requestId} requestId={requestId} system={system} />
        ) : (
          <p className="muted p-6">{isDm ? 'Choose a request, or write to a player.' : 'Choose a request, or write a new one to the DM.'}</p>
        )}
      </main>
    </div>
  );
}

function stateText(r: Row, isDm: boolean): string {
  if (r.status === 'resolved') return 'Resolved';
  if (r.waiting) return 'Waiting for you';
  if (isDm) return r.lastFrom === 'dm' ? 'Waiting for the player' : 'Open';
  return 'Waiting for the DM';
}

function BackToList({ systemId }: { systemId: string }) {
  return (
    <Link href={`/s/${systemId}/requests`} className="btn mb-3 px-2 py-0.5 text-xs md:hidden">
      ← Requests
    </Link>
  );
}

function NewRequest({ system }: { system: System }) {
  const isDm = system.role === 'dm';
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const players = system.members.filter((m) => m.role === 'player');
  const [subject, setSubject] = useState('');
  const [playerId, setPlayerId] = useState('');
  const create = trpc.request.create.useMutation();
  const ready = subject.trim() !== '' && (!isDm || playerId !== '');

  if (isDm && players.length === 0)
    return (
      <div className="p-4 md:p-6">
        <BackToList systemId={system.id} />
        <p className="muted">There are no players in this system yet. Invite one on the People tab.</p>
      </div>
    );

  return (
    <div className="max-w-3xl p-4 md:p-6" data-new-request>
      <BackToList systemId={system.id} />
      <h2 className="display mb-1 text-xl">New request</h2>
      <p className="muted mb-4">
        {isDm ? 'Only the chosen player and the DMs see this thread.' : 'Only you and the DM see this thread. The DM answers here and marks it resolved when the matter is settled.'}
      </p>
      {isDm && (
        <label className="mb-3 block">
          <span className="label">To player</span>
          <select className="input" value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
            <option value="">Choose a player…</option>
            {players.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.displayName}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="mb-3 block">
        <span className="label">Subject</span>
        <input className="input" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <span className="label">Message</span>
      <Composer
        systemId={system.id}
        label="Message"
        sendLabel="Send"
        disabled={!ready || create.isPending}
        onSend={(body, fileIds) =>
          create.mutate(
            { systemId: system.id, subject, body, fileIds, playerId: isDm ? playerId : undefined },
            {
              onSuccess: async ({ id }) => {
                await Promise.all([utils.request.list.invalidate(), utils.request.waiting.invalidate()]);
                navigate(`/s/${system.id}/requests/${id}`);
              },
            },
          )
        }
      />
      {create.error && <p className="mt-2 text-sm text-red-700 dark:text-red-400">Not sent: {create.error.message}</p>}
    </div>
  );
}

function Thread({ requestId, system }: { requestId: string; system: System }) {
  const utils = trpc.useUtils();
  const [, navigate] = useLocation();
  const request = trpc.request.get.useQuery({ id: requestId }, { refetchInterval: liveInterval, retry: false });
  const refresh = () => Promise.all([utils.request.get.invalidate({ id: requestId }), utils.request.list.invalidate(), utils.request.waiting.invalidate()]);
  const reply = trpc.request.reply.useMutation();
  // The picture opened large: the pictures of its message, and which of them.
  const [opened, setOpened] = useState<{ pictures: string[]; index: number } | null>(null);
  const resolve = trpc.request.resolve.useMutation({ onSuccess: refresh });
  const reopen = trpc.request.reopen.useMutation({ onSuccess: refresh });
  const remove = trpc.request.remove.useMutation({
    onSuccess: async () => {
      navigate(`/s/${system.id}/requests`);
      await Promise.all([utils.request.list.invalidate(), utils.request.waiting.invalidate()]);
    },
  });

  if (request.error)
    return (
      <div className="p-4 md:p-6">
        <BackToList systemId={system.id} />
        <p className="muted">This request does not exist, or it was deleted.</p>
      </div>
    );
  if (!request.data) return <p className="muted p-6">Loading…</p>;
  const r = request.data;

  return (
    <div className="max-w-3xl p-4 md:p-6" data-thread>
      <BackToList systemId={system.id} />
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="display text-xl" data-request-subject>
            {r.subject}
          </h2>
          <p className="muted" data-request-status>
            {r.canManage && (
              <>
                {r.playerName}
                {r.playerFormer && ' (former member)'} ·{' '}
              </>
            )}
            {r.status === 'open' ? 'Open' : `Resolved${r.resolvedAt ? ` on ${when(r.resolvedAt)}` : ''}`}
          </p>
        </div>
        {r.canManage && (
          <div className="flex gap-2">
            {r.status === 'open' ? (
              <button className="btn" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: r.id })}>
                Mark resolved
              </button>
            ) : (
              <button className="btn" disabled={reopen.isPending} onClick={() => reopen.mutate({ id: r.id })}>
                Reopen
              </button>
            )}
            <button
              className="btn btn-danger"
              disabled={remove.isPending}
              onClick={() => {
                if (confirm(`Delete the request "${r.subject}" with all its messages? It will be gone for you and for ${r.playerName}, and cannot be brought back.`))
                  remove.mutate({ id: r.id });
              }}
            >
              Delete
            </button>
          </div>
        )}
      </div>

      <ol className="space-y-3">
        {r.messages.map((m) => (
          <li key={m.id} className={`card p-3 ${m.from === 'dm' ? 'border-l-2 border-l-accent' : ''}`} data-message data-from={m.from}>
            <p className="mb-1 text-xs text-muted">
              <span className="font-medium text-fg">{m.authorName}</span> · {m.from === 'dm' ? 'DM' : 'player'} · {when(m.createdAt)}
            </p>
            {m.body && <RichTextView html={m.body} />}
            {m.pictures.length > 0 && (
              <ul className={`flex flex-wrap gap-2 ${m.body ? 'mt-2' : ''}`} data-message-pictures>
                {m.pictures.map((id, i) => (
                  <li key={id}>
                    <button
                      type="button"
                      className="portrait-frame block size-24 cursor-zoom-in overflow-hidden rounded-sm bg-surface-2"
                      aria-label={`Open picture ${i + 1} of ${m.pictures.length}`}
                      onClick={() => setOpened({ pictures: m.pictures, index: i })}
                    >
                      <img src={requestPicture(id)} alt={`Picture ${i + 1}`} loading="lazy" className="h-full w-full object-cover" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>

      <div className="mt-4">
        {r.canReply ? (
          <>
            <Composer
              systemId={system.id}
              label="Reply"
              sendLabel="Send reply"
              disabled={reply.isPending}
              onSend={(body, fileIds, done) =>
                reply.mutate(
                  { id: r.id, body, fileIds },
                  {
                    onSuccess: async () => {
                      done();
                      await refresh();
                    },
                    // Resolved by the DM in the meantime: show the thread as it is now.
                    onError: () => void refresh(),
                  },
                )
              }
            />
            {reply.error && <p className="mt-2 text-sm text-red-700 dark:text-red-400">Not sent: {reply.error.message}</p>}
          </>
        ) : (
          <p className="muted" data-request-closed>
            This request is resolved. {r.canManage ? 'Reopen it to write further.' : 'Only the DM can reopen it; for a new matter, write a new request.'}
          </p>
        )}
      </div>
      {opened && (
        <PictureViewer
          pictures={opened.pictures}
          index={opened.index}
          src={requestPicture}
          onIndex={(index) => setOpened({ pictures: opened.pictures, index })}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
}

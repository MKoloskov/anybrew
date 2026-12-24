import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { liveInterval } from '../live';
import { tabOfType } from '../tabs';
import { trpc, type Out } from '../trpc';

// Handbooks (task M4): the import of a handbook file on the Rules tab, with its review screen, and on the
// page of an entry what a handbook lists and which handbooks the entry is in.

type Review = Out['handbook']['import'];
type Entry = Out['handbook']['page']['entries'][number];

const STATUS = { new: 'new', update: 'updates the existing one' } as const;
const GROUPS: { group: Entry['group']; title: string }[] = [
  { group: 'classes', title: 'Classes' },
  { group: 'features', title: 'Features' },
  { group: 'spells', title: 'Spells' },
  { group: 'rules', title: 'Rules' },
  { group: 'other', title: 'Other' },
];

const pageOf = (systemId: string, typeKey: string, id: string) => `/s/${systemId}/${tabOfType(typeKey)?.key ?? 'notes'}/${id}`;

/**
 * Rules tab, DM only: brings in a handbook file (classes, features, spells and rules in one file). The
 * file is shown for review first; nothing is saved until the DM confirms, and single entries can be left out.
 */
export function HandbookImport({ systemId, onImported }: { systemId: string; onImported: (handbookId: string) => void }) {
  const utils = trpc.useUtils();
  const fileInput = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<unknown>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const importer = trpc.handbook.import.useMutation();
  const close = () => {
    setData(null);
    setReview(null);
    setSkip(new Set());
  };

  const open = async (file: File) => {
    setMessage(null);
    let json: unknown;
    try {
      json = JSON.parse(await file.text());
    } catch {
      return setMessage('This file is not valid JSON.');
    }
    importer.mutate(
      { systemId, data: json, dryRun: true },
      {
        onSuccess: (r) => {
          setData(json);
          setReview(r);
        },
        onError: (e) => setMessage(e.message),
      },
    );
  };
  const confirmImport = () =>
    importer.mutate(
      { systemId, data, dryRun: false, skip: [...skip] },
      {
        onSuccess: async (r) => {
          close();
          await utils.entity.list.invalidate();
          await utils.handbook.page.invalidate();
          if (r.handbookId) onImported(r.handbookId);
        },
        onError: (e) => setMessage(e.message),
      },
    );
  const toggle = (key: string) => {
    const next = new Set(skip);
    if (!next.delete(key)) next.add(key);
    setSkip(next);
  };

  // Every entry of the file with its key; an ability of a class that is left out is left out with it.
  const all = review
    ? [
        ...review.classes.flatMap((c) => [{ key: c.key, out: skip.has(c.key) }, ...c.features.map((f) => ({ key: f.key, out: skip.has(c.key) || skip.has(f.key) }))]),
        ...[...review.features, ...review.spells, ...review.rules].map((e) => ({ key: e.key, out: skip.has(e.key) })),
      ]
    : [];
  const taken = all.filter((e) => !e.out).length;

  const row = (e: { key: string; name: string; status: 'new' | 'update' }, label: string, detail: string, disabled = false, nested = false) => (
    <tr key={e.key} className="border-b border-line" data-review-entry={e.key} data-review-status={e.status}>
      <td className="py-1">
        <input type="checkbox" aria-label={label} checked={!disabled && !skip.has(e.key)} disabled={disabled} onChange={() => toggle(e.key)} />
      </td>
      <td className={`py-1 font-medium ${nested ? 'pl-4' : ''}`}>
        {e.name}
        {detail && <span className="block text-xs font-normal text-muted">{detail}</span>}
      </td>
      <td className="w-36 py-1 text-xs text-muted">{STATUS[e.status]}</td>
    </tr>
  );
  const part = (title: string, key: string, count: number, rows: React.ReactNode) =>
    count > 0 && (
      <section className="mb-3" data-review-part={key}>
        <h3 className="mb-1 font-semibold">
          {title} <span className="font-normal text-muted">· {count}</span>
        </h3>
        <table className="w-full border-collapse">
          <tbody>{rows}</tbody>
        </table>
      </section>
    );

  return (
    <div className="mb-3">
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="hidden"
        data-handbook-file
        onChange={(ev) => {
          const file = ev.target.files?.[0];
          if (file) void open(file);
          ev.target.value = '';
        }}
      />
      <button type="button" className="btn w-full" onClick={() => fileInput.current?.click()}>
        Import a handbook file…
      </button>
      {message && !review && <p className="mt-1 text-sm text-red-600 dark:text-red-400">{message}</p>}

      {review && (
        <div className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-label="Review the handbook file">
          <div className="card w-full max-w-2xl bg-surface p-4 text-sm">
            <h2 className="display text-xl">{review.name}</h2>
            <p className="muted mb-1">
              {review.status === 'new' ? 'A new handbook in the Rules section.' : `Updates the handbook “${review.name}” that already exists.`} Everything imported is
              listed on its page. Nothing is saved until you press Import.
            </p>
            {(review.source || review.edition) && <p className="muted mb-2">{[review.source, review.edition].filter(Boolean).join(' · ')}</p>}
            <p className="mb-3 font-medium" data-review-count={taken}>
              {taken} of {all.length} entries will be imported
            </p>
            {part(
              'Classes',
              'classes',
              review.classes.length,
              review.classes.flatMap((c) => [
                row(c, `Import ${c.name}`, [`${c.features.length} abilities`, c.hitDie ? `hit die d${c.hitDie}` : ''].filter(Boolean).join(' · ')),
                ...c.features.map((f) =>
                  row(f, `Import ${c.name}: ${f.name}`, [f.levels.length ? `level ${f.levels.join(', ')}` : '', f.subclass ?? '', f.options.length ? `options: ${f.options.map((o) => o.name).join(', ')}` : ''].filter(Boolean).join(' · '), skip.has(c.key), true),
                ),
              ]),
            )}
            {part(
              'Features',
              'features',
              review.features.length,
              review.features.map((f) => row(f, `Import ${f.name}`, [f.type, f.options.length ? `options: ${f.options.map((o) => o.name).join(', ')}` : ''].filter(Boolean).join(' · '))),
            )}
            {part('Spells', 'spells', review.spells.length, review.spells.map((s) => row(s, `Import ${s.name}`, s.circle === null ? '' : s.circle === 0 ? 'cantrip' : `circle ${s.circle}`)))}
            {part('Rules', 'rules', review.rules.length, review.rules.map((r) => row(r, `Import ${r.name}`, '')))}
            {message && <p className="mb-2 text-red-600 dark:text-red-400">Not imported: {message}</p>}
            <div className="flex gap-2">
              <button type="button" className="btn btn-primary" disabled={importer.isPending} onClick={confirmImport}>
                Import
              </button>
              <button type="button" className="btn" onClick={close}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * On the page of an entry: the handbooks it came from, and on a handbook's page everything it lists,
 * by type, each opening its own page. The server sends only what this reader may see.
 */
export function HandbookPanel({ entityId, systemId }: { entityId: string; systemId: string }) {
  const bilingual = useBilingual();
  const page = trpc.handbook.page.useQuery({ id: entityId }, { refetchInterval: liveInterval });
  if (!page.data) return null;
  const { isHandbook, entries, handbooks } = page.data;
  const detail = (e: Entry) => (e.group === 'features' ? [e.class, e.ftype].filter(Boolean).join(' · ') : e.group === 'spells' && e.circle !== null ? (e.circle === 0 ? 'cantrip' : `circle ${e.circle}`) : '');
  return (
    <>
      {handbooks.length > 0 && (
        <section className="card mb-3 p-3 text-sm" data-handbooks-of>
          <h3 className="mb-2 font-semibold">From the handbook</h3>
          <ul className="space-y-1">
            {handbooks.map((h) => (
              <li key={h.id} data-handbook-of={h.name}>
                <Link href={pageOf(systemId, 'rule', h.id)} className="text-accent underline">
                  {bilingual(h.name, h.nameRu)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {isHandbook && (
        <section className="card mb-3 p-3 text-sm" data-handbook-entries={entries.length}>
          <h3 className="mb-2 font-semibold">
            In this handbook <span className="font-normal text-muted">· {entries.length}</span>
          </h3>
          {!entries.length && <p className="muted">Nothing yet. A handbook file imported on the Rules tab lists here everything it brought.</p>}
          <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {GROUPS.map(({ group, title }) => {
              const list = entries.filter((e) => e.group === group);
              if (!list.length) return null;
              return (
                <div key={group} data-handbook-group={title}>
                  <div className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">
                    {title} · {list.length}
                  </div>
                  <ul className="space-y-1">
                    {list.map((e) => (
                      <li key={e.id} data-handbook-entry={e.name}>
                        <Link href={pageOf(systemId, e.typeKey, e.id)} className="text-accent underline">
                          {bilingual(e.name, e.nameRu)}
                        </Link>
                        {detail(e) && <span className="text-muted"> · {detail(e)}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

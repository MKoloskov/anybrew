import { useRef, useState } from 'react';
import { trpc, type System } from '../trpc';

const REASONS = [
  { key: 'empty', label: 'left empty' },
  { key: 'gone', label: 'entry or field no longer exists, or is not a long text' },
  { key: 'otherSystem', label: 'belongs to another System' },
  { key: 'unchanged', label: 'same Russian already stored' },
] as const;

const NAME_REASONS = [
  { key: 'empty', label: 'names left empty' },
  { key: 'gone', label: 'names of entries that no longer exist' },
  { key: 'otherSystem', label: 'names of entries of another System' },
  { key: 'hasRussian', label: 'names that have a Russian name by now' },
  { key: 'changed', label: 'names whose English changed since the export' },
] as const;

/**
 * Bulk translation (PLAN.md 4.10): the long texts that wait for their Russian, with the Glossary,
 * as one file that is translated in a session and brought back.
 */
export function TranslationCard({ system }: { system: System }) {
  const utils = trpc.useUtils();
  const waiting = trpc.translation.exportFile.useQuery({ systemId: system.id });
  const importer = trpc.translation.importFile.useMutation({
    onSuccess: () => {
      void utils.translation.exportFile.invalidate();
      void utils.entity.get.invalidate();
    },
    onError: (e) => setMessage(e.message),
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = waiting.data?.texts.length;
  const nameCount = waiting.data?.names.length;

  const download = async () => {
    setMessage(null);
    setBusy(true);
    try {
      const data = await utils.translation.exportFile.fetch({ systemId: system.id }, { staleTime: 0 });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `${system.name.replace(/[^\p{L}\p{N} _-]/gu, '')}-to-translate-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setMessage('The file could not be made.');
    } finally {
      setBusy(false);
    }
  };

  const upload = async (file: File) => {
    setMessage(null);
    importer.reset();
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      setMessage('This file is not valid JSON.');
      return;
    }
    importer.mutate({ systemId: system.id, data });
  };

  const result = importer.data;
  return (
    <section className="card p-4 lg:col-span-2" data-translation-card>
      <h2 className="display mb-1 text-lg">Translation</h2>
      <p className="muted mb-3">
        Every long text without a current Russian translation and every name without a Russian name, with the Glossary, as one JSON file. Have it translated in a session (fill in
        each "ru"), then import it here: the Russian is stored on each entry as if written on its page.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" disabled={busy} onClick={download}>
          {busy ? 'Preparing…' : 'Download texts to translate'}
        </button>
        <span className="muted text-sm" data-translation-waiting={count ?? ''}>
          {count === undefined ? '' : count === 0 ? 'Nothing waits for translation.' : `${count} ${count === 1 ? 'text waits' : 'texts wait'} for translation.`}
        </span>
        <span className="muted text-sm" data-translation-names-waiting={nameCount ?? ''}>
          {nameCount === undefined ? '' : nameCount === 0 ? 'No name waits for a Russian name.' : `${nameCount} ${nameCount === 1 ? 'name waits' : 'names wait'} for a Russian name.`}
        </span>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="hidden"
        data-translation-file
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = '';
        }}
      />
      <button className="btn mt-3" disabled={importer.isPending} onClick={() => fileInput.current?.click()}>
        {importer.isPending ? 'Importing…' : 'Import translated file…'}
      </button>
      {message && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {message}
        </p>
      )}
      {result && (
        <div className="mt-3 text-sm" data-translation-summary>
          <p data-translation-stored={result.stored}>
            {result.stored} {result.stored === 1 ? 'translation' : 'translations'} stored.
          </p>
          <ul className="mt-1 grid gap-1">
            {REASONS.filter((r) => result.skipped[r.key].count > 0).map((r) => (
              <li key={r.key} data-translation-skipped={r.key} data-count={result.skipped[r.key].count}>
                {result.skipped[r.key].count} skipped: {r.label}
                {r.key !== 'empty' && (
                  <span className="muted">
                    {' '}
                    ({result.skipped[r.key].names.join(', ')}
                    {result.skipped[r.key].count > result.skipped[r.key].names.length ? ', …' : ''})
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2" data-translation-names-stored={result.names.stored}>
            {result.names.stored} {result.names.stored === 1 ? 'name' : 'names'} stored.
          </p>
          <ul className="mt-1 grid gap-1">
            {NAME_REASONS.filter((r) => result.names.skipped[r.key].count > 0).map((r) => (
              <li key={r.key} data-translation-names-skipped={r.key} data-count={result.names.skipped[r.key].count}>
                {result.names.skipped[r.key].count} skipped: {r.label}
                {r.key !== 'empty' && (
                  <span className="muted">
                    {' '}
                    ({result.names.skipped[r.key].names.join(', ')}
                    {result.names.skipped[r.key].count > result.names.skipped[r.key].names.length ? ', …' : ''})
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

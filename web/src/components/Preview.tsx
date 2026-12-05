import { useState } from 'react';
import { trpc, type Entity, type System } from '../trpc';
import { useBilingual } from '../lang';
import { useInOrder, useSavedChoice } from '../saved-choice';
import { PictureViewer } from './Gallery';
import { FramedPortrait, hasField } from './SheetViews';

// The Preview page of a character by the owner's design (PLAN.md 15.2, task U5): what another player
// of the campaign receives. The server decides what that is; this page only draws what arrived, and
// for the owner and the DM it draws the parts the DM ticked under "Preview fields".

const KIND_LABEL: Record<string, string> = { pc: 'PC', npc: 'NPC', aux: 'Aux' };
type PreviewKey = System['previewFields'][number];

/** The sheet field behind each Preview field that is one; Player name and Class and level are worked out by the server. */
const FIELD_OF: Partial<Record<PreviewKey, string>> = {
  allegiance: 'faction',
  race: 'race',
  history: 'description',
  title: 'public_title',
  gender: 'gender',
  status: 'status',
  pictures: 'preview_pictures',
};

type Props = {
  entity: Entity;
  /** The viewer may see the character but is neither its owner nor the DM. */
  outsider: boolean;
  /** Open Character History as the sheet draws it (formatted, translated, with its search marks); null when it holds nothing. */
  history: React.ReactNode;
};

export function PreviewPage({ entity: e, outsider, history }: Props) {
  const bilingual = useBilingual();
  const [open, setOpen] = useState<number | null>(null);
  const v = e.values;
  const ticked = e.preview?.fields ?? [];
  // Another player sees what arrived; the owner and the DM see what another player would receive.
  const shows = (key: PreviewKey) => (outsider ? hasField(e, FIELD_OF[key]!) : ticked.includes(key));
  const text = (id: string) => (typeof v[id] === 'string' && (v[id] as string).trim() ? (v[id] as string).trim() : null);
  const statusLabel = optionLabel(e, 'status', v.status);

  const main = typeof v.portrait === 'string' && v.portrait ? v.portrait : null;
  const marked = shows('pictures') && Array.isArray(v.preview_pictures) ? (v.preview_pictures as string[]) : [];
  const extras = marked.filter((p) => p !== main);
  const pictures = [...(main ? [main] : []), ...extras];

  const title = shows('title') ? text('public_title') : null;
  const rows: { key: string; label: string; value: string | null }[] = [
    ...(typeof v.kind === 'string' ? [{ key: 'kind', label: 'Kind', value: KIND_LABEL[v.kind] ?? v.kind }] : []),
    ...(shows('allegiance') ? [{ key: 'allegiance', label: 'Allegiance', value: text('faction') }] : []),
    ...(shows('race') ? [{ key: 'race', label: 'Race', value: text('race') }] : []),
    ...(shows('gender') ? [{ key: 'gender', label: 'Gender', value: text('gender') }] : []),
    ...(shows('status') ? [{ key: 'status', label: 'Status', value: statusLabel }] : []),
    // These two are in the answer only while they are ticked, for every viewer.
    ...(e.preview && 'playerName' in e.preview ? [{ key: 'player', label: 'Player', value: e.preview.playerName ?? null }] : []),
    ...(e.preview && 'classLevel' in e.preview ? [{ key: 'class', label: 'Class and level', value: e.preview.classLevel ?? null }] : []),
  ];

  return (
    <div data-preview>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="display text-xl">Preview</h2>
        <p className="text-sm text-muted" data-preview-note>
          {outsider
            ? `This page is everything you receive about ${e.name}.`
            : `This page is everything other players receive about ${e.name}. Nothing else on the sheet reaches them.`}
        </p>
      </div>

      <section className="card mb-4 flex flex-wrap gap-5 border-t-2 border-t-accent p-4" data-shows="preview">
        <div className="flex max-w-[300px] min-w-0 flex-[1_1_220px] flex-col gap-2">
          {main ? (
            <button type="button" className="block cursor-zoom-in" aria-label="Open the main portrait" onClick={() => setOpen(0)}>
              <FramedPortrait fileId={main} name={e.name} className="aspect-[4/5] w-full text-4xl" />
            </button>
          ) : (
            <FramedPortrait fileId={null} name={e.name} className="aspect-[4/5] w-full text-4xl" />
          )}
          {extras.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="More pictures" data-preview-pictures>
              {extras.map((id, i) => (
                <li key={id} data-preview-picture={i + 1}>
                  <button
                    type="button"
                    className="block size-14 cursor-zoom-in overflow-hidden rounded-sm border border-line bg-surface-2"
                    aria-label={`Open picture ${i + 1}`}
                    onClick={() => setOpen(pictures.indexOf(id))}
                  >
                    <img src={`/api/file/${id}`} alt={`Picture ${i + 1} of ${e.name}`} loading="lazy" className="h-full w-full object-cover" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0 flex-[2_1_300px]">
          <div className="display text-2xl leading-tight break-words" data-preview-name>
            {bilingual(e.name, e.nameRu)}
          </div>
          {title ? (
            <p className="mt-0.5 break-words" data-preview-field="title">
              {title}
            </p>
          ) : (
            !outsider && ticked.includes('title') && <p className="mt-0.5 text-sm text-muted italic">No public title written yet.</p>
          )}
          <dl className="mt-2.5">
            {rows.map((r) => (
              <div key={r.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-2.5" data-preview-field={r.key}>
                <dt className="w-32 shrink-0 text-sm text-muted">{r.label}</dt>
                <dd className="min-w-0 break-words">{r.value ?? <span className="text-muted">–</span>}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {shows('history') && (history || !outsider) && (
        // The heading names the text, so the label of the field itself ("Description") is left out.
        <section className="card mb-4 border-t-2 border-t-accent px-4 pt-4 pb-2 [&_[data-field=description]_.label]:hidden" data-preview-field="history">
          <h3 className="display mb-2 text-lg">Open Character History</h3>
          {history ?? <p className="pb-2 text-sm text-muted italic">Nothing written yet.</p>}
        </section>
      )}

      {open !== null && pictures[open] && <PictureViewer pictures={pictures} index={open} main={main ?? undefined} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The label of the chosen option of a choice field, when the viewer received the field. */
function optionLabel(e: Entity, fieldId: string, value: unknown): string | null {
  type N = { kind: string; id: string; options?: { value: string; label: string }[]; children?: N[] };
  const find = (nodes: N[]): N | undefined => {
    for (const n of nodes) {
      const hit = n.kind === 'field' ? (n.id === fieldId ? n : undefined) : find(n.children ?? []);
      if (hit) return hit;
    }
    return undefined;
  };
  if (typeof value !== 'string' || !value) return null;
  return find(e.schema.groups as N[])?.options?.find((o) => o.value === value)?.label ?? value;
}

/**
 * "Preview fields…": the DM's choice of what other players receive of every character, beyond
 * portrait, name and kind. One choice for the System, like the card fields of the character list.
 */
export function PreviewFieldChooser({ system }: { system: System }) {
  const utils = trpc.useUtils();
  const [choosing, setChoosing] = useState(false);
  const save = trpc.system.setPreviewFields.useMutation({
    onSuccess: async () => {
      await utils.system.get.invalidate({ systemId: system.id });
      await utils.entity.get.invalidate();
      await utils.entity.list.invalidate();
    },
  });
  // The tick shows at once; an older answer of the server does not undo a newer tick (saved-choice.ts).
  const [chosen, setChosen] = useSavedChoice(system.previewFields as string[]);
  const inOrder = useInOrder();
  const toggle = (key: string) => {
    const next = chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key];
    setChosen(next);
    inOrder(() => save.mutateAsync({ systemId: system.id, fields: next as typeof system.previewFields }));
  };
  return (
    <div className="mb-4" data-preview-fields-panel>
      <button type="button" className={`btn ${choosing ? 'btn-primary' : ''}`} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
        Preview fields…
      </button>
      {choosing && (
        <fieldset className="card mt-2 p-3" data-preview-fields data-saved={(system.previewFields as string[]).join(',')}>
          <legend className="px-1 text-sm font-medium">Preview fields</legend>
          <p className="mb-2 text-xs text-muted">One choice for every character of the System, like the card fields of the character list.</p>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-x-4">
            <label className="flex min-h-10 items-center gap-2.5 text-sm">
              <input type="checkbox" className="size-5 accent-accent" checked disabled />
              Portrait, name, kind <span className="text-xs text-muted">always</span>
            </label>
            {system.previewFieldOptions.map((o) => (
              <label key={o.key} className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
                <input type="checkbox" className="size-5 accent-accent" checked={chosen.includes(o.key)} onChange={() => toggle(o.key)} data-preview-tick={o.key} />
                {o.label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">
            A field that is not ticked is not sent to other players at all. You can still open a single section or field on one character.
          </p>
          {save.error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">Not saved: {save.error.message}</p>}
        </fieldset>
      )}
    </div>
  );
}

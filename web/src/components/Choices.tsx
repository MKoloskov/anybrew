import { useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { liveInterval } from '../live';
import { tabOfType } from '../tabs';
import { trpc, type Out } from '../trpc';

type LinkRow = Out['entity']['links'][number];

/** What an ability lets choose from, in the words of the dialog. */
const FROM: Record<string, { one: string; many: string }> = {
  options: { one: 'option', many: 'options' },
  feat: { one: 'feat', many: 'feats' },
  spell: { one: 'spell', many: 'spells' },
  text: { one: 'choice', many: 'choices' },
};
/** Above this many entries the dialog has a search field. */
const SEARCH_FROM = 10;

/** "Fighting Style, level 1": how a row and its "Choose…" button name an ability that may be on the sheet once per level. */
const abilityLabel = (name: string, level: unknown) => (typeof level === 'number' ? `${name}, level ${level}` : name);

/**
 * What was chosen inside one ability of a character (task C7), under its row on the sheet: the chosen
 * options, feats and spells, each opening its page, and the typed choice. The server sends a chosen
 * entry only to who may see it. The DM, in Edit, has "Choose…" here; nobody else changes a choice.
 */
export function ChosenUnder({ link, rows, systemId, canChoose, onChoose }: { link: LinkRow; rows: LinkRow[]; systemId: string; canChoose: boolean; onChoose: () => void }) {
  const bilingual = useBilingual();
  const chosen = rows
    .filter((c) => c.direction === 'out' && c.kind === 'chose' && c.data.of === link.id)
    .sort((a, b) => a.other.name.localeCompare(b.other.name));
  const typed = typeof link.data.choice === 'string' && link.data.choice ? link.data.choice : null;
  const offers = canChoose && !!link.choose;
  if (!chosen.length && !typed && !offers) return null;
  const made = chosen.length + (typed ? 1 : 0);
  return (
    <span className="mt-0.5 block pl-4 text-xs" data-choices={link.other.name} data-choices-level={typeof link.data.level === 'number' ? link.data.level : undefined}>
      {chosen.map((c) => (
        <span key={c.id} className="block" data-choice={c.other.name}>
          <span className="text-muted">↳ </span>
          <Link href={`/s/${systemId}/${tabOfType(c.other.typeKey)?.key ?? 'notes'}/${c.other.id}`} className="text-accent underline">
            {bilingual(c.other.name, c.other.nameRu)}
          </Link>
        </span>
      ))}
      {typed && (
        <span className="block" data-choice-text={typed}>
          <span className="text-muted">↳ {link.choose?.label ?? 'Choice'}: </span>
          {typed}
        </span>
      )}
      {offers && (
        <span className="block">
          {made === 0 && <span className="mr-2 text-muted">Nothing chosen yet.</span>}
          <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Choose for ${abilityLabel(link.other.name, link.data.level)}`} onClick={onChoose}>
            Choose…
          </button>
        </span>
      )}
    </span>
  );
}

/**
 * The choice of one ability (task C7), for the DM: opened by "+ Add" and by "Add all up to level N"
 * for each added ability that holds a choice, and by "Choose…" on a row. "Skip" leaves the choice as
 * it is, to be filled in later. The server refuses more than the ability lets choose.
 */
export function ChoiceDialog({ linkId, more, onDone }: { linkId: string; more: number; onDone: () => void }) {
  const utils = trpc.useUtils();
  const bilingual = useBilingual();
  const asked = trpc.choice.get.useQuery({ linkId }, { refetchInterval: liveInterval });
  // What the DM ticked and typed; until then, what is stored.
  const [picks, setPicks] = useState<string[] | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const save = trpc.choice.set.useMutation({
    onSuccess: () => {
      void utils.choice.get.invalidate({ linkId });
      void utils.progression.list.invalidate();
      onDone();
    },
  });
  const d = asked.data;
  const title = d ? abilityLabel(d.name, d.level) : '';
  const choose = d?.choose ?? null;
  const picked = picks ?? d?.picked ?? [];
  const typed = text ?? d?.text ?? '';
  const words = FROM[choose?.from ?? 'text']!;
  const toggle = (id: string) => {
    if (!choose) return;
    if (picked.includes(id)) return setPicks(picked.filter((p) => p !== id));
    // With one to choose, a new tick replaces the old one.
    setPicks(choose.count === 1 ? [id] : [...picked, id]);
  };
  const shown = (d?.candidates ?? []).filter((c) => !find.trim() || `${c.name} ${c.nameRu ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()) || picked.includes(c.id));
  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-label={d ? `Choose for ${title}` : 'Choose'} data-choice-dialog={d?.name ?? ''}>
      <form
        className="card w-full max-w-lg bg-surface p-4 text-sm"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (choose) save.mutate({ linkId, picks: choose.from === 'text' ? [] : picked, text: choose.from === 'text' ? typed.trim() || null : null });
        }}
      >
        {asked.error ? (
          <p className="mb-3 text-red-600 dark:text-red-400">{asked.error.message}</p>
        ) : !d ? (
          <p className="muted mb-3">Loading…</p>
        ) : (
          <>
            <h2 className="display text-xl">{bilingual(d.name, d.nameRu)}</h2>
            <p className="muted mb-3">
              {d.level !== null && <>Level {d.level} · </>}
              {!choose
                ? 'This ability asks for no choice.'
                : choose.from === 'text'
                  ? 'A typed choice.'
                  : `Choose ${choose.count} ${choose.count === 1 ? words.one : words.many} · ${picked.length} of ${choose.count} chosen`}
              {more > 0 && ` · ${more} more to ask after this one`}
            </p>
            {choose?.from === 'text' && (
              <label className="mb-3 block">
                <span className="mb-1 block font-medium">{choose.label ?? 'Choice'}</span>
                <input className="input w-full" aria-label={choose.label ?? 'Choice'} maxLength={200} autoFocus value={typed} onChange={(ev) => setText(ev.target.value)} />
              </label>
            )}
            {choose && choose.from !== 'text' && (
              <>
                {d.candidates.length > SEARCH_FROM && (
                  <input className="input mb-2 w-full" aria-label="Search what can be chosen" placeholder="Search…" value={find} onChange={(ev) => setFind(ev.target.value)} />
                )}
                {d.candidates.length === 0 ? (
                  <p className="muted mb-3">
                    {choose.from === 'options'
                      ? 'This ability has no options yet: add them on its page in the library.'
                      : `The library holds no ${words.many} yet: make the entry first, then choose it here.`}
                  </p>
                ) : (
                  <ul className="mb-3 max-h-80 space-y-1 overflow-y-auto">
                    {shown.map((c) => {
                      const on = picked.includes(c.id);
                      return (
                        <li key={c.id} data-candidate={c.name}>
                          <label className="flex min-h-7 cursor-pointer items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-4 w-4"
                              aria-label={`Choose ${c.name}`}
                              checked={on}
                              disabled={!on && choose.count > 1 && picked.length >= choose.count}
                              onChange={() => toggle(c.id)}
                            />
                            <span>
                              {bilingual(c.name, c.nameRu)}
                              {c.circle !== null && <span className="text-muted"> · {c.circle === 0 ? 'cantrip' : `circle ${c.circle}`}</span>}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </>
        )}
        {save.error && <p className="mb-2 text-red-600 dark:text-red-400">Not saved: {save.error.message}</p>}
        <div className="flex gap-2">
          {choose && (
            <button className="btn btn-primary" disabled={save.isPending}>
              Save choice
            </button>
          )}
          <button type="button" className="btn" onClick={onDone}>
            {choose ? 'Skip' : 'Close'}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * On the page of a feature (task C7): its options, each a feature of its own that opens its page. The
 * DM adds an option by name and takes one away here in Edit; a removed option stays in the library as
 * a feature. On the page of an option: what it is an option of.
 */
export function FeatureOptions({ entityId, systemId, rows, canChange, onChanged }: { entityId: string; systemId: string; rows: LinkRow[]; canChange: boolean; onChanged: () => void }) {
  const bilingual = useBilingual();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const add = trpc.choice.addOption.useMutation({
    onSuccess: () => {
      setName('');
      onChanged();
    },
  });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: onChanged });
  const page = (id: string) => `/s/${systemId}/${tabOfType('feature')?.key ?? 'notes'}/${id}`;
  const parents = rows.filter((l) => l.direction === 'out' && l.kind === 'option_of');
  if (parents.length)
    return (
      <section className="card mb-3 p-3 text-sm" data-links="Option of">
        <h3 className="mb-2 font-semibold">An option of</h3>
        <ul className="space-y-1">
          {parents.map((l) => (
            <li key={l.id} data-option-of={l.other.name}>
              <Link href={page(l.other.id)} className="text-accent underline">
                {bilingual(l.other.name, l.other.nameRu)}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );
  const options = rows.filter((l) => l.direction === 'in' && l.kind === 'option_of' && l.other.typeKey === 'feature').sort((a, b) => a.other.name.localeCompare(b.other.name));
  if (!options.length && !canChange) return null;
  return (
    <section className="card mb-3 p-3 text-sm" data-links="Options">
      <h3 className="mb-2 font-semibold">
        Options <span className="font-normal text-muted">· {options.length}</span>
      </h3>
      {!options.length && <p className="muted mb-2">None. An ability whose “Choose from” is “Its own options” lets a character choose among them.</p>}
      <ul className="space-y-1">
        {options.map((l) => (
          <li key={l.id} className="flex items-baseline justify-between gap-2" data-option={l.other.name}>
            <Link href={page(l.other.id)} className="text-accent underline">
              {bilingual(l.other.name, l.other.nameRu)}
            </Link>
            {canChange && (
              <button
                type="button"
                className="btn px-2 py-0.5 text-xs"
                aria-label={`Remove option ${l.other.name}`}
                onClick={() => confirm(`Take “${l.other.name}” out of the options? The feature itself stays in the library.`) && unlink.mutate({ linkId: l.id })}
              >
                ×
              </button>
            )}
          </li>
        ))}
      </ul>
      {canChange &&
        (open ? (
          <form
            className="mt-2 flex flex-wrap items-center gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (name.trim()) add.mutate({ parentId: entityId, name: name.trim() });
            }}
          >
            <input className="input w-auto max-w-xs" aria-label="New option" placeholder="Name of the option" maxLength={200} value={name} onChange={(ev) => setName(ev.target.value)} />
            <button className="btn btn-primary px-2 py-0.5 text-xs" disabled={!name.trim() || add.isPending}>
              Add option
            </button>
            <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => setOpen(false)}>
              Done
            </button>
          </form>
        ) : (
          <button type="button" className="btn mt-2 px-2 py-0.5 text-xs" onClick={() => setOpen(true)}>
            + Add option
          </button>
        ))}
      {(add.error ?? unlink.error) && <p className="mt-1 text-xs text-red-600 dark:text-red-400">Not saved: {(add.error ?? unlink.error)!.message}</p>}
    </section>
  );
}

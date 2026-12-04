import { useBilingual } from '../lang';
import { trpc, type Entity, type Out, type System } from '../trpc';
import { liveInterval } from '../live';
import { AddLink } from './LinksPanel';
import { PanelLink, SidePanel } from './SidePanel';
import { entityMark, VisChip } from './Visibility';

// The Spells Known page of a character (tasks S4 and U7): the spells it knows, grouped by circle,
// with their source and a Memorized mark; Spell Stats and Spell Slots beside them; the old typed
// lists folded away underneath when they hold anything.

type LinkRow = Out['entity']['links'][number];
/** What one known spell holds on its link. The server checks the shape (spells-known.ts). */
export type KnowsData = { known?: boolean; memorized?: boolean; source?: string; note?: string };

const knowsOf = (l: LinkRow) => l.data as KnowsData;
const CIRCLE = (n: number | null) => (n === null ? 'Other' : n === 0 ? 'Cantrips' : `Circle ${n}`);
/** The spell slot pools of the Spellcasting module (the server knows the same ids). */
const SLOT_FIELD = /^slots_[1-9]$/;
/** The group of the old hand-typed lists `spells_0`, `spells_1`… */
const TYPED_LISTS = 'spells_known';

type Node = { kind: string; id: string; children?: Node[] };

type Props<N extends Node> = {
  system: System;
  entity: Entity;
  editing: boolean;
  /** The groups of the page as the server sent them, and how the sheet draws one. */
  groups: N[];
  render: (node: N, depth: number) => React.ReactNode;
};

export function SpellsKnown<N extends Node>({ system, entity: e, editing, groups, render }: Props<N>) {
  const typed = groups.find((g) => g.id === TYPED_LISTS);
  const others = groups.filter((g) => g.id !== TYPED_LISTS);
  // Nothing typed is lost: the old lists are shown, folded, as long as one of them holds text.
  const typedIds = (typed?.children ?? []).map((c) => c.id);
  const hasTyped = typedIds.some((id) => Array.isArray(e.values[id]) && (e.values[id] as unknown[]).some((x) => typeof x === 'string' && x.trim()));
  return (
    <div className={`grid items-start gap-x-4 ${others.length ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]' : ''}`} data-spells-page>
      <div className="min-w-0">
        <SpellList system={system} entity={e} editing={editing} />
        {typed && hasTyped && (
          <details className="card mb-3 p-3 text-sm" data-typed-spells>
            <summary className="cursor-pointer font-semibold">Typed spell lists (old)</summary>
            <p className="muted mt-1 mb-2">Typed by hand before the spell list above existed. They are kept as they are.</p>
            {(typed.children as N[]).map((c) => render(c, 1))}
          </details>
        )}
      </div>
      {others.length > 0 && <div className="min-w-0">{others.map((g) => render(g, 0))}</div>}
    </div>
  );
}

function SpellList({ system, entity: e, editing }: { system: System; entity: Entity; editing: boolean }) {
  const utils = trpc.useUtils();
  const links = trpc.entity.links.useQuery({ id: e.id }, { refetchInterval: liveInterval });
  const classInfo = trpc.entity.classInfo.useQuery({ id: e.id }, { enabled: e.canEdit && editing });
  const refresh = () => {
    void utils.entity.links.invalidate();
    void utils.entity.list.invalidate();
    void utils.entity.get.invalidate({ id: e.id });
    void utils.entity.history.invalidate({ id: e.id });
  };
  const update = trpc.entity.updateLink.useMutation({
    // A tick answers at once; the server's answer follows with the refresh.
    onMutate: async ({ linkId, data }) => {
      // An answer that is on its way was asked before this change: it is dropped, so that it does not undo
      // what shows here at once. With live updates (task D1) such answers are on their way more often.
      await utils.entity.links.cancel({ id: e.id });
      utils.entity.links.setData({ id: e.id }, (old) =>
        old?.map((l) => {
          if (l.id !== linkId) return l;
          const next: Record<string, unknown> = { ...l.data };
          for (const [k, v] of Object.entries(data)) {
            if (v === null) delete next[k];
            else next[k] = v;
          }
          return { ...l, data: next };
        }),
      );
    },
    onError: (err) => alert(err.message),
    onSettled: refresh,
  });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });
  const newDay = trpc.spells.newDay.useMutation({ onError: (err) => alert(err.message), onSettled: refresh });
  const clearMemorized = trpc.spells.clearMemorized.useMutation({ onError: (err) => alert(err.message), onSettled: refresh });

  const canChange = e.canEdit;
  const mine = (links.data ?? [])
    .filter((l) => l.direction === 'out' && l.kind === 'knows' && l.other.typeKey === 'spell')
    .sort((a, b) => (a.other.info.circle ?? 99) - (b.other.info.circle ?? 99) || a.other.name.localeCompare(b.other.name));
  const circles = [...new Set(mine.map((l) => l.other.info.circle))];
  const change = (l: LinkRow, data: Partial<Record<keyof KnowsData, unknown>>) => update.mutate({ linkId: l.id, data });

  // Memorizing for the day: cantrips are not counted; going over the limit warns and refuses nothing.
  const memorized = mine.filter((l) => knowsOf(l).memorized === true && l.other.info.circle !== 0).length;
  const limit = typeof e.values.memorize_limit === 'number' ? e.values.memorize_limit : null;
  const over = limit !== null && memorized > limit;
  const hasSlots = Object.keys(e.values).some((id) => SLOT_FIELD.test(id));

  // The sources offered while typing: the character's classes, and the sources already in use.
  const sources = [
    ...new Set(
      [
        ...(classInfo.data ?? []).flatMap((c) => (c.found ? [c.name] : [])),
        typeof e.values.class === 'string' ? e.values.class : '',
        ...mine.map((l) => knowsOf(l).source ?? ''),
      ]
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];

  const panel = <SidePanel system={system} />;
  if (!mine.length && !canChange) return panel;
  return (
    <section className="card mb-3 p-3 text-sm" data-links="Spells" data-spells-known>
      <h3 className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
        <span className="mr-auto">
          Spells <span className="font-normal text-muted">· {mine.length}</span>
        </span>
        <span
          className={`font-normal ${over ? 'text-amber-700 dark:text-amber-400' : 'text-muted'}`}
          data-memorized-count={memorized}
          data-over={over ? 'yes' : 'no'}
          title={over ? 'More spells are memorized than this character can memorize' : undefined}
        >
          {over && <span aria-hidden="true">⚠ </span>}
          Memorized: {memorized}
          {limit !== null && ` of ${limit}`}
        </span>
        {canChange && (hasSlots || mine.length > 0) && (
          <span className="flex gap-2 font-normal">
            {hasSlots && (
              <button
                type="button"
                className="btn px-2 py-0.5 text-xs"
                disabled={newDay.isPending}
                onClick={() =>
                  confirm('Start a new day? Every spell slot is set back to its maximum. Memorized spells stay as they are; “Clear memorized” unticks them.') &&
                  newDay.mutate({ id: e.id })
                }
              >
                New day
              </button>
            )}
            {mine.length > 0 && (
              <button
                type="button"
                className="btn px-2 py-0.5 text-xs"
                disabled={clearMemorized.isPending || !mine.some((l) => knowsOf(l).memorized)}
                onClick={() => confirm('Untick Memorized on every spell of this character?') && clearMemorized.mutate({ id: e.id })}
              >
                Clear memorized
              </button>
            )}
          </span>
        )}
      </h3>
      {!mine.length && <p className="muted mb-2">None yet.</p>}
      {circles.map((circle) => (
        <div key={String(circle)} data-circle={circle ?? 'other'}>
          <div className="mt-3 mb-1 border-b border-line pb-1 text-xs font-semibold tracking-wide text-muted uppercase">{CIRCLE(circle)}</div>
          <ul className="divide-y divide-line">
            {mine
              .filter((l) => l.other.info.circle === circle)
              .map((l) => (
                <SpellRow
                  key={l.id}
                  row={l}
                  system={system}
                  canChange={canChange}
                  editing={editing}
                  sources={sources}
                  change={change}
                  onRemove={() => confirm(`Remove “${l.other.name}” from this character? The spell itself stays in the library.`) && unlink.mutate({ linkId: l.id })}
                />
              ))}
          </ul>
        </div>
      ))}
      {canChange && editing && (
        <AddLink
          entityId={e.id}
          systemId={e.systemId}
          section={{ typeKey: 'spell', kind: 'knows', title: 'Spells' }}
          withQuantity={false}
          taken={new Set(mine.map((l) => l.other.id))}
          onAdded={refresh}
        />
      )}
      {panel}
    </section>
  );
}

type RowProps = {
  row: LinkRow;
  system: System;
  canChange: boolean;
  editing: boolean;
  sources: string[];
  change: (l: LinkRow, data: Partial<Record<keyof KnowsData, unknown>>) => void;
  onRemove: () => void;
};

function SpellRow({ row: l, system, canChange, editing, sources, change, onRemove }: RowProps) {
  const bilingual = useBilingual();
  const data = knowsOf(l);
  const spell = l.other.spell;
  const known = data.known !== false;
  // Only the DM receives who can see the spell; one players cannot see is tinted, with its chip.
  const secret = l.other.seenBy ? entityMark(system, l.other.seenBy) : null;
  const editable = canChange && editing;
  const details = [
    spell?.castingTime.length ? spell.castingTime.join(', ') : (l.other.info.action ?? ''),
    data.source ? `from ${data.source}` : '',
  ].filter(Boolean);
  return (
    <li
      className={`py-1.5 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`}
      data-link={l.other.name}
      data-spell-row={l.other.name}
      data-memorized={data.memorized ? 'yes' : 'no'}
      data-known={known ? 'yes' : 'no'}
      data-source={data.source ?? ''}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2">
        <div className="min-w-0">
          <PanelLink id={l.other.id} href={`/s/${system.id}/spells/${l.other.id}`} className={`underline [overflow-wrap:anywhere] ${known ? 'text-accent' : 'text-muted'}`}>
            {bilingual(l.other.name, l.other.nameRu)}
          </PanelLink>
          {spell?.concentration && (
            <span className="chip ml-1.5" title="Concentration" data-mark="concentration">
              C
            </span>
          )}
          {spell?.ritual && (
            <span className="chip ml-1.5" title="Ritual" data-mark="ritual">
              R
            </span>
          )}
          {!known && (
            <span className="chip ml-1.5" data-not-known>
              not known
            </span>
          )}
          {secret && <VisChip mark={secret} className="ml-1.5" />}
          {details.length > 0 && (
            <div className="text-xs text-muted" data-spell-details>
              {details.join(' · ')}
            </div>
          )}
          {data.note && !editable && <div className="text-xs whitespace-pre-line text-muted" data-note>{data.note}</div>}
        </div>
        <label className="flex items-center gap-1.5 text-xs text-muted">
          <span className="hidden sm:inline">Memorized</span>
          <input
            type="checkbox"
            className="size-4 cursor-pointer accent-accent disabled:cursor-default"
            aria-label={`Memorized: ${l.other.name}`}
            checked={data.memorized === true}
            disabled={!canChange}
            onChange={() => change(l, { memorized: data.memorized ? null : true })}
          />
        </label>
      </div>
      {editable && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <TextBox
            label={`Source of ${l.other.name}`}
            placeholder="Source (class, feature, item)"
            className="w-48"
            value={data.source ?? ''}
            maxLength={80}
            list={sources}
            onSave={(v) => change(l, { source: v.trim() || null })}
          />
          <TextBox
            label={`Notes on ${l.other.name}`}
            placeholder="Notes"
            className="min-w-40 flex-1"
            value={data.note ?? ''}
            maxLength={2000}
            onSave={(v) => change(l, { note: v.trim() ? v : null })}
          />
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              className="size-4 cursor-pointer accent-accent"
              aria-label={`Known: ${l.other.name}`}
              checked={known}
              onChange={() => change(l, { known: known ? false : null })}
            />
            Known
          </label>
          <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Remove ${l.other.name}`} onClick={onRemove}>
            ×
          </button>
        </div>
      )}
    </li>
  );
}

/** A one-line text that saves when the cursor leaves it, like the fields of the sheet. */
function TextBox(props: { label: string; placeholder: string; className: string; value: string; maxLength: number; list?: string[]; onSave: (v: string) => void }) {
  const listId = props.list ? `sources-${props.label.replace(/\W+/g, '-')}` : undefined;
  return (
    <>
      <input
        key={props.value}
        className={`input py-0.5 ${props.className}`}
        aria-label={props.label}
        placeholder={props.placeholder}
        defaultValue={props.value}
        list={listId}
        maxLength={props.maxLength}
        onBlur={(ev) => ev.target.value !== props.value && props.onSave(ev.target.value)}
        onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
      />
      {props.list && (
        <datalist id={listId}>
          {props.list.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      )}
    </>
  );
}

/** Under a spell slot pool: use one and regain one, in Read mode too (PLAN 11.8). */
export function SlotButtons(props: { fieldId: string; label: string; value: unknown; canChange: boolean; busy: boolean; onSave: (v: { cur: number; max: number }) => void }) {
  const { fieldId, label, value, busy, onSave } = props;
  const pool = value && typeof value === 'object' ? (value as { cur?: unknown; max?: unknown }) : null;
  if (!props.canChange || !SLOT_FIELD.test(fieldId) || !pool || typeof pool.max !== 'number' || pool.max <= 0) return null;
  const max = pool.max;
  const cur = typeof pool.cur === 'number' ? pool.cur : 0;
  return (
    <div className="mt-1 flex gap-2" data-slot-buttons={fieldId} data-slots-left={cur}>
      <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Use one ${label} slot`} disabled={busy || cur <= 0} onClick={() => onSave({ cur: cur - 1, max })}>
        Use one
      </button>
      <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Regain one ${label} slot`} disabled={busy || cur >= max} onClick={() => onSave({ cur: cur + 1, max })}>
        Regain one
      </button>
    </div>
  );
}

/** The parts of a logged change of a known spell's data, in words, for the History. Notes are worded with the items' (Inventory.tsx). */
export function knowsChangeParts(before: KnowsData, after: KnowsData): string[] {
  const parts: string[] = [];
  const text = (v: unknown) => (v === undefined || v === null || v === '' ? '(none)' : String(v));
  if ((before.known !== false) !== (after.known !== false)) parts.push(after.known === false ? 'not known' : 'known');
  if (!!before.memorized !== !!after.memorized) parts.push(after.memorized ? 'memorized' : 'not memorized');
  if ((before.source ?? '') !== (after.source ?? '')) parts.push(`source ${text(before.source)} → ${text(after.source)}`);
  return parts;
}

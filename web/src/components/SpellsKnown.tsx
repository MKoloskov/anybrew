import { useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { circleName, knowsOf, limitMessage, useKnownSpells, type DayLimit, type KnowsData, type LinkRow } from '../spells';
import { trpc, type Entity, type System } from '../trpc';
import { AddLink } from './LinksPanel';
import { PanelLink, SidePanel } from './SidePanel';
import { entityMark, VisChip } from './Visibility';

// The Spells Known page of a character (tasks S4, U7 and U12): the full list of its spells by
// circle, with source and note, a search, a source filter and "Only today's list". A spell above
// a cantrip has a "Today" tick, counted against "Can memorize". Nothing is cast here: today's list
// and the slots are the Memorization page (Memorization.tsx). The old typed lists are folded away
// underneath when they hold anything.

export type { KnowsData };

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
  /** The address of the Memorization page of this character. */
  memorizationHref?: string;
};

export function SpellsKnown<N extends Node>({ system, entity: e, editing, groups, render, memorizationHref }: Props<N>) {
  const typed = groups.find((g) => g.id === TYPED_LISTS);
  const others = groups.filter((g) => g.id !== TYPED_LISTS);
  // Nothing typed is lost: the old lists are shown, folded, as long as one of them holds text.
  const typedIds = (typed?.children ?? []).map((c) => c.id);
  const hasTyped = typedIds.some((id) => Array.isArray(e.values[id]) && (e.values[id] as unknown[]).some((x) => typeof x === 'string' && x.trim()));
  return (
    <div data-spells-page>
      <SpellList system={system} entity={e} editing={editing} memorizationHref={memorizationHref} />
      {typed && hasTyped && (
        <details className="card mb-3 p-3 text-sm" data-typed-spells>
          <summary className="cursor-pointer font-semibold">Typed spell lists (old)</summary>
          <p className="muted mt-1 mb-2">Typed by hand before the spell list above existed. They are kept as they are.</p>
          {(typed.children as N[]).map((c) => render(c, 1))}
        </details>
      )}
      {others.map((g) => render(g, 0))}
    </div>
  );
}

/** One limit in words: where the number comes from. */
function limitText(l: DayLimit): string {
  const name = l.name || 'The class';
  if (l.mode === 'own') return `The limit of ${l.limit} is the own number the DM set for this character.`;
  if (l.mode === 'none') return `${name} does not prepare: its spells are on the Memorization page every day and need no tick.`;
  if (l.broken) return `The “Spells prepared” formula of ${name} gives no number, so there is no limit.`;
  if (l.mode === 'formula')
    return `The limit of ${l.limit}${l.name ? ` for ${l.name}` : ''} comes from the “Spells prepared” formula of the class document${l.formula ? ` (${l.formula}, with class level ${l.level}; never less than 1)` : ''}, which the DM can change.`;
  return l.name
    ? `${l.name} has no “Spells prepared” formula, so there is no limit. The DM can set one on the class document.`
    : 'This character has no class, so there is no limit. The DM can set an own number.';
}

function SpellList({ system, entity: e, editing, memorizationHref }: { system: System; entity: Entity; editing: boolean; memorizationHref?: string }) {
  const utils = trpc.useUtils();
  const { spells: mine, limits, always, limitOf, onList } = useKnownSpells(e);
  const classInfo = trpc.entity.classInfo.useQuery({ id: e.id }, { enabled: e.canEdit && editing });
  const [find, setFind] = useState('');
  const [source, setSource] = useState('');
  const [onlyToday, setOnlyToday] = useState(false);
  /** Why the last tick was not taken: the limit, in the words of the server. */
  const [refused, setRefused] = useState<string | null>(null);
  const bilingual = useBilingual();
  const refresh = () => {
    void utils.entity.links.invalidate();
    void utils.entity.list.invalidate();
    void utils.entity.get.invalidate({ id: e.id });
    void utils.entity.history.invalidate({ id: e.id });
    void utils.spells.memorization.invalidate({ id: e.id });
  };
  const update = trpc.entity.updateLink.useMutation({
    // A tick answers at once, with its place in the count; the server's answer follows with the refresh.
    onMutate: async ({ linkId, data }) => {
      // An answer that is on its way was asked before this change: it is dropped, so that it does not undo
      // what shows here at once. With live updates (task D1) such answers are on their way more often.
      await Promise.all([utils.entity.links.cancel({ id: e.id }), utils.spells.memorization.cancel({ id: e.id })]);
      const row = mine.find((l) => l.id === linkId);
      if (row && 'memorized' in data && row.other.info.circle !== 0 && !always(row)) {
        const key = limitOf(row)?.key;
        const step = data.memorized ? 1 : -1;
        utils.spells.memorization.setData({ id: e.id }, (old) => old && { ...old, limits: old.limits.map((l) => (l.key === key ? { ...l, count: Math.max(0, l.count + step) } : l)) });
      }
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
    onError: (err) => setRefused(err.message),
    onSettled: refresh,
  });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });

  const canChange = e.canEdit;
  const change = (l: LinkRow, data: Partial<Record<keyof KnowsData, unknown>>) => {
    setRefused(null);
    update.mutate({ linkId: l.id, data });
  };
  /** The "Today" tick. At the limit a further tick is not taken, here as on the server. */
  const tick = (l: LinkRow) => {
    const limit = limitOf(l);
    if (!knowsOf(l).memorized && limit && limit.limit !== null && limit.count >= limit.limit) return setRefused(limitMessage(limit));
    change(l, { memorized: knowsOf(l).memorized ? null : true });
  };

  // Counted by the server, which also counts a spell the viewer may not see. Without the limits
  // (another player the DM opened the page to) the ticks the viewer received are counted.
  const counting = limits.filter((l) => l.mode !== 'none');
  const ticked = limits.length ? counting.reduce((n, l) => n + l.count, 0) : mine.filter((l) => knowsOf(l).memorized === true && l.other.info.circle !== 0).length;
  const total = counting.length > 0 && counting.every((l) => l.limit !== null) ? counting.reduce((n, l) => n + (l.limit ?? 0), 0) : null;

  // The sources offered while typing: the character's classes, and the sources already in use.
  const used = [...new Set(mine.map((l) => (knowsOf(l).source ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const sources = [
    ...new Set(
      [...(classInfo.data ?? []).flatMap((c) => (c.found ? [c.name] : [])), typeof e.values.class === 'string' ? e.values.class : '', ...used].map((s) => s.trim()).filter(Boolean),
    ),
  ];

  const q = find.trim().toLowerCase();
  const shown = mine.filter(
    (l) =>
      (!q || l.other.name.toLowerCase().includes(q) || (l.other.nameRu ?? '').toLowerCase().includes(q)) &&
      (!source || (knowsOf(l).source ?? '').trim() === source) &&
      (!onlyToday || onList(l)),
  );
  const circles = [...new Set(shown.map((l) => l.other.info.circle))];

  const panel = <SidePanel system={system} />;
  if (!mine.length && !canChange) return panel;
  return (
    <div data-spells-known>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="display mr-auto text-xl">Spells Known</h2>
        <span className="muted">The full list of the character’s spells. Nothing is cast from this page.</span>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input min-w-0 flex-[1_1_12rem]" type="search" aria-label="Find a spell" placeholder="Find a spell" value={find} onChange={(ev) => setFind(ev.target.value)} />
        <select className="input w-auto" aria-label="Source" value={used.includes(source) ? source : ''} onChange={(ev) => setSource(ev.target.value)}>
          <option value="">All sources</option>
          {used.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 cursor-pointer accent-accent" checked={onlyToday} onChange={(ev) => setOnlyToday(ev.target.checked)} />
          Only today’s list
        </label>
      </div>

      <section className="card mb-3 border-t-2 border-t-accent bg-surface-2/40 p-3 text-sm" data-today-list data-today-count={ticked} data-today-limit={total ?? ''}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <strong>
            On today’s list: {ticked}
            {total !== null && ` of ${total}`}
          </strong>
          {counting.length > 1 &&
            counting.map((l) => (
              <span key={l.key} className="chip" data-limit={l.name} data-limit-count={l.count} data-limit-max={l.limit ?? ''}>
                {bilingual(l.name, l.nameRu)}: {l.count}
                {l.limit !== null ? ` of ${l.limit}` : ''}
              </span>
            ))}
          {memorizationHref && canChange && (
            <Link href={memorizationHref} className="ml-auto py-1 text-accent underline" data-to-memorization>
              Memorization →
            </Link>
          )}
        </div>
        <p className="muted mt-1">
          Tick “Today” to put a spell on the Memorization page. {limits.map(limitText).join(' ')}
          {total !== null && ' At the limit a further tick is refused.'} Cantrips need no tick.
        </p>
        {refused && (
          <p className="mt-2 font-medium text-red-700 dark:text-red-400" role="alert" data-tick-refused>
            {refused}
          </p>
        )}
      </section>

      <section className="card mb-3 border-t-2 border-t-accent p-3 text-sm" data-links="Spells" data-all-spells>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="display text-base">
            All spells <span className="font-sans text-sm text-muted">· {mine.length}</span>
          </h3>
          <span className="muted">By circle, with source and note. A name opens the spell in the side panel.{canChange && !editing && ' “+ Add spell” shows in Edit.'}</span>
        </div>
        {!mine.length && <p className="muted mt-2">None yet.</p>}
        {mine.length > 0 && !shown.length && (
          <p className="muted mt-2" data-no-spell-found>
            No spell of the list fits the search and the filters.
          </p>
        )}
        {circles.map((circle) => (
          <div key={String(circle)} data-circle={circle ?? 'other'}>
            <div className="mt-4 mb-1 flex flex-wrap items-baseline gap-x-3">
              <strong className="display">{circleName(circle)}</strong>
              {circle === 0 && <span className="text-xs text-muted">always ready</span>}
            </div>
            <ul>
              {shown
                .filter((l) => l.other.info.circle === circle)
                .map((l) => (
                  <SpellRow
                    key={l.id}
                    row={l}
                    system={system}
                    canChange={canChange}
                    editing={editing}
                    sources={sources}
                    always={always(l)}
                    tick={() => tick(l)}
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
      </section>
      {panel}
    </div>
  );
}

type RowProps = {
  row: LinkRow;
  system: System;
  canChange: boolean;
  editing: boolean;
  sources: string[];
  /** A spell of a class that does not prepare: on today's list without a tick. */
  always: boolean;
  tick: () => void;
  change: (l: LinkRow, data: Partial<Record<keyof KnowsData, unknown>>) => void;
  onRemove: () => void;
};

function SpellRow({ row: l, system, canChange, editing, sources, always, tick, change, onRemove }: RowProps) {
  const bilingual = useBilingual();
  const data = knowsOf(l);
  const spell = l.other.spell;
  const known = data.known !== false;
  const cantrip = l.other.info.circle === 0;
  // Only the DM receives who can see the spell; one players cannot see is tinted, with its chip.
  const secret = l.other.seenBy ? entityMark(system, l.other.seenBy) : null;
  const editable = canChange && editing;
  const time = spell?.castingTime.length ? spell.castingTime.join(', ') : (l.other.info.action ?? '');
  return (
    <li
      className={`border-t border-line py-1.5 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`}
      data-link={l.other.name}
      data-spell-row={l.other.name}
      data-memorized={data.memorized ? 'yes' : 'no'}
      data-today={cantrip || always ? 'always' : data.memorized ? 'yes' : 'no'}
      data-known={known ? 'yes' : 'no'}
      data-source={data.source ?? ''}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="min-w-0 flex-[1_1_9.5rem]">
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
          {time && (
            <div className="text-xs text-muted" data-spell-details>
              {time}
            </div>
          )}
        </div>
        {data.source && (
          <span className="chip max-w-full !whitespace-normal" data-spell-source>
            {data.source}
          </span>
        )}
        {data.note && !editable && (
          <span className="min-w-0 flex-[2_1_10rem] text-xs whitespace-pre-line text-muted" data-note>
            {data.note}
          </span>
        )}
        {cantrip ? null : always ? (
          <span className="chip ml-auto" title="Its class does not prepare: the spell is on the Memorization page every day" data-always>
            every day
          </span>
        ) : (
          <label className="ml-auto flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 cursor-pointer accent-accent disabled:cursor-default"
              aria-label={`${l.other.name} on today’s list`}
              checked={data.memorized === true}
              disabled={!canChange}
              onChange={tick}
            />
            Today
          </label>
        )}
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

/** The parts of a logged change of a known spell's data, in words, for the History. Notes are worded with the items' (Inventory.tsx). */
export function knowsChangeParts(before: KnowsData, after: KnowsData): string[] {
  const parts: string[] = [];
  const text = (v: unknown) => (v === undefined || v === null || v === '' ? '(none)' : String(v));
  if ((before.known !== false) !== (after.known !== false)) parts.push(after.known === false ? 'not known' : 'known');
  if (!!before.memorized !== !!after.memorized) parts.push(after.memorized ? 'memorized' : 'not memorized');
  if ((before.source ?? '') !== (after.source ?? '')) parts.push(`source ${text(before.source)} → ${text(after.source)}`);
  // Cast and Regain (U12): which slots the spell fills.
  const slots = (d: KnowsData) => (d.cast ?? []).join(', ');
  if (slots(before) !== slots(after)) {
    const [was, now] = [before.cast ?? [], after.cast ?? []];
    if (now.length > was.length) parts.push(`cast with a slot of circle ${now.find((c, i) => [...was, 0][i] !== c) ?? now[now.length - 1]}`);
    else if (!now.length && was.length > 1) parts.push('left its slots');
    else parts.push(`left a slot of circle ${was.find((c, i) => [...now, 0][i] !== c) ?? was[was.length - 1]}`);
  }
  return parts;
}

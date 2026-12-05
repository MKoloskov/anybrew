import { useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { circleName, knowsOf, ordinal, slotPools, useKnownSpells, type LinkRow, type SlotPool } from '../spells';
import { trpc, type Entity, type System } from '../trpc';
import { hasField } from './SheetViews';
import { PanelLink, SidePanel } from './SidePanel';

// The Memorization page of a character (task U12, PLAN 15.4): the numbers of the day, the list
// "Memorized today" and the slots. Cast puts a spell into a free slot of its own circle or a
// higher one, and the slot shows its name; Regain frees one slot; "New day" frees them all and
// keeps the list; "Clear the list" unticks every spell. All of it works in Read mode, for the
// owner and the DM. Spell Stats and Spell Slots (the maximum per circle) are filled in under Edit.

type Node = { kind: string; id: string; children?: Node[] };

type Props<N extends Node> = {
  system: System;
  entity: Entity;
  editing: boolean;
  /** The groups of the page as the server sent them (Spell Stats, Spell Slots), and how the sheet draws one. */
  groups: N[];
  render: (node: N, depth: number) => React.ReactNode;
  /** The address of the Spells Known page of this character. */
  spellsHref?: string;
};

export function Memorization<N extends Node>({ system, entity: e, editing, groups, render, spellsHref }: Props<N>) {
  // Another player, to whom the DM opened a part of this page, sees those fields and nothing of the day.
  if (!e.canEdit) return <div data-memorization-page>{groups.map((g) => render(g, 0))}</div>;
  return (
    <div data-memorization-page>
      <Day system={system} entity={e} spellsHref={spellsHref} />
      {editing && groups.map((g) => render(g, 0))}
    </div>
  );
}

const times = (n: number) => (n === 0 ? 'Not cast' : n === 1 ? 'Cast once' : n === 2 ? 'Cast twice' : `Cast ${n} times`);
const signed = (n: unknown) => (typeof n === 'number' ? (n >= 0 ? `+${n}` : `${n}`) : '–');

function Day({ system, entity: e, spellsHref }: { system: System; entity: Entity; spellsHref?: string }) {
  const utils = trpc.useUtils();
  const bilingual = useBilingual();
  const { spells, loaded, limits, always, onList } = useKnownSpells(e);
  /** Why the last press did nothing, in the words of the server. */
  const [refused, setRefused] = useState<string | null>(null);
  const refresh = () => {
    void utils.entity.links.invalidate();
    void utils.entity.get.invalidate({ id: e.id });
    void utils.entity.history.invalidate({ id: e.id });
    void utils.spells.memorization.invalidate({ id: e.id });
  };
  const options = { onMutate: () => setRefused(null), onError: (err: { message: string }) => setRefused(err.message), onSettled: refresh };
  const cast = trpc.spells.cast.useMutation(options);
  const regain = trpc.spells.regain.useMutation(options);
  const newDay = trpc.spells.newDay.useMutation(options);
  const clear = trpc.spells.clearMemorized.useMutation(options);
  const busy = cast.isPending || regain.isPending || newDay.isPending || clear.isPending;

  const pools = slotPools(e);
  const today = spells.filter(onList);
  const cantrips = today.filter((l) => l.other.info.circle === 0);
  const list = today.filter((l) => l.other.info.circle !== 0);
  const ticks = spells.some((l) => knowsOf(l).memorized === true);

  // The numbers of the day. The server counts the ticks, and with them a spell the viewer may not see.
  const counting = limits.filter((l) => l.mode !== 'none');
  const ticked = counting.reduce((n, l) => n + l.count, 0);
  const total = counting.length > 0 && counting.every((l) => l.limit !== null) ? counting.reduce((n, l) => n + (l.limit ?? 0), 0) : null;
  const everyDay = list.filter(always).length;
  const slotsTotal = pools.reduce((n, p) => n + p.max, 0);
  const slotsUsed = pools.reduce((n, p) => n + p.max - p.free, 0);

  /** The spells that stand in the used slots of a circle, by name; never more than there are used slots. */
  const holders = (pool: SlotPool): LinkRow[] =>
    spells.flatMap((l) => (knowsOf(l).cast ?? []).filter((c) => c === pool.circle).map(() => l)).slice(0, pool.max - pool.free);

  return (
    <div data-memorization>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="display mr-auto text-xl">Memorization</h2>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !pools.length}
          onClick={() => confirm('Start a new day? Every spell slot is free again. Today’s list stays as it is.') && newDay.mutate({ id: e.id })}
        >
          New day
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy || !ticks}
          onClick={() => confirm('Clear the list? “Today” is unticked on every spell of this character.') && clear.mutate({ id: e.id })}
        >
          Clear the list
        </button>
      </div>
      <p className="muted mb-3">
        Today’s list of spells. Casting one puts it into a slot, so the slots show what was used on what. Everything here works without Edit. “New day” frees
        every slot and keeps the list.
      </p>
      {refused && (
        <p className="mb-3 text-sm font-medium text-red-700 dark:text-red-400" role="alert" data-day-refused>
          {refused}
        </p>
      )}

      <section aria-label="Numbers of the day" className="mb-3 grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
        <Tile label="On today’s list" id="today" value={ticked} of={total} note={everyDay ? `+ ${everyDay} every day` : undefined} />
        <Tile label="Slots used" id="slots" value={slotsUsed} of={slotsTotal} />
        {hasField(e, 'spell_attack') && <Tile label="Spell attack" id="spell_attack" value={signed(e.values.spell_attack)} />}
        {hasField(e, 'spell_dc') && <Tile label="Spell save DC" id="spell_dc" value={typeof e.values.spell_dc === 'number' ? e.values.spell_dc : '–'} />}
      </section>

      <section className="card mb-3 border-t-2 border-t-accent p-3 text-sm" data-memorized-today>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="display text-base">Memorized today</h3>
          <span className="muted">Choose the slot and press Cast. A spell may go into a slot of a higher circle.</span>
          {spellsHref && (
            <Link href={spellsHref} className="ml-auto py-1 text-accent underline" data-to-spells>
              Change the list in Spells Known →
            </Link>
          )}
        </div>
        {loaded && !list.length && (
          <p className="muted mt-2" data-empty-list>
            No spell is on today’s list. Tick “Today” on the Spells Known page.
          </p>
        )}
        <ul className="mt-2">
          {list.map((l) => (
            <CastRow key={l.id} row={l} system={system} pools={pools} busy={busy} onCast={(circle) => cast.mutate({ id: e.id, linkId: l.id, circle })} />
          ))}
        </ul>
        {cantrips.length > 0 && (
          <p className="muted mt-3" data-cantrips>
            Cantrips (
            {cantrips.map((l, i) => (
              <span key={l.id}>
                {i > 0 && ', '}
                <PanelLink id={l.other.id} href={`/s/${system.id}/spells/${l.other.id}`} className="text-accent underline">
                  {bilingual(l.other.name, l.other.nameRu)}
                </PanelLink>
              </span>
            ))}
            ) are always ready and use no slot.
          </p>
        )}
      </section>

      <section className="card mb-3 border-t-2 border-t-accent p-3 text-sm" data-slots>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="display text-base">Slots</h3>
          <span className="muted">Filled as spells are cast. Regain frees one slot, for example after Arcane Recovery.</span>
        </div>
        {!pools.length && (
          <p className="muted mt-2" data-no-slots>
            {hasField(e, 'slots_1')
              ? 'This character has no slots yet. Their number per circle is filled in under Edit, or by the class table.'
              : 'This character has no slots. The Spellcasting module adds them (Sheet settings, on Basic Info).'}
          </p>
        )}
        {pools.map((pool) => {
          const named = holders(pool);
          const used = pool.max - pool.free;
          const canChange = e.editableFields.includes(pool.fieldId);
          return (
            <div key={pool.circle} data-slot-circle={pool.circle} data-slots-free={pool.free} data-slots-max={pool.max}>
              <div className="mt-4 mb-1 flex flex-wrap items-baseline gap-x-3">
                <strong className="display">{circleName(pool.circle)}</strong>
                <span className="text-xs text-muted">
                  {pool.max} {pool.max === 1 ? 'slot' : 'slots'} · {pool.free} free
                </span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
                {Array.from({ length: used }, (_, i) => {
                  const l = named[i];
                  return (
                    <div key={`used-${i}`} className="card min-w-0 px-3 py-2" data-slot="used" data-slot-spell={l?.other.name ?? ''}>
                      <div className="text-xs text-muted">Used</div>
                      {l ? <strong className="[overflow-wrap:anywhere]">{bilingual(l.other.name, l.other.nameRu)}</strong> : <span className="text-muted">No spell named</span>}
                      <div>
                        <button
                          type="button"
                          className="btn mt-1.5"
                          aria-label={l ? `Regain the ${ordinal(pool.circle)}-circle slot of ${l.other.name}` : `Regain a ${ordinal(pool.circle)}-circle slot`}
                          disabled={busy || !canChange}
                          onClick={() => regain.mutate({ id: e.id, circle: pool.circle, linkId: l?.id })}
                        >
                          Regain
                        </button>
                      </div>
                    </div>
                  );
                })}
                {Array.from({ length: pool.free }, (_, i) => (
                  <div key={`free-${i}`} className="card min-w-0 border-dashed px-3 py-2" data-slot="free">
                    <div className="text-xs text-muted">Free</div>
                    <span className="text-muted">Not used yet</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </section>
      <SidePanel system={system} />
    </div>
  );
}

function Tile({ label, id, value, of, note }: { label: string; id: string; value: number | string; of?: number | null; note?: string }) {
  return (
    <div className="card min-w-0 px-3 py-2" data-tile={id} data-tile-value={value} data-tile-of={of ?? ''}>
      <div className="text-xs text-muted">{label}</div>
      <div className="text-2xl leading-tight font-bold tabular-nums">
        {value}
        {of !== null && of !== undefined && <span className="text-base font-normal text-muted"> of {of}</span>}
      </div>
      {note && <div className="text-xs text-muted">{note}</div>}
    </div>
  );
}

/** One spell of today's list: its circle, how often it was cast today, the slot to cast it into, and Cast. */
function CastRow({ row: l, system, pools, busy, onCast }: { row: LinkRow; system: System; pools: SlotPool[]; busy: boolean; onCast: (circle: number) => void }) {
  const bilingual = useBilingual();
  const own = l.other.info.circle;
  // Its own circle and higher.
  const fitting = pools.filter((p) => own === null || p.circle >= own);
  const [picked, setPicked] = useState<number | null>(null);
  // Until a slot is chosen by hand: the lowest circle that has a free slot.
  const chosen = fitting.find((p) => p.circle === picked) ?? fitting.find((p) => p.free > 0) ?? fitting[0];
  const count = (knowsOf(l).cast ?? []).length;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line py-1.5" data-cast-row={l.other.name} data-cast-count={count}>
      <span className="min-w-0 flex-[1_1_8.75rem]">
        <PanelLink id={l.other.id} href={`/s/${system.id}/spells/${l.other.id}`} className="text-accent underline [overflow-wrap:anywhere]">
          {bilingual(l.other.name, l.other.nameRu)}
        </PanelLink>
      </span>
      <span className="chip">{circleName(own)}</span>
      <span className="w-[5.75rem] flex-none text-xs text-muted" data-cast-times>
        {times(count)}
      </span>
      {fitting.length > 0 ? (
        <select
          className="input min-w-0 flex-[1_1_11rem]"
          aria-label={`Slot for ${l.other.name}`}
          value={chosen?.circle ?? ''}
          onChange={(ev) => setPicked(Number(ev.target.value))}
        >
          {fitting.map((p) => (
            <option key={p.circle} value={p.circle}>
              {ordinal(p.circle)}-circle slot · {p.free} free
            </option>
          ))}
        </select>
      ) : (
        <span className="min-w-0 flex-[1_1_11rem] text-xs text-muted" data-no-slot>
          No slot of its circle or higher
        </span>
      )}
      <button type="button" className="btn btn-primary" aria-label={`Cast ${l.other.name}`} disabled={busy || !chosen || chosen.free <= 0} onClick={() => chosen && onCast(chosen.circle)}>
        Cast
      </button>
    </li>
  );
}

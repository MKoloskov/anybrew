import { useState } from 'react';
import { Link } from 'wouter';
import { Label, useBilingual } from '../lang';
import { liveInterval } from '../live';
import { classLevels, gainedFrom, sessionName, unnamed, WORDS, type Entry } from '../progression-words';
import { shownOf } from '../shown-stat';
import { circleName, knowsOf, ordinal, slotPools, useKnownSpells, type SlotPool } from '../spells';
import { trpc, type Entity } from '../trpc';
import type { ClassPick } from './Classes';
import { AttackRows, CARD, Concentration, ConditionsInput, Heading, ROW, TAP, Ticks, Tile } from './Combat';
import { carried } from './InventoryColumns';
import { UsesCounter } from './LimitedUses';
import { hasField } from './SheetViews';

// The Home page of a character (task U6, PLAN.md 15.3), as the owner designed it: what is needed at
// the table, gathered from the other pages. Home stores nothing but the choice of the six "most used
// skills" (home.setSkills). Every counter here is the counter of its own page and works without
// Edit, for the owner and the DM: Damage and Heal, the spell slots, the hit dice, the limited uses,
// Inspiration, the rests and "New day", the conditions and the concentration.
//
// A stat that an active combat modifier changes is drawn as on Combat, in the colour `changed`.
// The page shows only what the server sent: a part whose fields this viewer did not receive is not drawn.

type Node = { kind: string; id: string; label: string; ru?: string; type?: string; max?: number; children?: Node[] };
type Pool = { cur: number; max: number };
type Table = { columns: string[]; rows: string[][] };
type Skill = { id: string; label: string; ru?: string };

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
const SKILL_TOTAL = /^skill_[a-z0-9_]+$/;
/** As many skills as Home shows (the server refuses more). */
const SKILLS_MAX = 6;

const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function fieldOf(e: Entity, id: string): Node | undefined {
  const walk = (nodes: Node[]): Node | undefined => {
    for (const n of nodes) {
      const hit = n.kind === 'field' ? (n.id === id ? n : undefined) : walk(n.children ?? []);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(e.schema.groups as Node[]);
}

/** The skills of the sheet as the viewer received them: the total of each, named by its line ("Arcana (INT)" → "Arcana"). */
function skillsOf(e: Entity): Skill[] {
  const out: Skill[] = [];
  const walk = (nodes: Node[], parent?: Node) => {
    for (const n of nodes) {
      if (n.kind !== 'field') walk(n.children ?? [], n);
      else if (n.type === 'computed' && SKILL_TOTAL.test(n.id)) out.push({ id: n.id, label: (parent?.label ?? n.label).replace(/\s*\([^)]*\)\s*$/, ''), ru: parent?.ru });
    }
  };
  walk(e.schema.groups as Node[]);
  return out;
}

const STATES = {
  light: { words: 'Not encumbered', className: 'text-muted' },
  encumbered: { words: 'Encumbered', className: 'text-amber-700 dark:text-amber-400' },
  heavy: { words: 'Heavily encumbered', className: 'text-orange-700 dark:text-orange-400' },
  over: { words: 'Over the most carried', className: 'text-red-600 dark:text-red-400' },
} as const;

/** A link to another page of the sheet, at the right end of a card's heading. */
function PageLink({ href, children }: { href?: string; children: React.ReactNode }) {
  if (!href) return null;
  return (
    <Link href={href} className="ml-auto py-2 text-sm text-accent underline" data-home-link>
      {children} →
    </Link>
  );
}

/** The squares of a pool: a filled one is still there. Drawn only: the buttons beside them do the work. */
function Pips({ left, max }: { left: number; max: number }) {
  if (max > 12) return null;
  return (
    <span aria-hidden className="flex flex-wrap gap-1">
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={`inline-block h-3.5 w-3.5 rounded-[2px] border border-accent ${i < left ? 'bg-accent' : ''}`} />
      ))}
    </span>
  );
}

type Props = {
  entity: Entity;
  onChanged: () => void;
  /** The address of another page of this sheet, or undefined when the viewer does not have that page. */
  pageHref: (page: string) => string | undefined;
};

/** The Home page in Read mode. */
export function HomePage({ entity: e, onChanged, pageHref }: Props) {
  const utils = trpc.useUtils();
  const bilingual = useBilingual();
  const v = e.values;
  const has = (id: string) => hasField(e, id);
  const can = (id: string) => e.editableFields.includes(id);

  /** Everything Home shows of this character is asked again after one of its buttons. */
  const refresh = () => {
    onChanged();
    void utils.entity.links.invalidate();
    void utils.spells.memorization.invalidate({ id: e.id });
  };
  /** Why the last press did nothing, in the words of the server. */
  const [refused, setRefused] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const options = { onMutate: () => setRefused(null), onError: (err: { message: string }) => setRefused(err.message), onSettled: refresh };
  const setField = trpc.entity.setField.useMutation(options);
  const [amount, setAmount] = useState('');
  const hpChange = trpc.combat.hp.useMutation({ ...options, onSuccess: () => setAmount('') });
  const regain = trpc.spells.regain.useMutation(options);
  const newDay = trpc.spells.newDay.useMutation({
    ...options,
    onSuccess: ({ refilled }) => setSaid(`New day: ${refilled === 0 ? 'every slot was free already' : `${refilled} ${refilled === 1 ? 'circle' : 'circles'} of slots refilled`}.`),
  });
  const rest = trpc.limitedUses.rest.useMutation({
    ...options,
    onSuccess: ({ reset }, { kind }) => setSaid(`${kind === 'short' ? 'Short' : 'Long'} rest: ${reset === 0 ? 'nothing to reset' : `${reset} ${reset === 1 ? 'counter' : 'counters'} reset`}.`),
  });
  const busy = setField.isPending || hpChange.isPending || regain.isPending || newDay.isPending || rest.isPending;
  const save = (fieldId: string, value: unknown) => setField.mutate({ id: e.id, fieldId, value });

  // ---- The line under the title ----
  const classInfo = trpc.entity.classInfo.useQuery({ id: e.id }, { enabled: has('classes') });
  const picks = Array.isArray(v.classes) ? (v.classes as ClassPick[]) : [];
  const classLine = picks
    .map((p) => {
      const c = classInfo.data?.find((x) => x.classId === p.classId);
      if (!c?.found) return null;
      return `${bilingual(c.name, c.nameRu)} ${p.level}${p.subclass ? ` (${p.subclass})` : ''}`;
    })
    .filter(Boolean)
    .join(' / ');
  const classText = classLine || textOf(v.class);
  const about = [textOf(v.race), textOf(v.faction)].filter(Boolean);
  const tags = listOf(v.tags);

  // ---- The tiles ----
  type TileSpec = { id: string; label: string; signed?: boolean; unit?: string };
  const before: (TileSpec | false)[] = [has('level') && { id: 'level', label: 'Level' }, has('ac') && { id: 'ac', label: 'Armor Class' }];
  const after: (TileSpec | false)[] = [
    has('initiative') && { id: 'initiative', label: 'Initiative', signed: true },
    has('prof_bonus') && { id: 'prof_bonus', label: 'Proficiency', signed: true },
    has('speed_walk') && { id: 'speed_walk', label: 'Speed', unit: 'ft' },
    has('passive_perception') && { id: 'passive_perception', label: 'Passive Perception' },
    // There for a character whose sheet holds the value (the Spellcasting module).
    has('spell_dc') && numberOf(v.spell_dc) !== null && { id: 'spell_dc', label: 'Spell save DC' },
  ];
  const tile = (t: TileSpec | false) => t && <Tile key={t.id} {...t} value={v[t.id]} shown={shownOf(e, t.id)} />;
  const hp = numberOf(v.hp);
  const hpMax = numberOf(v.hp_max);
  const hpTemp = numberOf(v.hp_temp) ?? 0;

  // ---- Saving throws and skills ----
  const saves = ABILITIES.filter((a) => has(`save_${a}`));
  const skills = skillsOf(e);
  const chosenIds = listOf(v.home_skills);
  const chosen = skills.filter((s) => chosenIds.includes(s.id));
  const proficient = (s: Skill) => v[`${s.id}_prof`] === true;
  // Until six are chosen for this character: the proficient skills first, then the highest totals.
  const suggested = [...skills]
    .sort((a, b) => Number(proficient(b)) - Number(proficient(a)) || (numberOf(v[b.id]) ?? -99) - (numberOf(v[a.id]) ?? -99))
    .slice(0, SKILLS_MAX)
    .map((s) => s.id);
  const stripe = chosen.length ? chosen : skills.filter((s) => suggested.includes(s.id));
  const canChoose = e.canEdit && has('home_skills');
  const [choosing, setChoosing] = useState(false);

  // ---- At hand ----
  const points = Number(amount);
  const amountOk = /^\d{1,4}$/.test(amount.trim()) && points >= 1;
  const hpButtons = can('hp') && can('hp_temp');
  const { spells, limits } = useKnownSpells(e);
  const pools = slotPools(e);
  const hitDice = v.hit_dice && typeof v.hit_dice === 'object' ? (v.hit_dice as Pool) : { cur: 0, max: 0 };
  const links = trpc.entity.links.useQuery({ id: e.id }, { refetchInterval: liveInterval });
  const counters = (links.data ?? []).filter((l) => l.direction === 'out' && l.uses);
  const inspirationMax = fieldOf(e, 'inspiration')?.max ?? 1;
  const hasAtHand = has('hp') || pools.length > 0 || has('hit_dice') || counters.length > 0 || has('inspiration');
  /** One slot of a circle is free again: one that holds no spell if there is such a slot, else the last spell cast into the circle. */
  const regainSlot = (pool: SlotPool) => {
    const holders = spells.flatMap((l) => (knowsOf(l).cast ?? []).filter((c) => c === pool.circle).map(() => l));
    const nameless = pool.max - pool.free - holders.length;
    regain.mutate({ id: e.id, circle: pool.circle, linkId: nameless > 0 ? undefined : holders.at(-1)?.id });
  };

  // ---- Today ----
  const counting = limits.filter((l) => l.mode !== 'none');
  const ticked = counting.reduce((n, l) => n + l.count, 0);
  const total = counting.length > 0 && counting.every((l) => l.limit !== null) ? counting.reduce((n, l) => n + (l.limit ?? 0), 0) : null;
  const casts = e.canEdit && (spells.length > 0 || pools.length > 0);
  const hasToday = casts || has('conditions') || has('concentration');

  // ---- Attacks, Carrying, Latest progression ----
  const attacks = v.attacks && typeof v.attacks === 'object' ? (v.attacks as Table) : null;
  const inventoryHref = pageHref('inventory');
  const items = (links.data ?? []).filter((l) => l.direction === 'out' && l.kind === 'owns' && l.other.typeKey === 'item');
  const weight = carried(items);
  const limit = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);
  const medium = limit(v.enc_medium);
  const heavy = limit(v.enc_heavy);
  const most = limit(v.enc_max);
  const load = medium === null ? null : most !== null && weight.total > most ? 'over' : heavy !== null && weight.total > heavy ? 'heavy' : weight.total > medium ? 'encumbered' : 'light';
  const money = numberOf(v.money);
  const hasCarrying = (!!inventoryHref && links.isSuccess) || has('money');
  const progressionHref = pageHref('progression');
  const progression = trpc.progression.list.useQuery({ id: e.id }, { enabled: !!progressionHref, refetchInterval: liveInterval, retry: false });

  return (
    <div className="mb-3 flex flex-col gap-4" data-home>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 className="display text-[22px]">Home</h2>
        {(classText || has('classes')) && <span data-home-class>{classText || <span className="muted">No class chosen yet</span>}</span>}
        {about.length > 0 && <span data-home-about>{about.join(' · ')}</span>}
        {tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
            {tags.map((t) => (
              <li key={t} className="rounded-[3px] border border-line bg-surface px-2 py-0.5 text-[13px] text-muted" data-home-tag={t}>
                {t}
              </li>
            ))}
          </ul>
        )}
      </div>

      {refused && (
        <p className="text-sm font-medium text-red-700 dark:text-red-400" role="alert" data-home-refused>
          Not saved: {refused}
        </p>
      )}

      <section aria-label="Main numbers" className="grid grid-cols-[repeat(auto-fit,minmax(128px,1fr))] gap-2">
        {before.map(tile)}
        {has('hp') && (
          <div className="min-w-0 rounded-[4px] border border-line bg-surface px-3 py-2.5" data-tile="hp" data-value={hp ?? ''}>
            <div className="text-[13px] text-muted">Hit Points</div>
            <div className="text-[26px] leading-tight font-bold tabular-nums" data-tile-value>
              {hp ?? '–'} <span className="text-base font-normal text-muted">/ {hpMax ?? '–'}</span>
            </div>
            {hpTemp > 0 && <div className="text-[13px] text-muted">+{hpTemp} temporary</div>}
          </div>
        )}
        {after.map(tile)}
      </section>

      {saves.length > 0 && (
        <section className={CARD} data-home-card="saves">
          <Heading note="Shown from Stats (● = proficient)">Saving throws</Heading>
          <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(84px,1fr))] gap-2">
            {saves.map((a) => (
              <Tile
                key={a}
                id={`save_${a}`}
                center
                signed
                label={
                  <>
                    {a.toUpperCase()}
                    {v[`save_${a}_prof`] === true && <span title="Proficient"> ●</span>}
                  </>
                }
                value={v[`save_${a}`]}
                shown={shownOf(e, `save_${a}`)}
              />
            ))}
          </div>
        </section>
      )}

      {skills.length > 0 && (
        <section className={CARD} data-home-card="skills" data-skills-chosen={chosen.length}>
          <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="display text-lg">Most used skills</h3>
            <span className="text-xs text-muted">
              {chosen.length ? 'Chosen for this character; values shown from Skills (● = proficient)' : 'None chosen yet, so the proficient and the highest are shown (● = proficient)'}
            </span>
            {canChoose && !choosing && (
              <button type="button" className={`${TAP} ml-auto`} onClick={() => setChoosing(true)}>
                Choose skills…
              </button>
            )}
          </div>
          {choosing ? (
            <SkillChooser
              entityId={e.id}
              skills={skills}
              start={(chosen.length ? chosen : stripe).map((s) => s.id)}
              proficient={proficient}
              onDone={(changed) => {
                setChoosing(false);
                if (changed) onChanged();
              }}
            />
          ) : (
            <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-2">
              {stripe.map((s) => (
                <Tile
                  key={s.id}
                  id={s.id}
                  center
                  signed
                  label={
                    <>
                      <Label text={s.label} ru={s.ru} />
                      {proficient(s) && <span title="Proficient"> ●</span>}
                    </>
                  }
                  value={v[s.id]}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-4">
        {hasAtHand && (
          <section className={CARD} data-home-card="at-hand">
            <Heading note="Counters that work without Edit">At hand</Heading>
            <div>
              {has('hp') && (
                <div className={ROW} data-hp-current={hp ?? ''} data-hp-temp={hpTemp}>
                  <span className="flex-[1_1_110px]">
                    Hit Points{' '}
                    <strong className="tabular-nums">
                      {hp ?? '–'} / {hpMax ?? '–'}
                    </strong>{' '}
                    {has('hp_temp') && <span className="text-[13px] text-muted">temp {hpTemp}</span>}
                  </span>
                  {hpButtons && (
                    <span className="flex flex-wrap items-center gap-2">
                      <input className="input min-h-11 w-20" aria-label="Amount" inputMode="numeric" placeholder="Amount" value={amount} onChange={(ev) => setAmount(ev.target.value)} />
                      {(['damage', 'heal'] as const).map((action) => (
                        <button
                          key={action}
                          type="button"
                          className={TAP}
                          data-hp-action={action}
                          aria-label={action === 'damage' ? 'Take damage' : 'Heal'}
                          disabled={!amountOk || busy}
                          onClick={() => hpChange.mutate({ id: e.id, action, amount: points })}
                        >
                          {action === 'damage' ? '− Damage' : '+ Heal'}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              )}
              {pools.map((pool) => (
                <div key={pool.circle} className={ROW} data-home-slots={pool.circle} data-slots-free={pool.free} data-slots-max={pool.max}>
                  <span className="flex-[1_1_110px]">{circleName(pool.circle)}</span>
                  <Pips left={pool.free} max={pool.max} />
                  <span className="text-[13px] text-muted tabular-nums">
                    {pool.free} of {pool.max} left
                  </span>
                  {can(pool.fieldId) && (
                    <span className="flex gap-2">
                      <button
                        type="button"
                        className={TAP}
                        aria-label={`Use a ${ordinal(pool.circle)}-circle slot`}
                        disabled={pool.free < 1 || busy}
                        onClick={() => save(pool.fieldId, { cur: pool.free - 1, max: pool.max })}
                      >
                        Use
                      </button>
                      <button type="button" className={TAP} aria-label={`Regain a ${ordinal(pool.circle)}-circle slot`} disabled={pool.free >= pool.max || busy} onClick={() => regainSlot(pool)}>
                        Regain
                      </button>
                    </span>
                  )}
                </div>
              ))}
              {has('hit_dice') && (
                <div className={ROW} data-hit-dice={hitDice.cur}>
                  <span className="flex-[1_1_110px]">Hit dice{textOf(v.hit_dice_kind) ? ` (${textOf(v.hit_dice_kind)})` : ''}</span>
                  <span className="text-[13px] text-muted tabular-nums">
                    {hitDice.cur} of {hitDice.max} left
                  </span>
                  {can('hit_dice') && (
                    <button type="button" className={TAP} aria-label="Spend a hit die" disabled={hitDice.cur < 1 || busy} onClick={() => save('hit_dice', { cur: hitDice.cur - 1, max: hitDice.max })}>
                      Spend
                    </button>
                  )}
                </div>
              )}
              {counters.map((l) => (
                <div key={l.id} className={ROW} data-home-uses={l.other.name}>
                  <span className="flex-[1_1_110px]">{bilingual(l.other.name, l.other.nameRu)}</span>
                  <UsesCounter linkId={l.id} name={l.other.name} counter={l.uses!} canUse={e.canEdit} onChanged={refresh} />
                  <span className="text-[13px] text-muted">{l.uses!.recharge === 'short' ? 'short rest' : l.uses!.recharge === 'long' ? 'long rest' : 'reset by hand'}</span>
                </div>
              ))}
              {has('inspiration') && (
                <div className={ROW} data-home-inspiration={numberOf(v.inspiration) ?? 0}>
                  <span className="flex-[1_1_110px]">Inspiration</span>
                  <Ticks label="Inspiration" ticked={numberOf(v.inspiration) ?? 0} max={inspirationMax} disabled={!can('inspiration') || busy} onChange={(n) => save('inspiration', n || null)} />
                </div>
              )}
            </div>
            {e.canEdit && (counters.length > 0 || pools.length > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-2" data-home-rests>
                {counters.length > 0 && (
                  <>
                    <button type="button" className={TAP} disabled={busy} onClick={() => rest.mutate({ id: e.id, kind: 'short' })}>
                      Short rest
                    </button>
                    <button type="button" className={TAP} disabled={busy} onClick={() => rest.mutate({ id: e.id, kind: 'long' })}>
                      Long rest
                    </button>
                  </>
                )}
                {pools.length > 0 && (
                  <button
                    type="button"
                    className={TAP}
                    disabled={busy}
                    onClick={() => confirm('Start a new day? Every spell slot is free again. Today’s list stays as it is.') && newDay.mutate({ id: e.id })}
                  >
                    New day
                  </button>
                )}
                {said && (
                  <span className="text-xs text-muted" data-home-said>
                    {said}
                  </span>
                )}
              </div>
            )}
            {e.canEdit && counters.length > 0 && (
              <p className="mt-2 text-xs text-muted">A rest resets the ability counters only. Hit points and hit dice are changed here or on Combat; “New day” frees the spell slots.</p>
            )}
          </section>
        )}

        <div className="flex min-w-0 flex-col gap-4">
          {hasToday && (
            <section className={CARD} data-home-card="today">
              <Heading>Today</Heading>
              <div>
                {casts && (
                  <div className={ROW} data-home-memorized={ticked} data-home-memorized-of={total ?? ''}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Memorized</span>
                    <span className="tabular-nums">
                      {ticked}
                      {total !== null && ` of ${total}`}
                    </span>
                    <PageLink href={pageHref('memorization')}>Memorization</PageLink>
                  </div>
                )}
                {has('conditions') && (
                  <div className={ROW}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Conditions</span>
                    <ConditionsInput entity={e} systemId={e.systemId} onChanged={onChanged} />
                  </div>
                )}
                {has('concentration') && (
                  <div className={ROW}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Concentration</span>
                    <Concentration value={textOf(v.concentration)} disabled={!can('concentration')} onSave={(text) => save('concentration', text || null)} />
                  </div>
                )}
              </div>
            </section>
          )}

          {has('attacks') && (
            <section className={CARD} data-home-card="attacks">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h3 className="display text-lg">Attacks</h3>
                <PageLink href={pageHref('combat')}>Combat</PageLink>
              </div>
              {attacks?.rows.length ? <AttackRows table={attacks} shown={e.combat?.attacks ?? []} /> : <p className="muted py-1 italic">No attacks yet. They are added on Combat, in Edit.</p>}
            </section>
          )}

          {hasCarrying && (
            <section className={CARD} data-home-card="carrying">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <h3 className="display text-lg">Carrying</h3>
                <PageLink href={inventoryHref}>Inventory</PageLink>
              </div>
              <div>
                {inventoryHref && links.isSuccess && (
                  <div className={ROW} data-home-carried={weight.total} data-encumbrance={load ?? 'none'}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Weight</span>
                    <span>
                      <span className="tabular-nums">{weight.total} lb</span>
                      {load && <span className={`font-semibold ${STATES[load].className}`}> · {STATES[load].words}</span>}
                    </span>
                    {weight.missing > 0 && (
                      <span className="text-xs text-muted">
                        {weight.missing} {weight.missing === 1 ? 'item has' : 'items have'} no weight
                      </span>
                    )}
                  </div>
                )}
                {has('money') && (
                  <div className={ROW} data-home-money={money ?? ''}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Money</span>
                    <span className="tabular-nums">{money === null ? '–' : `$${money.toLocaleString('en-US')}`}</span>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      {progressionHref && progression.data && (
        <section className={CARD} data-home-card="progression">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h3 className="display text-lg">Latest progression</h3>
            <PageLink href={progressionHref}>Progression History</PageLink>
          </div>
          <LatestProgression entries={progression.data.entries} />
        </section>
      )}
    </div>
  );
}

/** What one entry says, in one line: "Level up in Wizard (level 6 → 7)". */
function entryText(e: Entry): string {
  const words = WORDS[e.kind];
  const levels = words.thing === 'a class' ? classLevels(e) : words.thing === 'a feature' || words.thing === 'a spell' ? gainedFrom(e) : '';
  return `${e.name === null ? unnamed(e.kind) : `${words.verb} ${e.name}`}${levels ? ` (${levels})` : ''}`;
}

/** The newest thing that happened to the character: the entries written by its latest change, in one line. */
function LatestProgression({ entries }: { entries: Entry[] }) {
  const live = entries.filter((e) => !e.hidden && !e.undone);
  const newest = live[0];
  if (!newest) return <p className="muted py-1 italic">Nothing recorded yet.</p>;
  // Entries written by one change belong together: a level-up with the feature and the spell it brought.
  const together = newest.group === null ? [newest] : live.filter((e) => e.group === newest.group);
  return (
    <div className={ROW} data-home-latest={together.length}>
      <span className="chip">{newest.level > 0 ? `Level ${newest.level}` : 'No level'}</span>
      <span className="chip">{newest.session ? sessionName(newest.session) : 'No session'}</span>
      <span className="min-w-0 flex-[1_1_16rem]" data-home-latest-text>
        {together.map(entryText).join(' · ')}
      </span>
    </div>
  );
}

type ChooserProps = {
  entityId: string;
  skills: Skill[];
  /** The skills ticked when the choice opens. */
  start: string[];
  proficient: (s: Skill) => boolean;
  onDone: (changed: boolean) => void;
};

/** "Choose skills…": up to six skills of the sheet, for the owner and the DM. The choice is the only thing Home stores. */
function SkillChooser({ entityId, skills, start, proficient, onDone }: ChooserProps) {
  const [picked, setPicked] = useState(start);
  const setSkills = trpc.home.setSkills.useMutation({ onSuccess: () => onDone(true) });
  const full = picked.length >= SKILLS_MAX;
  return (
    <div data-skill-chooser data-picked={picked.length}>
      <p className="mb-2 text-sm text-muted">
        Tick up to {SKILLS_MAX} skills for this character: {picked.length} of {SKILLS_MAX} chosen.
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4">
        {skills.map((s) => {
          const on = picked.includes(s.id);
          return (
            <label key={s.id} className={`flex min-h-11 items-center gap-2.5 ${!on && full ? 'text-muted' : 'cursor-pointer'}`}>
              <input
                type="checkbox"
                className="h-5 w-5 accent-accent"
                data-skill={s.id}
                checked={on}
                disabled={(!on && full) || setSkills.isPending}
                onChange={(ev) => setPicked(ev.target.checked ? [...picked, s.id] : picked.filter((id) => id !== s.id))}
              />
              <span>
                <Label text={s.label} ru={s.ru} />
                {proficient(s) && <span title="Proficient"> ●</span>}
              </span>
            </label>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className={`${TAP} btn-primary`} disabled={setSkills.isPending} onClick={() => setSkills.mutate({ id: entityId, skills: picked })}>
          Save the choice
        </button>
        <button type="button" className={TAP} disabled={setSkills.isPending} onClick={() => onDone(false)}>
          Cancel
        </button>
        {setSkills.error && <span className="text-sm text-red-600 dark:text-red-400">Not saved: {setSkills.error.message}</span>}
      </div>
    </div>
  );
}

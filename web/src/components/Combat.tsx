import { useEffect, useRef, useState } from 'react';
import { liveInterval } from '../live';
import { trpc, type Entity } from '../trpc';
import { hasField } from './SheetViews';
import { shownHint, shownNumber, shownOf, type Shown } from '../shown-stat';
import { ShownDice, ShownMods } from './ShownStat';

// The Combat page of a character (task U9, PLAN.md 15.6), as the owner designed it. In Read mode the
// page is drawn here, with the buttons that are used at the table: Damage, Heal and Temp, "Spend" on
// the hit dice, the Active tick of a modifier, conditions, exhaustion, concentration, inspiration
// and death saves. Each press is a logged change of the character's own fields. In Edit the page is
// the usual list of fields; the two inputs it needs (modifiers and conditions) are here as well.
//
// A stat that an active modifier changes is worked out by the server (entity.combat) and drawn in
// the colour `changed`. A page shows only what the server sent: a part whose fields this viewer did
// not receive is not drawn.

type Field = { kind: 'field'; id: string; label: string; type: string; options?: { value: string; label: string }[]; max?: number };
type Modifier = { id: string; name: string; target: string | null; kind: 'add' | 'set'; value: string; active: boolean };
type Table = { columns: string[]; rows: string[][] };
type Pool = { cur: number; max: number };

const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const numberOf = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const modifiersOf = (v: unknown): Modifier[] => (Array.isArray(v) ? (v as Modifier[]).filter((m) => m && typeof m === 'object' && typeof m.id === 'string') : []);

function fieldOf(e: Entity, id: string): Field | undefined {
  type N = { kind: string; id: string; children?: N[] };
  const walk = (nodes: N[]): N | undefined => {
    for (const n of nodes) {
      const hit = n.kind === 'field' ? (n.id === id ? n : undefined) : walk(n.children ?? []);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(e.schema.groups as N[]) as Field | undefined;
}

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

export const CARD = 'card border-t-2 border-t-accent p-4';
/** A line of a card. The first line of a block of lines has no rule above it. */
export const ROW = 'flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line py-2.5 first:border-t-0';
const Rows = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
/** Buttons of the page are large enough for a finger. */
export const TAP = 'btn min-h-11 px-3.5';

export function Heading({ children, note }: { children: React.ReactNode; note?: string }) {
  return (
    <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h3 className="display text-lg">{children}</h3>
      {note && <span className="text-xs text-muted">{note}</span>}
    </div>
  );
}

/** A row of tick boxes that counts: ticking box N ticks N boxes, and the last ticked box unticks itself. */
export function Ticks({ label, ticked, max, disabled, onChange }: { label: string; ticked: number; max: number; disabled: boolean; onChange: (ticked: number) => void }) {
  return (
    <span className="flex flex-wrap gap-x-1">
      {Array.from({ length: max }, (_, i) => (
        <label key={i} className="flex min-h-11 min-w-9 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            className="h-5 w-5 accent-accent"
            aria-label={`${label} ${i + 1}`}
            checked={i < ticked}
            disabled={disabled}
            onChange={() => onChange(i + 1 === ticked ? i : i + 1)}
          />
        </label>
      ))}
    </span>
  );
}

/** One of the large number tiles. A changed stat is drawn in the colour `changed`, with its base and the modifiers under it. */
export function Tile({ id, label, value, signed, unit, shown, center }: { id: string; label: React.ReactNode; value: unknown; signed?: boolean; unit?: string; shown?: Shown; center?: boolean }) {
  const base = numberOf(value);
  const text = shown ? shownNumber(shown, signed) : base === null ? '–' : signed ? sign(base) : String(base);
  return (
    <div
      className={`min-w-0 rounded-[4px] border px-3 py-2.5 ${center ? 'text-center' : ''} ${shown ? 'border-changed bg-changed/10' : 'border-line bg-surface'}`}
      data-tile={id}
      data-changed={shown ? '' : undefined}
      data-value={shown ? (shown.value ?? '') : (base ?? '')}
      title={shown ? `Changed by active combat modifiers: ${shownHint(shown, signed)}` : undefined}
    >
      <div className={center ? 'display text-[15px]' : 'text-[13px] text-muted'}>{label}</div>
      <div className={`text-[26px] leading-tight font-bold tabular-nums ${shown ? 'text-changed' : ''}`} data-tile-value>
        {text}
        {unit && <span className="text-base font-normal text-muted"> {unit}</span>}
      </div>
      {shown &&
        (center ? (
          // A narrow tile (a saving throw): the dice and the names under the number.
          <div className="text-[13px] font-semibold text-changed" data-shown-mods>
            {shown.mods.map((m) => `${m.text} ${m.name}`).join(' · ')}
          </div>
        ) : (
          <ShownMods shown={shown} signed={signed} className="block text-[13px]" />
        ))}
    </div>
  );
}

type PageProps = { entity: Entity; systemId: string; onChanged: () => void };

/** The Combat page in Read mode. */
export function CombatPage({ entity: e, systemId, onChanged }: PageProps) {
  const setField = trpc.entity.setField.useMutation({ onSuccess: onChanged });
  const hpChange = trpc.combat.hp.useMutation({
    onSuccess: () => {
      setAmount('');
      onChanged();
    },
  });
  const setActive = trpc.combat.setActive.useMutation({ onSuccess: onChanged });
  const [amount, setAmount] = useState('');

  const v = e.values;
  const has = (id: string) => hasField(e, id);
  const can = (id: string) => e.editableFields.includes(id);
  const save = (fieldId: string, value: unknown) => setField.mutate({ id: e.id, fieldId, value });
  const error = setField.error ?? hpChange.error ?? setActive.error;

  type TileSpec = { id: string; label: string; signed?: boolean; unit?: string };
  const allTiles: (TileSpec | false)[] = [
    has('ac') && { id: 'ac', label: 'Armor Class' },
    has('initiative') && { id: 'initiative', label: 'Initiative', signed: true },
    has('prof_bonus') && { id: 'prof_bonus', label: 'Proficiency', signed: true },
    has('speed_walk') && { id: 'speed_walk', label: 'Speed', unit: 'ft' },
    has('passive_perception') && { id: 'passive_perception', label: 'Passive Perception' },
    // The spell tiles are there for a character whose sheet holds the values (the Spellcasting module).
    has('spell_attack') && numberOf(v.spell_attack) !== null && { id: 'spell_attack', label: 'Spell attack', signed: true },
    has('spell_dc') && numberOf(v.spell_dc) !== null && { id: 'spell_dc', label: 'Spell save DC' },
  ];
  const tiles = allTiles.filter((t): t is TileSpec => !!t);

  const points = Number(amount);
  const amountOk = /^\d{1,4}$/.test(amount.trim()) && points >= 1;
  const hpButtons = can('hp') && can('hp_temp');
  const hitDice = v.hit_dice && typeof v.hit_dice === 'object' ? (v.hit_dice as Pool) : { cur: 0, max: 0 };
  const exhaustion = numberOf(v.exhaustion) ?? 0;
  const exhaustionMax = fieldOf(e, 'exhaustion')?.max ?? 6;
  const inspirationMax = fieldOf(e, 'inspiration')?.max ?? 1;
  const hasState = ['conditions', 'exhaustion', 'concentration', 'inspiration'].some(has);
  const defences = ['resistances', 'immunities', 'vulnerabilities', 'condition_immunities'].filter(has);
  const saves = ABILITIES.filter((a) => has(`save_${a}`));
  const attacks = v.attacks && typeof v.attacks === 'object' ? (v.attacks as Table) : null;
  const modifierField = fieldOf(e, 'combat_modifiers');

  return (
    <div className="mb-3 flex flex-col gap-4" data-combat>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="display text-[22px]">Combat</h2>
        {has('combat_modifiers') && (
          <span className="text-[13px] text-muted" data-combat-legend>
            <span className="font-bold text-changed">Teal</span> = changed by an active modifier; the base value stands beside it
          </span>
        )}
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">Not saved: {error.message}</p>}

      {tiles.length > 0 && (
        <section aria-label="Main combat numbers" className="grid grid-cols-[repeat(auto-fit,minmax(128px,1fr))] gap-2">
          {tiles.map((t) => (
            <Tile key={t.id} {...t} value={v[t.id]} shown={shownOf(e, t.id)} />
          ))}
        </section>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-4">
        {(has('hp') || has('hit_dice')) && (
          <section className={CARD} data-combat-card="hp">
            {has('hp') && (
              <>
                <Heading>Hit Points</Heading>
                <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2" data-hp-current={numberOf(v.hp) ?? ''} data-hp-temp={numberOf(v.hp_temp) ?? 0}>
                  <div className="text-4xl leading-tight font-bold tabular-nums">
                    {numberOf(v.hp) ?? '–'} <span className="text-lg font-normal text-muted">/ {numberOf(v.hp_max) ?? '–'}</span>
                  </div>
                  {has('hp_temp') && (
                    <div>
                      <span className="text-[13px] text-muted">Temporary</span> <strong className="tabular-nums">{numberOf(v.hp_temp) ?? 0}</strong>
                    </div>
                  )}
                </div>
                {hpButtons && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <input
                      className="input min-h-11 min-w-0 flex-[1_1_90px]"
                      aria-label="Amount"
                      inputMode="numeric"
                      placeholder="Amount"
                      value={amount}
                      onChange={(ev) => setAmount(ev.target.value)}
                    />
                    {(['damage', 'heal', 'temp'] as const).map((action) => (
                      <button
                        key={action}
                        type="button"
                        className={TAP}
                        data-hp-action={action}
                        disabled={!amountOk || hpChange.isPending}
                        onClick={() => hpChange.mutate({ id: e.id, action, amount: points })}
                      >
                        {action === 'damage' ? 'Damage' : action === 'heal' ? 'Heal' : 'Temp'}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            {has('hit_dice') && (
              <div className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2.5 ${has('hp') ? 'mt-2.5 border-t border-line' : ''}`} data-hit-dice={hitDice.cur}>
                <span className="flex-[1_1_120px]">Hit dice{typeof v.hit_dice_kind === 'string' && v.hit_dice_kind ? ` (${v.hit_dice_kind})` : ''}</span>
                <span className="tabular-nums">
                  {hitDice.cur} of {hitDice.max} left
                </span>
                {can('hit_dice') && (
                  <button
                    type="button"
                    className={TAP}
                    aria-label="Spend a hit die"
                    disabled={hitDice.cur < 1 || setField.isPending}
                    onClick={() => save('hit_dice', { cur: hitDice.cur - 1, max: hitDice.max })}
                  >
                    Spend
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {(has('death_success') || hasState) && (
          <section className={CARD} data-combat-card="state">
            {has('death_success') && (
              <>
                <Heading>Death saves</Heading>
                <Rows>
                <div className={ROW}>
                  <span className="flex-[0_0_90px]">Successes</span>
                  <Ticks label="Success" ticked={numberOf(v.death_success) ?? 0} max={3} disabled={!can('death_success')} onChange={(n) => save('death_success', n || null)} />
                </div>
                {has('death_fail') && (
                  <div className={ROW}>
                    <span className="flex-[0_0_90px]">Failures</span>
                    <Ticks label="Failure" ticked={numberOf(v.death_fail) ?? 0} max={3} disabled={!can('death_fail')} onChange={(n) => save('death_fail', n || null)} />
                  </div>
                )}
                </Rows>
              </>
            )}
            {hasState && (
              <>
                <div className={has('death_success') ? 'mt-3' : ''}>
                  <Heading>State</Heading>
                </div>
                <Rows>
                {has('conditions') && (
                  <div className={ROW}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Conditions</span>
                    <ConditionsInput entity={e} systemId={systemId} onChanged={onChanged} />
                  </div>
                )}
                {has('exhaustion') && (
                  <div className={ROW}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Exhaustion</span>
                    <span className="tabular-nums" data-exhaustion={exhaustion}>
                      {exhaustion} of {exhaustionMax}
                    </span>
                    {can('exhaustion') && (
                      <>
                        <button type="button" className={TAP} aria-label="Less exhaustion" disabled={exhaustion < 1 || setField.isPending} onClick={() => save('exhaustion', exhaustion - 1 || null)}>
                          −
                        </button>
                        <button type="button" className={TAP} aria-label="More exhaustion" disabled={exhaustion >= exhaustionMax || setField.isPending} onClick={() => save('exhaustion', exhaustion + 1)}>
                          +
                        </button>
                      </>
                    )}
                  </div>
                )}
                {has('concentration') && (
                  <div className={ROW}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Concentration</span>
                    <Concentration value={typeof v.concentration === 'string' ? v.concentration : ''} disabled={!can('concentration')} onSave={(text) => save('concentration', text || null)} />
                  </div>
                )}
                {has('inspiration') && (
                  <div className={ROW}>
                    <span className="flex-[0_0_110px] text-[13px] text-muted">Inspiration</span>
                    <Ticks label="Inspiration" ticked={numberOf(v.inspiration) ?? 0} max={inspirationMax} disabled={!can('inspiration')} onChange={(n) => save('inspiration', n || null)} />
                  </div>
                )}
                </Rows>
              </>
            )}
          </section>
        )}
      </div>

      {saves.length > 0 && (
        <section className={CARD} data-combat-card="saves">
          <Heading note="Shown from Stats (● = proficient). A die cannot be added into a number, so it stands under it.">Saving throws</Heading>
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

      {has('attacks') && (
        <section className={CARD} data-combat-card="attacks">
          <Heading note={attacks?.columns.join(' · ')}>Attacks</Heading>
          {attacks?.rows.length ? <AttackRows table={attacks} shown={e.combat?.attacks ?? []} /> : <p className="muted py-1 italic">No attacks yet. They are added in Edit.</p>}
        </section>
      )}

      {has('combat_modifiers') && modifierField && (
        <section className={CARD} data-combat-card="modifiers">
          <Heading note="Each has a target and a value. While Active is ticked it is part of its target, and the target turns teal. Ticking works without Edit.">Combat modifiers</Heading>
          <ModifierList
            modifiers={modifiersOf(v.combat_modifiers)}
            targets={modifierField.options ?? []}
            broken={e.combat?.broken ?? []}
            canTick={can('combat_modifiers')}
            busy={setActive.isPending}
            onTick={(modifierId, active) => setActive.mutate({ id: e.id, modifierId, active })}
          />
        </section>
      )}

      {defences.length > 0 && (
        <section className={CARD} data-combat-card="defences">
          <Heading>Defences</Heading>
          <Rows>
          {defences.map((id) => {
            const lines = listOf(v[id]);
            return (
              <div key={id} className={ROW} data-defence={id}>
                <span className="flex-[0_0_160px] text-[13px] text-muted">{fieldOf(e, id)?.label}</span>
                {lines.length ? <span>{lines.join(', ')}</span> : <span className="text-muted">None</span>}
              </div>
            );
          })}
          </Rows>
        </section>
      )}
    </div>
  );
}

/** The spell being held: typed in, saved when the field is left; "Drop" ends it. */
export function Concentration({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (text: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  if (disabled) return <span data-concentration={value}>{value || 'Not concentrating'}</span>;
  return (
    <span className="flex min-w-0 flex-[1_1_160px] flex-wrap items-center gap-2" data-concentration={value}>
      <input
        className="input min-h-11 min-w-0 flex-[1_1_120px]"
        aria-label="Concentrating on"
        placeholder="Not concentrating"
        maxLength={500}
        value={draft}
        onChange={(ev) => setDraft(ev.target.value)}
        onBlur={() => draft.trim() !== value && onSave(draft.trim())}
        onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
      />
      {value && (
        <button type="button" className={TAP} onClick={() => onSave('')}>
          Drop
        </button>
      )}
    </span>
  );
}

/** The rows of the Attacks table. The bonus of a row carries the active attack-roll modifiers. */
export function AttackRows({ table, shown }: { table: Table; shown: (Shown | null)[] }) {
  const named = table.columns.findIndex((c) => c.trim().toLowerCase() === 'bonus');
  const bonus = named >= 0 ? named : 1;
  return (
    <div>
      {table.rows.map((row, r) => {
        const s = shown[r] ?? null;
        return (
          <div key={r} className={ROW} data-attack-row={r}>
            {row.map((cell, c) =>
              c === 0 ? (
                <strong key={c} className="flex-[1_1_130px]">
                  {cell}
                </strong>
              ) : c === bonus ? (
                <span key={c} className="flex-[0_0_96px] tabular-nums" data-attack-bonus data-changed={s ? '' : undefined} title={s ? `Changed by active combat modifiers: ${shownHint(s, true)}` : undefined}>
                  {s && s.value !== null ? <span className="font-semibold text-changed">{sign(s.value)}</span> : cell}
                  {s && s.value === null && s.add !== 0 && <span className="font-semibold text-changed"> {sign(s.add)}</span>}
                  {s && <ShownDice shown={s} className="ml-1" />}
                </span>
              ) : (
                <span key={c} className={`flex-[1_1_110px] ${c > 2 ? 'text-[13px] text-muted' : ''}`}>
                  {cell}
                </span>
              ),
            )}
          </div>
        );
      })}
    </div>
  );
}

type ListProps = {
  modifiers: Modifier[];
  targets: { value: string; label: string }[];
  broken: string[];
  canTick: boolean;
  busy?: boolean;
  onTick: (modifierId: string, active: boolean) => void;
};

/** The combat modifiers as they are read: name, target, value and the Active tick, which works without Edit. */
function ModifierList({ modifiers, targets, broken, canTick, busy, onTick }: ListProps) {
  if (!modifiers.length) return <p className="muted py-1 italic">No modifiers yet. They are added in Edit.</p>;
  return (
    <div>
      {modifiers.map((m) => {
        const target = targets.find((t) => t.value === m.target)?.label;
        const wrong = broken.includes(m.id);
        return (
          <div key={m.id} className={ROW} data-modifier={m.name} data-active={m.active ? 'yes' : 'no'}>
            <strong className="flex-[1_1_130px]">{m.name || 'Unnamed'}</strong>
            <span className={`flex-[0_0_130px] text-sm ${target ? '' : 'text-muted italic'}`}>{target ?? 'no target yet'}</span>
            <span className={`flex-[1_1_90px] ${m.active && target && !wrong ? 'font-bold text-changed' : ''}`}>
              {m.kind === 'set' ? `sets base to ${m.value}` : m.value}
              {wrong && <span className="ml-2 text-xs font-normal text-red-600 dark:text-red-400">cannot be worked out</span>}
            </span>
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-5 w-5 accent-accent"
                aria-label={`Active: ${m.name}`}
                checked={m.active}
                disabled={!canTick || busy}
                onChange={(ev) => onTick(m.id, ev.target.checked)}
              />
              Active
            </label>
          </div>
        );
      })}
    </div>
  );
}

const newId = () => (Math.random().toString(36).slice(2, 10) || 'm').replace(/[^a-z0-9]/g, '') || 'm';

type InputProps = { field: Field; value: unknown; broken: string[]; disabled: boolean; reading: boolean; onSave: (value: unknown) => void };

/**
 * The field "Combat modifiers" in Edit: a row per modifier with its name, target, kind ("add" or
 * "set the base"), value and Active. Every change saves the whole list, built on the list as it is
 * here, so a second change made before the first save came back does not undo the first.
 */
export function ModifiersInput({ field, value: stored, broken, disabled, reading, onSave: send }: InputProps) {
  const [rows, setRows] = useState(() => modifiersOf(stored));
  const awaited = useRef<{ json: string; at: number } | null>(null);
  const storedJson = JSON.stringify(modifiersOf(stored));
  useEffect(() => {
    const a = awaited.current;
    if (a && storedJson !== a.json && Date.now() - a.at < 5000) return;
    awaited.current = null;
    setRows(JSON.parse(storedJson) as Modifier[]);
  }, [storedJson]);
  const save = (next: Modifier[]) => {
    awaited.current = { json: JSON.stringify(next), at: Date.now() };
    setRows(next);
    send(next.length ? next : null);
  };
  const targets = field.options ?? [];
  if (reading || disabled)
    return <ModifierList modifiers={rows} targets={targets} broken={broken} canTick={!disabled} onTick={(id, active) => save(rows.map((m) => (m.id === id ? { ...m, active } : m)))} />;

  const change = (id: string, part: Partial<Modifier>) => save(rows.map((m) => (m.id === id ? { ...m, ...part } : m)));
  return (
    <div data-modifiers-input>
      <p className="mb-2 text-xs text-muted">
        The value is a number (+2), a formula the sheet can work out (13 + DEX, PROF) or a die (+1d4). “Set the base” replaces the base value of the target; the
        other active modifiers are added on top.
      </p>
      <div className="overflow-x-auto">
        <div className="min-w-[36rem]">
          {rows.map((m, i) => (
            <div key={m.id} className="flex items-center gap-2 border-t border-line py-1.5 first:border-t-0" data-modifier-row={i}>
              <input
                className="input min-w-0 flex-[2_1_8rem]"
                aria-label={`Name of modifier ${i + 1}`}
                placeholder="Name"
                maxLength={120}
                key={`n:${m.name}`}
                defaultValue={m.name}
                onBlur={(ev) => ev.target.value.trim() !== m.name && change(m.id, { name: ev.target.value.trim() })}
                onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
              />
              <select className="input w-auto flex-none" aria-label={`Target of modifier ${i + 1}`} value={m.target ?? ''} onChange={(ev) => change(m.id, { target: ev.target.value || null })}>
                <option value="">No target</option>
                {targets.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <select className="input w-auto flex-none" aria-label={`Kind of modifier ${i + 1}`} value={m.kind} onChange={(ev) => change(m.id, { kind: ev.target.value === 'set' ? 'set' : 'add' })}>
                <option value="add">Add</option>
                <option value="set">Set the base</option>
              </select>
              <input
                className={`input min-w-0 flex-[1_1_6rem] ${broken.includes(m.id) ? 'border-red-500' : ''}`}
                aria-label={`Value of modifier ${i + 1}`}
                placeholder="+2, 13 + DEX, +1d4"
                title={broken.includes(m.id) ? 'This value cannot be worked out, so the modifier changes nothing.' : undefined}
                maxLength={120}
                key={`v:${m.value}`}
                defaultValue={m.value}
                onBlur={(ev) => ev.target.value.trim() !== m.value && change(m.id, { value: ev.target.value.trim() })}
                onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
              />
              <label className="flex flex-none cursor-pointer items-center gap-1.5 text-sm">
                <input type="checkbox" className="h-4 w-4" aria-label={`Modifier ${i + 1} is active`} checked={m.active} onChange={(ev) => change(m.id, { active: ev.target.checked })} />
                Active
              </label>
              <button type="button" className="btn flex-none px-2 py-0.5 text-xs" aria-label={`Remove modifier ${i + 1}`} onClick={() => save(rows.filter((x) => x.id !== m.id))}>
                ×
              </button>
            </div>
          ))}
        </div>
      </div>
      {rows.length < 60 && (
        <button
          type="button"
          className="btn mt-2 px-2 py-0.5 text-xs"
          data-add-modifier
          onClick={() => {
            let id = newId();
            while (rows.some((m) => m.id === id)) id = newId();
            save([...rows, { id, name: '', target: null, kind: 'add', value: '', active: false }]);
          }}
        >
          + Modifier
        </button>
      )}
    </div>
  );
}

type ConditionsProps = { entity: Entity; systemId: string; onChanged: () => void; /** In Edit the DM also changes the list of the System. */ canExtend?: boolean };

/**
 * The conditions of a character: chips to take away and a choice to add one, from the list of the
 * System (5E and what the DM added). Usable without Edit by whoever may change the sheet.
 */
export function ConditionsInput({ entity: e, systemId, onChanged, canExtend }: ConditionsProps) {
  const utils = trpc.useUtils();
  const list = trpc.combat.conditionList.useQuery({ systemId }, { refetchInterval: liveInterval });
  const setConditions = trpc.combat.setConditions.useMutation({ onSuccess: onChanged });
  const setList = trpc.combat.setConditionList.useMutation({ onSuccess: () => utils.combat.conditionList.invalidate({ systemId }) });
  const [name, setName] = useState('');
  const has = listOf(e.values.conditions);
  const offered = [...(list.data?.base ?? []), ...(list.data?.extra ?? [])].filter((c) => !has.includes(c));
  const extra = list.data?.extra ?? [];
  const error = setConditions.error ?? setList.error;
  const add = () => {
    const next = name.trim();
    if (!next) return;
    setList.mutate({ systemId, extra: [...extra, next] });
    setName('');
  };
  return (
    <span className="flex min-w-0 flex-[1_1_160px] flex-col gap-2" data-conditions={has.join('|')}>
      <span className="flex flex-wrap items-center gap-1.5">
        {has.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 rounded-[3px] border border-line bg-surface px-2 py-0.5 text-[13px]" data-condition={c}>
            {c}
            {e.canEdit && (
              <button
                type="button"
                className="cursor-pointer px-1 text-muted hover:text-fg"
                aria-label={`Remove ${c}`}
                disabled={setConditions.isPending}
                onClick={() => setConditions.mutate({ id: e.id, conditions: has.filter((x) => x !== c) })}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {!has.length && !e.canEdit && <span className="text-muted">None</span>}
        {e.canEdit && (
          <select
            className="input min-h-11 w-auto"
            aria-label="Add a condition"
            value=""
            disabled={setConditions.isPending || !offered.length}
            onChange={(ev) => ev.target.value && setConditions.mutate({ id: e.id, conditions: [...has, ev.target.value] })}
          >
            <option value="">+ Add</option>
            {offered.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
      </span>
      {canExtend && (
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted" data-condition-list>
          <span>Added to the 5E list for this System:</span>
          {extra.map((c) => (
            <span key={c} className="chip gap-0.5 pr-0.5" data-extra-condition={c}>
              {c}
              <button type="button" className="cursor-pointer px-1" aria-label={`Take ${c} off the list`} onClick={() => setList.mutate({ systemId, extra: extra.filter((x) => x !== c) })}>
                ×
              </button>
            </span>
          ))}
          {!extra.length && <span>nothing yet.</span>}
          <input
            className="input w-40 px-2 py-0.5 text-xs"
            aria-label="New condition for this System"
            placeholder="New condition…"
            maxLength={60}
            value={name}
            onChange={(ev) => setName(ev.target.value)}
            onKeyDown={(ev) => ev.key === 'Enter' && add()}
          />
          <button type="button" className="btn px-2 py-0.5 text-xs" disabled={!name.trim() || setList.isPending} onClick={add}>
            Add to the list
          </button>
        </span>
      )}
      {error && <span className="text-xs text-red-600 dark:text-red-400">Not saved: {error.message}</span>}
    </span>
  );
}

// The Combat page (task U9, PLAN.md 15.6): combat modifiers that change a shown stat, the hit point
// buttons and the conditions. Everything here is plain working-out; the procedures are in
// routers/combat.ts.
//
// A combat modifier never changes a stored value. While it is active, the stat it applies to is
// SHOWN with it: `combatView` works the shown values out in this one place, and the server sends
// them next to the fields (entity.get, the DM table), so every screen draws the same number.
// This is the only automatic bonus of the sheet (PLAN.md 15.1, point 6).

import { evaluate, type Lookup } from './formula';
import type { SchemaField } from './schemas/types';

/** What a combat modifier can apply to. The values are stored; the labels are shown. */
export const MODIFIER_TARGETS = [
  { value: 'ac', label: 'Armor Class' },
  { value: 'attack', label: 'Attack rolls' },
  { value: 'save', label: 'Saving throws' },
  { value: 'attack_save', label: 'Attacks and saves' },
  { value: 'initiative', label: 'Initiative' },
  { value: 'speed', label: 'Speed' },
];

/** One row of the field "Combat modifiers". */
export type Modifier = {
  /** Names the row in a change of its Active tick; unique inside the field. */
  id: string;
  name: string;
  /** One of MODIFIER_TARGETS, or null for a modifier that applies to nothing yet (a converted old line). */
  target: string | null;
  /** 'add' is added to its target; 'set' replaces the base value of its target. */
  kind: 'add' | 'set';
  /** A number, a formula such as "13 + DEX", or a die such as "+1d4". */
  value: string;
  active: boolean;
};

const MODIFIER_KEYS = ['active', 'id', 'kind', 'name', 'target', 'value'];
export const MODIFIERS_MAX = 60;

/** Whether a value fits a field of the type `modifiers`: a list of rows in the shape of Modifier. */
export function fitsModifiers(field: SchemaField, value: unknown): boolean {
  const targets = new Set((field.options ?? []).map((o) => o.value));
  if (!Array.isArray(value) || value.length > MODIFIERS_MAX) return false;
  const ids = new Set<string>();
  for (const m of value as Record<string, unknown>[]) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
    if (Object.keys(m).sort().join() !== MODIFIER_KEYS.join()) return false;
    if (typeof m.id !== 'string' || !/^[a-z0-9]{1,16}$/.test(m.id) || ids.has(m.id)) return false;
    ids.add(m.id);
    if (typeof m.name !== 'string' || m.name.length > 120) return false;
    if (m.target !== null && !(typeof m.target === 'string' && targets.has(m.target))) return false;
    if (m.kind !== 'add' && m.kind !== 'set') return false;
    if (typeof m.value !== 'string' || m.value.length > 120) return false;
    if (typeof m.active !== 'boolean') return false;
  }
  return true;
}

/** The rows of a stored value; anything that is not a row is left out. */
export function modifiersOf(value: unknown): Modifier[] {
  if (!Array.isArray(value)) return [];
  return value.filter((m): m is Modifier => !!m && typeof m === 'object' && typeof (m as Modifier).id === 'string' && typeof (m as Modifier).value === 'string');
}

/**
 * Schema version 2: the field was a list of text lines. Each line becomes a modifier with that
 * name, no target and not active. A value that already has the new shape is kept (the history
 * holds old and new values).
 */
export function modifiersFromLines(value: unknown): unknown {
  if (!Array.isArray(value)) return null;
  const rows: Modifier[] = [];
  for (const line of value) {
    if (typeof line === 'string') {
      if (line.trim()) rows.push({ id: `m${rows.length + 1}`, name: line.trim().slice(0, 120), target: null, kind: 'add', value: '', active: false });
    } else if (line && typeof line === 'object') rows.push(line as Modifier);
  }
  return rows.length ? rows : null;
}

type Table = { columns: string[]; rows: string[][] };
const isTable = (v: unknown): v is Table => !!v && typeof v === 'object' && Array.isArray((v as Table).columns) && Array.isArray((v as Table).rows);
const columnOf = (t: Table, name: string) => t.columns.findIndex((c) => typeof c === 'string' && c.trim().toLowerCase() === name);

/** Schema version 2: a stored Attacks table without the column "Range" gets it, before "Notes" (or as the last column). */
export function attacksWithRange(value: unknown): unknown {
  if (!isTable(value) || columnOf(value, 'range') >= 0 || value.columns.length >= 20) return value;
  const notes = columnOf(value, 'notes');
  const at = notes >= 0 ? notes : value.columns.length;
  const put = (cells: string[], cell: string) => [...cells.slice(0, at), cell, ...cells.slice(at)];
  return { columns: put(value.columns, 'Range'), rows: value.rows.map((r) => put(r, '')) };
}

// ---- The value of a modifier ----

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const DIE = /^[+-]?\d*d\d+(?:[+-]\d+)?$/i;

export type ModifierValue = { number: number } | { die: string } | null;

/**
 * What the value of a modifier comes to: a number, a die to stand beside the number, or null when
 * it cannot be worked out. An ability named in a formula ("13 + DEX") is its modifier, and "PROF"
 * is the proficiency bonus; every other name is a field of the sheet, as in the sheet's formulas.
 */
export function modifierValue(text: string, get: Lookup): ModifierValue {
  const clean = text.trim().replace(/[−–]/g, '-');
  if (!clean) return null;
  const compact = clean.replace(/\s+/g, '');
  if (DIE.test(compact)) return { die: /^[+-]/.test(compact) ? compact : `+${compact}` };
  const body = clean.replace(/^\+\s*/, '');
  const formula = body.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (word, at: number) => {
    const id = word.toLowerCase();
    // mod(dex) keeps the score it asks for.
    if (ABILITIES.includes(id)) return /mod\(\s*$/i.test(body.slice(0, at)) ? id : `${id}_mod`;
    return id === 'prof' || id === 'proficiency' ? 'prof_bonus' : id;
  });
  const result = evaluate(formula, get);
  return typeof result === 'number' ? { number: Math.floor(result) } : null;
}

// ---- The shown value of a stat ----

/** A stat as it is shown while modifiers are at work on it. */
export type ShownStat = {
  /** The value without modifiers, or null when the stat holds no number. */
  base: number | null;
  /** The value with the active modifiers, or null when there is no number to start from. */
  value: number | null;
  /** The sum of the active "add" modifiers. */
  add: number;
  /** Dice that stand beside the number: "+1d4". */
  dice: string[];
  /** The modifiers at work, in the order of the list: what each does ("+2", "+1d4", "=15") and its name. */
  mods: { text: string; name: string }[];
};

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/**
 * The active modifiers of one target laid over a base value. "Set the base" replaces the base
 * (of two, the higher counts); the "add" modifiers are added on top; a die stands beside the number.
 * Null when no modifier is at work.
 */
export function shownStat(base: number | null, applied: { modifier: Modifier; value: NonNullable<ModifierValue> }[]): ShownStat | null {
  // Of two that set the base, the higher counts; of two equal ones, the first.
  let set: { modifier: Modifier; n: number } | null = null;
  for (const { modifier, value } of applied)
    if (modifier.kind === 'set' && 'number' in value && (!set || value.number > set.n)) set = { modifier, n: value.number };
  let add = 0;
  const dice: string[] = [];
  const mods: ShownStat['mods'] = [];
  for (const { modifier, value } of applied) {
    if (modifier.kind === 'set') {
      if (set?.modifier === modifier) mods.push({ text: `=${set.n}`, name: modifier.name });
    } else if ('number' in value) {
      add += value.number;
      mods.push({ text: signed(value.number), name: modifier.name });
    } else {
      dice.push(value.die);
      mods.push({ text: value.die, name: modifier.name });
    }
  }
  if (!mods.length) return null;
  const from = set ? set.n : base;
  return { base, value: from === null ? null : from + add, add, dice, mods };
}

/** The stats (field ids) each target changes. Attack rolls also change the rows of the Attacks table. */
const SAVES = ABILITIES.map((a) => `save_${a}`);
const STATS_OF: Record<string, string[]> = {
  ac: ['ac'],
  initiative: ['initiative'],
  speed: ['speed_walk'],
  save: SAVES,
  attack: ['spell_attack'],
  attack_save: [...SAVES, 'spell_attack'],
};
const ATTACK_TARGETS = new Set(['attack', 'attack_save']);

export type CombatView = {
  /** By field id: only the stats that an active modifier changes. */
  stats: Record<string, ShownStat>;
  /** One per row of the Attacks table: its bonus with the attack-roll modifiers, or null when none is at work. */
  attacks: (ShownStat | null)[];
  /** Ids of the modifiers whose value cannot be worked out (or a die that should set a base). They change nothing. */
  broken: string[];
};

const numberOf = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const text = v.trim().replace(/[−–]/g, '-');
  return /^[+-]?\d+$/.test(text) ? Number(text) : null;
};

/**
 * The shown values of a character. `get` gives the value of any field, computed ones included;
 * `sees` says whether the viewer receives a field. A stat is worked out only for a viewer who
 * receives both the stat and the modifiers, so the names of the modifiers go to nobody else.
 */
export function combatView(get: Lookup, sees: (fieldId: string) => boolean, has: (fieldId: string) => boolean): CombatView | null {
  if (!sees('combat_modifiers')) return null;
  const view: CombatView = { stats: {}, attacks: [], broken: [] };
  const byStat = new Map<string, { modifier: Modifier; value: NonNullable<ModifierValue> }[]>();
  const onAttacks: { modifier: Modifier; value: NonNullable<ModifierValue> }[] = [];
  for (const modifier of modifiersOf(get('combat_modifiers'))) {
    const value = modifier.value.trim() ? modifierValue(modifier.value, get) : null;
    if (modifier.value.trim() && (!value || (modifier.kind === 'set' && 'die' in value))) view.broken.push(modifier.id);
    if (!modifier.active || !modifier.target || !value || (modifier.kind === 'set' && 'die' in value)) continue;
    for (const stat of STATS_OF[modifier.target] ?? []) byStat.set(stat, [...(byStat.get(stat) ?? []), { modifier, value }]);
    if (ATTACK_TARGETS.has(modifier.target)) onAttacks.push({ modifier, value });
  }
  for (const [stat, applied] of byStat) {
    if (!has(stat) || !sees(stat)) continue;
    const shown = shownStat(numberOf(get(stat)), applied);
    if (shown) view.stats[stat] = shown;
  }
  const attacks = get('attacks');
  if (onAttacks.length && sees('attacks') && isTable(attacks)) {
    const bonus = Math.max(0, columnOf(attacks, 'bonus') >= 0 ? columnOf(attacks, 'bonus') : 1);
    view.attacks = attacks.rows.map((row) => shownStat(numberOf(row[bonus]), onAttacks));
  }
  return view;
}

// ---- Hit points ----

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Damage, Heal and Temp. Damage takes the temporary hit points first and stops at 0. Heal stops at
 * the maximum (without a maximum it has no limit) and never lowers hit points that stand above it.
 * Temp sets the temporary hit points when the amount is higher than what is there: by the 5E rule
 * they do not add up. Returns the new values of the fields that change.
 */
export function applyHp(values: { hp?: unknown; hp_temp?: unknown; hp_max?: unknown }, action: 'damage' | 'heal' | 'temp', amount: number): { hp?: number; hp_temp?: number | null } {
  const hp = count(values.hp);
  const temp = Math.max(0, count(values.hp_temp));
  if (action === 'damage') {
    const fromTemp = Math.min(temp, amount);
    const out: { hp?: number; hp_temp?: number | null } = {};
    if (fromTemp) out.hp_temp = temp - fromTemp || null;
    const next = Math.max(0, hp - (amount - fromTemp));
    if (amount > fromTemp && next !== hp) out.hp = next;
    return out;
  }
  if (action === 'heal') {
    const max = typeof values.hp_max === 'number' && Number.isFinite(values.hp_max) ? values.hp_max : null;
    const next = max === null ? hp + amount : Math.max(hp, Math.min(max, hp + amount));
    return next !== hp || typeof values.hp !== 'number' ? { hp: next } : {};
  }
  return amount > temp ? { hp_temp: amount } : {};
}

// ---- Conditions ----

/** The conditions of 5E: the list every System starts with. The DM adds further ones (settings.conditions). */
export const CONDITIONS_5E = [
  'Blinded',
  'Charmed',
  'Deafened',
  'Frightened',
  'Grappled',
  'Incapacitated',
  'Invisible',
  'Paralyzed',
  'Petrified',
  'Poisoned',
  'Prone',
  'Restrained',
  'Stunned',
  'Unconscious',
];
export const CONDITIONS_EXTRA_MAX = 100;

/** The DM's own conditions as they are stored: trimmed, none twice and none that 5E already has. */
export function cleanConditionList(extra: string[]): string[] {
  const seen = new Set(CONDITIONS_5E.map((c) => c.toLowerCase()));
  const out: string[] = [];
  for (const raw of extra) {
    const name = raw.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

/** The conditions a character may take: 5E first, then the DM's own. */
export const conditionList = (extra: string[] | undefined): string[] => [...CONDITIONS_5E, ...cleanConditionList(extra ?? [])];

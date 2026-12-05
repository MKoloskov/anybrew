import type { Entity } from './trpc';

// A stat that active combat modifiers change (task U9), as the server sends it next to the stored
// value (server/src/combat.ts). The pieces that draw it are in components/ShownStat.tsx.

export type Shown = NonNullable<Entity['combat']>['stats'][string];

const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const number = (n: number | null, signed?: boolean) => (n === null ? '–' : signed ? sign(n) : String(n));

/** The stat of a field while a modifier is at work on it, else undefined. */
export const shownOf = (e: Pick<Entity, 'combat'>, fieldId: string): Shown | undefined => e.combat?.stats[fieldId];

/** The changed number as text: "15", "+7". */
export const shownNumber = (shown: Shown, signed?: boolean): string => number(shown.value, signed);

/** One line for a hint: "base 13 · +2 Cover, half · +1d4 Bless". */
export function shownHint(shown: Shown, signed?: boolean): string {
  return [shown.base === null ? null : `base ${number(shown.base, signed)}`, ...shown.mods.map((m) => `${m.text} ${m.name}`)].filter(Boolean).join(' · ');
}

/** The groups of the Combat page that the page draws itself in Read mode; any other group of the page follows in the usual form. */
export const COMBAT_GROUPS = new Set(['death_saves', 'combat_state', 'combat', 'defences']);

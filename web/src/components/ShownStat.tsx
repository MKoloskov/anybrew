import { shownHint, shownNumber, type Shown } from '../shown-stat';

// A stat that active combat modifiers change (task U9). The server works the shown value out
// (server/src/combat.ts) and sends it next to the stored one; every screen draws it with these
// pieces, in the colour token `changed`, with the base value and the modifiers' names beside it.

const number = (n: number | null, signed?: boolean) => (n === null ? '–' : signed ? (n >= 0 ? `+${n}` : `${n}`) : String(n));

/** The dice that stand beside a number: "+1d4". */
export function ShownDice({ shown, className = '' }: { shown: Shown; className?: string }) {
  if (!shown.dice.length) return null;
  return (
    <span className={`font-semibold text-changed ${className}`} data-dice>
      {shown.dice.join(' ')}
    </span>
  );
}

/** The base value and the modifiers at work, as a small line under or beside the number. */
export function ShownMods({ shown, signed, className = '' }: { shown: Shown; signed?: boolean; className?: string }) {
  return (
    <span className={`text-xs text-muted ${className}`} data-shown-mods>
      {shown.base !== null && <>base {number(shown.base, signed)} · </>}
      <span className="font-semibold text-changed">{shown.mods.map((m) => `${m.text} ${m.name}`).join(' · ')}</span>
    </span>
  );
}

/**
 * A changed number inside a line of the sheet or a cell: the number in the colour of a changed
 * stat, its dice beside it, and the base and the names in the hint.
 */
export function ShownInline({ shown, signed, className = '' }: { shown: Shown; signed?: boolean; className?: string }) {
  return (
    <span className={`font-semibold whitespace-nowrap text-changed ${className}`} title={`Changed by active combat modifiers: ${shownHint(shown, signed)}`} data-changed>
      {shownNumber(shown, signed)}
      {shown.dice.length > 0 && <> {shown.dice.join(' ')}</>}
    </span>
  );
}

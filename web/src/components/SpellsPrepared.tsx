import { useState } from 'react';
import { trpc } from '../trpc';

// "Spells prepared" on a class document (task U12): how many spells a character of the class can
// put on today's list. A formula in the sheet's formula language, "does not prepare" (every known
// spell is on the list every day) or no limit. While the field is empty, the start value by the
// name of the class is in force; the server works it out (memorization.ts).

const DOES_NOT_PREPARE = 'does not prepare';
const NO_LIMIT = 'no limit';
type Mode = 'formula' | 'none' | 'unlimited';

const WORDS: Record<Mode, string> = {
  formula: 'By a formula',
  none: 'Does not prepare',
  unlimited: 'No limit',
};

export function SpellsPreparedInput({ entityId, value, disabled, onSave }: { entityId: string; value: unknown; disabled: boolean; onSave: (value: unknown) => void }) {
  const options = trpc.entity.classFillOptions.useQuery({ id: entityId });
  const rule = options.data?.prepared;
  const stored = typeof value === 'string' ? value.trim() : '';
  // A formula being typed after "By a formula" was chosen for a class that had none.
  const [typing, setTyping] = useState(false);
  if (!rule) return <p className="muted">…</p>;
  const mode: Mode = typing ? 'formula' : rule.mode;
  const formula = rule.mode === 'formula' ? rule.formula : '';
  const choose = (next: Mode) => {
    setTyping(false);
    if (next === 'none') onSave(DOES_NOT_PREPARE);
    else if (next === 'unlimited') onSave(NO_LIMIT);
    // The formula is stored when it is typed.
    else if (rule.mode !== 'formula') setTyping(true);
  };
  return (
    <div data-spells-prepared data-prepared-mode={rule.mode} data-prepared-formula={formula} data-prepared-start={rule.start ? 'yes' : 'no'}>
      {disabled ? (
        <p className="text-sm">
          {rule.mode === 'formula' ? <code>{formula}</code> : WORDS[rule.mode]}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-auto" aria-label="Spells prepared" value={mode} onChange={(ev) => choose(ev.target.value as Mode)}>
            {(Object.keys(WORDS) as Mode[]).map((m) => (
              <option key={m} value={m}>
                {WORDS[m]}
              </option>
            ))}
          </select>
          {mode === 'formula' && (
            <input
              key={formula}
              className="input min-w-0 flex-[1_1_14rem] font-mono"
              aria-label="Spells prepared formula"
              placeholder="mod(int) + class_level"
              defaultValue={formula}
              maxLength={300}
              onBlur={(ev) => {
                const next = ev.target.value.trim();
                if (next && next !== formula) onSave(next);
                setTyping(false);
              }}
              onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
            />
          )}
          {stored && (
            <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => onSave(null)} title="Empty the field: the start value by the name of the class is in force again">
              Back to the start value
            </button>
          )}
        </div>
      )}
      <p className="mt-1 text-xs text-muted">
        {rule.start &&
          (rule.mode === 'unlimited'
            ? 'Not set: a character of this class has no limit. '
            : 'The start value for a class of this name; it is in force until you store another. ')}
        How many spells a character of this class can tick “Today” on Spells Known. The formula uses the sheet’s formula language: <code>class_level</code>{' '}
        is the level in this class, <code>mod(int)</code>, <code>mod(wis)</code>, <code>mod(cha)</code> the ability modifiers, <code>level</code> the character
        level, with <code>floor()</code>, <code>min()</code> and <code>max()</code>. The result is never less than 1. With “Does not prepare” every known spell
        of the class is on the Memorization page every day, without a tick. The DM can set an own number on one character, which wins over the formula.
      </p>
    </div>
  );
}

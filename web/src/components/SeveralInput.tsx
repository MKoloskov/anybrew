import { useEffect, useState } from 'react';

// The "several of a fixed list" field (multiselect, task S1): tick boxes while editing, one line of text while reading.

type Several = { id: string; label: string; options?: { value: string; label: string }[] };

const chosenOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** The chosen options as one line of text, "Bard, Wizard", in the order of the options. */
export function severalText(field: Several, value: unknown): string {
  const chosen = chosenOf(value);
  const known = (field.options ?? []).filter((o) => chosen.includes(o.value));
  // A value the options no longer have is still shown as it was stored.
  const unknown = chosen.filter((v) => !(field.options ?? []).some((o) => o.value === v));
  return [...known.map((o) => o.label), ...unknown].join(', ');
}

/** A tick box per option; every tick is saved at once, as the whole choice in the order of the options. */
export function SeveralInput({ field, value, disabled, onSave }: { field: Several; value: unknown; disabled: boolean; onSave: (value: unknown) => void }) {
  const stored = chosenOf(value);
  const [chosen, setChosen] = useState(stored);
  // Kept locally, so quick ticks build on each other before the server answers.
  const storedKey = stored.join('\n');
  useEffect(() => setChosen(storedKey ? storedKey.split('\n') : []), [storedKey]);

  const toggle = (option: string) => {
    const next = (field.options ?? []).map((o) => o.value).filter((v) => (v === option ? !chosen.includes(v) : chosen.includes(v)));
    setChosen(next);
    onSave(next.length ? next : null);
  };
  return (
    <div role="group" aria-label={field.label} className="flex flex-wrap gap-1.5 py-0.5" data-several={field.id}>
      {(field.options ?? []).map((o) => {
        const on = chosen.includes(o.value);
        return (
          <label
            key={o.value}
            className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm ${on ? 'border-accent bg-accent/15' : 'border-line hover:bg-surface-2'}`}
          >
            <input type="checkbox" className="h-3.5 w-3.5" checked={on} disabled={disabled} onChange={() => toggle(o.value)} />
            {o.label}
          </label>
        );
      })}
    </div>
  );
}

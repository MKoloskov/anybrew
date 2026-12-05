import { useState } from 'react';
import { trpc, type Out } from '../trpc';

type Counter = NonNullable<Out['entity']['links'][number]['uses']>;

const RECHARGE: Record<Counter['recharge'], string> = { short: 'recharges on a short rest', long: 'recharges on a long rest', none: 'reset by hand only' };
/** Up to this many uses are boxes; more are a number with − and +. */
const MAX_BOXES = 12;

/**
 * The use counter of one ability on the sheet (task C8): "used of maximum", ticked by the owner and
 * the DM in Read mode. The server refuses anyone else and anything past the maximum.
 */
export function UsesCounter({ linkId, name, counter, canUse, onChanged }: { linkId: string; name: string; counter: Counter; canUse: boolean; onChanged: () => void }) {
  const use = trpc.limitedUses.use.useMutation({ onError: (err) => alert(err.message), onSettled: onChanged });
  const { used, max } = counter;
  const set = (n: number) => use.mutate({ linkId, used: n });
  const disabled = !canUse || use.isPending;
  const title = `${counter.own ? 'Own maximum set by the DM' : `Uses: ${counter.formula ?? ''}`} · ${RECHARGE[counter.recharge]}`;
  return (
    <span className="ml-1 inline-flex flex-wrap items-center gap-1 align-middle text-xs" data-uses={name} data-used={used} data-max={max ?? ''} title={title}>
      {max === null ? (
        <span className="text-muted">uses: formula not understood</span>
      ) : max <= MAX_BOXES ? (
        Array.from({ length: max }, (_, i) => (
          <button
            key={i}
            type="button"
            disabled={disabled}
            aria-label={`${name}: use ${i + 1} of ${max}`}
            aria-pressed={i < used}
            className={`h-4 w-4 rounded border ${i < used ? 'border-accent bg-accent' : 'border-line bg-transparent'} ${disabled ? 'opacity-60' : 'cursor-pointer'}`}
            onClick={() => set(i + 1 === used ? i : i + 1)}
          />
        ))
      ) : (
        canUse && (
          <button type="button" className="btn px-1.5 py-0 text-xs" disabled={disabled || used === 0} aria-label={`${name}: regain a use`} onClick={() => set(used - 1)}>
            −
          </button>
        )
      )}
      {max !== null && (
        <span className="text-muted" data-uses-text>
          {used} of {max} used
        </span>
      )}
      {max !== null && max > MAX_BOXES && canUse && (
        <button type="button" className="btn px-1.5 py-0 text-xs" disabled={disabled || used >= max} aria-label={`${name}: spend a use`} onClick={() => set(used + 1)}>
          +
        </button>
      )}
    </span>
  );
}

/** The DM's own maximum of one ability for this character, in Edit; empty goes back to the feature's Uses. */
export function OwnMax({ linkId, name, counter, onChanged }: { linkId: string; name: string; counter: Counter | null; onChanged: () => void }) {
  const stored = counter?.own ? String(counter.max) : '';
  const [text, setText] = useState(stored);
  const [was, setWas] = useState(stored);
  // A change that arrives from elsewhere replaces what is shown.
  if (stored !== was) {
    setWas(stored);
    setText(stored);
  }
  const setMax = trpc.limitedUses.setMax.useMutation({ onError: (err) => alert(err.message), onSettled: onChanged });
  const save = () => {
    const t = text.trim();
    const max = t === '' ? null : Math.max(0, Math.min(999, Math.floor(Number(t))));
    if (max !== null && !Number.isFinite(max)) return setText(stored);
    if ((max === null ? '' : String(max)) !== stored) setMax.mutate({ linkId, max });
  };
  return (
    <input
      className="input ml-1 inline-block w-14 px-1 py-0 text-xs"
      inputMode="numeric"
      aria-label={`Own maximum of ${name}`}
      placeholder={counter?.formula && !counter.own ? String(counter.max ?? '') : 'max'}
      title="Own maximum for this character; empty uses the feature's Uses"
      value={text}
      onChange={(ev) => setText(ev.target.value)}
      onBlur={save}
      onKeyDown={(ev) => ev.key === 'Enter' && (ev.target as HTMLInputElement).blur()}
    />
  );
}

/**
 * "Short rest" and "Long rest" (task C8), for the owner and the DM, in Read mode as well. A short rest
 * resets the counters that recharge on a short rest, a long rest those and the long-rest ones. Only
 * the ability counters: hit points and hit dice are the Combat page's, spell slots the "New day" of
 * the spell pages. Each rest is one change in History, undone as a whole.
 */
export function RestButtons({ entityId, onRested }: { entityId: string; onRested: () => void }) {
  const [said, setSaid] = useState<string | null>(null);
  const rest = trpc.limitedUses.rest.useMutation({
    onSuccess: ({ reset }, { kind }) => setSaid(`${kind === 'short' ? 'Short' : 'Long'} rest: ${reset === 0 ? 'nothing to reset' : `${reset} ${reset === 1 ? 'counter' : 'counters'} reset`}.`),
    onError: (err) => alert(err.message),
    onSettled: onRested,
  });
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-rest-buttons>
      <button type="button" className="btn px-2 py-0.5 text-xs" disabled={rest.isPending} onClick={() => rest.mutate({ id: entityId, kind: 'short' })}>
        Short rest
      </button>
      <button type="button" className="btn px-2 py-0.5 text-xs" disabled={rest.isPending} onClick={() => rest.mutate({ id: entityId, kind: 'long' })}>
        Long rest
      </button>
      {said && (
        <span className="text-xs text-muted" data-rest-said>
          {said}
        </span>
      )}
    </div>
  );
}

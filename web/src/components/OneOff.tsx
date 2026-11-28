import { useState } from 'react';
import { trpc } from '../trpc';

/** "+ One-off item" on the Inventory page: a name and a quantity, made and added in one step (PLAN 4.2). */
export function AddOneOff({ characterId, onAdded }: { characterId: string; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const create = trpc.entity.createOneOff.useMutation({
    onSuccess: () => {
      setName('');
      setQuantity('1');
      onAdded();
    },
    onError: (err) => alert(err.message),
  });
  if (!open)
    return (
      <button type="button" className="btn mt-2 ml-2 px-2 py-0.5 text-xs" onClick={() => setOpen(true)}>
        + One-off item
      </button>
    );
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      data-add-one-off
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!name.trim()) return;
        create.mutate({ characterId, name: name.trim(), quantity: Math.max(0, Math.min(9999, Math.floor(Number(quantity) || 1))) });
      }}
    >
      <input className="input w-auto min-w-40 flex-1" aria-label="One-off item name" placeholder="Name, e.g. a letter" maxLength={200} value={name} onChange={(ev) => setName(ev.target.value)} />
      <input className="input w-16" aria-label="One-off item quantity" inputMode="numeric" value={quantity} onChange={(ev) => setQuantity(ev.target.value)} />
      <button className="btn btn-primary px-2 py-0.5 text-xs" disabled={!name.trim() || create.isPending}>
        Add one-off item
      </button>
      <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => setOpen(false)}>
        Close
      </button>
    </form>
  );
}

/** On the page of a one-off item: what it is, and for the DM the button that makes it a library item. */
export function OneOffNote({ id, isDm, onChanged }: { id: string; isDm: boolean; onChanged: () => void }) {
  const make = trpc.entity.makeLibraryItem.useMutation({ onSuccess: onChanged, onError: (err) => alert(err.message) });
  return (
    <p className="card mb-3 flex flex-wrap items-center gap-2 p-3 text-sm" data-one-off-note>
      <span className="chip">one-off</span>
      <span className="text-muted">Made for one character; only its owner and the DM see it, and it is not in the library list.</span>
      {isDm && (
        <button
          type="button"
          className="btn px-2 py-0.5 text-xs"
          disabled={make.isPending}
          onClick={() => confirm('Make this a library item? It will be open to everyone and no longer belong to the character’s owner.') && make.mutate({ id })}
        >
          Make a library item
        </button>
      )}
    </p>
  );
}

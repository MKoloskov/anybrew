import { useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { trpc, type Out, type System } from '../trpc';
import { liveInterval } from '../live';

// Spell lists (task S3): the DM's panel on the Spells tab, the "In lists" section of a spell and the
// page of a list. A spell is in a list through a link of kind `lists` from the list to the spell.

type LinkRow = Out['entity']['links'][number];

const CIRCLE = (n: number | null) => (n === null ? 'No circle' : n === 0 ? 'Cantrips' : `Circle ${n}`);
const pageOf = (system: System, id: string) => `/s/${system.id}/spells/${id}`;

/** Refreshes what lists, links and spell rows show after a change. */
function useRefresh(entityId?: string) {
  const utils = trpc.useUtils();
  return () => {
    void utils.entity.links.invalidate();
    void utils.entity.list.invalidate();
    if (entityId) void utils.entity.history.invalidate({ id: entityId });
  };
}

/** The DM's panel on the Spells tab: make, rename and delete spell lists. */
export function SpellListsPanel({ system }: { system: System }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const refresh = useRefresh();
  const lists = trpc.entity.list.useQuery({ systemId: system.id, typeKey: 'spelllist' }, { enabled: open, refetchInterval: liveInterval });
  const create = trpc.entity.create.useMutation({
    onSuccess: () => {
      setName('');
      refresh();
    },
  });
  const rename = trpc.entity.rename.useMutation({
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
  });
  const remove = trpc.entity.delete.useMutation({ onSuccess: refresh });
  const bilingual = useBilingual();

  if (!open)
    return (
      <button type="button" className="btn mb-3 px-2 py-1 text-xs" onClick={() => setOpen(true)}>
        Spell lists...
      </button>
    );
  return (
    <section className="card mb-3 p-3 text-sm" data-spell-lists-panel>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-semibold">Spell lists</h3>
        <button type="button" className="btn px-2 py-0.5 text-xs" aria-label="Close spell lists" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <form
        className="mb-2 flex gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (name.trim()) create.mutate({ systemId: system.id, typeKey: 'spelllist', name });
        }}
      >
        <input className="input" placeholder="New spell list…" aria-label="New spell list" value={name} onChange={(ev) => setName(ev.target.value)} />
        <button className="btn btn-primary" disabled={!name.trim() || create.isPending}>
          Add list
        </button>
      </form>
      {lists.data?.length === 0 && <p className="muted">No spell lists yet.</p>}
      <ul className="space-y-1">
        {lists.data?.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-2" data-spell-list={l.name}>
            {editing?.id === l.id ? (
              <form
                className="flex flex-1 gap-2"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (editing.name.trim()) rename.mutate({ id: l.id, name: editing.name });
                }}
              >
                <input className="input" aria-label="List name" value={editing.name} onChange={(ev) => setEditing({ id: l.id, name: ev.target.value })} />
                <button className="btn btn-primary px-2 py-0.5 text-xs">Save</button>
                <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <Link href={pageOf(system, l.id)} className="text-accent underline">
                  {bilingual(l.name, l.nameRu)}
                </Link>
                <span className="flex gap-1">
                  <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Rename ${l.name}`} onClick={() => setEditing({ id: l.id, name: l.name })}>
                    Rename
                  </button>
                  <button
                    type="button"
                    className="btn px-2 py-0.5 text-xs"
                    aria-label={`Delete ${l.name}`}
                    onClick={() => confirm(`Delete the list “${l.name}”? Its spells stay in the library.`) && remove.mutate({ id: l.id })}
                  >
                    Delete
                  </button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A choice of one entity of a type that is not taken yet, with an Add button. */
function Adder(props: { systemId: string; typeKey: string; noun: string; taken: Set<string>; onPick: (id: string) => void; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState('');
  const list = trpc.entity.list.useQuery({ systemId: props.systemId, typeKey: props.typeKey }, { enabled: open });
  const bilingual = useBilingual();
  if (!open)
    return (
      <button type="button" className="btn mt-2 px-2 py-0.5 text-xs" onClick={() => setOpen(true)}>
        + Add {props.noun}
      </button>
    );
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!chosen) return;
        props.onPick(chosen);
        setChosen('');
      }}
    >
      <select className="input w-auto max-w-xs" aria-label={`${props.noun} to add`} value={chosen} onChange={(ev) => setChosen(ev.target.value)}>
        <option value="">{list.data ? `Choose a ${props.noun}…` : 'Loading…'}</option>
        {(list.data ?? [])
          .filter((x) => !props.taken.has(x.id))
          .map((x) => (
            <option key={x.id} value={x.id}>
              {bilingual(x.name, x.nameRu)}
            </option>
          ))}
      </select>
      <button className="btn btn-primary px-2 py-0.5 text-xs" disabled={!chosen || props.pending}>
        Add
      </button>
      <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Stop adding a ${props.noun}`} onClick={() => setOpen(false)}>
        Close
      </button>
    </form>
  );
}

/** On a spell: the lists it is in. The DM adds it to a list or takes it out while editing. */
export function SpellInLists({ system, spellId, canEdit }: { system: System; spellId: string; canEdit: boolean }) {
  const links = trpc.entity.links.useQuery({ id: spellId }, { refetchInterval: liveInterval });
  const refresh = useRefresh(spellId);
  const link = trpc.entity.link.useMutation({ onSuccess: refresh });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });
  const bilingual = useBilingual();
  const mine = (links.data ?? []).filter((l) => l.kind === 'lists' && l.direction === 'in' && l.other.typeKey === 'spelllist');
  if (!mine.length && !canEdit) return null;
  return (
    <section className="card mb-3 p-3 text-sm" data-links="In lists">
      <h3 className="mb-2 font-semibold">
        In lists <span className="font-normal text-muted">· {mine.length}</span>
      </h3>
      {!mine.length && <p className="muted mb-2">In no list.</p>}
      <ul className="space-y-1">
        {[...mine]
          .sort((a, b) => a.other.name.localeCompare(b.other.name))
          .map((l) => (
            <li key={l.id} className="flex items-baseline justify-between gap-2" data-link={l.other.name}>
              <Link href={pageOf(system, l.other.id)} className="text-accent underline">
                {bilingual(l.other.name, l.other.nameRu)}
              </Link>
              {canEdit && (
                <button
                  type="button"
                  className="btn px-2 py-0.5 text-xs"
                  aria-label={`Take out of ${l.other.name}`}
                  onClick={() => confirm(`Take this spell out of “${l.other.name}”? The spell itself stays.`) && unlink.mutate({ linkId: l.id })}
                >
                  ×
                </button>
              )}
            </li>
          ))}
      </ul>
      {canEdit && (
        <Adder
          systemId={system.id}
          typeKey="spelllist"
          noun="list"
          taken={new Set(mine.map((l) => l.other.id))}
          pending={link.isPending}
          onPick={(listId) => link.mutate({ fromId: listId, kind: 'lists', toId: spellId })}
        />
      )}
    </section>
  );
}

/** On a list: its spells by circle. The DM adds and takes out spells while editing. */
export function SpellsOfList({ system, listId, canEdit }: { system: System; listId: string; canEdit: boolean }) {
  const links = trpc.entity.links.useQuery({ id: listId }, { refetchInterval: liveInterval });
  const refresh = useRefresh(listId);
  const link = trpc.entity.link.useMutation({ onSuccess: refresh });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });
  const bilingual = useBilingual();
  const mine = (links.data ?? []).filter((l) => l.kind === 'lists' && l.direction === 'out' && l.other.typeKey === 'spell');
  const byCircle = new Map<number | null, LinkRow[]>();
  for (const l of [...mine].sort((a, b) => (a.other.info.circle ?? 99) - (b.other.info.circle ?? 99) || a.other.name.localeCompare(b.other.name)))
    byCircle.set(l.other.info.circle, [...(byCircle.get(l.other.info.circle) ?? []), l]);
  return (
    <section className="card mb-3 p-3 text-sm" data-links="Spells of the list">
      <h3 className="mb-2 font-semibold">
        Spells <span className="font-normal text-muted">· {mine.length}</span>
      </h3>
      {!mine.length && <p className="muted mb-2">No spells yet.</p>}
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {[...byCircle.entries()].map(([circle, rows]) => (
          <div key={circle ?? 'none'} data-circle={CIRCLE(circle)}>
            <div className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">{CIRCLE(circle)}</div>
            <ul className="space-y-1">
              {rows.map((l) => (
                <li key={l.id} className="flex items-baseline justify-between gap-2" data-link={l.other.name}>
                  <Link href={pageOf(system, l.other.id)} className="text-accent underline">
                    {bilingual(l.other.name, l.other.nameRu)}
                  </Link>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn px-2 py-0.5 text-xs"
                      aria-label={`Take ${l.other.name} out`}
                      onClick={() => confirm(`Take “${l.other.name}” out of this list? The spell itself stays.`) && unlink.mutate({ linkId: l.id })}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {canEdit && (
        <Adder
          systemId={system.id}
          typeKey="spell"
          noun="spell"
          taken={new Set(mine.map((l) => l.other.id))}
          pending={link.isPending}
          onPick={(spellId) => link.mutate({ fromId: listId, kind: 'lists', toId: spellId })}
        />
      )}
    </section>
  );
}

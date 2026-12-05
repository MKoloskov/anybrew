import { useState } from 'react';
import { Link } from 'wouter';
import { useBilingual } from '../lang';
import { liveInterval } from '../live';
import { trpc, type Entity, type System } from '../trpc';

// Giving a character to a player (task U14, PLAN.md 15.8). Every way of giving goes through
// `entity.setOwner`, the DM's only; who else may see the character does not change. An owner
// always sees their own character, whatever its audience and campaigns, so nothing has to be
// opened for them.

type Character = { id: string; name: string; ownerId: string | null };

const KIND_LABEL: Record<string, string> = { pc: 'PC', npc: 'NPC', aux: 'Aux' };

/** The kind as the Characters page sorts it: none chosen counts as PC when someone owns it. */
const kindLabel = (kind: string | null, ownerId: string | null) => KIND_LABEL[kind ?? ''] ?? (ownerId ? 'PC' : 'NPC');

const memberName = (system: System, id: string | null) => (id ? (system.members.find((m) => m.userId === id)?.displayName ?? 'a former member') : null);

/**
 * Gives a character, or takes it back with null. Moving a character that someone else owns asks
 * once before it moves. Returns false when the DM said no.
 */
function useGive(system: System) {
  const utils = trpc.useUtils();
  const setOwner = trpc.entity.setOwner.useMutation({
    onSuccess: (_, input) => {
      void utils.entity.get.invalidate({ id: input.id });
      void utils.entity.list.invalidate();
      void utils.entity.history.invalidate({ id: input.id });
      void utils.owner.characters.invalidate();
      void utils.dmTable.invalidate();
    },
    onError: (e) => alert(`Not given: ${e.message}`),
  });
  const give = (c: Character, ownerId: string | null): boolean => {
    if ((c.ownerId ?? null) === ownerId) return true;
    if (c.ownerId && ownerId && !confirm(`${c.name} belongs to ${memberName(system, c.ownerId)}. Give it to ${memberName(system, ownerId)} instead?`)) return false;
    setOwner.mutate({ id: c.id, ownerId });
    return true;
  };
  return { give, pending: setOwner.isPending };
}

/** The choice of an owner: the members of the System and "Nobody (DM)". */
function OwnerOptions({ system }: { system: System }) {
  return (
    <>
      <option value="">Nobody (DM)</option>
      {system.members.map((m) => (
        <option key={m.userId} value={m.userId}>
          {m.displayName}
          {m.role === 'dm' ? ' (DM)' : ''}
        </option>
      ))}
    </>
  );
}

/**
 * The first field of Home, Basic Info and Stats. The DM chooses the owner here in Read mode too;
 * the character's player reads their own name. Nobody else has these pages.
 */
export function OwnerField({ entity: e, system }: { entity: Entity; system: System }) {
  const { give } = useGive(system);
  if (e.typeKey !== 'character') return null;
  if (system.role !== 'dm') {
    if (!e.canEdit) return null;
    return (
      <p className="mb-3 text-sm" data-owner-field>
        <span className="muted">Owner:</span> <span data-owner-name>{memberName(system, e.ownerId)}</span>
      </p>
    );
  }
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-owner-field>
      <label className="muted" htmlFor={`owner-${e.id}`}>
        Owner:
      </label>
      <select
        id={`owner-${e.id}`}
        className="input w-auto"
        aria-label="Owner of the character"
        value={e.ownerId ?? ''}
        onChange={(ev) => give(e, ev.target.value || null)}
      >
        <OwnerOptions system={system} />
      </select>
      <span className="muted">The owner sees and edits the character, except DM-only parts.</span>
    </div>
  );
}

/** "Give to…" on a card of the Characters page: a small choice beside the card, which does not open the sheet. */
export function GiveTo({ system, row }: { system: System; row: Character }) {
  const { give } = useGive(system);
  // A controlled choice: when the DM says no to moving the character, it shows the owner it had.
  return (
    <select
      className="input mt-1 w-full min-w-0 py-1 text-xs"
      aria-label={`Give ${row.name} to`}
      data-give-to
      value={row.ownerId ?? ''}
      onChange={(ev) => give(row, ev.target.value || null)}
    >
      <OwnerOptions system={system} />
    </select>
  );
}

/** The owner of a new character, chosen by the DM in the form that makes it. */
export function NewOwnerChoice({ system, value, onChange }: { system: System; value: string; onChange: (ownerId: string) => void }) {
  return (
    <select className="input w-auto" aria-label="Owner of the new character" value={value} onChange={(ev) => onChange(ev.target.value)}>
      <OwnerOptions system={system} />
    </select>
  );
}

/**
 * The People tab of the DM: under a player, the characters they own, each with "Take back", and
 * "Give a character…" with a search over the System's characters, those without an owner first.
 */
export function OwnedCharacters({ system, userId, name }: { system: System; userId: string; name: string }) {
  const list = trpc.owner.characters.useQuery({ systemId: system.id }, { refetchInterval: liveInterval });
  const { give, pending } = useGive(system);
  const bilingual = useBilingual();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const all = list.data ?? [];
  const owned = all.filter((c) => c.ownerId === userId);
  const q = query.trim().toLowerCase();
  const choices = all
    .filter((c) => c.ownerId !== userId && (!q || c.name.toLowerCase().includes(q) || !!c.nameRu?.toLowerCase().includes(q)))
    // Those without an owner first, then the rest; alphabetical inside each.
    .sort((a, b) => Number(!!a.ownerId) - Number(!!b.ownerId) || a.name.localeCompare(b.name));
  return (
    <div className="mt-1.5" data-owned-by={name}>
      {owned.length > 0 ? (
        <ul className="space-y-0.5">
          {owned.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2" data-owned={c.name}>
              <Link href={`/s/${system.id}/characters/${c.id}`} className="text-accent underline">
                {bilingual(c.name, c.nameRu)}
              </Link>
              <span className="text-xs text-muted">{kindLabel(c.kind, c.ownerId)}</span>
              <button type="button" className="btn px-2 py-0.5 text-xs" disabled={pending} onClick={() => give(c, null)}>
                Take back
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">No characters.</p>
      )}
      <button type="button" className="btn mt-1 px-2 py-0.5 text-xs" aria-expanded={open} onClick={() => setOpen(!open)}>
        Give a character…
      </button>
      {open && (
        <div className="card mt-1.5 p-2" data-give-panel>
          <input
            className="input mb-1.5"
            type="search"
            placeholder="Search characters…"
            aria-label={`Search characters to give to ${name}`}
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            autoFocus
          />
          <ul className="max-h-60 space-y-0.5 overflow-y-auto">
            {choices.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex w-full cursor-pointer flex-wrap items-baseline gap-x-2 rounded-sm px-2 py-1 text-left hover:bg-surface-2"
                  data-give={c.name}
                  disabled={pending}
                  onClick={() => {
                    if (give(c, userId)) setOpen(false);
                  }}
                >
                  <span>{bilingual(c.name, c.nameRu)}</span>
                  <span className="text-xs text-muted">
                    {kindLabel(c.kind, c.ownerId)}
                    {c.ownerId ? ` · owned by ${memberName(system, c.ownerId)}` : ' · no owner'}
                  </span>
                </button>
              </li>
            ))}
            {list.data && choices.length === 0 && <li className="muted px-2 py-1 text-xs">{q ? 'Nothing matches.' : 'No other characters.'}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

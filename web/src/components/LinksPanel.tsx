import { useState } from 'react';
import { Link } from 'wouter';
import { featureHeading, featurePart, type SheetPart } from '../features';
import { useBilingual } from '../lang';
import { tabOfType } from '../tabs';
import { trpc, type Out, type System } from '../trpc';
import { ChoiceDialog, ChosenUnder, FeatureOptions } from './Choices';
import { ClassAbilityAdd } from './ClassAbilities';
import { OwnMax, RestButtons, UsesCounter } from './LimitedUses';
import { liveInterval } from '../live';
import { entityMark, VisChip } from './Visibility';

type LinkRow = Out['entity']['links'][number];

// What a character can be linked to, and the kind of link each one is.
const LINKABLE = [
  { typeKey: 'feature', kind: 'has', title: 'Features' },
  { typeKey: 'spell', kind: 'knows', title: 'Spells' },
  { typeKey: 'item', kind: 'owns', title: 'Items' },
];
const CIRCLE = (n: number) => (n === 0 ? 'Cantrips' : `Circle ${n}`);

type Props = {
  system: System;
  entityId: string;
  systemId: string;
  typeKey: string;
  canEdit: boolean;
  /** Only the DM adds and removes the features of a character (C6); the server checks it. */
  isDm: boolean;
  canAddHolders: boolean;
  /** The owner and the DM tick the use counters and take rests, in Read mode as well (C8). */
  canUse?: boolean;
  /** On a page of the character sheet: only the part that belongs on that page. */
  part?: SheetPart;
};

// Each page of the sheet lists one part of what the character has.
const PART_SECTION: Record<SheetPart, { typeKey: string; title: string }> = {
  class: { typeKey: 'feature', title: 'Class features' },
  subclass: { typeKey: 'feature', title: 'Subclass features' },
  hero: { typeKey: 'feature', title: 'Hero features' },
  items: { typeKey: 'item', title: 'Items' },
  spells: { typeKey: 'spell', title: 'Spells' },
};

/**
 * On a character: its features, spells and items, each opening its own page.
 * On a feature, spell or item: the characters that have it.
 */
export function LinksPanel({ system, entityId, systemId, typeKey, canEdit, isDm, canAddHolders, canUse = false, part }: Props) {
  const utils = trpc.useUtils();
  const links = trpc.entity.links.useQuery({ id: entityId }, { refetchInterval: liveInterval });
  const refresh = () => {
    void utils.entity.links.invalidate();
    // The lists show who has what.
    void utils.entity.list.invalidate();
    void utils.entity.history.invalidate({ id: entityId });
    // A feature that was taken off is offered again by the Add panel.
    void utils.classAbility.offered.invalidate();
  };
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });
  // The ability links whose choice the DM is asked for, one dialog after the other (C7).
  const [asking, setAsking] = useState<string[]>([]);
  const bilingual = useBilingual();
  // A character has a class ability only when it was added: every row is a link (C6).
  const rows = links.data ?? [];
  // The rest buttons are shown while the character has an ability with limited uses (C8).
  const hasCounters = rows.some((l) => l.direction === 'out' && l.uses);
  /** The level a feature was gained at: the one of this link (an ability given at several levels), or the feature's own. */
  const levelOf = (l: LinkRow) => (l.other.typeKey === 'feature' && typeof l.data.level === 'number' ? l.data.level : l.other.info.tier);

  const row = (l: LinkRow, removable: boolean) => {
    const tab = tabOfType(l.other.typeKey);
    const quantity = typeof l.data.quantity === 'number' && l.data.quantity !== 1 ? ` × ${l.data.quantity}` : '';
    const note = typeof l.data.note === 'string' && l.data.note ? ` · ${l.data.note}` : '';
    // Only the DM receives who can see the other end; an entry players cannot see is tinted, with its chip.
    const secret = l.other.seenBy ? entityMark(system, l.other.seenBy) : null;
    return (
      <li
        key={l.id}
        className={`flex items-baseline justify-between gap-2 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`}
        data-link={l.other.name}
        data-link-level={l.direction === 'out' ? (levelOf(l) ?? undefined) : undefined}
      >
        <span>
          {l.direction === 'out' && levelOf(l) !== null && <span className="mr-1 text-xs text-muted">[{levelOf(l)}]</span>}
          {l.direction === 'in' && l.other.info.tier !== null && <span className="mr-1 text-xs text-muted">[{l.other.info.tier}]</span>}
          <Link href={`/s/${systemId}/${tab?.key ?? 'notes'}/${l.other.id}`} className="text-accent underline">
            {bilingual(l.other.name, l.other.nameRu)}
          </Link>
          <span className="text-muted">
            {quantity}
            {l.other.info.action && l.other.typeKey !== 'item' ? ` · ${l.other.info.action}` : ''}
            {note}
            {l.direction === 'in' && typeof l.data.level === 'number' && ` · level ${l.data.level}`}
          </span>
          {secret && <VisChip mark={secret} className="ml-1.5" />}
          {l.direction === 'out' && l.uses && <UsesCounter linkId={l.id} name={l.other.name} counter={l.uses} canUse={canUse} onChanged={refresh} />}
          {l.direction === 'out' && l.other.typeKey === 'feature' && isDm && canEdit && <OwnMax linkId={l.id} name={l.other.name} counter={l.uses} onChanged={refresh} />}
          {typeKey === 'character' && l.direction === 'out' && l.kind === 'has' && l.other.typeKey === 'feature' && (
            <ChosenUnder link={l} rows={rows} systemId={systemId} canChoose={isDm && canEdit} onChoose={() => setAsking([l.id])} />
          )}
        </span>
        {removable && (
          <button
            type="button"
            className="btn px-2 py-0.5 text-xs"
            aria-label={`Remove ${l.other.name}`}
            onClick={() =>
              confirm(
                l.direction === 'out'
                  ? `Remove “${l.other.name}” from this character? The ${tab?.noun ?? 'entry'} itself stays in the library.`
                  : `Take this away from “${l.other.name}”? The character itself stays.`,
              ) && unlink.mutate({ linkId: l.id })
            }
          >
            ×
          </button>
        )}
      </li>
    );
  };

  if (typeKey !== 'character') {
    const holders = rows.filter((l) => l.direction === 'in' && l.other.typeKey === 'character');
    // A feature lists its options, or what it is an option of (C7).
    const options = typeKey === 'feature' ? <FeatureOptions entityId={entityId} systemId={systemId} rows={rows} canChange={canAddHolders} onChanged={refresh} /> : null;
    if (!holders.length && !canAddHolders) return options;
    return (
      <>
      {options}
      <section className="card mb-3 p-3 text-sm" data-links="Characters">
        <h3 className="mb-2 font-semibold">
          Characters that have it <span className="font-normal text-muted">· {holders.length}</span>
        </h3>
        {!holders.length && <p className="muted mb-2">Nobody yet.</p>}
        <ul className="space-y-1">{[...holders].sort((a, b) => a.other.name.localeCompare(b.other.name)).map((l) => row(l, canAddHolders))}</ul>
        {canAddHolders && (
          <AddLink
            entityId={entityId}
            systemId={systemId}
            section={{ typeKey: 'character', kind: LINKABLE.find((x) => x.typeKey === typeKey)?.kind ?? 'has', title: 'Characters' }}
            reverse
            withQuantity={typeKey === 'item'}
            taken={new Set(holders.map((l) => l.other.id))}
            onAdded={refresh}
          />
        )}
      </section>
      </>
    );
  }

  // Features are split over three pages: class, subclass, and everything else.
  const inPart = (info: LinkRow['other']['info']) => !part || PART_SECTION[part].typeKey !== 'feature' || featurePart(info) === part;
  const sections = part
    ? LINKABLE.filter((x) => x.typeKey === PART_SECTION[part].typeKey).map((x) => ({ ...x, title: PART_SECTION[part].title }))
    : LINKABLE;

  return (
    <>
      {sections.map((section) => {
        const mine = rows.filter((l) => l.direction === 'out' && l.kind === section.kind && l.other.typeKey === section.typeKey && inPart(l.other.info));
        // Features are added and removed by the DM only; spells and items by whoever may edit the sheet.
        const canChange = canEdit && (section.typeKey !== 'feature' || isDm);
        if (!mine.length && !canChange) return null;
        // Features are grouped by their library section, spells by circle; items are one list.
        const groupOf = (l: LinkRow) =>
          section.typeKey === 'feature' ? featureHeading(l.other.info) : section.typeKey === 'spell' ? (l.other.info.circle !== null ? CIRCLE(l.other.info.circle) : 'Other') : '';
        const groups = new Map<string, LinkRow[]>();
        for (const l of [...mine].sort(
          (a, b) => (a.other.info.circle ?? 99) - (b.other.info.circle ?? 99) || (levelOf(a) ?? 0) - (levelOf(b) ?? 0) || a.other.name.localeCompare(b.other.name),
        ))
          groups.set(groupOf(l), [...(groups.get(groupOf(l)) ?? []), l]);
        return (
          <section key={section.typeKey} className="card mb-3 p-3 text-sm" data-links={section.title}>
            <h3 className="mb-2 font-semibold">
              {section.title} <span className="font-normal text-muted">· {mine.length}</span>
            </h3>
            {canUse && section.typeKey === 'feature' && (part === 'class' || part === 'subclass' || part === 'hero') && hasCounters && (
              <RestButtons entityId={entityId} onRested={refresh} />
            )}
            {!mine.length && <p className="muted mb-2">None yet.</p>}
            <div className={section.typeKey === 'item' ? '' : 'grid gap-x-6 gap-y-3 sm:grid-cols-2'}>
              {[...groups.entries()].map(([name, list]) => (
                <div key={name}>
                  {name && <div className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">{name}</div>}
                  <ul className={section.typeKey === 'item' ? 'grid gap-x-6 gap-y-1 sm:grid-cols-2' : 'space-y-1'}>{list.map((l) => row(l, canChange))}</ul>
                </div>
              ))}
            </div>
            {canChange && (part === 'class' || part === 'subclass') && (
              <ClassAbilityAdd
                entityId={entityId}
                part={part}
                onAdded={(ask) => {
                  refresh();
                  // Each added ability that holds a choice asks for it.
                  setAsking(ask);
                }}
              />
            )}
            {canChange && (
              <AddLink
                entityId={entityId}
                systemId={systemId}
                section={section}
                withQuantity={section.typeKey === 'item'}
                taken={new Set(mine.map((l) => l.other.id))}
                accept={part ? inPart : undefined}
                onAdded={refresh}
              />
            )}
          </section>
        );
      })}
      {asking.length > 0 && (
        <ChoiceDialog
          key={asking[0]}
          linkId={asking[0]!}
          more={asking.length - 1}
          onDone={() => {
            setAsking((a) => a.slice(1));
            refresh();
          }}
        />
      )}
    </>
  );
}

type AddLinkProps = {
  entityId: string;
  systemId: string;
  section: { typeKey: string; kind: string; title: string };
  /** The entity on this page is what gets added to the chosen character, not the other way round. */
  reverse?: boolean;
  withQuantity: boolean;
  taken: Set<string>;
  /** Only library entries that belong on this page of the sheet are offered. */
  accept?: (info: LinkRow['other']['info']) => boolean;
  onAdded: () => void;
};

export function AddLink(props: AddLinkProps) {
  const { section } = props;
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState('');
  const [quantity, setQuantity] = useState('1');
  const list = trpc.entity.list.useQuery({ systemId: props.systemId, typeKey: section.typeKey }, { enabled: open });
  const bilingual = useBilingual();
  const link = trpc.entity.link.useMutation({
    onSuccess: () => {
      setChosen('');
      setQuantity('1');
      props.onAdded();
    },
  });
  const noun = tabOfType(section.typeKey)?.noun ?? 'entry';
  if (!open)
    return (
      <button type="button" className="btn mt-2 px-2 py-0.5 text-xs" onClick={() => setOpen(true)}>
        + Add {noun}
      </button>
    );
  // An option of an ability is chosen inside it, not added as a feature of its own (C7).
  const free = (list.data ?? []).filter((x) => !props.taken.has(x.id) && !x.oneOff && !x.isOption && (!props.accept || props.accept(x.info)));
  return (
    <form
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!chosen) return;
        const n = Math.max(1, Math.min(9999, Math.floor(Number(quantity) || 1)));
        const [fromId, toId] = props.reverse ? [chosen, props.entityId] : [props.entityId, chosen];
        link.mutate({ fromId, kind: section.kind, toId, data: props.withQuantity ? { quantity: n } : {} });
      }}
    >
      <select className="input w-auto max-w-xs" aria-label={`${section.title} to add`} value={chosen} onChange={(ev) => setChosen(ev.target.value)}>
        <option value="">{list.data ? (props.reverse ? 'Choose a character…' : `Choose a ${noun} from the library…`) : 'Loading…'}</option>
        {free.map((x) => (
          <option key={x.id} value={x.id}>
            {bilingual(x.name, x.nameRu)}
          </option>
        ))}
      </select>
      {props.withQuantity && (
        <input className="input w-16" aria-label="Quantity" inputMode="numeric" value={quantity} onChange={(ev) => setQuantity(ev.target.value)} />
      )}
      <button className="btn btn-primary px-2 py-0.5 text-xs" disabled={!chosen || link.isPending}>
        Add
      </button>
      <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => setOpen(false)}>
        Done
      </button>
    </form>
  );
}

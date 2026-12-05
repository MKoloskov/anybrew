import { useState } from 'react';
import { useBilingual } from '../lang';
import { trpc, type Out, type SchemaNode, type System } from '../trpc';
import { liveInterval } from '../live';
import { CarriedWeight, ColumnChooser, fieldColumns, PhoneColumns, Subtotal } from './InventoryColumns';
import { AddLink } from './LinksPanel';
import { AddOneOff } from './OneOff';
import { RichTextEditor, RichTextView } from './RichText';
import { PanelLink, SidePanel } from './SidePanel';
import { knowsChangeParts, type KnowsData } from './SpellsKnown';
import { entityMark, VisChip } from './Visibility';

type LinkRow = Out['entity']['links'][number];
type Overrides = { name?: string; nameRu?: string; values?: Record<string, unknown> };
/** What one owned item holds on its link (PLAN 4.2). The server checks the shape. */
export type OwnsData = { quantity?: number; equipped?: boolean; attuned?: boolean; container?: string; note?: string; overrides?: Overrides };
type ItemField = { id: string; label: string; type: string; options?: { value: string; label: string }[] };

const ownsOf = (l: LinkRow) => l.data as OwnsData;
const quantityOf = (l: LinkRow) => (typeof ownsOf(l).quantity === 'number' ? ownsOf(l).quantity! : 1);
/** The fields of an item that one copy may give its own value (the server allows the same types). */
const OVERRIDABLE = new Set(['text', 'longtext', 'richtext', 'number', 'boolean', 'select', 'list']);

function itemFields(nodes: readonly SchemaNode[]): ItemField[] {
  return nodes.flatMap((n) => {
    const node = n as unknown as { kind: string; children?: SchemaNode[] } & ItemField;
    if (node.kind === 'group') return itemFields(node.children ?? []);
    return OVERRIDABLE.has(node.type) && !(node as { serverOnly?: boolean }).serverOnly ? [node] : [];
  });
}

/**
 * The columns between the name and the end of a row. Counters come first; the item fields the DM
 * chose (weight, value…) follow them, on a wide screen only (`wide`): a phone shows them under the name.
 */
type Column = { key: string; label: string; width: string; wide?: boolean; cell: (l: LinkRow, ctx: CellContext) => React.ReactNode };
type CellContext = { canChange: boolean; editing: boolean; change: (l: LinkRow, data: Partial<Record<keyof OwnsData, unknown>>) => void };

const COLUMNS: Column[] = [
  { key: 'quantity', label: 'Qty', width: 'w-[5.5rem]', cell: (l, ctx) => <Quantity row={l} {...ctx} /> },
  {
    key: 'equipped',
    label: 'Equipped',
    width: 'w-14',
    cell: (l, ctx) => <Mark row={l} what="equipped" label="Equipped" {...ctx} />,
  },
  {
    key: 'attuned',
    label: 'Attuned',
    width: 'w-14',
    cell: (l, ctx) => <Mark row={l} what="attuned" label="Attuned" {...ctx} />,
  },
];
const GRID = `grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2`;

type Props = {
  system: System;
  entityId: string;
  systemId: string;
  /** May change the character: the counters work in Read mode too (PLAN 11.8). */
  canChange: boolean;
  editing: boolean;
};

/** The Inventory page of a character: its items grouped by container, with counters, notes and per-copy changes. */
export function Inventory({ system, entityId, systemId, canChange, editing }: Props) {
  const utils = trpc.useUtils();
  const links = trpc.entity.links.useQuery({ id: entityId }, { refetchInterval: liveInterval });
  // Which row has its "This copy" form open. Kept here and not in the row: a row that moves to
  // another container group is drawn anew, and an answer of the server that is older than the
  // last change can move it back for a moment, which closed the form under the user's hands.
  const [ownOpenId, setOwnOpenId] = useState<string | null>(null);
  const refresh = () => {
    void utils.entity.links.invalidate();
    void utils.entity.list.invalidate();
    void utils.entity.history.invalidate({ id: entityId });
  };
  const update = trpc.entity.updateLink.useMutation({
    // Counters answer at once; the server's answer follows with the refresh.
    onMutate: async ({ linkId, data }) => {
      // An answer that is on its way was asked before this change: it is dropped, so that it does not undo
      // what shows here at once. With live updates (task D1) such answers are on their way more often.
      await utils.entity.links.cancel({ id: entityId });
      utils.entity.links.setData({ id: entityId }, (old) =>
        old?.map((l) => {
          if (l.id !== linkId) return l;
          const next: Record<string, unknown> = { ...l.data };
          for (const [k, v] of Object.entries(data)) {
            if (v === null) delete next[k];
            else next[k] = v;
          }
          return { ...l, data: next };
        }),
      );
    },
    onError: (err) => alert(err.message),
    onSettled: refresh,
  });
  const unlink = trpc.entity.unlink.useMutation({ onSuccess: refresh });
  const [choosing, setChoosing] = useState(false);
  const columns: Column[] = [...COLUMNS, ...fieldColumns(system).map((c) => ({ ...c, wide: true }))];
  const change: CellContext['change'] = (l, data) => update.mutate({ linkId: l.id, data });

  const mine = (links.data ?? []).filter((l) => l.direction === 'out' && l.kind === 'owns' && l.other.typeKey === 'item');
  // The labels of overridden fields come from the item's own page, as far as the viewer may see it.
  const withValues = [...new Set(mine.filter((l) => Object.keys(ownsOf(l).overrides?.values ?? {}).length).map((l) => l.other.id))];
  const itemPages = trpc.useQueries((t) => withValues.map((id) => t.entity.get({ id })));
  const fieldsOf = new Map(withValues.map((id, i) => [id, itemFields((itemPages[i]?.data?.schema.groups ?? []) as SchemaNode[])]));

  const containers = [...new Set(mine.map((l) => ownsOf(l).container ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const groups = ['', ...containers]
    .map((c) => ({ container: c, rows: mine.filter((l) => (ownsOf(l).container ?? '') === c).sort((a, b) => a.other.name.localeCompare(b.other.name)) }))
    .filter((g) => g.rows.length);
  // An item opens in the side panel beside the sheet; the copy's own name and values head it.
  const panel = <SidePanel system={system} top={(id) => <CopyHead row={mine.find((l) => l.other.id === id)} fields={fieldsOf.get(id) ?? []} />} />;
  if (!mine.length && !canChange) return panel;
  const ctx: CellContext = { canChange, editing, change };

  return (
    <section className="card mb-3 p-3 text-sm" data-links="Items" data-inventory>
      <h3 className="mb-2 flex items-center gap-2 font-semibold">
        <span className="mr-auto">
          Items <span className="font-normal text-muted">· {mine.length}</span>
        </span>
        {system.role === 'dm' && (
          <button type="button" className="btn px-2 py-0.5 text-xs font-normal" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
            Columns…
          </button>
        )}
      </h3>
      {system.role === 'dm' && choosing && <ColumnChooser system={system} />}
      {!mine.length && <p className="muted mb-2">None yet.</p>}
      {mine.length > 0 && (
        <div className={`${GRID} border-b border-line pb-1 text-xs font-semibold tracking-wide text-muted uppercase`} aria-hidden>
          <span>Item</span>
          <span className="flex gap-x-2">
            {columns.map((c) => (
              <span key={c.key} className={`${c.width} text-center ${c.wide ? 'hidden sm:block' : ''}`} data-column={c.key}>
                {c.label}
              </span>
            ))}
          </span>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.container} data-container={g.container}>
          {g.container && (
            <div className="mt-3 mb-1 text-xs font-semibold tracking-wide text-muted uppercase" data-container-heading>
              {g.container}
              <Subtotal rows={g.rows} />
            </div>
          )}
          <ul className="divide-y divide-line">
            {g.rows.map((l) => (
              <ItemRow
                key={l.id}
                row={l}
                system={system}
                systemId={systemId}
                ctx={ctx}
                columns={columns}
                fields={fieldsOf.get(l.other.id) ?? []}
                containers={containers}
                ownOpen={ownOpenId === l.id}
                setOwnOpen={(open) => setOwnOpenId(open ? l.id : null)}
                onRemove={() =>
                  confirm(
                    l.other.oneOff
                      ? `Remove “${l.other.name}”? It is a one-off item, so it is deleted too; the DM can restore it from Deleted items.`
                      : `Remove “${l.other.name}” from this character? The item itself stays in the library.`,
                  ) && unlink.mutate({ linkId: l.id })
                }
              />
            ))}
          </ul>
        </div>
      ))}
      {mine.length > 0 && <CarriedWeight entityId={entityId} rows={mine} />}
      {canChange && editing && (
        <AddLink
          entityId={entityId}
          systemId={systemId}
          section={{ typeKey: 'item', kind: 'owns', title: 'Items' }}
          withQuantity
          taken={new Set(mine.map((l) => l.other.id))}
          onAdded={refresh}
        />
      )}
      {canChange && editing && <AddOneOff characterId={entityId} onAdded={refresh} />}
      {panel}
    </section>
  );
}

type RowProps = {
  row: LinkRow;
  system: System;
  systemId: string;
  ctx: CellContext;
  columns: Column[];
  fields: ItemField[];
  containers: string[];
  ownOpen: boolean;
  setOwnOpen: (open: boolean) => void;
  onRemove: () => void;
};

function ItemRow({ row: l, system, systemId, ctx, columns, fields, containers, ownOpen, setOwnOpen, onRemove }: RowProps) {
  const bilingual = useBilingual();
  const data = ownsOf(l);
  const own = data.overrides ?? {};
  const ownValues = Object.entries(own.values ?? {});
  const name = bilingual(own.name ?? l.other.name, own.nameRu ?? (own.name ? null : l.other.nameRu));
  const changed = !!own.name || !!own.nameRu || ownValues.length > 0;
  // Only the DM receives who can see the item; one players cannot see is tinted, with its chip.
  const secret = l.other.seenBy ? entityMark(system, l.other.seenBy) : null;
  const editable = ctx.canChange && ctx.editing;
  return (
    <li
      className={`py-1.5 ${secret ? 'secret-row -mx-1 rounded-md px-1' : ''}`}
      data-link={l.other.name}
      data-quantity={quantityOf(l)}
      data-equipped={data.equipped ? 'yes' : 'no'}
      data-attuned={data.attuned ? 'yes' : 'no'}
      data-container={data.container ?? ''}
      {...(l.other.oneOff ? { 'data-one-off': 'yes' } : {})}
      {...(own.name ? { 'data-own-name': own.name } : {})}
    >
      <div className={GRID}>
        <div className="min-w-0">
          <PanelLink id={l.other.id} href={`/s/${systemId}/items/${l.other.id}`} className="text-accent underline [overflow-wrap:anywhere]">
            {name}
          </PanelLink>
          {changed && (
            <span className="chip ml-1.5" data-own-copy title={own.name ? `Library item: ${l.other.name}` : 'Changed for this copy'}>
              this copy
            </span>
          )}
          {l.other.oneOff && (
            <span className="chip ml-1.5" data-one-off-mark>
              one-off
            </span>
          )}
          {secret && <VisChip mark={secret} className="ml-1.5" />}
          <PhoneColumns system={system} row={l} />
          {data.note && !editable && <div className="text-xs whitespace-pre-line text-muted" data-note>{data.note}</div>}
          {ownValues.length > 0 && (
            <div className="text-xs text-muted" data-own-values>
              {ownValues.map(([id, value]) => {
                const field = fields.find((f) => f.id === id);
                return (
                  <div key={id}>
                    <span className="font-medium">{field?.label ?? id}</span>
                    {field?.type === 'richtext' ? <RichTextView html={String(value)} glossary /> : `: ${shown(field, value)}`}
                    <span className="italic"> (this copy)</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="flex items-center gap-x-2">
          {columns.map((c) => (
            <div key={c.key} className={`${c.width} ${c.wide ? 'hidden sm:flex' : 'flex'} justify-center`}>
              {c.cell(l, ctx)}
            </div>
          ))}
        </div>
      </div>
      {editable && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <TextBox
            label={`Container of ${l.other.name}`}
            placeholder="Container"
            className="w-36"
            value={data.container ?? ''}
            list={containers}
            onSave={(v) => ctx.change(l, { container: v.trim() || null })}
          />
          <TextBox
            label={`Notes on ${l.other.name}`}
            placeholder="Notes"
            className="min-w-40 flex-1"
            value={data.note ?? ''}
            onSave={(v) => ctx.change(l, { note: v.trim() ? v : null })}
          />
          <button type="button" className="btn px-2 py-0.5 text-xs" aria-expanded={ownOpen} onClick={() => setOwnOpen(!ownOpen)}>
            {ownOpen ? 'Close this copy' : 'This copy…'}
          </button>
          <button type="button" className="btn px-2 py-0.5 text-xs" aria-label={`Remove ${l.other.name}`} onClick={onRemove}>
            ×
          </button>
        </div>
      )}
      {editable && ownOpen && <OwnCopy row={l} onSave={(overrides) => ctx.change(l, { overrides })} onClose={() => setOwnOpen(false)} />}
    </li>
  );
}

/** At the top of the side panel: what this copy has of its own, above the library item. */
function CopyHead({ row: l, fields }: { row: LinkRow | undefined; fields: ItemField[] }) {
  const bilingual = useBilingual();
  const own = l ? (ownsOf(l).overrides ?? {}) : {};
  const ownValues = Object.entries(own.values ?? {});
  if (!l || (!own.name && !own.nameRu && !ownValues.length)) return null;
  return (
    <section className="card m-4 mb-0 border-t-2 border-t-accent p-3 text-sm" data-panel-copy>
      <p className="label">This copy</p>
      {(own.name || own.nameRu) && (
        <h2 className="display text-xl" data-panel-copy-name>
          {bilingual(own.name ?? l.other.name, own.nameRu ?? (own.name ? null : l.other.nameRu))}
        </h2>
      )}
      {ownValues.map(([id, value]) => {
        const field = fields.find((f) => f.id === id);
        return (
          <div key={id} data-panel-copy-value={id}>
            <span className="font-medium">{field?.label ?? id}</span>
            {field?.type === 'richtext' ? <RichTextView html={String(value)} glossary /> : `: ${shown(field, value)}`}
          </div>
        );
      })}
      <p className="muted mt-1">Below: the library item “{l.other.name}”.</p>
    </section>
  );
}

function shown(field: ItemField | undefined, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.join(', ');
  if (field?.type === 'select') return field.options?.find((o) => o.value === value)?.label ?? String(value);
  return String(value);
}

function Quantity({ row: l, canChange, editing, change }: { row: LinkRow } & CellContext) {
  const n = quantityOf(l);
  const set = (next: number) => change(l, { quantity: Math.max(0, Math.min(9999, next)) });
  if (!canChange) return <span data-quantity-value>{n}</span>;
  return (
    <span className="flex items-center gap-0.5">
      <button type="button" className="btn size-7 px-0 py-0" aria-label={`Fewer ${l.other.name}`} disabled={n <= 0} onClick={() => set(n - 1)}>
        −
      </button>
      {editing ? (
        <input
          key={n}
          className="input w-10 px-1 py-0.5 text-center"
          inputMode="numeric"
          aria-label={`Quantity of ${l.other.name}`}
          defaultValue={n}
          onBlur={(ev) => {
            const v = Math.floor(Number(ev.target.value));
            if (Number.isFinite(v) && v !== n) set(v);
            else ev.target.value = String(n);
          }}
          onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
        />
      ) : (
        <span className="w-7 text-center tabular-nums" data-quantity-value>
          {n}
        </span>
      )}
      <button type="button" className="btn size-7 px-0 py-0" aria-label={`More ${l.other.name}`} disabled={n >= 9999} onClick={() => set(n + 1)}>
        +
      </button>
    </span>
  );
}

function Mark({ row: l, what, label, canChange, change }: { row: LinkRow; what: 'equipped' | 'attuned'; label: string } & CellContext) {
  const on = ownsOf(l)[what] === true;
  return (
    <input
      type="checkbox"
      className="size-4 cursor-pointer accent-accent disabled:cursor-default"
      aria-label={`${label}: ${l.other.name}`}
      checked={on}
      disabled={!canChange}
      onChange={() => change(l, { [what]: on ? null : true })}
    />
  );
}

/** A one-line text that saves when the cursor leaves it, like the fields of the sheet. */
function TextBox(props: { label: string; placeholder: string; className: string; value: string; list?: string[]; onSave: (v: string) => void }) {
  const listId = props.list ? `containers-${props.label.replace(/\W+/g, '-')}` : undefined;
  return (
    <>
      <input
        key={props.value}
        className={`input py-0.5 ${props.className}`}
        aria-label={props.label}
        placeholder={props.placeholder}
        defaultValue={props.value}
        list={listId}
        maxLength={props.list ? 80 : 2000}
        onBlur={(ev) => ev.target.value !== props.value && props.onSave(ev.target.value)}
        onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
      />
      {props.list && (
        <datalist id={listId}>
          {props.list.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      )}
    </>
  );
}

/**
 * What differs for this one copy: its own name and its own values of the item's fields.
 * An empty box means the library value. The library item itself is not changed.
 */
function OwnCopy({ row: l, onSave, onClose }: { row: LinkRow; onSave: (o: Overrides | null) => void; onClose: () => void }) {
  const item = trpc.entity.get.useQuery({ id: l.other.id });
  const own = ownsOf(l).overrides ?? {};
  const [name, setName] = useState(own.name ?? '');
  const [nameRu, setNameRu] = useState(own.nameRu ?? '');
  const [values, setValues] = useState<Record<string, unknown>>(own.values ?? {});
  if (!item.data) return <p className="muted mt-2">Loading…</p>;
  const fields = itemFields(item.data.schema.groups as SchemaNode[]);
  const library = item.data.values as Record<string, unknown>;
  const set = (id: string, v: unknown) => setValues((old) => ({ ...old, [id]: v }));
  const input = (f: ItemField) => {
    const v = values[f.id];
    const label = `Own ${f.label}`;
    const placeholder = library[f.id] !== undefined && f.type !== 'richtext' ? shown(f, library[f.id]) : 'Library value';
    switch (f.type) {
      case 'number':
        return (
          <input
            className="input"
            inputMode="decimal"
            aria-label={label}
            placeholder={placeholder}
            value={v === undefined || v === null ? '' : String(v)}
            onChange={(ev) => set(f.id, ev.target.value)}
          />
        );
      case 'boolean':
      case 'select': {
        const options = f.type === 'boolean' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] : (f.options ?? []);
        return (
          <select className="input" aria-label={label} value={v === undefined || v === null ? '' : String(v)} onChange={(ev) => set(f.id, ev.target.value)}>
            <option value="">Library value{library[f.id] !== undefined ? ` (${shown(f, library[f.id])})` : ''}</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        );
      }
      case 'list':
        return (
          <input
            className="input"
            aria-label={label}
            placeholder={placeholder}
            value={Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : ''}
            onChange={(ev) => set(f.id, ev.target.value)}
          />
        );
      case 'longtext':
        return <textarea className="input" rows={3} aria-label={label} placeholder={placeholder} value={typeof v === 'string' ? v : ''} onChange={(ev) => set(f.id, ev.target.value)} />;
      case 'richtext':
        return (
          <div className="input p-0">
            <RichTextEditor value={typeof v === 'string' ? v : ''} disabled={false} label={label} onSave={(html) => set(f.id, html)} onChange={(html) => set(f.id, html)} />
          </div>
        );
      default:
        return <input className="input" aria-label={label} placeholder={placeholder} value={typeof v === 'string' ? v : ''} onChange={(ev) => set(f.id, ev.target.value)} />;
    }
  };
  /** The typed boxes as the values the server checks; an empty box is no override. */
  const save = () => {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.id];
      if (v === undefined || v === null || v === '') continue;
      if (f.type === 'number') {
        const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
        if (Number.isFinite(n)) out[f.id] = n;
      }
      else if (f.type === 'boolean') out[f.id] = v === true || v === 'true';
      else if (f.type === 'list')
        out[f.id] = Array.isArray(v) ? v : String(v).split(',').map((s) => s.trim()).filter(Boolean);
      else out[f.id] = v;
    }
    onSave({ ...(name.trim() ? { name: name.trim() } : {}), ...(nameRu.trim() ? { nameRu: nameRu.trim() } : {}), values: out });
    onClose();
  };
  return (
    <form
      className="mt-2 grid gap-2 rounded-md border border-line bg-surface-2 p-2 sm:grid-cols-2"
      data-own-copy-form
      onSubmit={(ev) => {
        ev.preventDefault();
        save();
      }}
    >
      <p className="text-xs text-muted sm:col-span-2">Only this copy changes; the library item “{l.other.name}” stays as it is. An empty box keeps the library value.</p>
      <label className="text-xs">
        <span className="label">Own name</span>
        <input className="input" aria-label="Own name" placeholder={l.other.name} value={name} maxLength={200} onChange={(ev) => setName(ev.target.value)} />
      </label>
      <label className="text-xs">
        <span className="label">Own Russian name</span>
        <input className="input" aria-label="Own Russian name" placeholder={l.other.nameRu ?? ''} value={nameRu} maxLength={200} onChange={(ev) => setNameRu(ev.target.value)} />
      </label>
      {fields.map((f) => (
        <div key={f.id} className={`text-xs ${f.type === 'richtext' || f.type === 'longtext' ? 'sm:col-span-2' : ''}`}>
          <span className="label">{f.label}</span>
          {input(f)}
        </div>
      ))}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <button className="btn btn-primary px-2 py-0.5 text-xs">Save this copy</button>
        <button
          type="button"
          className="btn px-2 py-0.5 text-xs"
          onClick={() => {
            onSave(null);
            onClose();
          }}
        >
          Back to the library item
        </button>
        <button type="button" className="btn px-2 py-0.5 text-xs" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A logged change of a link, in words, for the History of the character. */
export function linkChangeText(name: string | null, oldValue: unknown, newValue: unknown): string {
  const what = name ? `“${name}”` : 'a link';
  const before = (oldValue as { data?: OwnsData } | null)?.data;
  const after = (newValue as { data?: OwnsData } | null)?.data;
  if (!oldValue) return `added ${what}`;
  if (!newValue) return `removed ${what}`;
  const a = before ?? {};
  const b = after ?? {};
  const parts: string[] = [];
  const text = (v: unknown) => (v === undefined || v === null || v === '' ? '(none)' : String(v));
  if ((a.quantity ?? 1) !== (b.quantity ?? 1)) parts.push(`quantity ${a.quantity ?? 1} → ${b.quantity ?? 1}`);
  if (!!a.equipped !== !!b.equipped) parts.push(b.equipped ? 'equipped' : 'not equipped');
  if (!!a.attuned !== !!b.attuned) parts.push(b.attuned ? 'attuned' : 'not attuned');
  if ((a.container ?? '') !== (b.container ?? '')) parts.push(`container ${text(a.container)} → ${text(b.container)}`);
  if ((a.note ?? '') !== (b.note ?? '')) parts.push(`notes ${text(a.note)} → ${text(b.note)}`);
  if ((a.overrides?.name ?? '') !== (b.overrides?.name ?? '')) parts.push(`own name ${text(a.overrides?.name)} → ${text(b.overrides?.name)}`);
  if ((a.overrides?.nameRu ?? '') !== (b.overrides?.nameRu ?? '')) parts.push(`own Russian name ${text(a.overrides?.nameRu)} → ${text(b.overrides?.nameRu)}`);
  const va = a.overrides?.values ?? {};
  const vb = b.overrides?.values ?? {};
  const changedFields = [...new Set([...Object.keys(va), ...Object.keys(vb)])].filter((k) => JSON.stringify(va[k]) !== JSON.stringify(vb[k]));
  if (changedFields.length) parts.push(`own values of ${changedFields.join(', ')}`);
  // A known spell's own data (S4).
  parts.push(...knowsChangeParts(a as KnowsData, b as KnowsData));
  // Any other change of the data (links of other kinds).
  if (!parts.length) parts.push('its data');
  return `changed ${what}: ${parts.join('; ')}`;
}

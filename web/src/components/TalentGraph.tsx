import type { KeyboardEvent } from 'react';

/** The part of a talent the graph needs. */
export type GraphTalent = {
  id: string;
  name: string;
  type: string;
  cost: number;
  tier: number | null;
  requires: string[];
  anyOfTree: number;
};
export type TalentState = 'taken' | 'available' | 'locked';

const W = 184; // node width
const H = 64; // node height
const GAP_X = 20;
const GAP_Y = 44;
const PAD = 12;

export type Layout<T extends GraphTalent = GraphTalent> = {
  width: number;
  height: number;
  nodes: { talent: T; x: number; y: number }[];
  /** A line from a prerequisite (above) to the talent that requires it (below). */
  edges: { from: string; to: string; d: string }[];
};

/**
 * Places a tree's talents in rows, one row per tier from the lowest tier up. A talent without a tier,
 * or one whose prerequisite sits in its own row or lower, goes one row below its lowest-placed
 * prerequisite, so every line runs downwards. Within a row the talents are ordered by the mean position
 * of their prerequisites (fewer crossing lines), otherwise in the order of the note.
 * Prerequisites in another tree have no line here.
 */
export function layoutTree<T extends GraphTalent>(talents: T[]): Layout<T> {
  const inTree = new Map(talents.map((t) => [t.id, t]));
  const order = new Map(talents.map((t, i) => [t.id, i]));
  const tiers = [...new Set(talents.map((t) => t.tier).filter((n): n is number => n !== null))].sort((a, b) => a - b);
  const tierRow = new Map(tiers.map((n, i) => [n, i]));

  const row = new Map<string, number>();
  const visiting = new Set<string>();
  const place = (t: T): number => {
    const known = row.get(t.id);
    if (known !== undefined) return known;
    if (visiting.has(t.id)) return 0; // a loop in the note: break it here
    visiting.add(t.id);
    let r = t.tier !== null ? tierRow.get(t.tier)! : 0;
    for (const id of t.requires) {
      const p = inTree.get(id);
      if (p) r = Math.max(r, place(p) + 1);
    }
    visiting.delete(t.id);
    row.set(t.id, r);
    return r;
  };
  talents.forEach(place);

  const rows: T[][] = [];
  for (const t of talents) (rows[row.get(t.id)!] ??= []).push(t);
  const filled = rows.filter((r) => r && r.length);

  const x = new Map<string, number>(); // column index within the row, for ordering the next rows
  for (const r of filled) {
    const key = (t: T) => {
      const xs = t.requires.filter((id) => x.has(id)).map((id) => x.get(id)!);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    const keyed = r.map((t) => ({ t, k: key(t) }));
    // Talents with prerequisites sort by them; those without keep their place in the note among themselves.
    keyed.sort((a, b) => {
      if (a.k !== null && b.k !== null && a.k !== b.k) return a.k - b.k;
      return order.get(a.t.id)! - order.get(b.t.id)!;
    });
    r.splice(0, r.length, ...keyed.map((e) => e.t));
    const offset = (Math.max(...filled.map((q) => q.length)) - r.length) / 2;
    r.forEach((t, i) => x.set(t.id, i + offset));
  }

  const widest = Math.max(1, ...filled.map((r) => r.length));
  const width = PAD * 2 + widest * W + (widest - 1) * GAP_X;
  const height = PAD * 2 + filled.length * H + Math.max(0, filled.length - 1) * GAP_Y;
  const nodes = filled.flatMap((r, ri) => r.map((t) => ({ talent: t, x: PAD + x.get(t.id)! * (W + GAP_X), y: PAD + ri * (H + GAP_Y) })));
  const at = new Map(nodes.map((n) => [n.talent.id, n]));
  const edges = nodes.flatMap((n) =>
    n.talent.requires
      .filter((id) => at.has(id))
      .map((id) => {
        const p = at.get(id)!;
        const [x1, y1, x2, y2] = [p.x + W / 2, p.y + H, n.x + W / 2, n.y];
        const bend = (y2 - y1) / 2;
        return { from: id, to: n.talent.id, d: `M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}` };
      }),
  );
  return { width, height, nodes, edges };
}

/** Splits a name into at most two lines that fit a node, ending with "…" when it is cut. */
function nameLines(name: string, max = 20): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of name.split(/\s+/)) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= max) line += ' ' + word;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  const cut = lines.length > 2 || lines.some((l) => l.length > max);
  const out = lines.slice(0, 2).map((l) => (l.length > max ? l.slice(0, max - 1) + '…' : l));
  if (cut && !out[out.length - 1]!.endsWith('…')) out[out.length - 1] = out[out.length - 1]!.slice(0, max - 1) + '…';
  return out;
}

const STATE_LABEL: Record<TalentState, string> = { taken: 'taken', available: 'can be taken', locked: 'locked' };

/** The state mark in the node's corner: a filled tick (taken), an open ring (available), a padlock (locked). */
function StateMark({ state, x, y }: { state: TalentState; x: number; y: number }) {
  if (state === 'taken')
    return (
      <g transform={`translate(${x},${y})`}>
        <circle r={7} className="fill-accent" />
        <path d="M-3.5,0 L-1,2.5 L3.5,-2.5" className="fill-none stroke-accent-ink" strokeWidth={1.8} />
      </g>
    );
  if (state === 'available')
    return <circle cx={x} cy={y} r={6} className="fill-none stroke-emerald-600 dark:stroke-emerald-400" strokeWidth={2} />;
  return (
    <g transform={`translate(${x},${y})`} className="fill-none stroke-muted" strokeWidth={1.5}>
      <rect x={-4.5} y={-1.5} width={9} height={7} rx={1} />
      <path d="M-2.5,-1.5 V-3.5 A2.5,2.5 0 0 1 2.5,-3.5 V-1.5" />
    </g>
  );
}

type Props<T extends GraphTalent> = {
  talents: T[];
  state: (t: T) => TalentState;
  /** Shown faint: the filter does not pick it. */
  faded: (t: T) => boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
};

/** One talent tree drawn as a graph; a wide tree scrolls sideways inside its own box. */
export function TalentGraph<T extends GraphTalent>({ talents, state, faded, selected, onSelect }: Props<T>) {
  const layout = layoutTree(talents);
  const taken = new Set(talents.filter((t) => state(t) === 'taken').map((t) => t.id));
  const name = new Map(talents.map((t) => [t.id, t.name]));
  const choose = (id: string) => onSelect(selected === id ? null : id);
  const onKey = (e: KeyboardEvent, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(id);
    }
  };

  return (
    // contain: inline-size keeps the wide drawing from widening the page; the box scrolls instead.
    <div data-talent-graph className="max-w-full overflow-x-auto rounded-md border border-line [contain:inline-size]">
      <svg width={layout.width} height={layout.height} className="block" role="group" aria-label="Talent graph">
        {layout.edges.map((e) => (
          <path
            key={`${e.from}>${e.to}`}
            d={e.d}
            data-edge={`${name.get(e.from)} > ${name.get(e.to)}`}
            className={`fill-none ${taken.has(e.from) ? 'stroke-accent' : 'stroke-line'}`}
            strokeWidth={taken.has(e.from) ? 2 : 1.5}
          />
        ))}
        {layout.nodes.map(({ talent: t, x, y }) => {
          const s = state(t);
          const isSelected = selected === t.id;
          const lines = nameLines(t.name);
          const facts = [`${t.cost} PP`, t.type].filter(Boolean).join(' · ');
          const outside = t.requires.some((id) => !name.has(id));
          return (
            <g
              key={t.id}
              role="button"
              tabIndex={0}
              aria-pressed={isSelected}
              aria-label={`${t.name}, ${facts}, ${STATE_LABEL[s]}${t.anyOfTree ? `, needs any ${t.anyOfTree} talents of this tree` : ''}`}
              data-talent={t.name}
              data-state={s}
              data-any={t.anyOfTree || undefined}
              data-selected={isSelected ? '' : undefined}
              className={`group cursor-pointer outline-none ${faded(t) ? 'opacity-35' : s === 'locked' ? 'opacity-75' : ''}`}
              transform={`translate(${x},${y})`}
              onClick={() => choose(t.id)}
              onKeyDown={(e) => onKey(e, t.id)}
            >
              <title>{t.name}</title>
              {/* The ring of the chosen or focused node. */}
              <rect
                x={-4}
                y={-4}
                width={W + 8}
                height={H + 8}
                rx={7}
                className={`fill-none ${isSelected ? 'stroke-accent' : 'stroke-transparent group-focus-visible:stroke-accent'}`}
                strokeWidth={2}
              />
              <rect
                width={W}
                height={H}
                rx={s === 'taken' ? 5 : 4}
                className={
                  s === 'taken'
                    ? 'fill-accent/15 stroke-accent'
                    : s === 'available'
                      ? 'fill-surface stroke-emerald-600 group-hover:fill-surface-2 dark:stroke-emerald-400'
                      : 'fill-surface-2 stroke-muted'
                }
                strokeWidth={s === 'taken' ? 2.5 : 1.5}
                strokeDasharray={s === 'locked' ? '5 4' : undefined}
              />
              {lines.map((l, i) => (
                <text key={i} x={10} y={20 + i * 16} className="fill-fg text-[13px] font-semibold">
                  {l}
                </text>
              ))}
              <text x={10} y={H - 10} className="fill-muted text-xs">
                {facts}
              </text>
              <StateMark state={s} x={W - 13} y={13} />
              {(t.anyOfTree > 0 || outside) && (
                <g>
                  <rect x={W - 62} y={H - 22} width={54} height={16} rx={8} className="fill-surface stroke-accent" strokeWidth={1} />
                  <text x={W - 35} y={H - 10} textAnchor="middle" className="fill-accent text-[11px] font-medium">
                    {t.anyOfTree > 0 ? `any ${t.anyOfTree}` : 'other tree'}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

import { liveInterval } from './live';
import { trpc, type Entity, type Out } from './trpc';

// What the two spell pages of a character share (task U12): the spells it knows, the limits of
// today's list, and the spell slots of the sheet.

export type LinkRow = Out['entity']['links'][number];
/** What one known spell holds on its link. The server checks the shape (spells-known.ts). */
export type KnowsData = { known?: boolean; memorized?: boolean; source?: string; note?: string; cast?: number[] };
export type DayView = Out['spells']['memorization'];
export type DayLimit = DayView['limits'][number];

export const knowsOf = (l: LinkRow) => l.data as KnowsData;

/** 1 → "1st", 2 → "2nd", 11 → "11th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const end = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${end}`;
}

export const circleName = (n: number | null) => (n === null ? 'Other' : n === 0 ? 'Cantrips' : `${ordinal(n)} circle`);

/** The spell slot pools of the Spellcasting module (the server knows the same ids). */
const SLOT_FIELD = /^slots_([1-9])$/;

export type SlotPool = { circle: number; fieldId: string; free: number; max: number };

/** The spell slots the viewer received with the sheet, by circle; a circle without a maximum is not among them. */
export function slotPools(e: Entity): SlotPool[] {
  const out: SlotPool[] = [];
  for (const [fieldId, value] of Object.entries(e.values)) {
    const m = SLOT_FIELD.exec(fieldId);
    const pool = value && typeof value === 'object' ? (value as { cur?: unknown; max?: unknown }) : null;
    if (!m || !pool || typeof pool.max !== 'number' || pool.max <= 0) continue;
    out.push({ circle: Number(m[1]), fieldId, max: pool.max, free: typeof pool.cur === 'number' ? Math.max(0, Math.min(pool.cur, pool.max)) : 0 });
  }
  return out.sort((a, b) => a.circle - b.circle);
}

/** The words of the refusal at the limit, as the server says them (memorization.ts). */
export function limitMessage(limit: DayLimit): string {
  const whose = limit.mode === 'own' || !limit.name ? '' : ` as ${limit.name}`;
  return `The limit is reached: this character can memorize ${limit.limit} ${limit.limit === 1 ? 'spell' : 'spells'}${whose} for a day. Untick another spell first.`;
}

/**
 * The spells a character knows, by circle and name, and for its owner and the DM the limits of
 * today's list. `onList` tells whether a spell is on the Memorization page today.
 */
export function useKnownSpells(e: Entity) {
  const links = trpc.entity.links.useQuery({ id: e.id }, { refetchInterval: liveInterval });
  const day = trpc.spells.memorization.useQuery({ id: e.id }, { enabled: e.canEdit, refetchInterval: liveInterval });
  const spells = (links.data ?? [])
    .filter((l) => l.direction === 'out' && l.kind === 'knows' && l.other.typeKey === 'spell')
    .sort((a, b) => (a.other.info.circle ?? 99) - (b.other.info.circle ?? 99) || a.other.name.localeCompare(b.other.name));
  const info = new Map((day.data?.spells ?? []).map((s) => [s.linkId, s]));
  /** A spell of a class that does not prepare: on the list every day, without a tick. */
  const always = (l: LinkRow) => info.get(l.id)?.always === true;
  const limitOf = (l: LinkRow) => day.data?.limits.find((x) => x.key === info.get(l.id)?.limit);
  const onList = (l: LinkRow) => l.other.info.circle === 0 || always(l) || knowsOf(l).memorized === true;
  return { spells, loaded: links.isSuccess, limits: day.data?.limits ?? [], always, limitOf, onList };
}

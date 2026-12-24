// Choices inside an ability (task C7, PLAN 13.3 decision 2, Class-abilities-plan.md 4.2 and 5).
//
// A feature can ask for a choice: "Choose from" (its own options, feats of the library, spells of the
// library, or a typed text) and "Choose how many".
// - An option is a feature of its own, tied to its parent by a link `option_of` (option → parent).
// - What a character chose is recorded per `has` link of the ability (one per level gained): a chosen
//   option, feat or spell is a link `chose` from the character to that library entry, whose data names
//   the ability link it belongs to (`of`); a typed choice is the text `choice` in the data of the
//   ability's own link.
// The kind `chose` is neither `knows` nor `has`: a chosen spell is not a known spell (Spells Known and
// Memorization read `knows` only), and a chosen option or feat is not a row of the ability pages.
// Only the DM sets, changes and removes choices. Each change is logged on the character.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import type { DB } from './db';
import { changes, entities, links } from './db/schema';
import { recordChoice, recordLinkUndo } from './progression';
import { logChange, writeLinkData } from './routers/entity';
import { CHOOSE_FROM, CHOSE, FEAT_TYPE, LINK_KIND, OPTION_OF, type ChooseFrom } from './schemas/library';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type EntityRow = typeof entities.$inferSelect;
type LinkRow = typeof links.$inferSelect;
type Data = Record<string, unknown>;

export { CHOSE, OPTION_OF };
const HAS = LINK_KIND.feature!;
/** In the data of a `chose` link: the id of the `has` link of the ability it belongs to. */
export const OF = 'of';
/** In the data of a `has` link: the typed choice. */
export const CHOICE_TEXT = 'choice';
export const MAX_CHOICES = 20;
export const MAX_CHOICE_TEXT = 200;

const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const sameText = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

export type Choose = { count: number; from: ChooseFrom; label: string | null };

/** The choice a feature asks for, from its values; null when it asks for none. "Choose how many" left empty is one. */
export function chooseOf(values: Data): Choose | null {
  const from = CHOOSE_FROM.find((c) => c.value === values.choose_from)?.value;
  if (!from) return null;
  const n = typeof values.choose_count === 'number' && Number.isFinite(values.choose_count) ? Math.floor(values.choose_count) : 1;
  return { count: Math.min(MAX_CHOICES, Math.max(1, n)), from, label: text(values.choose_label) || null };
}

/** The ids of the features of a System that are options of another feature. */
export function optionIds(db: DB | Tx, systemId: string): Set<string> {
  return new Set(db.select({ fromId: links.fromId }).from(links).where(and(eq(links.systemId, systemId), eq(links.kind, OPTION_OF))).all().map((l) => l.fromId));
}

/** The options of a feature that are not deleted, by name. */
export function optionsOf(db: DB | Tx, parent: EntityRow): EntityRow[] {
  const out: EntityRow[] = [];
  for (const l of db.select().from(links).where(and(eq(links.toId, parent.id), eq(links.kind, OPTION_OF))).all()) {
    const option = db.select().from(entities).where(and(eq(entities.id, l.fromId), isNull(entities.deletedAt))).get();
    if (option && option.systemId === parent.systemId && option.typeKey === 'feature') out.push(option);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Checks a new `option_of` link: both ends are features, an option has one parent, and options do not
 * nest (an option has no options, a parent is not an option).
 */
export function checkOptionOf(db: DB | Tx, from: EntityRow, to: EntityRow): void {
  if (from.typeKey !== 'feature' || to.typeKey !== 'feature') throw bad('An option and what it is an option of are both features');
  if (from.id === to.id) throw bad('A feature is not an option of itself');
  const options = optionIds(db, from.systemId);
  if (options.has(from.id)) throw bad('This feature is an option of another feature already');
  if (options.has(to.id)) throw bad('An option has no options of its own');
  if (db.select({ id: links.id }).from(links).where(and(eq(links.toId, from.id), eq(links.kind, OPTION_OF))).get()) throw bad('A feature with options is not an option itself');
}

/** What can be chosen inside an ability: its options, the feats or the spells of the System, by name. Nothing for a typed text. */
export function candidatesOf(db: DB | Tx, feature: EntityRow, choose: Choose): EntityRow[] {
  if (choose.from === 'text') return [];
  if (choose.from === 'options') return optionsOf(db, feature);
  const typeKey = choose.from === 'spell' ? 'spell' : 'feature';
  return db
    .select()
    .from(entities)
    .where(and(eq(entities.systemId, feature.systemId), eq(entities.typeKey, typeKey), isNull(entities.deletedAt)))
    .all()
    .filter((e) => choose.from === 'spell' || sameText(e.values.ftype, FEAT_TYPE))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The `chose` links of a character that belong to one of its ability links. */
export function choiceLinks(db: DB | Tx, characterId: string, abilityLinkId: string): LinkRow[] {
  return db
    .select()
    .from(links)
    .where(and(eq(links.fromId, characterId), eq(links.kind, CHOSE)))
    .all()
    .filter((l) => l.data[OF] === abilityLinkId);
}

/** The ability link of a character and its feature, or a refusal for any other link. */
export function abilityOf(db: DB | Tx, link: LinkRow, from: EntityRow): EntityRow {
  const feature = db.select().from(entities).where(and(eq(entities.id, link.toId), isNull(entities.deletedAt))).get();
  if (link.kind !== HAS || from.typeKey !== 'character' || !feature || feature.typeKey !== 'feature') throw bad('Only a feature of a character holds a choice');
  return feature;
}

function addChoice(tx: Tx, row: EntityRow, ability: LinkRow, toId: string, userId: string, id: string): void {
  const data = { [OF]: ability.id };
  tx.insert(links).values({ id, systemId: row.systemId, fromId: row.id, kind: CHOSE, toId, data, createdAt: Date.now() }).run();
  const changeId = logChange(tx, row, userId, 'link', id, null, { kind: CHOSE, toId, data });
  recordChoice(tx, row, toId, ability.toId, true, userId, changeId);
}

/**
 * Sets what was chosen inside one ability of a character: `picks` are the chosen options, feats or
 * spells, as a whole (what is not named any more is removed), `text` the typed choice. More than the
 * ability lets choose is refused, and so is the same entry twice. Each added and each removed entry
 * is a logged change of its own, and so is a changed text.
 */
export function setChoices(tx: Tx, row: EntityRow, ability: LinkRow, feature: EntityRow, input: { picks: string[]; text: string | null }, userId: string, newId: () => string): void {
  const choose = chooseOf(feature.values);
  const typed = text(input.text) || null;
  if (new Set(input.picks).size !== input.picks.length) throw bad('The same entry cannot be chosen twice under one ability');
  if (!choose && (input.picks.length || typed)) throw bad('This ability asks for no choice');
  if (choose?.from === 'text' && input.picks.length) throw bad('This ability asks for a typed choice, not for an entry of the library');
  if (choose && choose.from !== 'text' && typed) throw bad('This ability asks for an entry of the library, not for a typed choice');
  if (choose && input.picks.length > choose.count) throw bad(`This ability lets you choose ${choose.count}, not ${input.picks.length}`);
  const current = choiceLinks(tx, row.id, ability.id);
  const kept = new Set(current.map((l) => l.toId));
  const fresh = input.picks.filter((id) => !kept.has(id));
  if (fresh.length) {
    const allowed = new Set(candidatesOf(tx, feature, choose!).map((e) => e.id));
    if (fresh.some((id) => !allowed.has(id))) throw bad('This cannot be chosen here: it is not one of what the ability offers');
  }
  const wanted = new Set(input.picks);
  for (const l of current) if (!wanted.has(l.toId)) removeChoice(tx, row, l, ability.toId, userId, false);
  for (const id of fresh) addChoice(tx, row, ability, id, userId, newId());
  const stored = text(ability.data[CHOICE_TEXT]) || null;
  if (typed !== stored) {
    const { [CHOICE_TEXT]: _old, ...rest } = ability.data;
    writeLinkData(tx, row, ability, typed === null ? rest : { ...rest, [CHOICE_TEXT]: typed }, userId);
  }
}

function removeChoice(tx: Tx, row: EntityRow, link: LinkRow, featureId: string | null, userId: string, undone: boolean): void {
  tx.delete(links).where(eq(links.id, link.id)).run();
  const changeId = logChange(tx, row, userId, 'link', link.id, { kind: link.kind, toId: link.toId, data: link.data }, null);
  if (!undone) return recordChoice(tx, row, link.toId, featureId, false, userId, changeId);
  // Taken back in History: the entry of the choosing is marked as undone, and no "removed" entry is written.
  for (const c of tx.select({ id: changes.id, oldValue: changes.oldValue }).from(changes).where(and(eq(changes.entityId, row.id), eq(changes.target, 'link'), eq(changes.key, link.id))).all())
    if (c.oldValue === null) recordLinkUndo(tx, row.id, c.id);
}

/**
 * Removes the choices of an ability link that is about to go: with the "×" of its row, or (`undone`)
 * because History takes the adding of the ability back.
 */
export function removeChoicesOf(tx: Tx, row: EntityRow, ability: LinkRow, userId: string, undone: boolean): void {
  if (ability.kind !== HAS) return;
  for (const l of choiceLinks(tx, row.id, ability.id)) removeChoice(tx, row, l, ability.toId, userId, undone);
}

type Change = { id: number; target: string; key: string | null; oldValue: unknown; newValue: unknown };
type Logged = { kind?: unknown; toId?: unknown; data?: Data } | null;

const isChoice = (v: unknown) => (v as Logged)?.kind === CHOSE;
/** Whether a logged change is the choosing of an entry, or the removing of one. */
export const isChoiceChange = (c: { target: string; oldValue: unknown; newValue: unknown }) =>
  c.target === 'link' && ((c.oldValue === null && isChoice(c.newValue)) || (c.newValue === null && isChoice(c.oldValue)));

/**
 * Whether History can take a choice back: a choosing while its link is there; a removing while the
 * link is gone and the ability it belonged to is still on the character. `live` are the ids of the
 * links of the character.
 */
export function canUndoChoice(c: { target: string; key: string | null; oldValue: unknown; newValue: unknown }, live: Set<string>): boolean {
  if (!c.key || !isChoiceChange(c)) return false;
  if (c.oldValue === null) return live.has(c.key);
  const of = (c.oldValue as Logged)?.data?.[OF];
  return !live.has(c.key) && typeof of === 'string' && live.has(of);
}

/** History takes back the choosing of an entry (the link goes) or its removing (the link comes back, under the same rules as a new choice). */
export function undoChoice(tx: Tx, row: EntityRow, change: Change, userId: string): void {
  const linkId = change.key!;
  if (change.oldValue === null) {
    const link = tx.select().from(links).where(eq(links.id, linkId)).get();
    if (!link || link.fromId !== row.id || link.kind !== CHOSE) throw bad('This choice is no longer on the character');
    tx.delete(links).where(eq(links.id, link.id)).run();
    logChange(tx, row, userId, 'link', link.id, { kind: link.kind, toId: link.toId, data: link.data }, null);
    recordLinkUndo(tx, row.id, change.id);
    return;
  }
  const old = change.oldValue as { toId?: unknown; data?: Data };
  const of = old.data?.[OF];
  const ability = typeof of === 'string' ? tx.select().from(links).where(eq(links.id, of)).get() : undefined;
  if (!ability || ability.fromId !== row.id || ability.kind !== HAS) throw bad('The ability of this choice is no longer on the character');
  if (tx.select({ id: links.id }).from(links).where(eq(links.id, linkId)).get()) throw bad('This choice is on the character again already');
  const feature = abilityOf(tx, ability, row);
  const choose = chooseOf(feature.values);
  const current = choiceLinks(tx, row.id, ability.id);
  if (typeof old.toId !== 'string' || !choose || !candidatesOf(tx, feature, choose).some((e) => e.id === old.toId)) throw bad('This can no longer be chosen under its ability');
  if (current.some((l) => l.toId === old.toId)) throw bad('This is chosen under its ability already');
  if (current.length >= choose.count) throw bad(`The ability lets you choose ${choose.count}: take one of its choices away first`);
  addChoice(tx, row, ability, old.toId, userId, linkId);
}

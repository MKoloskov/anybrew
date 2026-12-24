import { TRPCError } from '@trpc/server';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { canUndoChoice, CHOICE_TEXT, CHOSE, checkOptionOf, chooseOf, isChoiceChange, OF, OPTION_OF, optionIds, removeChoicesOf, undoChoice } from '../choices';
import { checkHasData, GAINED_KEYS, isFeatureOfCharacter } from '../class-abilities';
import { abilityFinder, cleanValues, importAbility, reviewAbility, upsertEntity } from '../class-import';
import { classFills, fillableFields, filledBy, fillsOf, proposeFills } from '../class-fills';
import { classText } from '../classText';
import { CLASS_MODULE, classFile, classPicks, featureKey, parseSaves, picksOf, tableRowFor, type ClassPick } from '../classes';
import type { DB } from '../db';
import { campaigns, changes, entities, files, links, members, systems, translations, users, type ChangeTarget } from '../db/schema';
import { combatView, fitsModifiers } from '../combat';
import { evaluate, type Tables } from '../formula';
import { linkDataFor, nextLinkData } from '../inventory';
import { checkLinkDataSize } from '../limits';
import { checkCounterData, counterOf, isRest, OWN_MAX, undoRest, USED } from '../limited-uses';
import { checkPrepared, checkToday, PREPARED, preparedRule } from '../memorization';
import { itemColumnValues } from '../inventory-columns';
import { searchInfo, spellInfo } from '../list-info';
import { cleanMultiselect, fitsMultiselect } from '../multiselect';
import { hasMention, indexMentions, keepHiddenMentions, mapLinkTexts, mentionResolver, ownMentions, resolveChange, settleField, type MentionResolver } from '../mentions';
import { CHARACTER, checkOwner } from '../owners';
import { previewOf } from '../preview';
import { recordField, recordLink, recordLinkUndo, recordUndo } from '../progression';
import { hasSecret, keepHiddenBlocks, keepLinkSecrets, mapLinkSecrets, readChange, secretReader } from '../secrets';
import { checkListLink, listsFor } from '../spell-lists';
import { KNOWS, knownSpellInfo, spellsPageOpen } from '../spells-known';
import { cleanHtml, htmlToText } from '../richtext';
import { effectiveSchema, getSchema, listModules, listSchemas } from '../schemas';
import { CARD_FIELDS, type CardFieldKey } from '../schemas/character';
import { LINK_KIND } from '../schemas/library';
import { allFields, findField, hasNode, type EntitySchema, type SchemaField, type SchemaGroup } from '../schemas/types';
import { parseTalents, type TalentPicks } from '../talents';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';
import { canEditEntity, canSeeEntity, DM_ONLY, EVERYONE, filterSchema, filterValues, isOutsider, type Viewer } from '../visibility';
import { checkTouches, SESSION, sessionInfo, TOUCHES } from '../sessions';
import { beatInfo, checkInvolves, INVOLVES, newBeatValues, STORYBEAT } from '../storybeats';
import { checkParent, childLinksOf, PARENT, parentsFor, WIKI, wikiInfo } from '../wiki';
import { isDay } from '../dates';

type EntityRow = typeof entities.$inferSelect;
type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

const audience = z.object({ all: z.boolean(), players: z.array(z.string()), parties: z.array(z.string()) });

function loadEntity(db: DB | Tx, id: string): EntityRow {
  const row = db.select().from(entities).where(and(eq(entities.id, id), isNull(entities.deletedAt))).get();
  if (!row) throw new TRPCError({ code: 'NOT_FOUND' });
  return row;
}

/** Loads an entity the caller may see. Hidden and missing entities give the same NOT_FOUND. */
export function loadVisible(db: DB, userId: string, id: string): { row: EntityRow; viewer: Viewer } {
  const row = loadEntity(db, id);
  const viewer = viewerFor(db, userId, row.systemId);
  if (!canSeeEntity(viewer, row)) throw new TRPCError({ code: 'NOT_FOUND' });
  return { row, viewer };
}

function loadEntityOrNull(db: DB | Tx, id: string): EntityRow | undefined {
  return db.select().from(entities).where(and(eq(entities.id, id), isNull(entities.deletedAt))).get();
}

export function schemaOf(row: EntityRow) {
  const schema = effectiveSchema(row.typeKey, row.modules, row.customSchema);
  if (!schema) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `Unknown entity type ${row.typeKey}` });
  return schema;
}

/**
 * A type with an outside view keeps what it is linked to (its features, spells and items) and its
 * sheet modules for the owner and the DM.
 */
function closedTo(viewer: Viewer, row: EntityRow): boolean {
  return !!getSchema(row.typeKey)?.outside && isOutsider(viewer, row);
}

export const GALLERY_MAX = 30;

/** The pictures of a gallery. A main picture that was set outside the gallery counts as its first picture. */
export function galleryOf(field: SchemaField, values: Record<string, unknown>): string[] {
  const stored = Array.isArray(values[field.id]) ? (values[field.id] as string[]) : [];
  const main = field.main ? values[field.main] : null;
  return typeof main === 'string' && main && !stored.includes(main) ? [main, ...stored] : stored;
}

/**
 * The pictures of a gallery that are marked in a field of their own ("Show on Preview"): only those
 * the gallery still holds, so a picture that was removed is not kept alive by its mark.
 */
export function markedOf(schema: EntitySchema, field: SchemaField, values: Record<string, unknown>): string[] {
  const source = allFields(schema).find((f) => f.id === field.of && f.type === 'gallery');
  const held = new Set(source ? galleryOf(source, values) : []);
  const stored = Array.isArray(values[field.id]) ? (values[field.id] as unknown[]) : [];
  return stored.filter((p): p is string => typeof p === 'string' && held.has(p));
}

/** The only shape in which an entity leaves the server. */
export function toDto(db: DB, row: EntityRow, viewer: Viewer) {
  const full = schemaOf(row);
  const { schema, visibleFields } = filterSchema(full, row, viewer);
  const canEdit = canEditEntity(viewer, row);
  // Secret blocks this viewer may not read are taken out of every formatted text first (secrets.ts).
  const secrets = secretReader(viewer, canEdit);
  const values = filterValues(row.values, visibleFields, secrets);
  const computed = computeAll(full, row.values, ruleTables(db, row.systemId));
  // Mentions are resolved for this viewer before a formatted text leaves (mentions.ts).
  const mentions = mentionResolver(db, row.systemId, viewer);
  for (const field of visibleFields) {
    if (field.type === 'computed') values[field.id] = computed(field.id);
    // Rich text is cleaned again on the way out, so nothing stored by an older version or an import can carry a script.
    else if (field.type === 'richtext' && typeof values[field.id] === 'string') values[field.id] = mentions(cleanHtml(values[field.id] as string));
    else if (field.type === 'gallery') {
      const pictures = field.of ? markedOf(full, field, row.values) : galleryOf(field, row.values);
      if (pictures.length) values[field.id] = pictures;
      else delete values[field.id];
    }
  }
  // The stats that active combat modifiers change, as they are shown (combat.ts); the stored values stay as they are.
  const seen = new Set(visibleFields.map((f) => f.id));
  const combat = row.typeKey === 'character' ? combatView(computed, (id) => seen.has(id), (id) => !!findField(full, id)) : null;
  // Russian texts of the long fields this viewer may see. A translation is never wider than its source.
  const translated: Record<string, { text: string; outdated: boolean }> = {};
  const visibleTypes = new Map(visibleFields.map((f) => [f.id, f.type]));
  for (const t of db.select().from(translations).where(eq(translations.entityId, row.id)).all()) {
    if (t.lang !== 'ru' || !visibleTypes.has(t.fieldId)) continue;
    const rich = visibleTypes.get(t.fieldId) === 'richtext';
    // A Russian text has secret blocks of its own. One of which nothing is left for this viewer is not sent.
    // Cleaned on the way out like the English: an import stores a Russian text as its file holds it.
    const text = rich ? mentions(secrets(cleanHtml(t.text))) : t.text;
    if (rich && text === '') continue;
    const english = String(row.values[t.fieldId] ?? '');
    // Outdated is told by the English this viewer may read, so a change inside a hidden block does not show.
    const outdated = rich && (hasSecret(english) || hasSecret(t.sourceSnapshot)) ? secrets(t.sourceSnapshot) !== secrets(english) : t.sourceSnapshot !== english;
    translated[t.fieldId] = { text, outdated };
  }
  return {
    id: row.id,
    systemId: row.systemId,
    typeKey: row.typeKey,
    name: row.name,
    nameRu: row.nameRu,
    translations: translated,
    ownerId: row.ownerId,
    campaignIds: visibleCampaigns(row, viewer),
    updatedAt: row.updatedAt,
    schema,
    values,
    combat,
    canEdit,
    editableFields: canEdit
      ? visibleFields
          .filter(
            (f) => f.type !== 'computed' && !f.serverOnly && (viewer.role === 'dm' || !f.dmEditOnly) && !(f.id === 'class' && classTextLocked(row)),
          )
          .map((f) => f.id)
      : [],
    modules: closedTo(viewer, row) ? [] : row.modules,
    // Which modules exist is sheet-building information, so only the DM gets the list.
    availableModules: viewer.role === 'dm' ? listModules(row.typeKey).map((m) => ({ key: m.key, name: m.name })) : [],
    // Audiences name other players, so only the DM receives them.
    access: viewer.role === 'dm' ? { visibility: row.visibility, fieldVisibility: row.fieldVisibility } : null,
    // What the DM ticked under "Preview fields", with the player's name and "Class and level" as text while
    // they are ticked (preview.ts). A class is named only when this viewer may see it.
    preview: row.typeKey === 'character' ? previewOf(db, row, (classId) => classOf(db, viewer, row.systemId, classId)?.name ?? null) : null,
  };
}

export function logChange(
  tx: Tx,
  row: { id: string; systemId: string },
  userId: string,
  target: ChangeTarget,
  key: string | null,
  oldValue: unknown,
  newValue: unknown,
): number {
  return tx
    .insert(changes)
    .values({ systemId: row.systemId, entityId: row.id, target, key, oldValue, newValue, userId, at: Date.now() })
    .returning({ id: changes.id })
    .get().id;
}

/** Whether a field holds a long text, the only kind that is translated. */
export const isLongText = (field: SchemaField | undefined): field is SchemaField => field?.type === 'longtext' || field?.type === 'richtext';

/** A Russian text as it is stored: rich text cleaned; a text that is empty once cleaned becomes null. */
export function cleanTranslation(field: SchemaField, text: string): string | null {
  const clean = field.type === 'richtext' ? cleanHtml(text) : text;
  return (field.type === 'richtext' ? htmlToText(clean) : clean.trim()) === '' ? null : clean;
}

/**
 * Stores the Russian text of one long field, or removes it with null, with its change-log entry.
 * `source` is the English it was made from: when the stored English differs, it shows as outdated.
 */
export function writeTranslation(tx: Tx, row: EntityRow, fieldId: string, text: string | null, source: string, userId: string) {
  text = settleField(tx, row, fieldId, text) as string | null;
  const key = and(eq(translations.entityId, row.id), eq(translations.fieldId, fieldId), eq(translations.lang, 'ru'));
  const old = tx.select().from(translations).where(key).get();
  tx.delete(translations).where(key).run();
  if (text !== null)
    tx.insert(translations)
      .values({ entityId: row.id, fieldId, lang: 'ru', text, sourceSnapshot: source, updatedBy: userId, updatedAt: Date.now() })
      .run();
  logChange(tx, row, userId, 'translation', fieldId, old?.text ?? null, text);
  if (hasMention(old?.text) || hasMention(text)) indexMentions(tx, row.id);
}

/** Stores the Russian form of a name (null removes it), with its change-log entry. The row is the one as read before. */
export function writeNameRu(tx: Tx, row: EntityRow, nameRu: string | null, userId: string) {
  tx.update(entities).set({ nameRu, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
  logChange(tx, row, userId, 'nameRu', null, row.nameRu, nameRu);
}

export function checkValue(field: SchemaField, value: unknown): unknown {
  if (value === null) return null;
  const isCount = (v: unknown, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
  const ok = (() => {
    switch (field.type) {
      case 'number':
        return typeof value === 'number' && Number.isFinite(value);
      case 'boolean':
        return typeof value === 'boolean';
      case 'date':
        return isDay(value);
      case 'text':
        return typeof value === 'string' && value.length <= 500;
      case 'longtext':
        return typeof value === 'string' && value.length <= 200_000;
      case 'select':
        return typeof value === 'string' && (field.options ?? []).some((o) => o.value === value);
      case 'multiselect':
        return fitsMultiselect(field, value);
      case 'pips':
        return isCount(value, field.max ?? 0);
      case 'pool': {
        const v = value as { cur?: unknown; max?: unknown };
        return typeof v === 'object' && Object.keys(v).length === 2 && isCount(v.max, 999) && isCount(v.cur, 999);
      }
      case 'table': {
        const v = value as { columns?: unknown; rows?: unknown };
        const cell = (x: unknown) => typeof x === 'string' && x.length <= 500;
        return (
          typeof v === 'object' &&
          Object.keys(v).length === 2 &&
          Array.isArray(v.columns) &&
          v.columns.length >= 1 &&
          v.columns.length <= 20 &&
          v.columns.every(cell) &&
          Array.isArray(v.rows) &&
          v.rows.length <= 500 &&
          v.rows.every((r) => Array.isArray(r) && r.length === (v.columns as unknown[]).length && r.every(cell))
        );
      }
      case 'richtext':
        return typeof value === 'string' && value.length <= 500_000;
      case 'talents':
        return typeof value === 'object' && !Array.isArray(value) && JSON.stringify(value).length <= 400_000;
      case 'talentpicks':
        return (
          typeof value === 'object' &&
          !Array.isArray(value) &&
          Object.entries(value as object).length <= 500 &&
          Object.values(value as TalentPicks).every(
            (v) => v && typeof v === 'object' && Object.keys(v).length === 1 && (v.level === null || isCount(v.level, 99)),
          )
        );
      case 'classes':
        return classPicks.safeParse(value).success;
      case 'modifiers':
        return fitsModifiers(field, value);
      case 'list':
        return Array.isArray(value) && value.length <= 200 && value.every((x) => typeof x === 'string' && x.length <= 500);
      default:
        return false; // computed fields are never written, and an image is set by uploading a file
    }
  })();
  if (!ok) throw new TRPCError({ code: 'BAD_REQUEST', message: `Value does not fit a ${field.type} field` });
  if (field.type === 'richtext') {
    const html = cleanHtml(value as string);
    return htmlToText(html) === '' ? null : html;
  }
  if (field.type === 'classes' || field.type === 'modifiers') return (value as unknown[]).length ? value : null;
  if (field.type === 'multiselect') return cleanMultiselect(field, value as string[]);
  return value;
}

/** The Class text of a sheet is written from its class list while that list is not empty. */
const classTextLocked = (row: EntityRow) => picksOf(row.values.classes).length > 0 && !!findField(schemaOf(row), 'classes');

const sameText = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
const isClass = (row: EntityRow) => row.typeKey === 'rule' && row.modules.includes(CLASS_MODULE);

/** The class document behind a pick, when the viewer may see it; null otherwise. */
function classOf(db: DB | Tx, viewer: Viewer, systemId: string, classId: string): EntityRow | null {
  const row = db.select().from(entities).where(and(eq(entities.id, classId), isNull(entities.deletedAt))).get();
  return row && row.systemId === systemId && isClass(row) && canSeeEntity(viewer, row) ? row : null;
}

/**
 * What choosing classes writes into the sheet, each as its own logged change that can be undone:
 * the Level (sum of the class levels) and the hit dice every time; saving throw and other
 * proficiencies from the first class, only when the first class itself changes, so later hand
 * edits are not overwritten on a level-up.
 */
function applyClasses(tx: Tx, row: EntityRow, viewer: Viewer, before: ClassPick[], picks: ClassPick[], userId: string) {
  const schema = schemaOf(row);
  const set = (fieldId: string, value: unknown) => {
    if (findField(schema, fieldId)) writeField(tx, row.id, fieldId, value, userId);
  };
  const classes = picks.map((p) => ({ pick: p, doc: classOf(tx, viewer, row.systemId, p.classId) }));
  const total = picks.reduce((n, p) => n + p.level, 0);
  if (!total) return;
  set('level', total);
  const dice = classes
    .filter((c) => typeof c.doc?.values.hit_die === 'number')
    .map((c) => `${c.pick.level}d${c.doc!.values.hit_die as number}`)
    .join(' + ');
  if (dice) set('hit_dice_kind', dice);
  const pool = row.values.hit_dice as { cur: number; max: number } | undefined;
  set('hit_dice', { cur: pool ? Math.min(pool.cur, total) : total, max: total });

  const first = classes[0]?.doc;
  if (!first || before[0]?.classId === picks[0]!.classId) return;
  for (const ability of parseSaves(first.values.class_saves)) set(`save_${ability}_prof`, true);
  for (const [from, to] of [['class_armor', 'prof_armor_default'], ['class_weapons', 'prof_weapons_default'], ['class_tools', 'prof_tools_default']] as const) {
    const text = first.values[from];
    if (typeof text === 'string' && text.trim()) set(to, text.trim());
  }
}

/**
 * The free-text Class follows a non-empty class list, as a logged change. An empty list leaves the
 * last text in place (and editable again).
 */
function applyClassText(tx: Tx, row: EntityRow, viewer: Viewer, picks: ClassPick[], userId: string) {
  if (!picks.length || !findField(schemaOf(row), 'class')) return;
  const text = classText(picks, (id) => classOf(tx, viewer, row.systemId, id)?.name ?? null);
  if (text) writeField(tx, row.id, 'class', text, userId);
}

/**
 * Sets the sheet fields that the class tables fill, from the line of each class table for the
 * character's level in that class. Each field is its own logged change. Returns how many changed.
 */
function fillFromClassTables(tx: Tx, row: EntityRow, viewer: Viewer, picks: ClassPick[], userId: string): number {
  const current = loadEntity(tx, row.id);
  const classes = picks.flatMap((p) => {
    const doc = classOf(tx, viewer, row.systemId, p.classId);
    return doc ? [{ values: doc.values, level: p.level }] : [];
  });
  return classFills(schemaOf(current), current.values, classes).filter((f) => writeField(tx, row.id, f.fieldId, f.value, userId)).length;
}

/**
 * The rules tables of a system that formulas can read, found by their formula name.
 * They are loaded on first use only, and read whatever the viewer may see: a table that feeds
 * sheets is game rules, not a secret.
 */
export function ruleTables(db: DB, systemId: string): Tables {
  let byName: Map<string, string[][]> | null = null;
  return (name) => {
    if (!byName) {
      byName = new Map();
      const rules = db
        .select({ values: entities.values })
        .from(entities)
        .where(and(eq(entities.systemId, systemId), eq(entities.typeKey, 'rule'), isNull(entities.deletedAt)))
        .all();
      for (const r of rules) {
        const key = r.values.formula_name;
        const table = r.values.table as { rows?: string[][] } | undefined;
        if (typeof key === 'string' && key.trim() && table?.rows) byName.set(key.trim(), table.rows);
      }
    }
    return byName.get(name) ?? null;
  };
}

/**
 * Returns a function giving the value of any field, working out computed ones on demand.
 * A formula may use other computed fields; a formula that leads back to itself gives null.
 */
export function computeAll(schema: EntitySchema, stored: Record<string, unknown>, tables: Tables) {
  const formulas = new Map(allFields(schema).filter((f) => f.type === 'computed' && f.formula).map((f) => [f.id, f.formula!]));
  const done = new Map<string, unknown>();
  const running = new Set<string>();
  const get = (id: string): unknown => {
    const formula = formulas.get(id);
    if (!formula) return stored[id] ?? null;
    if (done.has(id)) return done.get(id);
    if (running.has(id)) return null;
    running.add(id);
    const result = evaluate(formula, get, tables);
    running.delete(id);
    done.set(id, result);
    return result;
  };
  return get;
}

/**
 * A formatted text as it is stored after `viewer` saved `next` over `old`: the mentions the viewer
 * could not see and the secret blocks they could not read stay. `old` is laid beside `next` as the
 * viewer received it, without those blocks.
 */
function keepHidden(db: DB, systemId: string, viewer: Viewer, old: unknown, next: string | null): string | null {
  const seen = typeof old === 'string' ? secretReader(viewer, true)(old) : old;
  return keepHiddenBlocks(old, viewer, keepHiddenMentions(db, systemId, viewer, seen, next) as string | null);
}

/** Writes one field and its change-log entry. Returns false when the value did not change. */
export function writeField(tx: Tx, entityId: string, fieldId: string, value: unknown, userId: string): boolean {
  const row = loadEntity(tx, entityId);
  const oldValue = row.values[fieldId] ?? null;
  value = settleField(tx, row, fieldId, value);
  if (JSON.stringify(oldValue) === JSON.stringify(value)) return false;
  const values = { ...row.values };
  if (value === null) delete values[fieldId];
  else values[fieldId] = value;
  tx.update(entities).set({ values, updatedAt: Date.now() }).where(eq(entities.id, entityId)).run();
  const changeId = logChange(tx, row, userId, 'field', fieldId, oldValue, value);
  recordField(tx, row, fieldId, oldValue, value, userId, changeId);
  if (hasMention(oldValue) || hasMention(value)) indexMentions(tx, entityId);
  return true;
}

/**
 * entity.setField for one entry the viewer may see, inside the caller's transaction: the same checks,
 * the same change-log entry, the same follow-ups of a class list. Also the write of each character of
 * a bulk action of the DM table (dm-bulk.ts). `db` reads on the transaction's own connection.
 * Returns false when the value did not change.
 */
export function setFieldIn(db: DB, tx: Tx, row: EntityRow, viewer: Viewer, fieldId: string, input: unknown, userId: string): boolean {
  const dto = toDto(db, row, viewer);
  // A field the caller cannot see answers exactly like a field that does not exist.
  if (!dto.editableFields.includes(fieldId)) throw new TRPCError({ code: 'FORBIDDEN' });
  const field = findField(schemaOf(row), fieldId)!;
  const checked = checkValue(field, input ?? null);
  // The "Spells prepared" of a class is a formula or one of two words (U12).
  if (field.id === PREPARED && isClass(row)) checkPrepared(checked);
  // A mention the caller could not see came back as plain words: it stays the mention it was. A secret
  // block the caller could not read did not come back at all: it stays where it stood (secrets.ts).
  const value = field.type === 'richtext' ? keepHidden(db, row.systemId, viewer, row.values[field.id], checked as string | null) : checked;
  const picks = field.type === 'classes' ? picksOf(value) : [];
  // A class that does not exist, or that the caller may not see, cannot be taken.
  if (picks.some((p) => !classOf(db, viewer, row.systemId, p.classId))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a class of this system' });
  const changed = writeField(tx, row.id, field.id, value, userId);
  if (changed && field.type === 'classes') {
    applyClasses(tx, row, viewer, picksOf(row.values[field.id]), picks, userId);
    applyClassText(tx, row, viewer, picks, userId);
    fillFromClassTables(tx, row, viewer, picks, userId);
  }
  return changed;
}

const customId = z.string().regex(/^c_[a-z0-9]{4,24}$/);
const customGroup = z.object({
  id: customId,
  label: z.string().trim().min(1).max(80),
  children: z
    .array(
      z.object({
        id: customId,
        label: z.string().trim().min(1).max(80),
        type: z.enum(['text', 'longtext', 'richtext', 'number', 'boolean', 'pips', 'pool', 'list']),
        max: z.number().int().min(1).max(20).optional(),
      }),
    )
    .max(50),
});

export const entityRouter = router({
  /** Entity types that exist. Schemas themselves travel with each entity, already filtered. */
  types: authedProcedure.input(z.object({ systemId: z.string() })).query(({ ctx, input }) => {
    const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
    return listSchemas().map((s) => ({
      key: s.key,
      name: s.name,
      plural: s.plural,
      canCreate: viewer.role === 'dm' || s.playerCreatable,
    }));
  }),

  list: authedProcedure
    .input(z.object({ systemId: z.string(), typeKey: z.string().optional() }))
    .query(({ ctx, input }) => {
      const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
      const holders = holdersOf(ctx.db, input.systemId, viewer);
      const card = cardsOf(ctx.db, input.systemId, viewer);
      const parentOf = parentsFor(ctx.db, input.systemId, viewer);
      const listsOf = listsFor(ctx.db, input.systemId, viewer);
      // The features that are options of another one (C7); read only when the list holds features.
      let options: Set<string> | null = null;
      const isOption = (id: string) => (options ??= optionIds(ctx.db, input.systemId)).has(id);
      let resolve: MentionResolver | undefined;
      const resolver = () => (resolve ??= mentionResolver(ctx.db, input.systemId, viewer));
      return ctx.db
        .select()
        .from(entities)
        .where(
          and(
            eq(entities.systemId, input.systemId),
            isNull(entities.deletedAt),
            input.typeKey ? eq(entities.typeKey, input.typeKey) : undefined,
          ),
        )
        .orderBy(entities.name)
        .all()
        .filter((row) => canSeeEntity(viewer, row))
        .map((row) => {
          const fields = filterSchema(schemaOf(row), row, viewer).visibleFields;
          const seen = filterValues(row.values, fields, secretReader(viewer, false));
          // No formatted text is read below as it is stored: a mention carries the id of its entry and the
          // name it was written with, so each is resolved for this viewer first (mentions.ts).
          for (const f of fields) if (f.type === 'richtext' && hasMention(seen[f.id])) seen[f.id] = resolver()(seen[f.id] as string);
          return { row, seen };
        })
        .map(({ row, seen }) => ({
          id: row.id,
          typeKey: row.typeKey,
          name: row.name,
          nameRu: row.nameRu,
          ownerId: row.ownerId,
          campaignIds: visibleCampaigns(row, viewer),
          // Who can see the entity, for the DM-only style of list rows. Audiences name other players, so only the DM receives them.
          visibility: viewer.role === 'dm' ? row.visibility : undefined,
          // What lists sort, group, filter and search by. Only values of fields this viewer may see.
          info: { ...linkInfo(seen), ...searchInfo(seen), ...spellInfo(seen) },
          // What the card of a character shows, again only from fields this viewer may see.
          card: row.typeKey === 'character' ? card(seen) : null,
          // An item a character's owner made for themselves: left out of the library choice, listed apart.
          oneOff: row.typeKey === 'item' && seen.oneoff === true,
          // The characters that have this feature, spell or item, as far as the viewer may see them.
          holderIds: row.typeKey in LINK_KIND ? holders(row.id) : [],
          // A rules document that characters can take as a class.
          isClass: isClass(row),
          // An option of an ability: chosen inside it, and not offered as a feature to add (C7).
          isOption: row.typeKey === 'feature' && isOption(row.id),
          // The parent of a wiki page, only when the viewer may see the parent.
          parentId: row.typeKey === WIKI ? parentOf(row.id) : null,
          wiki: row.typeKey === WIKI ? wikiInfo(seen) : null,
          // The spell lists a spell is in, only those the viewer may see.
          listIds: row.typeKey === 'spell' ? listsOf(row.id) : [],
          // The status, session and place of a story beat.
          beat: row.typeKey === STORYBEAT ? beatInfo(seen) : null,
          // The number, date and first lines of a session log.
          log: row.typeKey === SESSION ? sessionInfo(row, seen, resolver()) : null,
        }));
    }),

  get: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    return toDto(ctx.db, row, viewer);
  }),

  create: authedProcedure
    .input(
      z.object({
        systemId: z.string(),
        typeKey: z.string(),
        name: z.string().trim().min(1).max(200),
        campaignIds: z.array(z.string()).default([]),
        // The DM may name the owner of a new character at once (task U14).
        ownerId: z.string().nullish(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
      if (input.ownerId) {
        requireDm(viewer);
        if (input.typeKey !== CHARACTER) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only a character is given to a player' });
        checkOwner(ctx.db, input.systemId, input.ownerId);
      }
      const campaignIds = checkCampaigns(ctx.db, input.systemId, input.campaignIds);
      // A player may only file things under campaigns they play in.
      if (viewer.role !== 'dm' && campaignIds.some((c) => !viewer.campaignIds.includes(c)))
        throw new TRPCError({ code: 'NOT_FOUND' });
      const schema = getSchema(input.typeKey);
      if (!schema) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unknown entity type' });
      if (viewer.role !== 'dm' && !schema.playerCreatable) throw new TRPCError({ code: 'FORBIDDEN' });
      const now = Date.now();
      const row = {
        id: nanoid(),
        systemId: input.systemId,
        typeKey: input.typeKey,
        name: input.name,
        nameRu: null,
        // A player owns what they create. What the DM creates starts unowned and DM-only,
        // except types that are reference material for everyone, such as rules and glossary terms.
        ownerId: viewer.role === 'dm' ? (input.ownerId ?? null) : ctx.user.id,
        campaignIds,
        visibility: schema.openByDefault ? EVERYONE : DM_ONLY,
        fieldVisibility: {},
        modules: [],
        customSchema: [],
        // A story beat starts planned, at the end of the story.
        values: input.typeKey === STORYBEAT ? newBeatValues(ctx.db, input.systemId) : {},
        createdAt: now,
        updatedAt: now,
      };
      ctx.db.transaction((tx) => {
        tx.insert(entities).values(row).run();
        logChange(tx, row, ctx.user.id, 'create', null, null, { name: row.name, typeKey: row.typeKey });
        if (viewer.role === 'dm' && row.ownerId) logChange(tx, row, ctx.user.id, 'owner', null, null, row.ownerId);
      });
      return { id: row.id };
    }),

  rename: authedProcedure
    .input(z.object({ id: z.string(), name: z.string().trim().min(1).max(200) }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
      if (row.name === input.name) return { ok: true };
      ctx.db.transaction((tx) => {
        tx.update(entities).set({ name: input.name, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
        logChange(tx, row, ctx.user.id, 'name', null, row.name, input.name);
      });
      return { ok: true };
    }),

  /** One field, one change-log entry. Two people editing different fields never collide. */
  setField: authedProcedure
    .input(z.object({ id: z.string(), fieldId: z.string(), value: z.unknown() }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      ctx.db.transaction((tx) => setFieldIn(ctx.db, tx, row, viewer, input.fieldId, input.value, ctx.user.id));
      return { ok: true };
    }),

  /** Takes one picture out of a gallery. When it was the main picture, the next one becomes the main. */
  removePicture: authedProcedure
    .input(z.object({ id: z.string(), fieldId: z.string(), fileId: z.string() }))
    .mutation(({ ctx, input }) => {
      const { row, field } = editableGallery(ctx.db, ctx.user.id, input);
      const left = galleryOf(field, row.values).filter((p) => p !== input.fileId);
      ctx.db.transaction((tx) => {
        writeField(tx, row.id, field.id, left.length ? left : null, ctx.user.id);
        if (field.main && row.values[field.main] === input.fileId) writeField(tx, row.id, field.main, left[0] ?? null, ctx.user.id);
        // A mark on the picture ("Show on Preview") goes with it.
        for (const marks of allFields(schemaOf(row)).filter((f) => f.type === 'gallery' && f.of === field.id)) {
          const stored = Array.isArray(row.values[marks.id]) ? (row.values[marks.id] as string[]) : [];
          const kept = stored.filter((p) => left.includes(p));
          if (kept.length !== stored.length) writeField(tx, row.id, marks.id, kept.length ? kept : null, ctx.user.id);
        }
      });
      return { ok: true };
    }),

  /**
   * Marks a picture of a gallery, or takes the mark away: "Show on Preview" (PLAN.md 15.2). The marks
   * are a field of their own (`of` names the gallery), set by whoever may change the gallery: the
   * owner or the DM. One mark more than the field allows is refused.
   */
  markPicture: authedProcedure
    .input(z.object({ id: z.string(), fieldId: z.string(), fileId: z.string(), on: z.boolean() }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      const schema = schemaOf(row);
      const marks = findField(schema, input.fieldId);
      const dto = toDto(ctx.db, row, viewer);
      // Someone who may not change the gallery gets the same answer for every field, existing or not.
      if (!marks || marks.type !== 'gallery' || !marks.of || !dto.canEdit || !dto.editableFields.includes(marks.of)) throw new TRPCError({ code: 'FORBIDDEN' });
      const gallery = findField(schema, marks.of)!;
      if (!galleryOf(gallery, row.values).includes(input.fileId)) throw new TRPCError({ code: 'NOT_FOUND' });
      const marked = markedOf(schema, marks, row.values);
      const next = input.on ? [...new Set([...marked, input.fileId])] : marked.filter((p) => p !== input.fileId);
      const most = marks.max ?? 1;
      if (input.on && next.length > most)
        throw new TRPCError({ code: 'BAD_REQUEST', message: `At most ${most} pictures can be marked. Take a mark away first.` });
      ctx.db.transaction((tx) => writeField(tx, row.id, marks.id, next.length ? next : null, ctx.user.id));
      return { ok: true };
    }),

  /** Chooses the main picture among those of a gallery: the one that cards and the sheet header show. */
  setMainPicture: authedProcedure
    .input(z.object({ id: z.string(), fieldId: z.string(), fileId: z.string() }))
    .mutation(({ ctx, input }) => {
      const { row, field, editable } = editableGallery(ctx.db, ctx.user.id, input);
      if (!field.main || !editable.includes(field.main)) throw new TRPCError({ code: 'FORBIDDEN' });
      const main = field.main;
      ctx.db.transaction((tx) => {
        // The list is stored in full first, so the picture that stops being the main one stays in the gallery.
        writeField(tx, row.id, field.id, galleryOf(field, row.values), ctx.user.id);
        writeField(tx, row.id, main, input.fileId, ctx.user.id);
      });
      return { ok: true };
    }),

  setOwner: authedProcedure
    .input(z.object({ id: z.string(), ownerId: z.string().nullable() }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      requireDm(viewer);
      if (input.ownerId) {
        const member = ctx.db
          .select()
          .from(members)
          .where(and(eq(members.systemId, row.systemId), eq(members.userId, input.ownerId)))
          .get();
        if (!member) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a member of this system' });
      }
      ctx.db.transaction((tx) => {
        tx.update(entities).set({ ownerId: input.ownerId, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
        logChange(tx, row, ctx.user.id, 'owner', null, row.ownerId, input.ownerId);
      });
      return { ok: true };
    }),

  /** Files the entity under campaigns. None means campaign-agnostic: its audience alone decides who sees it. */
  setCampaigns: authedProcedure
    .input(z.object({ id: z.string(), campaignIds: z.array(z.string()) }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      requireDm(viewer);
      const campaignIds = checkCampaigns(ctx.db, row.systemId, input.campaignIds);
      ctx.db.transaction((tx) => {
        tx.update(entities).set({ campaignIds, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
        logChange(tx, row, ctx.user.id, 'campaigns', null, row.campaignIds, campaignIds);
      });
      return { ok: true };
    }),

  /** Attaches or removes sheet modules. Values of a removed module are kept, so re-attaching brings them back. */
  setModules: authedProcedure
    .input(z.object({ id: z.string(), modules: z.array(z.string()) }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      requireDm(viewer);
      const known = new Set(listModules(row.typeKey).map((m) => m.key));
      const modules = [...new Set(input.modules)];
      if (modules.some((m) => !known.has(m))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unknown module' });
      ctx.db.transaction((tx) => {
        tx.update(entities).set({ modules, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
        logChange(tx, row, ctx.user.id, 'modules', null, row.modules, modules);
      });
      return { ok: true };
    }),

  /** The Russian form of the name. Empty removes it. */
  setNameRu: authedProcedure
    .input(z.object({ id: z.string(), nameRu: z.string().trim().max(200) }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
      const nameRu = input.nameRu || null;
      if (nameRu === row.nameRu) return { ok: true };
      ctx.db.transaction((tx) => writeNameRu(tx, row, nameRu, ctx.user.id));
      return { ok: true };
    }),

  /** The Russian text of one long field. Written by the DM; null removes it. */
  setTranslation: authedProcedure
    .input(z.object({ id: z.string(), fieldId: z.string(), text: z.string().max(500_000).nullable() }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      requireDm(viewer);
      const field = findField(schemaOf(row), input.fieldId);
      if (!isLongText(field)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only long texts are translated' });
      const text = input.text === null ? null : cleanTranslation(field, input.text);
      ctx.db.transaction((tx) => writeTranslation(tx, row, field.id, text, String(row.values[field.id] ?? ''), ctx.user.id));
      return { ok: true };
    }),

  /**
   * Replaces the sections and fields that belong to this one entity. Values of a removed field
   * stay stored, so putting a field back with the same id brings its value back.
   */
  setCustomSchema: authedProcedure.input(z.object({ id: z.string(), groups: z.array(customGroup).max(20) })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    requireDm(viewer);
    const shared = effectiveSchema(row.typeKey, row.modules)!;
    const taken = new Set<string>();
    const claim = (id: string) => {
      if (taken.has(id) || hasNode(shared, id)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Two parts of the sheet share an id' });
      taken.add(id);
    };
    const groups: SchemaGroup[] = input.groups.map((g) => {
      claim(g.id);
      return {
        kind: 'group',
        id: g.id,
        label: g.label,
        custom: true,
        children: g.children.map((c) => {
          claim(c.id);
          return { kind: 'field', id: c.id, label: c.label, type: c.type, ...(c.type === 'pips' ? { max: c.max ?? 1 } : {}) };
        }),
      };
    });
    ctx.db.transaction((tx) => {
      tx.update(entities).set({ customSchema: groups, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
      logChange(tx, row, ctx.user.id, 'customSchema', null, row.customSchema, groups);
    });
    return { ok: true };
  }),

  /**
   * Loads a talent tree from the text of the DM's note. The note is the master copy: trees, costs and
   * "(+)" taken marks come from it. Contract levels already entered for taken talents are kept.
   */
  importTalents: authedProcedure
    .input(z.object({ id: z.string(), markdown: z.string().max(500_000) }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      requireDm(viewer);
      if (!findField(schemaOf(row), 'talents'))
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Attach the Talent tree module to this character first' });
      const { data, picks, dmNotes } = parseTalents(input.markdown);
      const talentCount = data.patrons.reduce((n, p) => n + p.trees.reduce((m, t) => m + t.talents.length, 0), 0);
      if (!talentCount) throw new TRPCError({ code: 'BAD_REQUEST', message: 'No talents were found in this text' });
      const before = (row.values.talents_taken ?? {}) as TalentPicks;
      for (const id of Object.keys(picks)) if (before[id]) picks[id] = before[id]!;
      ctx.db.transaction((tx) => {
        writeField(tx, row.id, 'talents', data, ctx.user.id);
        writeField(tx, row.id, 'talents_taken', picks, ctx.user.id);
        writeField(tx, row.id, 'talents_dm_notes', dmNotes || null, ctx.user.id);
      });
      return { trees: data.patrons.reduce((n, p) => n + p.trees.length, 0), talents: talentCount, taken: Object.keys(picks).length };
    }),

  /** The glossary terms the caller may see, for hover definitions and Russian forms of labels. */
  glossary: authedProcedure.input(z.object({ systemId: z.string() })).query(({ ctx, input }) => {
    const viewer = viewerFor(ctx.db, ctx.user.id, input.systemId);
    return ctx.db
      .select()
      .from(entities)
      .where(and(eq(entities.systemId, input.systemId), eq(entities.typeKey, 'glossary'), isNull(entities.deletedAt)))
      .all()
      .filter((row) => canSeeEntity(viewer, row))
      // Only values of fields this viewer may see: a closed definition stays on the server.
      .map((row) => ({ row, seen: filterValues(row.values, filterSchema(schemaOf(row), row, viewer).visibleFields, secretReader(viewer, false)) }))
      .map(({ row, seen }) => ({
        id: row.id,
        term: row.name,
        ru: row.nameRu,
        definition: typeof seen.definition === 'string' ? seen.definition : '',
        aliases: Array.isArray(seen.aliases) ? (seen.aliases as string[]) : [],
      }));
  }),

  setVisibility: authedProcedure.input(z.object({ id: z.string(), audience })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    requireDm(viewer);
    ctx.db.transaction((tx) => {
      tx.update(entities).set({ visibility: input.audience, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
      logChange(tx, row, ctx.user.id, 'visibility', null, row.visibility, input.audience);
    });
    return { ok: true };
  }),

  /** Overrides the audience of one group or field on this entity. Null returns it to the schema default. */
  setFieldVisibility: authedProcedure
    .input(z.object({ id: z.string(), nodeId: z.string(), audience: audience.nullable() }))
    .mutation(({ ctx, input }) => {
      const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
      requireDm(viewer);
      if (!hasNode(schemaOf(row), input.nodeId)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unknown field or group' });
      const fieldVisibility = { ...row.fieldVisibility };
      const old = fieldVisibility[input.nodeId] ?? null;
      if (input.audience) fieldVisibility[input.nodeId] = input.audience;
      else delete fieldVisibility[input.nodeId];
      ctx.db.transaction((tx) => {
        tx.update(entities).set({ fieldVisibility, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
        logChange(tx, row, ctx.user.id, 'fieldVisibility', input.nodeId, old, input.audience);
      });
      return { ok: true };
    }),

  /** Soft delete: the entity and its history stay in the database and can be restored. */
  delete: authedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!canEditEntity(viewer, row)) throw new TRPCError({ code: 'FORBIDDEN' });
    ctx.db.transaction((tx) => {
      tx.update(entities).set({ deletedAt: Date.now() }).where(eq(entities.id, row.id)).run();
      logChange(tx, row, ctx.user.id, 'delete', null, null, null);
      indexMentions(tx, row.id);
      // The child pages of a deleted wiki page go to the top level.
      for (const l of childLinksOf(tx, row.id)) {
        tx.delete(links).where(eq(links.id, l.id)).run();
        logChange(tx, { id: l.fromId, systemId: row.systemId }, ctx.user.id, 'link', l.id, { kind: l.kind, toId: l.toId, data: l.data }, null);
      }
    });
    return { ok: true };
  }),

  listDeleted: authedProcedure.input(z.object({ systemId: z.string() })).query(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    return ctx.db
      .select({ id: entities.id, name: entities.name, typeKey: entities.typeKey, deletedAt: entities.deletedAt })
      .from(entities)
      .where(eq(entities.systemId, input.systemId))
      .all()
      .filter((e) => e.deletedAt !== null);
  }),

  restore: authedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const row = ctx.db.select().from(entities).where(eq(entities.id, input.id)).get();
    // A player is not told whether a deleted entry exists: the same answer as for none.
    if (!row || viewerFor(ctx.db, ctx.user.id, row.systemId).role !== 'dm') throw new TRPCError({ code: 'NOT_FOUND' });
    ctx.db.transaction((tx) => {
      tx.update(entities).set({ deletedAt: null }).where(eq(entities.id, row.id)).run();
      logChange(tx, row, ctx.user.id, 'restore', null, null, null);
      indexMentions(tx, row.id);
    });
    return { ok: true };
  }),

  // ---- History ----

  /** Who changed what and when. DM only, because it contains every field's past values. */
  history: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    requireDm(viewer);
    const schema = schemaOf(row);
    const mentions = mentionResolver(ctx.db, row.systemId, viewer);
    // The links that still exist: the adding of a feature can be undone while its link is there.
    const live = new Set(ctx.db.select({ id: links.id }).from(links).where(eq(links.fromId, row.id)).all().map((l) => l.id));
    return ctx.db
      .select({
        id: changes.id,
        target: changes.target,
        key: changes.key,
        oldValue: changes.oldValue,
        newValue: changes.newValue,
        at: changes.at,
        userName: users.displayName,
      })
      .from(changes)
      .leftJoin(users, eq(users.id, changes.userId))
      .where(eq(changes.entityId, row.id))
      .orderBy(desc(changes.id))
      .limit(500)
      .all()
      .map((c) => resolveChange(ctx.db, row, mentions, readChange(secretReader(viewer, true), c)))
      .map((c) => ({
        ...c,
        label: c.target === 'field' && c.key ? (findField(schema, c.key)?.label ?? c.key) : c.target === 'link' ? linkedName(ctx.db, c) : null,
        // A change to a field that a later schema removed stays in the history, but cannot be put back.
        // Of a link, the change of its data can be undone, and the adding of a feature to a character
        // (not the adding of anything else, and no removing).
        canRevert:
          (c.target === 'field' && !!c.key && !!findField(schema, c.key)) ||
          c.target === 'name' ||
          (c.target === 'link' && c.oldValue !== null && c.newValue !== null) ||
          (c.target === 'link' && !!c.key && live.has(c.key) && isFeatureAdded(row, c)) ||
          // A choice inside an ability: its choosing and its removing (C7).
          canUndoChoice(c, live) ||
          isRest(c),
      }));
  }),

  /** Puts a field or the name back to what it was before the given change. Logged as a new change. */
  revert: authedProcedure.input(z.object({ changeId: z.number() })).mutation(({ ctx, input }) => {
    const change = ctx.db.select().from(changes).where(eq(changes.id, input.changeId)).get();
    // The ids of changes are counted up, so a player is not told which of them exist: the same answer as for none.
    if (!change || viewerFor(ctx.db, ctx.user.id, change.systemId).role !== 'dm') throw new TRPCError({ code: 'NOT_FOUND' });
    ctx.db.transaction((tx) => {
      const row = loadEntity(tx, change.entityId);
      // A change of an import file may name an entry of another System: the DM of this one has no say there.
      if (row.systemId !== change.systemId) throw new TRPCError({ code: 'NOT_FOUND' });
      if (change.target === 'field' && change.key) {
        if (!findField(schemaOf(row), change.key)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This field no longer exists' });
        if (writeField(tx, row.id, change.key, change.oldValue ?? null, ctx.user.id)) recordUndo(tx, change, row.values[change.key], lastChangeId(tx, row.id));
      } else if (change.target === 'name' && typeof change.oldValue === 'string') {
        tx.update(entities).set({ name: change.oldValue, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
        logChange(tx, row, ctx.user.id, 'name', null, row.name, change.oldValue);
      } else if (change.target === 'link' && change.key && isFeatureAdded(row, change)) {
        // The adding of a feature is taken back: the link goes, and its Progression History entry is marked as undone.
        const link = tx.select().from(links).where(eq(links.id, change.key)).get();
        if (!link || link.fromId !== row.id) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This feature is no longer on the character' });
        // What was chosen inside the ability goes with it (C7).
        removeChoicesOf(tx, row, link, ctx.user.id, true);
        tx.delete(links).where(eq(links.id, link.id)).run();
        logChange(tx, row, ctx.user.id, 'link', link.id, { kind: link.kind, toId: link.toId, data: link.data }, null);
        recordLinkUndo(tx, row.id, change.id);
      } else if (change.key && isChoiceChange(change)) {
        undoChoice(tx, row, change, ctx.user.id);
      } else if (isRest(change)) {
        // A rest is undone as a whole: every counter it reset gets its count back (C8).
        undoRest(tx, row, change, (t, r, target, key, oldValue, newValue) => logChange(t, r, ctx.user.id, target, key, oldValue, newValue));
      } else if (change.target === 'link' && change.key && change.oldValue !== null && change.newValue !== null) {
        const link = tx.select().from(links).where(eq(links.id, change.key)).get();
        if (!link || link.fromId !== row.id) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This link no longer exists' });
        writeLinkData(tx, row, link, (change.oldValue as { data?: Record<string, unknown> }).data ?? {}, ctx.user.id);
      } else {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'This kind of change cannot be reverted' });
      }
    });
    return { ok: true };
  }),

  // ---- Classes ----

  /**
   * What a character gets from its classes: for each one the hit die, proficiencies, the line of
   * the class table for its level and the subclasses to choose from. Everything is read through the
   * viewer's eyes. The abilities of a class are not part of it: a character has only those that were
   * added (class-abilities.ts).
   */
  classInfo: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    const picks = picksOf(toDto(ctx.db, row, viewer).values.classes);
    if (!picks.length) return [];
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    return picks.map((pick) => {
      const doc = classOf(ctx.db, viewer, row.systemId, pick.classId);
      if (!doc) return { ...pick, found: false as const };
      const values = toDto(ctx.db, doc, viewer).values;
      return {
        ...pick,
        found: true as const,
        name: doc.name,
        nameRu: doc.nameRu,
        hitDie: typeof values.hit_die === 'number' ? values.hit_die : null,
        saves: text(values.class_saves),
        armor: text(values.class_armor),
        weapons: text(values.class_weapons),
        tools: text(values.class_tools),
        skills: text(values.class_skills),
        subclassTitle: text(values.subclass_title),
        subclasses: Array.isArray(values.subclasses) ? (values.subclasses as string[]) : [],
        tableRow: tableRowFor(values.table, pick.level),
        // The sheet fields this class fills from its table.
        fills: filledBy(values),
      };
    });
  }),

  /**
   * "Fill from class tables": sets the fields the class tables fill, for the classes and levels the
   * character has now. Whoever may change the classes may do this.
   */
  fillFromClasses: authedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    if (!toDto(ctx.db, row, viewer).editableFields.includes('classes')) throw new TRPCError({ code: 'FORBIDDEN' });
    const picks = picksOf(row.values.classes);
    return { changed: ctx.db.transaction((tx) => fillFromClassTables(tx, row, viewer, picks, ctx.user.id)) };
  }),

  /**
   * For the mapping on a class document: the sheet fields a column may fill, the mapping as it is
   * stored, and, while it is empty, the spell slot columns proposed for the spell slot fields.
   */
  classFillOptions: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    const values = toDto(ctx.db, row, viewer).values;
    const fills = fillsOf(values);
    // "Spells prepared" as it is in force: what the field says, or the start value by the name of the class (U12).
    return { fields: fillableFields(), fills, proposal: fills.length ? [] : proposeFills(values.table), prepared: preparedRule(row.name, values[PREPARED]) };
  }),

  /**
   * Brings a class file into the system: the class becomes a rules document, its features become
   * features of the library. A class or feature that already exists under the same name is updated,
   * not doubled. With `dryRun` nothing is written: the answer is what the review screen shows.
   */
  importClass: authedProcedure
    .input(z.object({ systemId: z.string(), data: z.unknown(), dryRun: z.boolean(), skip: z.array(z.string()).default([]) }))
    .mutation(({ ctx, input }) => {
      requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
      const parsed = classFile.safeParse(input.data);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new TRPCError({ code: 'BAD_REQUEST', message: `Not a class file: ${issue?.path.join('.') || 'file'}: ${issue?.message}` });
      }
      const data = parsed.data;
      const all = ctx.db.select().from(entities).where(and(eq(entities.systemId, input.systemId), isNull(entities.deletedAt))).all();
      const oldRule = all.find((e) => e.typeKey === 'rule' && sameText(e.name, data.name));
      // The reading and the writing of one ability are in class-import.ts, for the handbook import to share.
      const find = abilityFinder(ctx.db, input.systemId, all, data.name);
      const review = {
        name: data.name,
        status: oldRule ? ('update' as const) : ('new' as const),
        hitDie: data.hitDie,
        saves: data.saves.map((s) => s.toUpperCase()).join(', '),
        tableLevels: data.table?.rows.length ?? 0,
        subclasses: data.subclasses,
        features: data.features.map((f) => reviewAbility(find, f)),
      };
      if (input.dryRun) return { ...review, ruleId: null as string | null };

      const env = { systemId: input.systemId, userId: ctx.user.id, now: Date.now() };
      const skip = new Set(input.skip);
      checkPrepared(data.spellsPrepared);
      const ruleValues = cleanValues(ctx.db, input.systemId, 'rule', [CLASS_MODULE], {
        body: data.body,
        table: data.table,
        hit_die: data.hitDie,
        class_saves: data.saves.map((s) => s.toUpperCase()).join(', '),
        class_armor: data.armor,
        class_weapons: data.weapons,
        class_tools: data.tools,
        class_skills: data.skills,
        subclass_title: data.subclassTitle,
        subclasses: data.subclasses,
        spells_prepared: data.spellsPrepared,
      });
      const ruleId = ctx.db.transaction((tx) => {
        const id = upsertEntity(tx, env, oldRule, { id: nanoid(), typeKey: 'rule', name: data.name, nameRu: data.nameRu, modules: [CLASS_MODULE], values: ruleValues });
        for (const f of data.features) if (!skip.has(featureKey(f))) importAbility(tx, env, find, data.name, f);
        return id;
      });
      return { ...review, ruleId: ruleId as string | null };
    }),

  // ---- Links ----

  link: authedProcedure
    .input(
      z.object({
        fromId: z.string(),
        kind: z.string().trim().min(1).max(40),
        toId: z.string(),
        data: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .mutation(({ ctx, input }) => {
      const from = loadVisible(ctx.db, ctx.user.id, input.fromId);
      if (!canEditEntity(from.viewer, from.row)) throw new TRPCError({ code: 'FORBIDDEN' });
      const to = loadVisible(ctx.db, ctx.user.id, input.toId);
      if (to.row.systemId !== from.row.systemId) throw new TRPCError({ code: 'BAD_REQUEST' });
      // Only the DM adds a feature to a character, the player's own included (PLAN 13.3).
      if (isFeatureOfCharacter(from.row.typeKey, to.row.typeKey)) {
        requireDm(from.viewer);
        checkHasData(input.data);
        checkCounterData(input.data);
        // A typed choice is set with "Choose…" (choices.ts).
        if (CHOICE_TEXT in input.data) throw new TRPCError({ code: 'BAD_REQUEST', message: 'A choice is set with “Choose…” on the ability' });
      }
      // What a character chose inside an ability is the DM's, and has its own route, which checks it (C7).
      if (input.kind === CHOSE) {
        requireDm(from.viewer);
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'A choice is set with “Choose…” on the ability' });
      }
      // The options of a feature are the DM's to arrange.
      if (input.kind === OPTION_OF) {
        requireDm(from.viewer);
        checkOptionOf(ctx.db, from.row, to.row);
      }
      // The wiki tree is the DM's to arrange.
      if (input.kind === PARENT) {
        requireDm(from.viewer);
        checkParent(ctx.db, from.row, to.row);
      }
      // So is the cast of a story beat.
      if (input.kind === INVOLVES) {
        requireDm(from.viewer);
        checkInvolves(ctx.db, from.row, to.row);
      }
      // And the beats a session log touched.
      if (input.kind === TOUCHES) {
        requireDm(from.viewer);
        checkTouches(ctx.db, from.row, to.row);
      }
      checkListLink(ctx.db, input.kind, from.row, to.row);
      // A player cannot give a copy a secret block they could not read (secrets.ts).
      const checked = keepLinkSecrets(to.viewer, to.row, {}, nextLinkData(input.kind, {}, input.data, to.row, to.viewer));
      const data = mapLinkTexts(checked, to.row, (html) => ownMentions(ctx.db, to.row.systemId, html));
      checkLinkDataSize(data);
      // A spell ticked for today as it is added counts against the limit like any other tick (U12).
      if (input.kind === KNOWS) checkToday(ctx.db, from.row, null, {}, data, to.row);
      const id = nanoid();
      ctx.db.transaction((tx) => {
        tx.insert(links)
          .values({ id, systemId: from.row.systemId, fromId: from.row.id, kind: input.kind, toId: to.row.id, data, createdAt: Date.now() })
          .run();
        const changeId = logChange(tx, from.row, ctx.user.id, 'link', id, null, { kind: input.kind, toId: to.row.id, data });
        recordLink(tx, from.row, { kind: input.kind, toId: to.row.id, data }, true, ctx.user.id, changeId);
      });
      return { id };
    }),

  unlink: authedProcedure.input(z.object({ linkId: z.string() })).mutation(({ ctx, input }) => {
    const link = ctx.db.select().from(links).where(eq(links.id, input.linkId)).get();
    if (!link) throw new TRPCError({ code: 'NOT_FOUND' });
    const from = loadVisible(ctx.db, ctx.user.id, link.fromId);
    if (!canEditEntity(from.viewer, from.row)) throw new TRPCError({ code: 'FORBIDDEN' });
    if (link.kind === PARENT || link.kind === INVOLVES || link.kind === TOUCHES || link.kind === OPTION_OF || link.kind === CHOSE) requireDm(from.viewer);
    // A choice is taken away with "Choose…" on its ability, which keeps Progression History right (C7).
    if (link.kind === CHOSE) throw new TRPCError({ code: 'BAD_REQUEST', message: 'A choice is changed with “Choose…” on the ability' });
    // Only the DM takes a feature off a character; the feature is read deleted or not.
    const toType = ctx.db.select({ typeKey: entities.typeKey }).from(entities).where(eq(entities.id, link.toId)).get()?.typeKey;
    if (isFeatureOfCharacter(from.row.typeKey, toType)) requireDm(from.viewer);
    const item = loadEntityOrNull(ctx.db, link.toId);
    ctx.db.transaction((tx) => {
      // A one-off item has no life outside the inventory: removing it deletes the item. The link stays, so
      // that when the DM restores the item it is back in the inventory.
      if (link.kind === 'owns' && item?.typeKey === 'item' && item.values.oneoff === true) {
        tx.update(entities).set({ deletedAt: Date.now() }).where(eq(entities.id, item.id)).run();
        logChange(tx, item, ctx.user.id, 'delete', null, null, null);
        indexMentions(tx, item.id);
        return;
      }
      // An ability takes what was chosen inside it along (C7).
      removeChoicesOf(tx, from.row, link, ctx.user.id, false);
      tx.delete(links).where(eq(links.id, link.id)).run();
      const changeId = logChange(tx, from.row, ctx.user.id, 'link', link.id, { kind: link.kind, toId: link.toId, data: link.data }, null);
      recordLink(tx, from.row, link, false, ctx.user.id, changeId);
    });
    return { ok: true };
  }),

  /**
   * A one-off item of a character (PLAN 4.2): made and linked in one step by whoever may edit the
   * character, a player on their own included. It belongs to the character's owner and is visible
   * to the owner and the DM only.
   */
  createOneOff: authedProcedure
    .input(z.object({ characterId: z.string(), name: z.string().trim().min(1).max(200), quantity: z.number().int().min(0).max(9999).default(1) }))
    .mutation(({ ctx, input }) => {
      const from = loadVisible(ctx.db, ctx.user.id, input.characterId);
      if (from.row.typeKey !== 'character') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only a character has items' });
      if (!canEditEntity(from.viewer, from.row)) throw new TRPCError({ code: 'FORBIDDEN' });
      const now = Date.now();
      const item = {
        id: nanoid(),
        systemId: from.row.systemId,
        typeKey: 'item',
        name: input.name,
        nameRu: null,
        ownerId: from.row.ownerId,
        campaignIds: [],
        visibility: DM_ONLY,
        fieldVisibility: {},
        modules: [],
        customSchema: [],
        values: { oneoff: true },
        createdAt: now,
        updatedAt: now,
      };
      const linkId = nanoid();
      const data = { quantity: input.quantity };
      ctx.db.transaction((tx) => {
        tx.insert(entities).values(item).run();
        logChange(tx, item, ctx.user.id, 'create', null, null, { name: item.name, typeKey: item.typeKey });
        tx.insert(links).values({ id: linkId, systemId: item.systemId, fromId: from.row.id, kind: 'owns', toId: item.id, data, createdAt: now }).run();
        logChange(tx, from.row, ctx.user.id, 'link', linkId, null, { kind: 'owns', toId: item.id, data });
      });
      return { id: item.id, linkId };
    }),

  /** The DM turns a one-off item into a library item: the mark is cleared, the item is open to everyone and belongs to no one. */
  makeLibraryItem: authedProcedure.input(z.object({ id: z.string() })).mutation(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    requireDm(viewer);
    if (row.typeKey !== 'item' || row.values.oneoff !== true) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a one-off item' });
    ctx.db.transaction((tx) => {
      writeField(tx, row.id, 'oneoff', null, ctx.user.id);
      tx.update(entities).set({ visibility: EVERYONE, ownerId: null, updatedAt: Date.now() }).where(eq(entities.id, row.id)).run();
      logChange(tx, row, ctx.user.id, 'visibility', null, row.visibility, EVERYONE);
      logChange(tx, row, ctx.user.id, 'owner', null, row.ownerId, null);
    });
    return { ok: true };
  }),

  /**
   * Changes the data of a link: only the keys given, a key set to null is removed. Same right as
   * link and unlink, and the caller must see the other end too. One change-log entry.
   */
  updateLink: authedProcedure
    .input(z.object({ linkId: z.string(), data: z.record(z.string(), z.unknown()) }))
    .mutation(({ ctx, input }) => {
      const link = ctx.db.select().from(links).where(eq(links.id, input.linkId)).get();
      if (!link) throw new TRPCError({ code: 'NOT_FOUND' });
      const from = loadVisible(ctx.db, ctx.user.id, link.fromId);
      if (!canEditEntity(from.viewer, from.row)) throw new TRPCError({ code: 'FORBIDDEN' });
      const to = loadVisible(ctx.db, ctx.user.id, link.toId);
      // A choice names the ability it belongs to: that is not changed by hand (C7).
      if (link.kind === CHOSE) {
        requireDm(from.viewer);
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'A choice is changed with “Choose…” on the ability' });
      }
      // The class and the level gained of a character's feature are the DM's.
      if (isFeatureOfCharacter(from.row.typeKey, to.row.typeKey)) {
        if (GAINED_KEYS.some((key) => key in input.data)) requireDm(from.viewer);
        // The use counter has its own routes, which check it against the maximum (limited-uses.ts).
        if (USED in input.data || OWN_MAX in input.data) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The use counter is changed with its own buttons' });
        // So has the typed choice, which is the DM's (C7).
        if (CHOICE_TEXT in input.data) {
          requireDm(from.viewer);
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'A choice is set with “Choose…” on the ability' });
        }
        checkHasData(Object.fromEntries(Object.entries(input.data).filter(([, v]) => v !== null)));
      }
      // In the own texts of the copy, the mentions and the secret blocks hidden from the caller stay.
      const kept = keepLinkSecrets(to.viewer, to.row, link.data, nextLinkData(link.kind, link.data, input.data, to.row, to.viewer), (seen, html) =>
        keepHiddenMentions(ctx.db, to.row.systemId, to.viewer, seen, html) as string,
      );
      const data = mapLinkTexts(kept, to.row, (html) => ownMentions(ctx.db, to.row.systemId, html));
      checkLinkDataSize(data);
      if (JSON.stringify(data) === JSON.stringify(link.data)) return { ok: true };
      // A "Today" tick over the limit of its class is refused (U12).
      if (link.kind === KNOWS) checkToday(ctx.db, from.row, link.id, link.data, data, to.row);
      ctx.db.transaction((tx) => writeLinkData(tx, from.row, link, data, ctx.user.id));
      return { ok: true };
    }),

  /** Links from and to an entity. A link is returned only when the caller may see both ends. */
  links: authedProcedure.input(z.object({ id: z.string() })).query(({ ctx, input }) => {
    const { row, viewer } = loadVisible(ctx.db, ctx.user.id, input.id);
    // What a character has is not part of its outside view; its spells only when the DM opened their page (S4).
    const closed = closedTo(viewer, row);
    if (closed && !spellsPageOpen(schemaOf(row), row, viewer)) return [];
    const rows = ctx.db
      .select()
      .from(links)
      .where(and(eq(links.systemId, row.systemId), or(eq(links.fromId, row.id), eq(links.toId, row.id))))
      .all();
    const mentions = mentionResolver(ctx.db, row.systemId, viewer);
    // The use counters of a character's features are worked out from the character as this viewer receives it (C8).
    let character: Record<string, unknown> | null = null;
    const characterValue = (id: string) => (character ??= toDto(ctx.db, row, viewer).values)[id];
    const tables = ruleTables(ctx.db, row.systemId);
    const out = [];
    for (const l of rows) {
      const otherId = l.fromId === row.id ? l.toId : l.fromId;
      const other = ctx.db.select().from(entities).where(and(eq(entities.id, otherId), isNull(entities.deletedAt))).get();
      // The other end is an entry of the same System: the viewer's standing is told for this System alone.
      if (!other || other.systemId !== row.systemId || !canSeeEntity(viewer, other) || closedTo(viewer, other)) continue;
      if (closed && (l.kind !== KNOWS || l.fromId !== row.id)) continue;
      const seen = toDto(ctx.db, other, viewer).values;
      const [from, item] = l.fromId === row.id ? [row, other] : [other, row];
      // The own texts of a copy: secret blocks are read as whoever may edit the holder of the copy writes them.
      const texts = secretReader(viewer, canEditEntity(viewer, from));
      out.push({
        id: l.id,
        kind: l.kind,
        direction: l.fromId === row.id ? ('out' as const) : ('in' as const),
        // The item is the end the link points to; an override of a field hidden on it stays on the server.
        data: mapLinkSecrets(linkDataFor(l.kind, l.data, item, viewer), item, (html) => mentions(texts(cleanHtml(html)))),
        // The use counter of a feature of this character (C8).
        uses: row.typeKey === 'character' && l.fromId === row.id && l.kind === LINK_KIND.feature && other.typeKey === 'feature' ? counterOf(l.data, seen, characterValue, tables) : null,
        // The choice a feature of this character asks for, as this viewer may read the feature (C7).
        choose: row.typeKey === 'character' && l.fromId === row.id && l.kind === LINK_KIND.feature && other.typeKey === 'feature' ? chooseOf(seen) : null,
        other: {
          id: other.id,
          name: other.name,
          nameRu: other.nameRu,
          typeKey: other.typeKey,
          info: linkInfo(seen),
          // A one-off item of a character (PLAN 4.2).
          oneOff: other.typeKey === 'item' && seen.oneoff === true,
          // The values of an item for the columns of the inventory and the carried weight: only fields this viewer may see.
          item: other.typeKey === 'item' ? itemColumnValues(seen) : undefined,
          // Casting time, Concentration and Ritual of a spell for the Spells Known page: only fields this viewer may see.
          spell: other.typeKey === 'spell' ? knownSpellInfo(seen) : undefined,
          // Who can see the other end, for the DM-only style of the row. Only the DM receives it.
          seenBy: viewer.role === 'dm' ? { ownerId: other.ownerId, visibility: other.visibility } : undefined,
        },
      });
    }
    // What was chosen inside an ability is sent with that ability only: a choice whose ability link this
    // viewer does not receive (its feature is hidden from them) stays on the server (C7).
    const sent = new Set(out.map((l) => l.id));
    return out.filter((l) => l.kind !== CHOSE || (typeof l.data[OF] === 'string' && sent.has(l.data[OF])));
  }),
});

/** Whether a logged change is the adding of a feature to a character (a `has` link that was not there before). */
function isFeatureAdded(row: EntityRow, change: { target: string; oldValue: unknown; newValue: unknown }): boolean {
  return row.typeKey === 'character' && change.target === 'link' && change.oldValue === null && (change.newValue as { kind?: unknown } | null)?.kind === LINK_KIND.feature;
}

/** The newest row of the change log of an entity. */
const lastChangeId = (tx: Tx, entityId: string) =>
  tx.select({ id: changes.id }).from(changes).where(eq(changes.entityId, entityId)).orderBy(desc(changes.id)).limit(1).get()!.id;

/** Writes the data of a link and its change-log entry on the entity it starts from. */
export function writeLinkData(tx: Tx, from: EntityRow, link: typeof links.$inferSelect, data: Record<string, unknown>, userId: string) {
  tx.update(links).set({ data }).where(eq(links.id, link.id)).run();
  logChange(tx, from, userId, 'link', link.id, { kind: link.kind, toId: link.toId, data: link.data }, { kind: link.kind, toId: link.toId, data });
}

/** For the history: the name of what a logged link change points to. */
function linkedName(db: DB, c: { oldValue: unknown; newValue: unknown }): string | null {
  const toId = ((c.newValue ?? c.oldValue) as { toId?: unknown } | null)?.toId;
  if (typeof toId !== 'string') return null;
  return db.select({ name: entities.name }).from(entities).where(eq(entities.id, toId)).get()?.name ?? null;
}

/** The few values shown next to a linked entity in a list: only ones the viewer may see arrive here. */
function linkInfo(values: Record<string, unknown>) {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const number = (v: unknown) => (typeof v === 'number' ? v : null);
  return {
    kind: text(values.kind),
    ftype: text(values.ftype),
    itype: text(values.itype),
    class: text(values.class),
    subclass: text(values.subclass),
    tier: number(values.tier),
    circle: number(values.circle),
    action: text(values.action),
  };
}

/**
 * The card of a character in the character list: the main portrait, the allegiance, the tags, and
 * the values of the card fields the DM chose for the System. It is built from the values the viewer
 * may see, so a closed field is simply absent. Owner and campaign travel with every list row already.
 */
function cardsOf(db: DB, systemId: string, viewer: Viewer) {
  const chosen = new Set<string>(cardFieldsOf(db, systemId));
  const classNames = new Map<string, string | null>();
  const className = (classId: string) => {
    if (!classNames.has(classId)) classNames.set(classId, classOf(db, viewer, systemId, classId)?.name ?? null);
    return classNames.get(classId)!;
  };
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const options = new Map(allFields(getSchema('character')!).map((f) => [f.id, f.options ?? []]));
  const option = (fieldId: string, v: unknown) => options.get(fieldId)?.find((o) => o.value === v)?.label ?? null;
  const read: Partial<Record<CardFieldKey, (seen: Record<string, unknown>) => string | number | null>> = {
    race: (seen) => text(seen.race),
    // The classes taken from the rules, with their levels; the typed-in class where none is chosen.
    class: (seen) =>
      picksOf(seen.classes)
        .map((p) => ({ name: className(p.classId), level: p.level }))
        .filter((c) => c.name)
        .map((c) => `${c.name} ${c.level}`)
        .join(' / ') || text(seen.class),
    level: (seen) => (typeof seen.level === 'number' ? seen.level : null),
    kind: (seen) => option('kind', seen.kind),
    status: (seen) => option('status', seen.status),
    disposition: (seen) => text(seen.disposition),
  };
  return (seen: Record<string, unknown>) => {
    const values: Partial<Record<CardFieldKey, string | number | null>> = {};
    for (const { key } of CARD_FIELDS) if (chosen.has(key) && read[key]) values[key] = read[key](seen);
    return {
      portrait: text(seen.portrait),
      allegiance: text(seen.faction),
      tags: Array.isArray(seen.tags) ? (seen.tags as string[]) : [],
      values,
    };
  };
}

/** The card fields the DM chose for a System, in the order of the list of possible ones. */
export function cardFieldsOf(db: DB, systemId: string): CardFieldKey[] {
  const chosen = db.select({ settings: systems.settings }).from(systems).where(eq(systems.id, systemId)).get()?.settings.cardFields ?? [];
  return CARD_FIELDS.map((f) => f.key).filter((key) => chosen.includes(key));
}

/**
 * For a library entity, the ids of the characters linked to it that the viewer may see.
 * A player is told only about their own characters: what another player's character has is closed.
 * The links of the system are read once, on first use.
 */
function holdersOf(db: DB, systemId: string, viewer: Viewer) {
  let byTarget: Map<string, string[]> | null = null;
  return (entityId: string): string[] => {
    if (!byTarget) {
      byTarget = new Map();
      const visible = new Set(
        db
          .select()
          .from(entities)
          .where(and(eq(entities.systemId, systemId), eq(entities.typeKey, 'character'), isNull(entities.deletedAt)))
          .all()
          .filter((c) => canSeeEntity(viewer, c) && !closedTo(viewer, c))
          .map((c) => c.id),
      );
      for (const l of db.select().from(links).where(eq(links.systemId, systemId)).all())
        // A character that has a feature twice (once per level it is given at) is one holder.
        if (visible.has(l.fromId) && HOLDING_KINDS.has(l.kind) && !byTarget.get(l.toId)?.includes(l.fromId))
          byTarget.set(l.toId, [...(byTarget.get(l.toId) ?? []), l.fromId]);
    }
    return byTarget.get(entityId) ?? [];
  };
}
const HOLDING_KINDS = new Set(Object.values(LINK_KIND));

/** Campaign tags of an entity, without the campaigns a player is not part of. */
function visibleCampaigns(row: EntityRow, viewer: Viewer): string[] {
  return viewer.role === 'dm' ? row.campaignIds : row.campaignIds.filter((c) => viewer.campaignIds.includes(c));
}

/** Returns the ids without duplicates, or fails when one is not a campaign of this system. */
function checkCampaigns(db: DB, systemId: string, ids: string[]): string[] {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const known = new Set(db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.systemId, systemId)).all().map((c) => c.id));
  if (unique.some((id) => !known.has(id))) throw new TRPCError({ code: 'NOT_FOUND' });
  return unique;
}

/**
 * What a user may do with one field of one entity. Null when the entity or the field
 * does not exist for them. Used by the file routes, which live outside tRPC.
 */
export function fieldAccess(db: DB, userId: string, entityId: string, fieldId: string) {
  try {
    const { row, viewer } = loadVisible(db, userId, entityId);
    const dto = toDto(db, row, viewer);
    const field = allFields(dto.schema as EntitySchema).find((f) => f.id === fieldId);
    if (!field) return null;
    return { row, field, canEdit: dto.editableFields.includes(fieldId) };
  } catch {
    return null;
  }
}

/**
 * Whether a user may load an uploaded picture: only while a field they may see holds it.
 * A picture that was replaced or taken out of its gallery is no longer served.
 */
export function canSeeFile(db: DB, userId: string, file: { id: string; entityId: string }): boolean {
  try {
    const { row, viewer } = loadVisible(db, userId, file.entityId);
    const dto = toDto(db, row, viewer);
    return allFields(dto.schema).some((f) =>
      f.type === 'image' ? dto.values[f.id] === file.id : f.type === 'gallery' && ((dto.values[f.id] as string[] | undefined) ?? []).includes(file.id),
    );
  } catch {
    return false;
  }
}

/** A gallery the caller may change, with the picture that the call names. */
function editableGallery(db: DB, userId: string, input: { id: string; fieldId: string; fileId: string }) {
  const { row, viewer } = loadVisible(db, userId, input.id);
  const editable = toDto(db, row, viewer).editableFields;
  // A field the caller cannot see answers exactly like a field that does not exist.
  if (!editable.includes(input.fieldId)) throw new TRPCError({ code: 'FORBIDDEN' });
  const field = findField(schemaOf(row), input.fieldId)!;
  if (field.type !== 'gallery' || field.of) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not a gallery' });
  if (!galleryOf(field, row.values).includes(input.fileId)) throw new TRPCError({ code: 'NOT_FOUND' });
  return { row, field, editable };
}

/**
 * Records an uploaded picture and puts it into its field, as logged changes.
 * A gallery gets it as its last picture, and as its main picture when it has none.
 * A picture uploaded straight into the main field of a gallery joins that gallery too.
 */
export function attachImage(db: DB, row: EntityRow, fieldId: string, userId: string, file: { id: string; mime: string; size: number }) {
  const fields = allFields(schemaOf(row));
  const field = fields.find((f) => f.id === fieldId)!;
  const gallery = field.type === 'gallery' ? field : fields.find((f) => f.type === 'gallery' && f.main === field.id);
  db.transaction((tx) => {
    tx.insert(files)
      .values({ ...file, systemId: row.systemId, entityId: row.id, fieldId, createdBy: userId, createdAt: Date.now() })
      .run();
    const values = loadEntity(tx, row.id).values;
    if (gallery) writeField(tx, row.id, gallery.id, [...galleryOf(gallery, values), file.id].slice(-GALLERY_MAX), userId);
    if (field.type === 'image') writeField(tx, row.id, field.id, file.id, userId);
    else if (field.main && typeof values[field.main] !== 'string') writeField(tx, row.id, field.main, file.id, userId);
  });
}

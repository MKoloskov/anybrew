// Handbooks (task M4, PLAN.md 13.2, Class-abilities-plan.md 4.4). A handbook is a rules document with
// the "Handbook" section attached (HANDBOOK_MODULE), as a class is one with "Class". A handbook file
// holds several parts at once; its import goes through a review screen like the class import, and every
// entry it creates or updates is linked to the handbook: entry –in_handbook→ handbook, one link each.
//
// The handbook file:
//
//   {
//     "format": "anybrew-handbook", "version": 1,
//     "name": "Alternate Wizard", "nameRu": null,
//     "description": "<p>The text of the handbook's own page.</p>",
//     "source": "The Book of the Owner", "edition": "5e (2014)",
//     "classes": [ { "anybrew": "class", "name": "Alternate Wizard", "hitDie": 6, "features": [ ... ] } ],
//     "features": [ { "name": "Alert", "type": "Feat", "description": "<p>…</p>", "uses": "1", "recharge": "long rest" } ],
//     "spells": [ { "name": "Fire Bolt", "circle": 0, "range": "120 feet", "description": "<p>…</p>" } ],
//     "rules": [ { "name": "Spell Focus", "text": "<p>…</p>" } ]
//   }
//
// - `classes`: class files as today (classFile in classes.ts; "anybrew": "class" may be left out).
// - `features`: features of no class, such as feats and mechanics: name, `type` (the Type; "Feat" when
//   left out) and the fields of an ability of a class file without its levels and subclass: `action`,
//   `uses`, `recharge`, `choose`, `options`, `summary`, `description`.
// - `spells`: a name and any spell fields by their ids (schemas/spell-properties.ts), checked exactly as if
//   typed into the spell's page.
// - `rules`: a name and a `text` (HTML), the Text of a rules document.
//
// An entry is found again by its type and name: a class by its name, a class ability by its class as
// well (class-import.ts), a feature among the features of no class, a rule among the rules documents
// that are no class and no handbook. The handbook itself is found by its name among the handbooks.

import { TRPCError } from '@trpc/server';
import { and, eq, isNull } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { abilityFinder, classDocValues, cleanValues, importOptions, reviewClassFile, upsertEntity, writeClassFile, type ImportEnv } from './class-import';
import { abilityFields, CLASS_MODULE, classFile, featureKey, withOptionChoice } from './classes';
import type { DB } from './db';
import { entities, links } from './db/schema';
import { checkValue, logChange, toDto } from './routers/entity';
import { effectiveSchema } from './schemas';
import { FEAT_TYPE, IN_HANDBOOK, OPTION_OF, OPTION_TYPE } from './schemas/library';
import { HANDBOOK_MODULE } from './schemas/rule';
import { findField } from './schemas/types';
import { canSeeEntity, type Viewer } from './visibility';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type EntityRow = typeof entities.$inferSelect;
type Values = Record<string, unknown>;

const name = z.string().trim().min(1).max(200);
const nameRu = z.string().trim().max(200).nullable().default(null);
/** No two entries of one part share a name: each is found again by it. */
const unique = (part: string) => (list: { name: string }[], c: z.RefinementCtx) => {
  if (new Set(list.map((e) => e.name.toLowerCase())).size !== list.length) c.addIssue({ code: 'custom', message: `Two ${part} share a name` });
};

/** A feature of no class (a feat, a mechanic): the fields of an ability of a class file without levels and subclass, and a Type. */
export const handbookFeature = abilityFields
  .omit({ level: true, levels: true, subclass: true })
  .extend({ type: z.string().trim().min(1).max(500).default(FEAT_TYPE) })
  .transform(withOptionChoice);
/** A spell: a name, and spell fields by their ids. The fields are checked as if typed into the page. */
export const handbookSpell = z.object({ name, nameRu }).catchall(z.unknown());
/** A rule text. */
export const handbookRule = z.object({ name, nameRu, text: z.string().max(500_000).default('') });

export const handbookFile = z.object({
  format: z.literal('anybrew-handbook'),
  version: z.literal(1),
  name,
  nameRu,
  /** The text of the handbook's own page, as HTML. */
  description: z.string().max(500_000).default(''),
  source: z.string().trim().max(500).default(''),
  edition: z.string().trim().max(500).default(''),
  classes: z
    .array(classFile.extend({ anybrew: z.literal('class').default('class') }))
    .max(50)
    .superRefine(unique('classes'))
    .default([]),
  features: z.array(handbookFeature).max(2000).superRefine(unique('features')).default([]),
  spells: z.array(handbookSpell).max(2000).superRefine(unique('spells')).default([]),
  rules: z.array(handbookRule).max(500).superRefine(unique('rules')).default([]),
});
export type HandbookFile = z.infer<typeof handbookFile>;
type HandbookFeature = HandbookFile['features'][number];
type HandbookSpell = HandbookFile['spells'][number];

/** Reads a handbook file; a file that is not one is refused with the first fault. */
export function parseHandbook(data: unknown): HandbookFile {
  const parsed = handbookFile.safeParse(data);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new TRPCError({ code: 'BAD_REQUEST', message: `Not a handbook file: ${issue?.path.join('.') || 'file'}: ${issue?.message}` });
}

// The keys of the review screen: what the DM leaves out is sent back by them.
const lower = (s: string) => s.trim().toLowerCase();
export const classKey = (c: { name: string }) => `class|${lower(c.name)}`;
export const classFeatureKey = (c: { name: string }, f: { name: string; subclass: string | null }) => `class|${lower(c.name)}|${featureKey(f)}`;
export const entryKey = (part: 'feature' | 'spell' | 'rule', e: { name: string }) => `${part}|${lower(e.name)}`;

const sameText = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && lower(a) === lower(b);
const isHandbook = (e: EntityRow) => e.typeKey === 'rule' && e.modules.includes(HANDBOOK_MODULE);
const hasClass = (e: EntityRow) => typeof e.values.class === 'string' && e.values.class.trim() !== '';

/** Finds what a handbook file would update. `all` are the entries of the System that are not deleted. */
function finder(db: DB | Tx, systemId: string, all: EntityRow[]) {
  const options = abilityFinder(db, systemId, all, '');
  const isOption = new Set(db.select({ fromId: links.fromId }).from(links).where(and(eq(links.systemId, systemId), eq(links.kind, OPTION_OF))).all().map((l) => l.fromId));
  return {
    /** For the options of a feature (its `ability` finds nothing: a feature of the file has no class). */
    options,
    handbook: (n: string) => all.find((e) => isHandbook(e) && sameText(e.name, n)),
    feature: (f: { name: string }) => all.find((e) => e.typeKey === 'feature' && !isOption.has(e.id) && !hasClass(e) && sameText(e.name, f.name)),
    spell: (s: { name: string }) => all.find((e) => e.typeKey === 'spell' && sameText(e.name, s.name)),
    rule: (r: { name: string }) => all.find((e) => e.typeKey === 'rule' && !e.modules.includes(CLASS_MODULE) && !isHandbook(e) && sameText(e.name, r.name)),
  };
}

const status = (old: unknown) => (old ? ('update' as const) : ('new' as const));

/** What the review screen shows: every part, each entry with "new" or "update" and the key to leave it out by. */
export function reviewHandbook(db: DB | Tx, systemId: string, all: EntityRow[], data: HandbookFile) {
  const find = finder(db, systemId, all);
  return {
    name: data.name,
    status: status(find.handbook(data.name)),
    source: data.source,
    edition: data.edition,
    classes: data.classes.map((c) => {
      const review = reviewClassFile(db, systemId, all, c);
      return { ...review, key: classKey(c), features: review.features.map((f, i) => ({ ...f, key: classFeatureKey(c, c.features[i]!) })) };
    }),
    features: data.features.map((f) => {
      const old = find.feature(f);
      return {
        key: entryKey('feature', f),
        name: f.name,
        type: f.type,
        choose: f.choose,
        options: f.options.map((o) => ({ name: o.name, status: status(find.options.option(old, o)) })),
        status: status(old),
      };
    }),
    spells: data.spells.map((s) => ({ key: entryKey('spell', s), name: s.name, circle: typeof s.circle === 'number' ? s.circle : null, status: status(find.spell(s)) })),
    rules: data.rules.map((r) => ({ key: entryKey('rule', r), name: r.name, status: status(find.rule(r)) })),
  };
}
export type HandbookReview = ReturnType<typeof reviewHandbook>;

/** Runs a check of one entry; a refusal names the entry. */
function forEntry<T>(what: string, check: () => T): T {
  try {
    return check();
  } catch (e) {
    if (e instanceof TRPCError) throw new TRPCError({ code: e.code, message: `${what}: ${e.message}` });
    throw e;
  }
}

const SPELL_NAMES = new Set(['name', 'nameRu']);

/** The values of a spell of the file, each checked as if typed into the spell's page. */
function spellValues(db: DB | Tx, systemId: string, s: HandbookSpell): Values {
  const schema = effectiveSchema('spell', [])!;
  const raw: Values = {};
  for (const [key, value] of Object.entries(s)) {
    if (SPELL_NAMES.has(key)) continue;
    const field = findField(schema, key);
    if (!field || field.serverOnly) throw new TRPCError({ code: 'BAD_REQUEST', message: `A spell has no field “${key}”` });
    raw[key] = value === undefined ? null : value;
    if (raw[key] !== null) forEntry(`Field “${key}”`, () => checkValue(field, raw[key]));
  }
  return cleanValues(db, systemId, 'spell', [], raw);
}

function featureValues(db: DB | Tx, systemId: string, f: HandbookFeature): Values {
  return cleanValues(db, systemId, 'feature', [], {
    ftype: f.type,
    action: f.action,
    uses: f.uses,
    recharge: f.recharge,
    choose_from: f.choose?.from ?? null,
    choose_count: f.choose?.count ?? null,
    choose_label: f.choose?.label ?? null,
    summary: f.summary,
    description: f.description,
  });
}

/**
 * The values of every entry of the file, checked as if typed into its page. Called for the dry run as
 * well, so that a file that does not fit is refused on the review screen already, with nothing written.
 */
export function prepareHandbook(db: DB | Tx, systemId: string, data: HandbookFile) {
  return {
    handbook: forEntry(`Handbook “${data.name}”`, () =>
      cleanValues(db, systemId, 'rule', [HANDBOOK_MODULE], { body: data.description, handbook_source: data.source, handbook_edition: data.edition }),
    ),
    classes: data.classes.map((c) => forEntry(`Class “${c.name}”`, () => classDocValues(db, systemId, c))),
    features: data.features.map((f) => forEntry(`Feature “${f.name}”`, () => featureValues(db, systemId, f))),
    spells: data.spells.map((s) => forEntry(`Spell “${s.name}”`, () => spellValues(db, systemId, s))),
    rules: data.rules.map((r) => forEntry(`Rule “${r.name}”`, () => cleanValues(db, systemId, 'rule', [], { body: r.text }))),
  };
}

/**
 * Writes a handbook file inside the caller's transaction: the handbook, then every part that is not
 * left out, each change logged as the class import logs it. Every entry written is linked to the
 * handbook once; a second import finds the link and adds none. Returns the id of the handbook.
 */
export function writeHandbook(tx: Tx, base: ImportEnv, all: EntityRow[], data: HandbookFile, values: ReturnType<typeof prepareHandbook>, skip: Set<string>): string {
  const find = finder(tx, base.systemId, all);
  const env: ImportEnv = { ...base, source: 'Handbook file' };
  const handbookId = upsertEntity(tx, env, find.handbook(data.name), {
    id: nanoid(),
    typeKey: 'rule',
    name: data.name,
    nameRu: data.nameRu,
    modules: [HANDBOOK_MODULE],
    values: values.handbook,
  });
  const written: string[] = [];
  const entries: ImportEnv = { ...env, written };
  data.classes.forEach((c, i) => {
    if (skip.has(classKey(c))) return;
    writeClassFile(tx, entries, all, c, values.classes[i]!, (f) => skip.has(classFeatureKey(c, f)));
  });
  data.features.forEach((f, i) => {
    if (skip.has(entryKey('feature', f))) return;
    const old = find.feature(f);
    const id = upsertEntity(tx, entries, old, { id: nanoid(), typeKey: 'feature', name: f.name, nameRu: f.nameRu, modules: [], values: values.features[i]! });
    importOptions(tx, entries, find.options, old, id, f.options, { ftype: OPTION_TYPE });
  });
  data.spells.forEach((s, i) => {
    if (skip.has(entryKey('spell', s))) return;
    upsertEntity(tx, entries, find.spell(s), { id: nanoid(), typeKey: 'spell', name: s.name, nameRu: s.nameRu, modules: [], values: values.spells[i]! });
  });
  data.rules.forEach((r, i) => {
    if (skip.has(entryKey('rule', r))) return;
    upsertEntity(tx, entries, find.rule(r), { id: nanoid(), typeKey: 'rule', name: r.name, nameRu: r.nameRu, modules: [], values: values.rules[i]! });
  });

  const linked = new Set(
    tx
      .select({ fromId: links.fromId })
      .from(links)
      .where(and(eq(links.systemId, base.systemId), eq(links.kind, IN_HANDBOOK), eq(links.toId, handbookId)))
      .all()
      .map((l) => l.fromId),
  );
  for (const id of written) {
    if (id === handbookId || linked.has(id)) continue;
    linked.add(id);
    const linkId = nanoid();
    tx.insert(links).values({ id: linkId, systemId: base.systemId, fromId: id, kind: IN_HANDBOOK, toId: handbookId, data: {}, createdAt: base.now }).run();
    logChange(tx, { id, systemId: base.systemId }, base.userId, 'link', linkId, null, { kind: IN_HANDBOOK, toId: handbookId, data: {} });
  }
  return handbookId;
}

/** The part of a handbook's page an entry is listed in. */
function groupOf(e: EntityRow): 'classes' | 'features' | 'spells' | 'rules' | 'other' {
  if (e.typeKey === 'rule') return e.modules.includes(CLASS_MODULE) ? 'classes' : 'rules';
  if (e.typeKey === 'feature') return 'features';
  if (e.typeKey === 'spell') return 'spells';
  return 'other';
}

const textOf = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * For the page of an entry: what the handbook lists, when the entry is a handbook, and the handbooks the
 * entry is in. Only entries this viewer may see are sent; a handbook hidden from them is not named.
 */
export function handbookPage(db: DB, viewer: Viewer, row: EntityRow) {
  const visible = (id: string) => {
    const e = db.select().from(entities).where(and(eq(entities.id, id), isNull(entities.deletedAt))).get();
    return e && e.systemId === row.systemId && canSeeEntity(viewer, e) ? e : null;
  };
  const ofKind = db.select().from(links).where(and(eq(links.systemId, row.systemId), eq(links.kind, IN_HANDBOOK)));
  const entries = isHandbook(row)
    ? ofKind
        .all()
        .filter((l) => l.toId === row.id)
        .map((l) => visible(l.fromId))
        .filter((e): e is EntityRow => !!e)
        .map((e) => {
          // Type and class of a feature, circle of a spell: only as far as this viewer may see those fields.
          const seen = e.typeKey === 'feature' || e.typeKey === 'spell' ? toDto(db, e, viewer).values : {};
          return {
            id: e.id,
            name: e.name,
            nameRu: e.nameRu,
            typeKey: e.typeKey,
            group: groupOf(e),
            ftype: textOf(seen.ftype),
            class: textOf(seen.class),
            circle: typeof seen.circle === 'number' ? seen.circle : null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  const handbooks = ofKind
    .all()
    .filter((l) => l.fromId === row.id)
    .map((l) => visible(l.toId))
    .filter((e): e is EntityRow => !!e)
    .map((e) => ({ id: e.id, name: e.name, nameRu: e.nameRu }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { isHandbook: isHandbook(row), entries, handbooks };
}

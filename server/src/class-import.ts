// The import of the abilities of a class file (C6 to C8): what the review screen says about one
// ability, and the writing of one ability with its options. Kept apart from the route so that the
// import of a handbook file (M4) can call the same functions for the classes it holds.

import { and, eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { levelsOf } from './class-abilities';
import { CLASS_MODULE, featureKey, type ClassFile, type ClassFileAbility } from './classes';
import type { DB } from './db';
import { entities, links } from './db/schema';
import { checkPrepared } from './memorization';
import { hasMention, indexMentions, settleField } from './mentions';
import { checkValue, logChange, writeField } from './routers/entity';
import { effectiveSchema } from './schemas';
import { CLASS_FEATURE, OPTION_OF, OPTION_TYPE } from './schemas/library';
import { HANDBOOK_MODULE } from './schemas/rule';
import { findField } from './schemas/types';
import { EVERYONE } from './visibility';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type EntityRow = typeof entities.$inferSelect;
type Values = Record<string, unknown>;

const sameText = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Every level an ability of the file is given at: `level` and `levels` together, lowest first. */
export const fileLevels = (f: { level: number | null; levels: number[] }) => (f.levels.length ? levelsOf({ tier: f.level, levels: f.levels }) : f.level ? [f.level] : []);

/** Values checked against the schema of the type, exactly as if typed into the sheet. Empty ones are left out. */
export function cleanValues(db: DB | Tx, systemId: string, typeKey: string, modules: string[], values: Values): Values {
  const schema = effectiveSchema(typeKey, modules)!;
  const out: Values = {};
  for (const [key, raw] of Object.entries(values)) {
    const empty = raw === null || raw === '' || (Array.isArray(raw) && !raw.length);
    const value = empty ? null : settleField(db, { systemId, customSchema: [], typeKey, modules }, key, checkValue(findField(schema, key)!, raw));
    if (value !== null) out[key] = value;
  }
  return out;
}

export type ImportEnv = {
  systemId: string;
  userId: string;
  now: number;
  /** What the change log names as the source of a new entry; "Class file" when not given. */
  source?: string;
  /** Collects the id of every entry the import writes, created or updated (the handbook import links them, M4). */
  written?: string[];
};

/**
 * Writes an entry of an import file: one that exists gets the values of the file, each as a logged
 * change (its name and Russian name stay), a new one is created open to everyone.
 */
export function upsertEntity(tx: Tx, env: ImportEnv, old: EntityRow | undefined, entry: { id: string; typeKey: string; name: string; nameRu: string | null; modules: string[]; values: Values }): string {
  if (old) {
    env.written?.push(old.id);
    for (const [key, value] of Object.entries(entry.values)) writeField(tx, old.id, key, value, env.userId);
    const withModules = [...new Set([...old.modules, ...entry.modules])];
    if (withModules.length !== old.modules.length) {
      tx.update(entities).set({ modules: withModules, updatedAt: env.now }).where(eq(entities.id, old.id)).run();
      logChange(tx, old, env.userId, 'modules', null, old.modules, withModules);
    }
    return old.id;
  }
  const row = {
    id: entry.id,
    systemId: env.systemId,
    typeKey: entry.typeKey,
    name: entry.name,
    nameRu: entry.nameRu,
    ownerId: null,
    campaignIds: [],
    visibility: EVERYONE,
    fieldVisibility: {},
    modules: entry.modules,
    customSchema: [],
    values: entry.values,
    createdAt: env.now,
    updatedAt: env.now,
  };
  tx.insert(entities).values(row).run();
  env.written?.push(entry.id);
  logChange(tx, row, env.userId, 'create', null, null, { name: entry.name, typeKey: entry.typeKey, source: env.source ?? 'Class file' });
  if (Object.values(entry.values).some(hasMention)) indexMentions(tx, entry.id);
  return entry.id;
}

/**
 * Finds what a class file would update: the abilities of a class by name, and the options of an
 * ability by name. An option is never taken for an ability of the class, whatever it is called.
 * `all` are the entries of the System that are not deleted.
 */
export function abilityFinder(db: DB | Tx, systemId: string, all: EntityRow[], className: string) {
  const optionLinks = db.select().from(links).where(and(eq(links.systemId, systemId), eq(links.kind, OPTION_OF))).all();
  const isOption = new Set(optionLinks.map((l) => l.fromId));
  const byId = new Map(all.map((e) => [e.id, e]));
  return {
    ability: (f: { name: string }) => all.find((e) => e.typeKey === 'feature' && !isOption.has(e.id) && sameText(e.name, f.name) && sameText(e.values.class, className)),
    option: (parent: EntityRow | undefined, o: { name: string }) =>
      parent ? optionLinks.filter((l) => l.toId === parent.id).map((l) => byId.get(l.fromId)).find((e) => e?.typeKey === 'feature' && sameText(e.name, o.name)) : undefined,
  };
}
export type AbilityFinder = ReturnType<typeof abilityFinder>;

/** What the review screen shows of one ability of the file. */
export function reviewAbility(find: AbilityFinder, f: ClassFileAbility) {
  const old = find.ability(f);
  return {
    key: featureKey(f),
    name: f.name,
    level: f.level ?? fileLevels(f)[0] ?? null,
    levels: fileLevels(f),
    subclass: f.subclass,
    uses: f.uses || null,
    recharge: f.recharge,
    // The choice inside the ability, and its own options (C7).
    choose: f.choose,
    options: f.options.map((o) => ({ name: o.name, status: find.option(old, o) ? ('update' as const) : ('new' as const) })),
    status: old ? ('update' as const) : ('new' as const),
  };
}

/**
 * Writes one ability of a class file as a feature of the library, and its options as features tied
 * to it. An ability or an option that exists under the same name is updated, not doubled; an option
 * the file no longer names stays. Returns the id of the ability.
 */
export function importAbility(tx: Tx, env: ImportEnv, find: AbilityFinder, className: string, f: ClassFileAbility): string {
  const old = find.ability(f);
  const values = cleanValues(tx, env.systemId, 'feature', [], {
    ftype: CLASS_FEATURE,
    class: className,
    subclass: f.subclass,
    tier: fileLevels(f)[0] ?? null,
    // Only a file that lists the levels writes them; a file without `levels` imports as before.
    levels: f.levels.length ? fileLevels(f).map(String) : null,
    action: f.action,
    // Limited uses (C8); a file without them leaves the feature as it is.
    uses: f.uses,
    recharge: f.recharge,
    // The choice (C7); a file without it leaves the feature as it is.
    choose_from: f.choose?.from ?? null,
    choose_count: f.choose?.count ?? null,
    choose_label: f.choose?.label ?? null,
    summary: f.summary,
    description: f.description,
  });
  const id = upsertEntity(tx, env, old, { id: nanoid(), typeKey: 'feature', name: f.name, nameRu: f.nameRu, modules: [], values });
  // An option is filed with its class, under a Type of its own: it is no ability the class gives by itself.
  importOptions(tx, env, find, old, id, f.options, { ftype: OPTION_TYPE, class: className, subclass: f.subclass });
  return id;
}

/**
 * Writes the options of a feature of an import file as features tied to it (`option_of`). An option
 * that exists under the same name is updated, not doubled; a new one gets `filed` (its Type and class).
 */
export function importOptions(tx: Tx, env: ImportEnv, find: AbilityFinder, old: EntityRow | undefined, id: string, options: ClassFileAbility['options'], filed: Values) {
  for (const o of options) {
    const oldOption = find.option(old, o);
    const optionValues = cleanValues(tx, env.systemId, 'feature', [], {
      ...(oldOption ? {} : filed),
      summary: o.summary,
      description: o.description,
    });
    const optionId = upsertEntity(tx, env, oldOption, { id: nanoid(), typeKey: 'feature', name: o.name, nameRu: o.nameRu, modules: [], values: optionValues });
    if (oldOption) continue;
    const linkId = nanoid();
    tx.insert(links).values({ id: linkId, systemId: env.systemId, fromId: optionId, kind: OPTION_OF, toId: id, data: {}, createdAt: env.now }).run();
    logChange(tx, { id: optionId, systemId: env.systemId }, env.userId, 'link', linkId, null, { kind: OPTION_OF, toId: id, data: {} });
  }
}

/**
 * The rules document a class file updates: the class of that name, or else a rules document of that
 * name that is no handbook (it becomes the class). A handbook is never taken for a class (M4).
 */
export function findClassDoc(all: EntityRow[], name: string): EntityRow | undefined {
  const rules = all.filter((e) => e.typeKey === 'rule' && sameText(e.name, name));
  return rules.find((e) => e.modules.includes(CLASS_MODULE)) ?? rules.find((e) => !e.modules.includes(HANDBOOK_MODULE));
}

/** What the review screen shows of a class file. `all` are the entries of the System that are not deleted. */
export function reviewClassFile(db: DB | Tx, systemId: string, all: EntityRow[], data: ClassFile) {
  const find = abilityFinder(db, systemId, all, data.name);
  return {
    name: data.name,
    status: findClassDoc(all, data.name) ? ('update' as const) : ('new' as const),
    hitDie: data.hitDie,
    saves: data.saves.map((s) => s.toUpperCase()).join(', '),
    tableLevels: data.table?.rows.length ?? 0,
    subclasses: data.subclasses,
    features: data.features.map((f) => reviewAbility(find, f)),
  };
}

/** The values of the rules document of a class file, checked as if typed into the page; refuses what does not fit. */
export function classDocValues(db: DB | Tx, systemId: string, data: ClassFile): Values {
  checkPrepared(data.spellsPrepared);
  return cleanValues(db, systemId, 'rule', [CLASS_MODULE], {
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
}

/**
 * Writes a class file: its rules document with the Class section (`values` from classDocValues), and
 * every ability that is not skipped. Returns the id of the document.
 */
export function writeClassFile(tx: Tx, env: ImportEnv, all: EntityRow[], data: ClassFile, values: Values, skip: (f: ClassFileAbility) => boolean): string {
  const find = abilityFinder(tx, env.systemId, all, data.name);
  const id = upsertEntity(tx, env, findClassDoc(all, data.name), { id: nanoid(), typeKey: 'rule', name: data.name, nameRu: data.nameRu, modules: [CLASS_MODULE], values });
  for (const f of data.features) if (!skip(f)) importAbility(tx, env, find, data.name, f);
  return id;
}

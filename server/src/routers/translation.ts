import { TRPCError } from '@trpc/server';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db';
import { changes, entities, members, systems, translations } from '../db/schema';
import { AS_DM, mentionResolver } from '../mentions';
import { htmlToText } from '../richtext';
import { effectiveSchema, getSchema } from '../schemas';
import { allFields, findField } from '../schemas/types';
import { authedProcedure, requireDm, router, viewerFor } from '../trpc';
import { cleanTranslation, isLongText, writeNameRu, writeTranslation } from './entity';

// Bulk translation (PLAN.md 4.10): the DM downloads every long text that waits for its Russian,
// with the Glossary, has the file translated in a session, and brings it back.

export const TRANSLATION_FORMAT = 'anybrew-translation';
export const TRANSLATION_VERSION = 1;
/** How many names of skipped entries the summary of an import lists, for each reason. */
const NAMES_SHOWN = 5;

type EntityRow = typeof entities.$inferSelect;

export type TranslationText = {
  entityId: string;
  entityName: string;
  typeKey: string;
  typeName: string;
  fieldId: string;
  fieldLabel: string;
  /** "html" for rich text: the Russian keeps the same tags. "text" for plain text. */
  format: 'html' | 'text';
  status: 'missing' | 'outdated';
  /** The English to translate. Brought back unchanged, it tells which English the Russian was made from. */
  source: string;
  /** For an outdated text: the Russian made from an older English. */
  oldRu?: string;
  /** To fill in. Left empty, the entry is skipped on import. */
  ru: string;
};

export type TranslationName = {
  entityId: string;
  typeKey: string;
  typeName: string;
  /** The English name. Brought back unchanged, it tells which English the Russian was made for. */
  name: string;
  /** To fill in. Left empty, the entry is skipped on import. */
  ru: string;
};

const isEmpty = (format: 'html' | 'text', text: string) => (format === 'html' ? htmlToText(text) : text.trim()) === '';

/**
 * The long texts whose English was last written by a player. Text written by players is not
 * translated (PLAN.md 4.10), so the file leaves them out. A text with no edit in the change log
 * (an import) counts as the DM's.
 */
function playerWritten(db: DB, systemId: string): Set<string> {
  const dms = new Set(
    db
      .select({ userId: members.userId })
      .from(members)
      .where(and(eq(members.systemId, systemId), eq(members.role, 'dm')))
      .all()
      .map((m) => m.userId),
  );
  const lastWriter = new Map<string, string>();
  for (const c of db
    .select({ entityId: changes.entityId, key: changes.key, userId: changes.userId })
    .from(changes)
    .where(and(eq(changes.systemId, systemId), eq(changes.target, 'field')))
    .orderBy(asc(changes.id))
    .all())
    lastWriter.set(`${c.entityId}/${c.key}`, c.userId);
  return new Set([...lastWriter].filter(([, userId]) => !dms.has(userId)).map(([key]) => key));
}

export function buildTranslationFile(db: DB, systemId: string) {
  const system = db.select().from(systems).where(eq(systems.id, systemId)).get()!;
  const rows = db
    .select()
    .from(entities)
    .where(and(eq(entities.systemId, systemId), isNull(entities.deletedAt)))
    .all();
  const glossary = rows
    .filter((row) => row.typeKey === 'glossary')
    .map((row) => ({
      term: row.name,
      ru: row.nameRu ?? '',
      definition: typeof row.values.definition === 'string' ? row.values.definition : '',
      aliases: Array.isArray(row.values.aliases) ? (row.values.aliases as string[]) : [],
    }))
    .sort((a, b) => a.term.localeCompare(b.term));

  const byPlayer = playerWritten(db, systemId);
  const russian = new Map<string, { text: string; sourceSnapshot: string }>();
  for (const t of db
    .select({ entityId: translations.entityId, fieldId: translations.fieldId, text: translations.text, sourceSnapshot: translations.sourceSnapshot })
    .from(translations)
    .innerJoin(entities, eq(entities.id, translations.entityId))
    .where(and(eq(entities.systemId, systemId), eq(translations.lang, 'ru')))
    .all())
    russian.set(`${t.entityId}/${t.fieldId}`, t);

  // One entity's texts stay together, in the order of its sheet; entities by type, then by name.
  const sorted = [...rows].sort(
    (a, b) => (getSchema(a.typeKey)?.plural ?? a.typeKey).localeCompare(getSchema(b.typeKey)?.plural ?? b.typeKey) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  // The file is the DM's, and its texts are resolved like any text that leaves: a mention carries the
  // current name of its entry, and one of a deleted entry is plain words.
  const mentions = mentionResolver(db, systemId, AS_DM);
  const shown = (format: 'html' | 'text', text: string) => (format === 'html' ? mentions(text) : text);
  const texts: TranslationText[] = [];
  for (const row of sorted) {
    const schema = effectiveSchema(row.typeKey, row.modules, row.customSchema);
    if (!schema) continue;
    for (const field of allFields(schema)) {
      if (!isLongText(field)) continue;
      const source = row.values[field.id];
      const format = field.type === 'richtext' ? 'html' : 'text';
      const key = `${row.id}/${field.id}`;
      if (typeof source !== 'string' || isEmpty(format, source) || byPlayer.has(key)) continue;
      const old = russian.get(key);
      if (old && old.sourceSnapshot === source) continue;
      texts.push({
        entityId: row.id,
        entityName: row.name,
        typeKey: row.typeKey,
        typeName: schema.name,
        fieldId: field.id,
        fieldLabel: field.label,
        format,
        status: old ? 'outdated' : 'missing',
        source: shown(format, source),
        ...(old ? { oldRu: shown(format, old.text) } : {}),
        ru: '',
      });
    }
  }
  // Names without a Russian form. A name a player wrote (an entry the player owns) is not translated,
  // and glossary terms have their Russian form in the glossary list.
  const names: TranslationName[] = sorted
    .filter((row) => !row.nameRu?.trim() && !row.ownerId && row.typeKey !== 'glossary' && row.name.trim() !== '')
    .map((row) => ({ entityId: row.id, typeKey: row.typeKey, typeName: getSchema(row.typeKey)?.name ?? row.typeKey, name: row.name, ru: '' }));
  return {
    format: TRANSLATION_FORMAT,
    version: TRANSLATION_VERSION,
    systemId: system.id,
    systemName: system.name,
    exportedAt: new Date().toISOString(),
    instructions:
      'Write the Russian of each "source" into its "ru". Keep the HTML tags of entries with format "html", ' +
      'and every <div data-secret="..."> around the same paragraphs with its attribute unchanged: it marks a part that only some readers may see. ' +
      'Use the Russian forms of the glossary terms. Do not change "source", "entityId" or "fieldId". Leave "ru" empty to skip an entry. ' +
      'The list "names" holds the names of entries: write the Russian name into "ru" and do not change "name" or "entityId". ' +
      'Proper names of people and places are transliterated, not translated.',
    glossary,
    texts,
    names,
  };
}

/** What an import reads of the file. Every other key of the file is ignored. */
const translationFile = z.object({
  format: z.literal(TRANSLATION_FORMAT),
  version: z.literal(TRANSLATION_VERSION),
  systemId: z.string(),
  texts: z
    .array(
      z.object({
        entityId: z.string().max(64),
        fieldId: z.string().max(64),
        entityName: z.string().max(200).optional(),
        fieldLabel: z.string().max(200).optional(),
        source: z.string().max(500_000),
        ru: z.string().max(500_000),
      }),
    )
    .max(20_000),
  // Optional: a file exported before the names were added still imports. The Russian name is as long as setNameRu allows.
  names: z
    .array(z.object({ entityId: z.string().max(64), name: z.string().max(200), ru: z.string().max(200) }))
    .max(20_000)
    .optional(),
});

// An entry of another System is skipped as "gone", like one that does not exist: the answer never
// tells a DM whether an id belongs to another System (task F29, point F of the security review).
const SKIP_REASONS = ['empty', 'gone', 'unchanged'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
const NAME_SKIP_REASONS = ['empty', 'gone', 'hasRussian', 'changed'] as const;
export type NameSkipReason = (typeof NAME_SKIP_REASONS)[number];

export const translationRouter = router({
  /** The translation file of a System: the long texts without a current Russian, and the Glossary. DM only. */
  exportFile: authedProcedure.input(z.object({ systemId: z.string() })).query(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    return buildTranslationFile(ctx.db, input.systemId);
  }),

  /**
   * Stores the Russian texts of a translation file. The file is checked as a whole first; then each
   * filled entry is stored as setTranslation stores it, with the file's English as its source.
   */
  importFile: authedProcedure.input(z.object({ systemId: z.string(), data: z.unknown() })).mutation(({ ctx, input }) => {
    requireDm(viewerFor(ctx.db, ctx.user.id, input.systemId));
    const parsed = translationFile.safeParse(input.data);
    if (!parsed.success) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This is not a translation file of anybrew (version 1).' });
    if (parsed.data.systemId !== input.systemId)
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'This translation file was made for another System. Nothing was imported.' });

    let stored = 0;
    const skipped = Object.fromEntries(SKIP_REASONS.map((r) => [r, { count: 0, names: [] as string[] }])) as Record<SkipReason, { count: number; names: string[] }>;
    const mentions = mentionResolver(ctx.db, input.systemId, AS_DM);
    let namesStored = 0;
    const nameSkipped = Object.fromEntries(NAME_SKIP_REASONS.map((r) => [r, { count: 0, names: [] as string[] }])) as Record<NameSkipReason, { count: number; names: string[] }>;
    ctx.db.transaction((tx) => {
      const skip = (reason: SkipReason, name: string) => {
        const s = skipped[reason];
        s.count++;
        if (s.names.length < NAMES_SHOWN) s.names.push(name);
      };
      for (const entry of parsed.data.texts) {
        const row: EntityRow | undefined = tx
          .select()
          .from(entities)
          .where(and(eq(entities.id, entry.entityId), eq(entities.systemId, input.systemId), isNull(entities.deletedAt)))
          .get();
        const schema = row && effectiveSchema(row.typeKey, row.modules, row.customSchema);
        const field = schema ? findField(schema, entry.fieldId) : undefined;
        // Names come from the file, so nothing of another System is shown.
        const name = `${entry.entityName ?? entry.entityId}: ${field ? field.label : (entry.fieldLabel ?? entry.fieldId)}`;
        if (entry.ru.trim() === '') skip('empty', name);
        else if (!row || !isLongText(field)) skip('gone', name);
        else {
          const text = cleanTranslation(field, entry.ru);
          const old = tx
            .select({ text: translations.text })
            .from(translations)
            .where(and(eq(translations.entityId, row.id), eq(translations.fieldId, field.id), eq(translations.lang, 'ru')))
            .get();
          if (text === null) skip('empty', name);
          else if (old?.text === text) skip('unchanged', name);
          else {
            // The file holds the English with its mentions resolved; brought back unchanged, it is the stored English.
            const english = row.values[field.id];
            const source = field.type === 'richtext' && typeof english === 'string' && mentions(english) === entry.source ? english : entry.source;
            writeTranslation(tx, row, field.id, text, source, ctx.user.id);
            stored++;
          }
        }
      }
      for (const entry of parsed.data.names ?? []) {
        const row: EntityRow | undefined = tx
          .select()
          .from(entities)
          .where(and(eq(entities.id, entry.entityId), eq(entities.systemId, input.systemId), isNull(entities.deletedAt)))
          .get();
        const skipName = (reason: NameSkipReason) => {
          const s = nameSkipped[reason];
          s.count++;
          if (s.names.length < NAMES_SHOWN) s.names.push(entry.name || entry.entityId);
        };
        const nameRu = entry.ru.trim();
        if (nameRu === '') skipName('empty');
        else if (!row) skipName('gone');
        else if (row.nameRu?.trim()) skipName('hasRussian');
        else if (row.name !== entry.name) skipName('changed');
        else {
          writeNameRu(tx, row, nameRu, ctx.user.id);
          namesStored++;
        }
      }
    });
    return { stored, skipped, names: { stored: namesStored, skipped: nameSkipped } };
  }),
});

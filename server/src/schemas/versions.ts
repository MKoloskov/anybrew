import { attacksWithRange, modifiersFromLines } from '../combat';
import { readDay } from '../dates';
import type { Audience } from '../visibility';
import type { FieldType } from './types';

// Schema versioning.
//
// Stored data is keyed by the ids of schema nodes: the values of an entity, its audience overrides,
// its translations, its pictures and its change log. Adding a field needs nothing. Every other
// change to a schema (renaming an id, removing a node, moving a node out of a group, changing a
// field's type or options, changing who sees a node by default) needs a migration here, so the
// stored data follows the schema.
//
// How to change a schema:
//   1. Edit the schema files.
//   2. Run `npm run schema:check -w server`. It lists what changed and prints the ops to write.
//   3. Add ONE migration with those ops to the end of `schemaMigrations`, numbered one higher.
//   4. Run `npm run schema:accept -w server` and commit `snapshot.json` with the code.
// A test (test/schema-versioning.test.ts) fails until this is done.
//
// Every System records the version its data is at. On start the server brings each System up to
// date (after a safety copy of the database); an import does the same for the imported file.
//
// All ids in the ops of one migration are the ids from BEFORE that migration, except `rename.to`.
// Inside one migration the ops take effect in this order: move, convert, rename, remove, modules.

export type SchemaOp =
  /** A group or field gets a new id. Values, overrides, translations, pictures and history follow. */
  | { op: 'rename'; type: string; from: string; to: string }
  /** A group or field is gone. Its value, override and translations are deleted; its id is never used again. */
  | { op: 'remove'; type: string; id: string }
  /**
   * A group or field left the groups in `lost` (they are no longer above it). Where an entity
   * narrowed one of those groups, the node gets that audience itself, so nothing becomes wider.
   * `default` and `ownerOnly` repeat what the node carries in the new schema.
   */
  | { op: 'move'; type: string; id: string; lost: string[]; default?: Audience; ownerOnly?: boolean }
  /**
   * A field changes its type or loses options. `fn` rewrites each stored value and the values in the history.
   * On an entity it also gets the entity's values (a copy), where it may keep what the new type cannot hold;
   * in the history it gets none.
   */
  | { op: 'convert'; type: string; id: string; to: FieldType; fn?: (value: unknown, values?: Record<string, unknown>) => unknown }
  | { op: 'renameModule'; type: string; from: string; to: string }
  | { op: 'removeModule'; type: string; key: string }
  /**
   * States on purpose that the default audience of a node changed (who sees it without an override),
   * or of everything under a group, or of the whole type with id '*'. Changes no data.
   */
  | { op: 'access'; type: string; id: string; why: string };

export type SchemaMigration = {
  /** 1, 2, 3… with no gaps. */
  version: number;
  date: string;
  what: string;
  ops: SchemaOp[];
};

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Version 2: the text Date of a session log as a day; what cannot be read goes to the front of the summary. */
export function sessionDate(value: unknown, values?: Record<string, unknown>): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const day = readDay(value);
  if (day === null && values) {
    const summary = typeof values.summary === 'string' ? values.summary : '';
    values.summary = `<p>Date as written: ${escapeHtml(value.trim())}</p>${summary}`;
  }
  return day;
}

/** Version 0 is the schemas as they stood on 2026-11-18. Tests add their own entries. */
export const schemaMigrations: SchemaMigration[] = [
  {
    version: 1,
    date: '2026-11-27',
    what: 'Delete the old text field "category" of features: it was replaced by "ftype" and "class", and its stored values were only carried along in exports.',
    ops: [{ op: 'remove', type: 'feature', id: 'category' }],
  },
  {
    version: 2,
    date: '2026-12-05',
    what: 'The Date of a session log becomes a real date (task U13). A text that cannot be read as a date leaves the log without a date and is put in front of its summary as "Date as written: …".',
    ops: [{ op: 'convert', type: 'session', id: 'date', to: 'date', fn: sessionDate }],
  },
  {
    version: 3,
    date: '2026-12-05',
    what: 'Combat modifiers of a character become rows with a target, a kind, a value and Active (U9): each old line is a modifier with that name, no target and not active. A stored Attacks table gets the column "Range".',
    ops: [
      { op: 'convert', type: 'character', id: 'combat_modifiers', to: 'modifiers', fn: modifiersFromLines },
      { op: 'convert', type: 'character', id: 'attacks', to: 'table', fn: attacksWithRange },
    ],
  },
  {
    version: 4,
    date: '2026-12-05',
    what: 'The hand-filled "Can memorize" of a character becomes the own number that the DM sets: the limit now comes from the "Spells prepared" formula of the class (U12), and a number that was typed in stays in force as the own number of that character.',
    ops: [{ op: 'rename', type: 'character', from: 'memorize_limit', to: 'memorize_own' }],
  },
];

export const currentSchemaVersion = () => schemaMigrations.length;

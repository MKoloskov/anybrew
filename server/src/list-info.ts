import { spellTableValues } from './spell-table';

// What the library browser reads beside the name: the tags and the summary of a row, and the school and classes of a spell.

/**
 * The search values of a list row. Like the rest of `info`, it is built only from the values the
 * viewer may see, so a field the DM closed is simply absent.
 */
export function searchInfo(values: Record<string, unknown>) {
  const tags = Array.isArray(values.tags) ? values.tags.filter((t): t is string => typeof t === 'string' && !!t.trim()) : [];
  const summary = typeof values.summary === 'string' && values.summary.trim() ? values.summary.trim() : null;
  return { tags, summary };
}

/**
 * The school and the classes of a spell (S1), for the columns, filters, folders and search of the
 * Spells browser. Absent values, and values of fields the viewer may not see, are null and [].
 */
export function spellInfo(values: Record<string, unknown>) {
  const school = typeof values.school === 'string' && values.school ? values.school : null;
  const availableTo = Array.isArray(values.available_to) ? values.available_to.filter((c): c is string => typeof c === 'string') : [];
  // The other properties of the spell table (S2), again only those the viewer may see.
  return { school, availableTo, spell: spellTableValues(values) };
}

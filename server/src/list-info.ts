// What the library browser searches beside the name: the tags and the summary of a row.

/**
 * The search values of a list row. Like the rest of `info`, it is built only from the values the
 * viewer may see, so a field the DM closed is simply absent.
 */
export function searchInfo(values: Record<string, unknown>) {
  const tags = Array.isArray(values.tags) ? values.tags.filter((t): t is string => typeof t === 'string' && !!t.trim()) : [];
  const summary = typeof values.summary === 'string' && values.summary.trim() ? values.summary.trim() : null;
  return { tags, summary };
}

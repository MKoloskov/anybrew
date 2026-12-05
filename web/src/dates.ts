// A day of a `date` field (task U13) is stored as `YYYY-MM-DD`; the reader sees it in their usual form.

/** `2026-03-12` as the reader's browser writes a date ("Mar 12, 2026", "12 мар. 2026 г."); anything else as it is. */
export function showDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

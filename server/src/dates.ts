// Dates of a `date` field (task U13): stored as `YYYY-MM-DD`, a day without a time or a time zone.

const pad = (n: number) => String(n).padStart(2, '0');

/** The text `YYYY-MM-DD` of a real day, or null when there is no such day (30 February). */
function dayText(year: number, month: number, day: number): string | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}

/** Whether a stored value is a date as a `date` field keeps it. */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return !!m && dayText(Number(m[1]), Number(m[2]), Number(m[3])) === value;
}

/** The day of a moment in the server's own time zone, as `YYYY-MM-DD`. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Month names, English and Russian (the name and the "of" form: март, марта). A word is a month when
// it has at least three letters and begins one of these (Sept, Sep, сент).
const MONTHS: string[][] = [
  ['january', 'январь', 'января'],
  ['february', 'февраль', 'февраля'],
  ['march', 'март', 'марта'],
  ['april', 'апрель', 'апреля'],
  ['may', 'май', 'мая'],
  ['june', 'июнь', 'июня'],
  ['july', 'июль', 'июля'],
  ['august', 'август', 'августа'],
  ['september', 'сентябрь', 'сентября'],
  ['october', 'октябрь', 'октября'],
  ['november', 'ноябрь', 'ноября'],
  ['december', 'декабрь', 'декабря'],
];

function monthOf(word: string): number | null {
  const w = word.toLowerCase().replace(/ё/g, 'е');
  if (w.length < 3) return null;
  const i = MONTHS.findIndex((names) => names.some((n) => n.startsWith(w)));
  return i < 0 ? null : i + 1;
}

/**
 * Reads a date written as text: `YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY` or `D Month YYYY` (English or
 * Russian month names, "12 марта 2025 г." too). Returns `YYYY-MM-DD`, or null when it cannot be read.
 */
export function readDay(text: string): string | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return dayText(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(t);
  if (m) return dayText(Number(m[4]), Number(m[3]), Number(m[1]));
  m = /^(\d{1,2})\s+(\p{L}+)\.?,?\s+(\d{4})(?:\s*(?:г\.?|года))?\.?$/iu.exec(t);
  if (m) {
    const month = monthOf(m[2]!);
    return month === null ? null : dayText(Number(m[3]), month, Number(m[1]));
  }
  return null;
}

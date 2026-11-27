/** A glossary term as the server sends it: only values the reader may see. */
export type Term = { id: string; term: string; ru: string | null; definition: string; aliases: string[] };

/** A piece of a text: plain text, or a word or phrase that is a glossary term. */
export type Piece = string | { text: string; term: Term };

export type Matcher = { split: (text: string, skipId?: string | null) => Piece[] };

const normal = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds glossary terms in texts. Built once per glossary: one expression holds every term and alias,
 * longest first, so where two overlap the longer wins. Whole words only, in any letter case;
 * a term of several words also matches across a line break. Terms without a definition are not marked.
 */
export function buildMatcher(terms: Term[]): Matcher {
  const byKey = new Map<string, Term>();
  for (const t of terms) {
    if (!t.definition) continue;
    for (const key of [t.term, ...t.aliases]) {
      const k = normal(key);
      if (k && !byKey.has(k)) byKey.set(k, t);
    }
  }
  const keys = [...byKey.keys()].sort((a, b) => b.length - a.length);
  const pattern = keys.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${keys.map((k) => escape(k).replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
    : null;

  return {
    split(text, skipId) {
      if (!pattern || !text) return [text];
      const pieces: Piece[] = [];
      let last = 0;
      for (const m of text.matchAll(pattern)) {
        const term = byKey.get(normal(m[0]));
        // On the page of a term, its own name is not marked in its own text.
        if (!term || term.id === skipId) continue;
        if (m.index > last) pieces.push(text.slice(last, m.index));
        pieces.push({ text: m[0], term });
        last = m.index + m[0].length;
      }
      if (last < text.length) pieces.push(text.slice(last));
      return pieces;
    },
  };
}

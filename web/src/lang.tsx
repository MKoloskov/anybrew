import { createContext, useContext, useMemo } from 'react';
import { TermPopover } from './components/TermPopover';
import { buildMatcher, type Matcher, type Term } from './glossary-match';
import { trpc } from './trpc';

export type Lang = 'en' | 'ru';

const LangContext = createContext<{ lang: Lang; terms: Map<string, Term>; matcher: Matcher }>({
  lang: 'en',
  terms: new Map(),
  matcher: buildMatcher([]),
});

/** Makes the reader's language and the system's glossary available to everything inside. */
export function LangProvider({ lang, systemId, children }: { lang: Lang; systemId: string; children: React.ReactNode }) {
  const glossary = trpc.entity.glossary.useQuery({ systemId }, { staleTime: 60_000 });
  const value = useMemo(() => {
    const terms = new Map<string, Term>();
    for (const t of glossary.data ?? []) for (const key of [t.term, ...t.aliases]) terms.set(key.trim().toLowerCase(), t);
    // Long texts are searched for terms with one matcher per glossary, not one per text.
    return { lang, terms, matcher: buildMatcher(glossary.data ?? []) };
  }, [lang, glossary.data]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext).lang;

/** The reader's language and the matcher of glossary terms, for marking terms in long texts. */
export const useGlossary = () => useContext(LangContext);

/** "Elara Fairhold (Элара Фейрхольд)" for a Russian reader, the English name alone otherwise. */
export function useBilingual() {
  const lang = useLang();
  return (name: string, ru?: string | null) => (lang === 'ru' && ru ? `${name} (${ru})` : name);
}

/**
 * A label of the sheet. English always; a Russian reader gets the Russian form after it.
 * When the label is a glossary term, it is underlined with dots and shows the definition on hover or tap.
 */
export function Label({ text, ru }: { text: string; ru?: string | null }) {
  const { lang, terms } = useContext(LangContext);
  // "Perception (WIS)" is looked up as "Perception".
  const term = terms.get(text.toLowerCase()) ?? terms.get(text.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase());
  const russian = ru ?? term?.ru;
  const shown = lang === 'ru' && russian ? `${text} (${russian})` : text;
  if (!term?.definition) return <>{shown}</>;
  return (
    <TermPopover term={term} lang={lang}>
      {shown}
    </TermPopover>
  );
}

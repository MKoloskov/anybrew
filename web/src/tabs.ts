// The sections of a system that list entities of one type.
export type EntityTabDef = { key: string; label: string; typeKey: string; noun: string; plural: string };

export const ENTITY_TABS: EntityTabDef[] = [
  { key: 'characters', label: 'Characters', typeKey: 'character', noun: 'character', plural: 'characters' },
  { key: 'features', label: 'Features', typeKey: 'feature', noun: 'feature', plural: 'features' },
  { key: 'spells', label: 'Spells', typeKey: 'spell', noun: 'spell', plural: 'spells' },
  { key: 'items', label: 'Items', typeKey: 'item', noun: 'item', plural: 'items' },
  { key: 'rules', label: 'Rules', typeKey: 'rule', noun: 'rule', plural: 'rules' },
  { key: 'glossary', label: 'Glossary', typeKey: 'glossary', noun: 'term', plural: 'terms' },
  { key: 'wiki', label: 'Wiki', typeKey: 'wiki', noun: 'wiki page', plural: 'wiki pages' },
  { key: 'story', label: 'Story', typeKey: 'storybeat', noun: 'story beat', plural: 'story beats' },
  { key: 'notes', label: 'Notes', typeKey: 'note', noun: 'note', plural: 'notes' },
];

// Session logs (task W5) live in the Story tab, which has no tab of its own for them.
export const SESSION_TAB: EntityTabDef = { key: 'story', label: 'Sessions', typeKey: 'session', noun: 'session log', plural: 'session logs' };

export const tabOfType = (typeKey: string) => [...ENTITY_TABS, SESSION_TAB].find((t) => t.typeKey === typeKey);

// Types that have no list of their own but are shown inside a tab (task W8): a spell list is opened as an
// entry page of the Spells tab, where its spells are shown. Other types have no screen at all (crafting data, task L5).
const TYPES_IN_TAB: Record<string, { tabKey: string; label: string }> = { spelllist: { tabKey: 'spells', label: 'Spell lists' } };
const OTHER_LABELS: Record<string, string> = { component: 'Components', quality: 'Qualities' };

/** The tab key where a search result of this type opens; null when the type has no screen (the plain entry page opens under Notes). */
export const tabKeyOfType = (typeKey: string): string | null => tabOfType(typeKey)?.key ?? TYPES_IN_TAB[typeKey]?.tabKey ?? null;

/** The label of a type in the search filter. */
export const labelOfType = (typeKey: string): string =>
  tabOfType(typeKey)?.label ?? TYPES_IN_TAB[typeKey]?.label ?? OTHER_LABELS[typeKey] ?? typeKey;

/** The groups of the search results, in order: one per tab (a type shown inside a tab joins it), then "Other". */
export const SEARCH_GROUPS: { key: string; label: string; typeKeys: (typeKey: string) => boolean }[] = [
  ...[...ENTITY_TABS, SESSION_TAB].map((t) => ({
    key: t.typeKey,
    label: t.label,
    typeKeys: (k: string) => k === t.typeKey || (TYPES_IN_TAB[k]?.tabKey === t.key && t.typeKey === ENTITY_TABS.find((x) => x.key === t.key)?.typeKey),
  })),
  { key: 'other', label: 'Other', typeKeys: (k) => !tabOfType(k) && !TYPES_IN_TAB[k] },
];

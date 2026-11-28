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

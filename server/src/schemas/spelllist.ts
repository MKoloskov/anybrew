import type { EntitySchema } from './types';

// A spell list (task S3): a class list or a homebrew list such as "Spellplague-touched". Which spells
// are in it is a set of links of kind `lists` from the list to each spell (server/src/spell-lists.ts).
// Only the DM makes lists; a new one is open to players, like spells. It has no tab of its own.
export const spelllist: EntitySchema = {
  key: 'spelllist',
  name: 'Spell list',
  plural: 'Spell lists',
  playerCreatable: false,
  openByDefault: true,
  groups: [
    {
      kind: 'group',
      id: 'list',
      label: 'Spell list',
      children: [{ kind: 'field', id: 'description', label: 'Description', type: 'longtext', ru: 'Описание' }],
    },
  ],
};

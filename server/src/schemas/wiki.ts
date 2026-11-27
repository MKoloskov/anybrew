import { DM_ONLY } from '../visibility';
import type { EntitySchema } from './types';

// A page of the world wiki (PLAN.md section 4.4). Its parent page is a link of kind `parent`
// (server/src/wiki.ts), not a field. Mentions, secret blocks and the Obsidian import build on it later.
export const wiki: EntitySchema = {
  key: 'wiki',
  name: 'Wiki page',
  plural: 'Wiki',
  playerCreatable: false,
  // A world wiki holds secrets: a new page is DM-only until the DM opens it.
  groups: [
    {
      kind: 'group',
      id: 'page',
      label: 'Page',
      children: [
        { kind: 'field', id: 'summary', label: 'Summary', type: 'text', ru: 'Кратко' },
        { kind: 'field', id: 'categories', label: 'Categories', type: 'list', ru: 'Категории' },
        { kind: 'field', id: 'text', label: 'Text', type: 'richtext', ru: 'Текст' },
      ],
    },
    {
      kind: 'group',
      id: 'dm',
      label: 'DM notes',
      ru: 'Заметки ведущего',
      visibility: DM_ONLY,
      children: [{ kind: 'field', id: 'dm_notes', label: 'Secrets', type: 'longtext', ru: 'Секреты' }],
    },
  ],
};

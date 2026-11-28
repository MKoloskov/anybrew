import { DM_ONLY } from '../visibility';
import type { EntitySchema } from './types';

// A story beat of a campaign (PLAN.md section 4.5, task W4). The name is its title. Its place in the
// story is the server-only field `order` (server/src/storybeats.ts); the entries it involves are
// links of kind `involves` from the beat.
export const BEAT_STATUSES = [
  { value: 'planned', label: 'Planned' },
  { value: 'in_play', label: 'In play' },
  { value: 'done', label: 'Done' },
  { value: 'dropped', label: 'Dropped' },
];

export const storybeat: EntitySchema = {
  key: 'storybeat',
  name: 'Story beat',
  plural: 'Story',
  playerCreatable: false,
  // A beat may spoil the story: a new beat is DM-only until the DM opens it.
  groups: [
    {
      kind: 'group',
      id: 'beat',
      label: 'Story beat',
      ru: 'Событие сюжета',
      children: [
        { kind: 'field', id: 'summary', label: 'Summary', type: 'text', ru: 'Кратко' },
        { kind: 'field', id: 'status', label: 'Status', type: 'select', ru: 'Статус', options: BEAT_STATUSES },
        { kind: 'field', id: 'session', label: 'Session number', type: 'number', ru: 'Номер сессии' },
        { kind: 'field', id: 'text', label: 'Text', type: 'richtext', ru: 'Текст' },
        { kind: 'field', id: 'order', label: 'Order', type: 'number', ru: 'Порядок', serverOnly: true },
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

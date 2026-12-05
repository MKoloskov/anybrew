import { DM_ONLY } from '../visibility';
import type { EntitySchema } from './types';

// A session log (PLAN.md section 4.5, task W5). The name is its title; the story beats it touched are
// links of kind `touches` from the log (server/src/sessions.ts). Only the DM makes logs.
export const session: EntitySchema = {
  key: 'session',
  name: 'Session log',
  plural: 'Sessions',
  playerCreatable: false,
  // A log may spoil the story: a new log is DM-only until the DM opens it.
  groups: [
    {
      kind: 'group',
      id: 'log',
      label: 'Session log',
      ru: 'Журнал сессии',
      children: [
        { kind: 'field', id: 'number', label: 'Session number', type: 'number', ru: 'Номер сессии' },
        { kind: 'field', id: 'date', label: 'Date', type: 'date', ru: 'Дата' },
        { kind: 'field', id: 'summary', label: 'Summary', type: 'richtext', ru: 'Краткое содержание' },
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

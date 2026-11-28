import { LEGALITY, SCARCITY, STATUS } from './spell-properties';
import type { EntitySchema, SchemaField } from './types';

// The crafting data (task S1), as the Obsidian notes `_Schema/Component.md` and `_Schema/Quality.md`
// list it. Option values are the notes' texts exactly. The types have no tab yet; they are DM-only
// by default, like a draft that is not placed in the world.

type Extra = Partial<Omit<SchemaField, 'kind' | 'id' | 'label' | 'type' | 'ru'>>;
const f = (id: string, label: string, type: SchemaField['type'], ru: string, extra: Extra = {}): SchemaField => ({ kind: 'field', id, label, type, ru, ...extra });
const options = (values: string[]) => values.map((value) => ({ value, label: value }));

/** Component –has_quality→ Quality: what the component is about; decides which effects it can produce. */
export const HAS_QUALITY = 'has_quality';
/** Quality –opposed_to→ Quality: combining the two raises the DC. One link either way makes a pair opposed. */
export const OPPOSED_TO = 'opposed_to';

export const component: EntitySchema = {
  key: 'component',
  name: 'Component',
  plural: 'Components',
  playerCreatable: false,
  groups: [
    {
      kind: 'group',
      id: 'component',
      label: 'Component',
      ru: 'Компонент',
      children: [
        // What the component does in a craft; a component can have several roles.
        f('role', 'Role', 'multiselect', 'Роль', { options: options(['Base', 'Power source', 'Modifier']) }),
        // The strongest effect it can power, as a spell level, 0 to 9.
        f('potency', 'Potency', 'number', 'Мощь'),
        // Unstable and Wild raise the DC.
        f('stability', 'Stability', 'select', 'Стабильность', { options: options(['Stable', 'Unstable', 'Wild']) }),
        // How many measures one harvest gives.
        f('measures', 'Measures', 'text', 'Меры'),
        // Check and DC to harvest it properly.
        f('harvest', 'Harvest', 'text', 'Сбор'),
        f('scarcity', 'Scarcity', 'select', 'Редкость', { options: options(SCARCITY) }),
        f('legality', 'Legality', 'select', 'Легальность', { options: options(LEGALITY) }),
        // Market price per measure, in $.
        f('price', 'Price', 'text', 'Цена'),
        // Creature (with CR), plant, mineral, place.
        f('source', 'Source', 'text', 'Источник'),
        f('status', 'Status', 'select', 'Статус', { options: options(STATUS) }),
        f('description', 'Description', 'richtext', 'Описание'),
      ],
    },
  ],
};

export const quality: EntitySchema = {
  key: 'quality',
  name: 'Quality',
  plural: 'Qualities',
  playerCreatable: false,
  groups: [
    {
      kind: 'group',
      id: 'quality',
      label: 'Quality',
      ru: 'Качество',
      children: [
        // Where the quality comes from.
        f('kind', 'Kind', 'select', 'Вид', { options: options(['Element', 'Creature trait', 'Form', 'Concept']) }),
        // Yes: an item with this quality uses a random effect table even when a specialist makes it.
        f('forces_random', 'Forces random', 'boolean', 'Всегда случайно'),
        f('status', 'Status', 'select', 'Статус', { options: options(STATUS) }),
        // One or two lines on what the quality is about.
        f('summary', 'Summary', 'longtext', 'Кратко'),
        // The effect ladder: a d6 table from weak to strong.
        f('ladder', 'Effect ladder', 'table', 'Лестница эффектов', { columns: ['d6', 'Effect'] }),
      ],
    },
  ],
};

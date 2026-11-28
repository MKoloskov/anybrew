import { DM_ONLY } from '../visibility';
import type { SchemaField, SchemaGroup } from './types';

// The owner's spell properties (task S1), as the Obsidian note `_Schema/Spell.md` lists them.
// The vault is the master copy of the spells, so every option value is the note's text exactly.
// `level` of the note is the existing field `circle`; `action` keeps the casting text as it was imported.

type Extra = Partial<Omit<SchemaField, 'kind' | 'id' | 'label' | 'type' | 'ru'>>;
const f = (id: string, label: string, type: SchemaField['type'], ru: string, extra: Extra = {}): SchemaField => ({ kind: 'field', id, label, type, ru, ...extra });
const options = (...values: string[]) => values.map((value) => ({ value, label: value }));
const choice = (id: string, label: string, ru: string, values: string[], extra: Extra = {}) => f(id, label, 'select', ru, { options: options(...values), ...extra });
const several = (id: string, label: string, ru: string, values: string[]) => f(id, label, 'multiselect', ru, { options: options(...values) });
const group = (id: string, label: string, ru: string, children: SchemaField[]): SchemaGroup => ({ kind: 'group', id, label, ru, children });

export const SCHOOLS = ['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation'];
export const CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];
/** How hard a thing is to find for sale. Spells and crafting components share the scale. */
export const SCARCITY = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Fabled'];
/** The regulatory status: Open is freely sold, Forbidden is banned. Spells and components share the scale. */
export const LEGALITY = ['Open', 'Licensed', 'Restricted', 'Controlled', 'Forbidden'];
/** The DM's working state of a note: still a draft, or placed in the world. */
export const STATUS = ['draft', 'placed'];

/** The groups of the spell page, inside its top group, before tags, summary and description. */
export function spellPropertyGroups(circle: SchemaField, action: SchemaField): SchemaGroup[] {
  return [
    group('spell_what', 'What it is', 'Что это', [
      // 0 is a cantrip. The note calls it `level`.
      circle,
      choice('school', 'School', 'Школа', SCHOOLS),
      several('domain', 'Domain', 'Сфера', ['Arcane', 'Primal', 'Divine']),
      several('available_to', 'Available to', 'Доступно классам', CLASSES),
      choice('access_tier', 'Access tier', 'Уровень доступа', ['Common', 'Class', 'Specialist / Subclass', 'Unique']),
    ]),
    group('spell_casting', 'Casting', 'Сотворение', [
      several('casting_time', 'Casting time', 'Время сотворения', [
        'Reaction',
        'Bonus',
        'Standard',
        'Full-round',
        'N rounds',
        '1 minute',
        '1 minute or more',
        'Ritual',
      ]),
      action,
      f('ritual', 'Ritual', 'boolean', 'Ритуал'),
      f('components', 'Components', 'text', 'Компоненты'),
      f('range', 'Range', 'text', 'Дистанция'),
      f('duration', 'Duration', 'text', 'Длительность'),
      choice('concentration', 'Concentration', 'Концентрация', ['No', 'Yes']),
      choice('drop_effect', 'Drop effect', 'Если прервать', ['Fizzle', 'Stay', 'Detonate']),
    ]),
    group('spell_effect', 'Effect', 'Эффект', [
      f('attack_save', 'Attack / save', 'text', 'Атака / спасбросок'),
      choice('result_template', 'Result template', 'Шаблон результата', ['Basic damage', 'Save negates', 'Control', 'Check result', 'Attack']),
      choice('incapacitation', 'Incapacitation', 'Выводит из строя', ['Yes', 'No']),
      f('caster_check', 'Caster check', 'text', 'Проверка заклинателя'),
      choice('dodge_parry', 'Dodge / parry', 'Уклонение / парирование', ['Dodge', 'Parry', 'None']),
      f('specialization', 'Specialization', 'text', 'Специализация'),
    ]),
    group('spell_world', 'World', 'В мире', [
      // The owner's ranking, S (best) to D (very bad): a working note of the DM.
      choice('l33tness', 'L33tness', 'Крутость', ['S', 'A', 'B', 'C', 'D'], { visibility: DM_ONLY }),
      // How hard it is to find one for sale, not how strong it is.
      choice('scarcity', 'Scarcity', 'Редкость', SCARCITY),
      choice('legality', 'Legality', 'Легальность', LEGALITY),
      // Decided by level first and legality second.
      f('scroll_cost', 'Scroll cost', 'text', 'Цена свитка'),
    ]),
    group('spell_source', 'Source', 'Источник', [
      f('source', 'Source', 'text', 'Источник'),
      f('imported_from', 'Imported from', 'text', 'Откуда импортировано', { visibility: DM_ONLY }),
      choice('status', 'Status', 'Статус', STATUS, { visibility: DM_ONLY }),
    ]),
  ];
}

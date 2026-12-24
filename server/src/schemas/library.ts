import { spellPropertyGroups } from './spell-properties';
import type { EntitySchema, SchemaField } from './types';

// The shared libraries that characters link to: features (class features, feats, origins,
// attacks), spells and items. These are the first, small versions of the types: they hold what the
// Chronica library held. The item type grows in phase 2 (inventory); the spell type has the owner's
// 25 spell properties (S1).

/** When the use counter of a feature is reset: by a short rest, by a long rest, or only by hand (C8). */
export const RECHARGE = [
  { value: 'short', label: 'Short rest' },
  { value: 'long', label: 'Long rest' },
  { value: 'none', label: 'By hand only' },
] as const;
export type Recharge = (typeof RECHARGE)[number]['value'];

/** What an ability lets a character choose from (C7): its own options, feats or spells of the library, or a typed text. */
export const CHOOSE_FROM = [
  { value: 'options', label: 'Its own options' },
  { value: 'feat', label: 'Feats of the library' },
  { value: 'spell', label: 'Spells of the library' },
  { value: 'text', label: 'A typed text' },
] as const;
export type ChooseFrom = (typeof CHOOSE_FROM)[number]['value'];

const f = (id: string, label: string, type: SchemaField['type'], ru?: string): SchemaField => ({ kind: 'field', id, label, type, ru });

export const feature: EntitySchema = {
  key: 'feature',
  name: 'Feature',
  plural: 'Features',
  playerCreatable: false,
  openByDefault: true,
  groups: [
    {
      kind: 'group',
      id: 'feature',
      label: 'Feature',
      children: [
        // What kind of feature it is: "Class feature", "Feat", "Maneuver", "Origin"… Free text, so the
        // owner adds kinds by typing them; the screen offers the ones already in use.
        f('ftype', 'Type', 'text', 'Тип'),
        // The class it belongs to, when it belongs to one.
        f('class', 'Class', 'text', 'Класс'),
        // Empty for a feature of the class itself.
        f('subclass', 'Subclass', 'text', 'Подкласс'),
        // The character level at which it is gained.
        f('tier', 'Level gained', 'number', 'Уровень получения'),
        // Every level it is given at, for a feature a class gives several times ("4", "8", "12"…). Level gained is the first of them.
        f('levels', 'Levels gained', 'list', 'Уровни получения'),
        f('action', 'Action', 'text', 'Действие'),
        // Limited uses (C8): a number or a formula of the character sheet ("prof_bonus", "max(1, int_mod)"),
        // worked out for the character that has the feature, and when its counter is reset.
        f('uses', 'Uses', 'text', 'Использования'),
        { ...f('recharge', 'Recharge', 'select', 'Восстановление'), options: RECHARGE.map((r) => ({ value: r.value, label: r.label })) },
        // A choice inside the ability (C7): from what the character chooses, how many (empty is one), and for a
        // typed text what it is called on the sheet ("Ability scores raised"). No "Choose from" is no choice.
        { ...f('choose_from', 'Choose from', 'select', 'Выбор из'), options: CHOOSE_FROM.map((c) => ({ value: c.value, label: c.label })) },
        f('choose_count', 'Choose how many', 'number', 'Сколько выбрать'),
        f('choose_label', 'Choice label', 'text', 'Название выбора'),
        f('tags', 'Tags', 'list', 'Теги'),
        f('summary', 'Summary', 'longtext', 'Кратко'),
        f('description', 'Description', 'richtext', 'Описание'),
      ],
    },
  ],
};

export const spell: EntitySchema = {
  key: 'spell',
  name: 'Spell',
  plural: 'Spells',
  playerCreatable: false,
  openByDefault: true,
  groups: [
    {
      kind: 'group',
      id: 'spell',
      label: 'Spell',
      children: [
        // The owner's spell properties, in groups (spell-properties.ts). 0 is a cantrip.
        ...spellPropertyGroups(f('circle', 'Circle', 'number', 'Круг'), f('action', 'Casting (as imported)', 'text', 'Сотворение (как в импорте)')),
        f('tags', 'Tags', 'list', 'Теги'),
        f('summary', 'Summary', 'longtext', 'Кратко'),
        f('description', 'Description', 'richtext', 'Описание'),
      ],
    },
  ],
};

/** How hard an item is to find. */
export const SCARCITY = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Fabled'] as const;

export const item: EntitySchema = {
  key: 'item',
  name: 'Item',
  plural: 'Items',
  playerCreatable: false,
  openByDefault: true,
  groups: [
    {
      kind: 'group',
      id: 'item',
      label: 'Item',
      children: [
        // Yes on an item a character's owner made for themselves (PLAN 4.2); set and cleared by the server only.
        { ...f('oneoff', 'One-off item', 'boolean', 'Единичный предмет'), serverOnly: true },
        f('weight', 'Weight (lb)', 'number', 'Вес (фунты)'),
        f('value', 'Value ($)', 'number', 'Цена ($)'),
        { ...f('scarcity', 'Scarcity', 'select', 'Редкость'), options: SCARCITY.map((s) => ({ value: s.toLowerCase().replace(' ', '_'), label: s })) },
        // What kind of item it is: "Weapon", "Armor", "Potion"… Free text; the screen offers the types already in use.
        f('itype', 'Type', 'text', 'Тип'),
        f('tags', 'Tags', 'list', 'Теги'),
        f('description', 'Description', 'richtext', 'Описание'),
      ],
    },
  ],
};

/** The link kind that ties a character to a library entity of each type. */
export const LINK_KIND: Record<string, string> = { feature: 'has', spell: 'knows', item: 'owns' };

/**
 * The link kinds of choices inside an ability (C7, choices.ts). `option_of`: an option (a feature) → the
 * feature it is an option of. `chose`: a character → the option, feat or spell chosen inside one of its
 * abilities; neither `has` nor `knows`, so it is no row of the ability pages and no known spell.
 */
export const OPTION_OF = 'option_of';
export const CHOSE = 'chose';

/**
 * The link kind of a handbook (M4, handbooks.ts): an entry → the handbook whose file brought it. One
 * link per entry and handbook; the handbook's page lists the entries, an entry's page names its handbooks.
 */
export const IN_HANDBOOK = 'in_handbook';

export const CLASS_FEATURE = 'Class feature';
/** The Type of a feature that is an option of another one (C7). */
export const OPTION_TYPE = 'Option';
export const FEAT_TYPE = 'Feat';

/**
 * Type and class of a feature from the name of the old library section it was filed under:
 * "Monk features" is a class feature of the Monk, "Feats" are feats.
 */
export function typeAndClassOf(section: string): { ftype: string; class: string | null } {
  const s = section.trim();
  const ofClass = /^(.+?)\s+features$/i.exec(s);
  if (ofClass) return { ftype: CLASS_FEATURE, class: ofClass[1]! };
  const known: Record<string, string> = {
    feats: 'Feat',
    origins: 'Origin',
    'basic attack': 'Attack',
    proficiencies: 'Proficiency',
    'special abilities': 'Special ability',
  };
  return { ftype: known[s.toLowerCase()] ?? s, class: null };
}

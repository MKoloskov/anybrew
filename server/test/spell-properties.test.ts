import { describe, expect, it } from 'vitest';
import { getSchema } from '../src/schemas';
import { HAS_QUALITY, OPPOSED_TO } from '../src/schemas/crafting';
import { allFields, findField, type SchemaField } from '../src/schemas/types';
import { code, world, type Client } from './helpers';

// Task S1: the owner's 25 spell properties, the multiselect field type, and the crafting types Component and Quality.

const DM_ONLY = { all: false, players: [], parties: [] };
const OLD_SPELL_FIELDS = ['circle', 'action', 'tags', 'summary', 'description'];
const DM_NOTES = ['l33tness', 'imported_from', 'status'];

/** A value that fits the field, and values that do not. */
function samples(field: SchemaField): { good: unknown[]; bad: unknown[] } {
  const values = (field.options ?? []).map((o) => o.value);
  switch (field.type) {
    case 'select':
      return { good: values, bad: ['Nope', values.map((v) => v.toLowerCase()).find((v) => !values.includes(v)) ?? 'NOPE', 3, [values[0]]] };
    case 'multiselect':
      return { good: [values, [values[0]], [values[values.length - 1], values[0]]], bad: [['Nope'], [values[0], 'Nope'], values[0], [values[0], values[0]], { [values[0]!]: true }, 3] };
    case 'boolean':
      return { good: [true, false], bad: ['Yes', 1] };
    case 'number':
      return { good: [0, 9], bad: ['3'] };
    case 'text':
      return { good: ['1 action'], bad: [5, 'x'.repeat(501)] };
    case 'longtext':
      return { good: ['Two lines\non what it is'], bad: [5] };
    case 'richtext':
      return { good: ['<p>Text</p>'], bad: [5] };
    case 'table':
      return { good: [{ columns: ['d6', 'Effect'], rows: [['1', 'A spark']] }], bad: ['1: a spark'] };
    default:
      throw new Error(`No samples for ${field.type}`);
  }
}

/** Every value of every field: the good ones are stored, the bad ones refused. */
async function checkFields(dm: Client, id: string, fields: SchemaField[]) {
  for (const field of fields) {
    const { good, bad } = samples(field);
    for (const value of good) expect(await code(dm.entity.setField({ id, fieldId: field.id, value })), `${field.id} = ${JSON.stringify(value)}`).toBe('OK');
    for (const value of bad) expect(await code(dm.entity.setField({ id, fieldId: field.id, value })), `${field.id} = ${JSON.stringify(value)}`).toBe('BAD_REQUEST');
  }
}

describe('the spell properties (S1)', () => {
  const spell = getSchema('spell')!;

  it('has the 25 properties of the note, with Circle as level and the imported casting text kept', () => {
    const ids = allFields(spell).map((f) => f.id);
    // The note's 25 properties: `level` is the existing `circle`.
    const note = [
      'school', 'domain', 'available_to', 'l33tness', 'scarcity', 'legality', 'access_tier', 'casting_time', 'ritual', 'components',
      'duration', 'concentration', 'drop_effect', 'range', 'attack_save', 'result_template', 'incapacitation', 'caster_check',
      'dodge_parry', 'specialization', 'scroll_cost', 'source', 'imported_from', 'status',
    ];
    expect(note).toHaveLength(24);
    for (const id of [...note, ...OLD_SPELL_FIELDS]) expect(ids, id).toContain(id);
    expect(ids).toHaveLength(note.length + OLD_SPELL_FIELDS.length);
    expect(findField(spell, 'circle')!.label).toBe('Circle');
    expect(findField(spell, 'action')!.label).toBe('Casting (as imported)');
    for (const f of allFields(spell)) expect(f.ru, f.id).toBeTruthy();

    const values = (id: string) => findField(spell, id)!.options!.map((o) => o.value);
    expect(findField(spell, 'school')!.type).toBe('select');
    expect(values('school')).toEqual(['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation']);
    expect(findField(spell, 'available_to')!.type).toBe('multiselect');
    expect(values('available_to')).toEqual(['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard']);
    expect(findField(spell, 'domain')!.type).toBe('multiselect');
    expect(values('domain')).toEqual(['Arcane', 'Primal', 'Divine']);
    expect(findField(spell, 'casting_time')!.type).toBe('multiselect');
    expect(values('casting_time')).toEqual(['Reaction', 'Bonus', 'Standard', 'Full-round', 'N rounds', '1 minute', '1 minute or more', 'Ritual']);
    expect(values('l33tness')).toEqual(['S', 'A', 'B', 'C', 'D']);
    expect(values('scarcity')).toEqual(['Common', 'Uncommon', 'Rare', 'Very Rare', 'Fabled']);
    expect(values('legality')).toEqual(['Open', 'Licensed', 'Restricted', 'Controlled', 'Forbidden']);
    expect(values('access_tier')).toEqual(['Common', 'Class', 'Specialist / Subclass', 'Unique']);
    expect(values('concentration')).toEqual(['No', 'Yes']);
    expect(values('drop_effect')).toEqual(['Fizzle', 'Stay', 'Detonate']);
    expect(values('result_template')).toEqual(['Basic damage', 'Save negates', 'Control', 'Check result', 'Attack']);
    expect(values('incapacitation')).toEqual(['Yes', 'No']);
    expect(values('dodge_parry')).toEqual(['Dodge', 'Parry', 'None']);
    expect(values('status')).toEqual(['draft', 'placed']);
    expect(findField(spell, 'ritual')!.type).toBe('boolean');
    for (const id of ['components', 'duration', 'range', 'attack_save', 'caster_check', 'specialization', 'scroll_cost', 'source', 'imported_from'])
      expect(findField(spell, id)!.type, id).toBe('text');

    // The groups of the page, all inside the old top group, so no stored audience moves.
    const top = spell.groups[0]!;
    expect(spell.groups).toHaveLength(1);
    expect(top.children.filter((c) => c.kind === 'group').map((g) => g.id)).toEqual(['spell_what', 'spell_casting', 'spell_effect', 'spell_world', 'spell_source']);
    // Only the DM's working notes are DM-only.
    expect(allFields(spell).filter((f) => f.visibility).map((f) => f.id)).toEqual(DM_NOTES);
  });

  it('every new field takes its valid values and refuses others', async () => {
    const { dm, systemId } = await world([]);
    const { id } = await dm.entity.create({ systemId, typeKey: 'spell', name: 'Testing Bolt' });
    await checkFields(dm, id, allFields(spell).filter((f) => !OLD_SPELL_FIELDS.includes(f.id)));
  });

  it('a multiselect stores the chosen values in the order of the options, and nothing chosen as empty', async () => {
    const { dm, systemId } = await world([]);
    const { id } = await dm.entity.create({ systemId, typeKey: 'spell', name: 'Order Bolt' });
    await dm.entity.setField({ id, fieldId: 'available_to', value: ['Wizard', 'Bard', 'Sorcerer'] });
    expect((await dm.entity.get({ id })).values.available_to).toEqual(['Bard', 'Sorcerer', 'Wizard']);
    await dm.entity.setField({ id, fieldId: 'available_to', value: [] });
    expect((await dm.entity.get({ id })).values.available_to).toBeUndefined();
    // Not a list, an unknown option, an option twice.
    for (const value of ['Wizard', ['Necromancer'], ['Bard', 'Bard'], { Bard: true }, 'Bard, Wizard'])
      expect(await code(dm.entity.setField({ id, fieldId: 'available_to', value })), JSON.stringify(value)).toBe('BAD_REQUEST');
  });

  it('a player receives the spell properties but not the three DM-only working notes', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const alice = players.alice!;
    const { id } = await dm.entity.create({ systemId, typeKey: 'spell', name: 'Ranked Bolt' });
    const set = (fieldId: string, value: unknown) => dm.entity.setField({ id, fieldId, value });
    await set('school', 'Evocation');
    await set('available_to', ['Sorcerer', 'Wizard']);
    await set('casting_time', ['Standard']);
    await set('scarcity', 'Rare');
    await set('l33tness', 'S');
    await set('imported_from', 'vault/Spells/Ranked-Bolt-secret.md');
    await set('status', 'placed');

    const mine = await dm.entity.get({ id });
    expect(mine.values).toMatchObject({ l33tness: 'S', imported_from: 'vault/Spells/Ranked-Bolt-secret.md', status: 'placed' });

    const hers = await alice.entity.get({ id });
    expect(hers.values).toMatchObject({ school: 'Evocation', available_to: ['Sorcerer', 'Wizard'], casting_time: ['Standard'], scarcity: 'Rare' });
    for (const hidden of DM_NOTES) expect(Object.keys(hers.values)).not.toContain(hidden);
    const sent = JSON.stringify([hers, await alice.entity.list({ systemId, typeKey: 'spell' }), await alice.entity.list({ systemId })]);
    for (const hidden of ['l33tness', 'imported_from', 'Ranked-Bolt-secret', 'L33tness', 'Imported from']) expect(sent).not.toContain(hidden);
    // She cannot write them either.
    expect(await code(alice.entity.setField({ id, fieldId: 'school', value: 'Illusion' }))).not.toBe('OK');
  });

  it('the list rows carry the school and the classes, only when the viewer may see them', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const alice = players.alice!;
    const make = async (name: string, school: string, classes: string[]) => {
      const { id } = await dm.entity.create({ systemId, typeKey: 'spell', name });
      await dm.entity.setField({ id, fieldId: 'school', value: school });
      await dm.entity.setField({ id, fieldId: 'available_to', value: classes });
      return id;
    };
    await make('Open Ward', 'Abjuration', ['Cleric', 'Paladin']);
    const closed = await make('Hidden Ward', 'Necromancy', ['Warlock']);
    await dm.entity.setFieldVisibility({ id: closed, nodeId: 'school', audience: DM_ONLY });
    await dm.entity.setFieldVisibility({ id: closed, nodeId: 'available_to', audience: DM_ONLY });
    const bare = await dm.entity.create({ systemId, typeKey: 'spell', name: 'Bare Ward' });

    const info = async (who: Client) => Object.fromEntries((await who.entity.list({ systemId, typeKey: 'spell' })).map((r) => [r.name, r.info]));
    const dmRows = await info(dm);
    expect(dmRows['Open Ward']).toMatchObject({ school: 'Abjuration', availableTo: ['Cleric', 'Paladin'] });
    expect(dmRows['Hidden Ward']).toMatchObject({ school: 'Necromancy', availableTo: ['Warlock'] });
    expect(dmRows['Bare Ward']).toMatchObject({ school: null, availableTo: [] });

    const herRows = await info(alice);
    expect(herRows['Open Ward']).toMatchObject({ school: 'Abjuration', availableTo: ['Cleric', 'Paladin'] });
    expect(herRows['Hidden Ward']).toMatchObject({ school: null, availableTo: [] });
    const sent = JSON.stringify(await alice.entity.list({ systemId }));
    expect(sent).not.toContain('Necromancy');
    expect(sent).not.toContain('Warlock');
    expect(bare.id).toBeTruthy();
  });
});

describe('the crafting types Component and Quality (S1)', () => {
  const component = getSchema('component')!;
  const quality = getSchema('quality')!;

  it('have the properties of their notes', () => {
    expect(allFields(component).map((f) => f.id)).toEqual(['role', 'potency', 'stability', 'measures', 'harvest', 'scarcity', 'legality', 'price', 'source', 'status', 'description']);
    expect(findField(component, 'role')!.type).toBe('multiselect');
    expect(findField(component, 'role')!.options!.map((o) => o.value)).toEqual(['Base', 'Power source', 'Modifier']);
    expect(findField(component, 'stability')!.options!.map((o) => o.value)).toEqual(['Stable', 'Unstable', 'Wild']);
    expect(findField(component, 'scarcity')!.options!.map((o) => o.value)).toEqual(['Common', 'Uncommon', 'Rare', 'Very Rare', 'Fabled']);
    expect(findField(component, 'legality')!.options!.map((o) => o.value)).toEqual(['Open', 'Licensed', 'Restricted', 'Controlled', 'Forbidden']);
    expect(allFields(quality).map((f) => f.id)).toEqual(['kind', 'forces_random', 'status', 'summary', 'ladder']);
    expect(findField(quality, 'kind')!.options!.map((o) => o.value)).toEqual(['Element', 'Creature trait', 'Form', 'Concept']);
    expect(findField(quality, 'forces_random')!.type).toBe('boolean');
    // The links between them are links, not fields.
    for (const s of [component, quality]) for (const id of ['qualities', 'opposed_to']) expect(findField(s, id)).toBeUndefined();
    for (const f of [...allFields(component), ...allFields(quality)]) expect(f.ru, f.id).toBeTruthy();
  });

  it('take their valid values and refuse others', async () => {
    const { dm, systemId } = await world([]);
    const c = await dm.entity.create({ systemId, typeKey: 'component', name: 'Testing Dust' });
    await checkFields(dm, c.id, allFields(component));
    const q = await dm.entity.create({ systemId, typeKey: 'quality', name: 'Testing Fire' });
    await checkFields(dm, q.id, allFields(quality));
  });

  it('are created by the DM, linked, exported and imported', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const alice = players.alice!;
    expect(await code(alice.entity.create({ systemId, typeKey: 'component', name: 'Her Dust' }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.create({ systemId, typeKey: 'quality', name: 'Her Fire' }))).toBe('FORBIDDEN');

    const dust = await dm.entity.create({ systemId, typeKey: 'component', name: 'Salamander Ash' });
    await dm.entity.setField({ id: dust.id, fieldId: 'role', value: ['Power source', 'Base'] });
    await dm.entity.setField({ id: dust.id, fieldId: 'potency', value: 3 });
    await dm.entity.setField({ id: dust.id, fieldId: 'stability', value: 'Unstable' });
    await dm.entity.setField({ id: dust.id, fieldId: 'price', value: '$40 per measure' });
    const fire = await dm.entity.create({ systemId, typeKey: 'quality', name: 'Fire' });
    await dm.entity.setField({ id: fire.id, fieldId: 'kind', value: 'Element' });
    await dm.entity.setField({ id: fire.id, fieldId: 'forces_random', value: true });
    const frost = await dm.entity.create({ systemId, typeKey: 'quality', name: 'Frost' });
    await dm.entity.link({ fromId: dust.id, kind: HAS_QUALITY, toId: fire.id });
    await dm.entity.link({ fromId: fire.id, kind: OPPOSED_TO, toId: frost.id });

    // Both are the DM's until opened: the player receives neither.
    expect((await alice.entity.list({ systemId })).some((r) => ['Salamander Ash', 'Fire', 'Frost'].includes(r.name))).toBe(false);
    expect(await code(alice.entity.get({ id: dust.id }))).toBe('NOT_FOUND');

    const check = async (who: Client, inSystem: string) => {
      const rows = await who.entity.list({ systemId: inSystem });
      const idOf = (name: string) => rows.find((r) => r.name === name)!.id;
      const ash = await who.entity.get({ id: idOf('Salamander Ash') });
      expect(ash.typeKey).toBe('component');
      expect(ash.values).toMatchObject({ role: ['Base', 'Power source'], potency: 3, stability: 'Unstable', price: '$40 per measure' });
      expect((await who.entity.get({ id: idOf('Fire') })).values).toMatchObject({ kind: 'Element', forces_random: true });
      const ashLinks = await who.entity.links({ id: ash.id });
      expect(ashLinks.map((l) => [l.kind, l.direction, l.other.name])).toEqual([[HAS_QUALITY, 'out', 'Fire']]);
      const fireLinks = await who.entity.links({ id: idOf('Fire') });
      expect(fireLinks.map((l) => [l.kind, l.direction, l.other.name]).sort()).toEqual([
        [HAS_QUALITY, 'in', 'Salamander Ash'],
        [OPPOSED_TO, 'out', 'Frost'],
      ]);
    };
    await check(dm, systemId);

    const data = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    const { systemId: copy } = await dm.system.import({ data });
    await check(dm, copy);
    const other = await world([]);
    const { systemId: restored } = await other.dm.system.import({ data, mode: 'restore' });
    await check(other.dm, restored);
  });
});

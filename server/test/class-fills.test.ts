import { describe, expect, it } from 'vitest';
import { code, world } from './helpers';

// Class table values that feed sheet fields (task C1).

const sorcererFile = {
  anybrew: 'class',
  name: 'Table Sorcerer',
  hitDie: 6,
  table: {
    columns: ['Level', 'Sorcery Points', '1st', '2nd', 'Save DC', 'Notes', 'Cantrips'],
    rows: [
      ['1', '-', '2', '-', '12', 'none', '4'],
      ['2', '2', '3', '-', '12', 'some', '4'],
      ['3', '3', '4', '2', '13', 'more', '5'],
    ],
  },
};
const clericFile = { anybrew: 'class', name: 'Table Cleric', hitDie: 8, table: { columns: ['Level', '1st-circle slots'], rows: [['1', '2']] } };

const mapping = (rows: string[][]) => ({ columns: ['Table column', 'Sheet field'], rows });

describe('class table values feed sheet fields', () => {
  it('the DM maps columns; a level-up fills numbers and pools, adds classes up, and is logged', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const alice = players.alice!;
    const sorcerer = (await dm.entity.importClass({ systemId, data: sorcererFile, dryRun: false })).ruleId!;
    const cleric = (await dm.entity.importClass({ systemId, data: clericFile, dryRun: false })).ruleId!;

    // A character whose class was chosen before the class had a mapping.
    const old = await alice.entity.create({ systemId, typeKey: 'character', name: 'Old Hand' });
    await dm.entity.setModules({ id: old.id, modules: ['spellcasting'] });
    await alice.entity.setField({ id: old.id, fieldId: 'classes', value: [{ classId: sorcerer, subclass: null, level: 3 }] });
    expect((await alice.entity.get({ id: old.id })).values.slots_1).toBeUndefined();

    // While the mapping is empty, the spell slot columns are proposed for the spell slot fields.
    const options = await dm.entity.classFillOptions({ id: sorcerer });
    expect(options.fills).toEqual([]);
    expect(options.proposal).toEqual([
      { column: '1st', field: 'slots_1' },
      { column: '2nd', field: 'slots_2' },
    ]);
    expect(options.fields.find((f) => f.id === 'sorcery_points')).toMatchObject({ type: 'pool', module: 'Sorcery (points and metamagic)' });
    expect(options.fields.map((f) => f.id)).not.toContain('level');
    expect((await dm.entity.classFillOptions({ id: cleric })).proposal).toEqual([{ column: '1st-circle slots', field: 'slots_1' }]);

    // Only the DM sets the mapping.
    const fills = mapping([
      ['1st', 'slots_1'],
      ['2nd', 'slots_2'],
      ['Sorcery Points', 'sorcery_points'],
      ['Save DC', 'class_dc'],
      ['Notes', 'ki'],
    ]);
    expect(await code(alice.entity.setField({ id: sorcerer, fieldId: 'class_fills', value: fills }))).toBe('FORBIDDEN');
    await dm.entity.setField({ id: sorcerer, fieldId: 'class_fills', value: fills });
    expect((await dm.entity.classFillOptions({ id: sorcerer })).proposal).toEqual([]);

    // Alice's character has Spellcasting and Class stats, but not Sorcery.
    const sheet = await alice.entity.create({ systemId, typeKey: 'character', name: 'Fill Mira' });
    await dm.entity.setModules({ id: sheet.id, modules: ['spellcasting', 'class_stats'] });
    await alice.entity.setField({ id: sheet.id, fieldId: 'classes', value: [{ classId: sorcerer, subclass: null, level: 1 }] });
    let v = (await alice.entity.get({ id: sheet.id })).values;
    expect(v).toMatchObject({ level: 1, slots_1: { cur: 2, max: 2 }, class_dc: 12 });
    // A dash, a missing module, a text cell and an unmapped column change nothing.
    expect(v.slots_2).toBeUndefined();
    expect(v.sorcery_points).toBeUndefined();
    expect(v.ki).toBeUndefined();
    expect(Object.values(v)).not.toContain(4);

    // A level-up keeps the slots used; a pool above its new maximum is lowered.
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_1', value: { cur: 1, max: 2 } });
    await alice.entity.setField({ id: sheet.id, fieldId: 'classes', value: [{ classId: sorcerer, subclass: null, level: 3 }] });
    v = (await alice.entity.get({ id: sheet.id })).values;
    expect(v).toMatchObject({ level: 3, slots_1: { cur: 1, max: 4 }, slots_2: { cur: 2, max: 2 }, class_dc: 13 });
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_1', value: { cur: 4, max: 4 } });
    await alice.entity.setField({ id: sheet.id, fieldId: 'classes', value: [{ classId: sorcerer, subclass: null, level: 2 }] });
    v = (await alice.entity.get({ id: sheet.id })).values;
    expect(v).toMatchObject({ level: 2, slots_1: { cur: 3, max: 3 }, class_dc: 12 });

    // The sheet knows which fields its classes fill.
    const [info] = await alice.entity.classInfo({ id: sheet.id });
    expect(info).toMatchObject({ found: true, fills: ['slots_1', 'slots_2', 'sorcery_points', 'class_dc', 'ki'] });

    // Each fill is a logged change that can be undone.
    const history = await dm.entity.history({ id: sheet.id });
    const lowered = history.find((c) => c.key === 'slots_1')!;
    expect(lowered).toMatchObject({ oldValue: { cur: 4, max: 4 }, newValue: { cur: 3, max: 3 }, canRevert: true });
    await dm.entity.revert({ changeId: lowered.id });
    expect((await alice.entity.get({ id: sheet.id })).values.slots_1).toEqual({ cur: 4, max: 4 });

    // Two classes that fill the same field add up.
    await dm.entity.setField({ id: cleric, fieldId: 'class_fills', value: mapping([['1st-circle slots', 'slots_1']]) });
    await alice.entity.setField({
      id: sheet.id,
      fieldId: 'classes',
      value: [{ classId: sorcerer, subclass: null, level: 2 }, { classId: cleric, subclass: null, level: 1 }],
    });
    expect((await alice.entity.get({ id: sheet.id })).values).toMatchObject({ level: 3, slots_1: { cur: 4, max: 5 } });

    // "Fill from class tables" on demand, for the character whose class came first.
    expect(await alice.entity.fillFromClasses({ id: old.id })).toEqual({ changed: 2 });
    expect((await alice.entity.get({ id: old.id })).values).toMatchObject({ slots_1: { cur: 4, max: 4 }, slots_2: { cur: 2, max: 2 } });
    expect(await alice.entity.fillFromClasses({ id: old.id })).toEqual({ changed: 0 });
    expect((await dm.entity.history({ id: old.id })).filter((c) => c.key === 'slots_1' || c.key === 'slots_2')).toHaveLength(2);
  });

  it('who may not change the classes may not fill from the tables', async () => {
    const { dm, systemId, players } = await world(['alice', 'bob']);
    const sheet = await players.alice!.entity.create({ systemId, typeKey: 'character', name: 'Not Bob’s' });
    await dm.entity.setVisibility({ id: sheet.id, audience: { all: true, players: [], parties: [] } });
    expect(await code(players.bob!.entity.fillFromClasses({ id: sheet.id }))).toBe('FORBIDDEN');
    const hidden = await dm.entity.create({ systemId, typeKey: 'character', name: 'Hidden' });
    expect(await code(players.bob!.entity.fillFromClasses({ id: hidden.id }))).toBe('NOT_FOUND');
    expect(await dm.entity.fillFromClasses({ id: sheet.id })).toEqual({ changed: 0 });
  });
});

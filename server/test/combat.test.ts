import { describe, expect, it } from 'vitest';
import { applyHp, attacksWithRange, CONDITIONS_5E, modifiersFromLines, modifierValue, type Modifier } from '../src/combat';
import { code, world } from './helpers';

// The Combat page (task U9): combat modifiers that change a shown stat, the hit point buttons, the
// conditions, and who may do what.

const ALL = { all: true, players: [], parties: [] };

let next = 0;
const modifier = (name: string, target: string | null, value: string, extra: Partial<Modifier> = {}): Modifier => ({
  id: `t${++next}`,
  name,
  target,
  kind: 'add',
  value,
  active: true,
  ...extra,
});

/** Alice's character, open to everyone, so Bob receives its outside view. DEX 14, AC 12, initiative +3, speed 30. */
async function fight() {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const { id } = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Calissa' });
  await w.dm.entity.setVisibility({ id, audience: ALL });
  for (const [fieldId, value] of [
    ['dex', 14],
    ['wis', 16],
    ['ac', 12],
    ['initiative_bonus', 1],
    ['speed_walk', 30],
    ['save_wis_prof', true],
    ['hp', 20],
    ['hp_max', 30],
    ['attacks', { columns: ['Attack', 'Bonus', 'Damage', 'Range', 'Notes'], rows: [['Dagger', '+5', '1d4+2', '20/60 ft', ''], ['Net', 'special', '', '', '']] }],
  ] as const)
    await alice.entity.setField({ id, fieldId, value });
  const set = (modifiers: Modifier[]) => w.dm.entity.setField({ id, fieldId: 'combat_modifiers', value: modifiers });
  const view = async (who = alice) => (await who.entity.get({ id })).combat!;
  return { ...w, alice, bob, id, set, view };
}

describe('combat modifiers: the shown value of a stat', () => {
  it('adds one modifier, and several, into Armor Class; the stored value stays', async () => {
    const { alice, id, set, view } = await fight();
    expect((await view()).stats).toEqual({});
    await set([modifier('Cover, half', 'ac', '+2')]);
    expect((await view()).stats.ac).toEqual({ base: 12, value: 14, add: 2, dice: [], mods: [{ text: '+2', name: 'Cover, half' }] });
    await set([modifier('Cover, half', 'ac', '+2'), modifier('Shield of Faith', 'ac', '2'), modifier('Slowed', 'ac', '−1')]);
    expect((await view()).stats.ac).toMatchObject({ base: 12, value: 15, add: 3 });
    expect((await view()).stats.ac!.mods.map((m) => `${m.text} ${m.name}`)).toEqual(['+2 Cover, half', '+2 Shield of Faith', '-1 Slowed']);
    expect((await alice.entity.get({ id })).values.ac).toBe(12);
  });

  it('"set the base" replaces the base, the adds go on top, and of two bases the higher counts', async () => {
    const { set, view } = await fight();
    const mage = modifier('Mage Armor', 'ac', '13 + DEX', { kind: 'set' });
    await set([mage]);
    // 13 + the DEX modifier of 14.
    expect((await view()).stats.ac).toEqual({ base: 12, value: 15, add: 0, dice: [], mods: [{ text: '=15', name: 'Mage Armor' }] });
    await set([mage, modifier('Cover, half', 'ac', '+2')]);
    expect((await view()).stats.ac).toMatchObject({ base: 12, value: 17, add: 2 });
    await set([mage, modifier('Barkskin', 'ac', '16', { kind: 'set' }), modifier('Cover, half', 'ac', '+2')]);
    expect((await view()).stats.ac).toMatchObject({ base: 12, value: 18, mods: [{ text: '=16', name: 'Barkskin' }, { text: '+2', name: 'Cover, half' }] });
    // A base that is lower than the stored value still replaces it: that is what "set" says.
    await set([modifier('Cursed armour', 'ac', '10', { kind: 'set' })]);
    expect((await view()).stats.ac).toMatchObject({ base: 12, value: 10 });
  });

  it('a die stands beside the number and is not added', async () => {
    const { set, view } = await fight();
    await set([modifier('Bless', 'attack_save', '+1d4'), modifier('Bane', 'save', '- 1d4')]);
    const { stats, attacks } = await view();
    // WIS 16 with proficiency (no proficiency rule in this world, so +0): +3.
    expect(stats.save_wis).toEqual({ base: 3, value: 3, add: 0, dice: ['+1d4', '-1d4'], mods: [{ text: '+1d4', name: 'Bless' }, { text: '-1d4', name: 'Bane' }] });
    expect(Object.keys(stats).sort()).toEqual(['save_cha', 'save_con', 'save_dex', 'save_int', 'save_str', 'save_wis']);
    // The rows of the Attacks table: a bonus that is a number, and one that is not.
    expect(attacks).toEqual([
      { base: 5, value: 5, add: 0, dice: ['+1d4'], mods: [{ text: '+1d4', name: 'Bless' }] },
      { base: null, value: null, add: 0, dice: ['+1d4'], mods: [{ text: '+1d4', name: 'Bless' }] },
    ]);
  });

  it('reaches every target: attack rolls, saving throws, initiative, speed', async () => {
    const { dm, id, set, view } = await fight();
    await dm.entity.setModules({ id, modules: ['spellcasting'] });
    await dm.entity.setField({ id, fieldId: 'cast_ability', value: 'wis' });
    await set([
      modifier('Archery', 'attack', '+2'),
      modifier('Ring of Protection', 'save', '+1'),
      modifier('Alert', 'initiative', '+5'),
      modifier('Longstrider', 'speed', '+10'),
    ]);
    const { stats, attacks } = await view();
    expect(stats.initiative).toMatchObject({ base: 3, value: 8 });
    expect(stats.speed_walk).toMatchObject({ base: 30, value: 40 });
    expect(stats.save_dex).toMatchObject({ base: 2, value: 3 });
    // A spell attack is an attack roll: +3 from WIS.
    expect(stats.spell_attack).toMatchObject({ base: 3, value: 5 });
    expect(stats.spell_dc).toBeUndefined();
    expect(attacks[0]).toMatchObject({ base: 5, value: 7 });
    expect(attacks[1]).toMatchObject({ base: null, value: null, add: 2 });
    expect(stats.ac).toBeUndefined();
  });

  it('an inactive modifier, one without a target and one that cannot be worked out change nothing', async () => {
    const { set, view } = await fight();
    const broken = modifier('Typo', 'ac', '13 +');
    const dieBase = modifier('Die as a base', 'ac', '1d4', { kind: 'set' });
    await set([modifier('Cover, half', 'ac', '+2', { active: false }), modifier('Old line', null, '+2'), broken, dieBase, modifier('No value', 'ac', '')]);
    const v = await view();
    expect(v.stats).toEqual({});
    expect(v.attacks).toEqual([]);
    expect(v.broken).toEqual([broken.id, dieBase.id]);
  });

  it('a formula names an ability (its modifier), the proficiency bonus or a field of the sheet', () => {
    const values: Record<string, unknown> = { dex: 14, dex_mod: 2, wis_mod: 3, prof_bonus: 3, level: 5 };
    const read = (text: string) => modifierValue(text, (id) => values[id] ?? null);
    expect(read('13 + DEX')).toEqual({ number: 15 });
    expect(read('+ dex + Wis')).toEqual({ number: 5 });
    expect(read('10 + mod(dex)')).toEqual({ number: 12 });
    expect(read('PROF')).toEqual({ number: 3 });
    expect(read('level / 2')).toEqual({ number: 2 });
    expect(read('−2')).toEqual({ number: -2 });
    expect(read('1d4')).toEqual({ die: '+1d4' });
    expect(read('- 1d6 + 1')).toEqual({ die: '-1d6+1' });
    expect(read('2 apples')).toBeNull();
    expect(read("'text'")).toBeNull();
    expect(read('')).toBeNull();
  });

  it('refuses a value that is not a list of modifiers', async () => {
    const { dm, id } = await fight();
    const good = modifier('Cover', 'ac', '+2');
    const put = (value: unknown) => code(dm.entity.setField({ id, fieldId: 'combat_modifiers', value }));
    for (const bad of [['Cover'], [{ ...good, target: 'damage' }], [{ ...good, kind: 'multiply' }], [{ ...good, extra: 1 }], [good, good], [{ ...good, id: 'Bad Id' }], [{ ...good, active: 'yes' }]])
      expect({ bad, code: await put(bad) }).toEqual({ bad, code: 'BAD_REQUEST' });
    expect(await put([good])).toBe('OK');
    // An empty list is stored as nothing.
    expect(await put([])).toBe('OK');
    expect((await dm.entity.get({ id })).values.combat_modifiers).toBeUndefined();
  });
});

describe('Damage, Heal and Temp', () => {
  it('follows the rules at the edges', () => {
    // Damage takes the temporary points first and stops at 0.
    expect(applyHp({ hp: 20, hp_temp: 5, hp_max: 30 }, 'damage', 3)).toEqual({ hp_temp: 2 });
    expect(applyHp({ hp: 20, hp_temp: 5, hp_max: 30 }, 'damage', 5)).toEqual({ hp_temp: null });
    expect(applyHp({ hp: 20, hp_temp: 5, hp_max: 30 }, 'damage', 8)).toEqual({ hp_temp: null, hp: 17 });
    expect(applyHp({ hp: 20, hp_max: 30 }, 'damage', 999)).toEqual({ hp: 0 });
    expect(applyHp({ hp: 0, hp_max: 30 }, 'damage', 4)).toEqual({});
    // Heal stops at the maximum, has no limit without one, and never lowers what stands above it.
    expect(applyHp({ hp: 20, hp_max: 30 }, 'heal', 4)).toEqual({ hp: 24 });
    expect(applyHp({ hp: 20, hp_max: 30 }, 'heal', 40)).toEqual({ hp: 30 });
    expect(applyHp({ hp: 30, hp_max: 30 }, 'heal', 1)).toEqual({});
    expect(applyHp({ hp: 35, hp_max: 30 }, 'heal', 1)).toEqual({});
    expect(applyHp({ hp: 20 }, 'heal', 40)).toEqual({ hp: 60 });
    expect(applyHp({ hp_max: 30 }, 'heal', 4)).toEqual({ hp: 4 });
    // Temporary points do not add up: the higher amount stays. Healing leaves them alone.
    expect(applyHp({ hp: 20, hp_temp: 5 }, 'temp', 8)).toEqual({ hp_temp: 8 });
    expect(applyHp({ hp: 20, hp_temp: 5 }, 'temp', 3)).toEqual({});
    expect(applyHp({ hp: 20 }, 'temp', 3)).toEqual({ hp_temp: 3 });
  });

  it('writes the fields as logged changes that the DM can undo', async () => {
    const { dm, alice, id } = await fight();
    await alice.combat.hp({ id, action: 'temp', amount: 5 });
    await alice.combat.hp({ id, action: 'damage', amount: 8 });
    let values = (await alice.entity.get({ id })).values;
    expect([values.hp, values.hp_temp ?? null]).toEqual([17, null]);
    await dm.combat.hp({ id, action: 'heal', amount: 100 });
    values = (await alice.entity.get({ id })).values;
    expect(values.hp).toBe(30);
    const history = (await dm.entity.history({ id })).filter((c) => c.key === 'hp' || c.key === 'hp_temp');
    expect(history.map((c) => [c.key, c.oldValue, c.newValue])).toEqual([
      ['hp', 17, 30],
      ['hp', 20, 17],
      ['hp_temp', 5, null],
      ['hp_temp', null, 5],
      ['hp', null, 20],
    ]);
    await dm.entity.revert({ changeId: history[0]!.id });
    expect((await alice.entity.get({ id })).values.hp).toBe(17);
    for (const amount of [0, -3, 1.5, 10_000]) expect(await code(alice.combat.hp({ id, action: 'damage', amount }))).toBe('BAD_REQUEST');
  });
});

describe('the conversion of schema version 2', () => {
  it('turns each old line into a modifier with that name, no target and not active', () => {
    expect(modifiersFromLines(['Bless +1d4', '  ', 'Cover'])).toEqual([
      { id: 'm1', name: 'Bless +1d4', target: null, kind: 'add', value: '', active: false },
      { id: 'm2', name: 'Cover', target: null, kind: 'add', value: '', active: false },
    ]);
    expect(modifiersFromLines([])).toBeNull();
    expect(modifiersFromLines('text')).toBeNull();
    // A value that already has the new shape (the history holds both) is kept.
    const row = modifier('Cover', 'ac', '+2');
    expect(modifiersFromLines([row])).toEqual([row]);
  });

  it('gives a stored Attacks table the column Range, before Notes', () => {
    expect(attacksWithRange({ columns: ['Attack', 'Bonus', 'Damage', 'Notes'], rows: [['Dagger', '+5', '1d4', 'Light']] })).toEqual({
      columns: ['Attack', 'Bonus', 'Damage', 'Range', 'Notes'],
      rows: [['Dagger', '+5', '1d4', '', 'Light']],
    });
    expect(attacksWithRange({ columns: ['Attack', 'Bonus'], rows: [['Dagger', '+5']] })).toEqual({ columns: ['Attack', 'Bonus', 'Range'], rows: [['Dagger', '+5', '']] });
    const done = { columns: ['Attack', 'range', 'Notes'], rows: [] };
    expect(attacksWithRange(done)).toBe(done);
    expect(attacksWithRange(null)).toBeNull();
  });
});

describe('who may do what on the Combat page', () => {
  it('a player who is not the owner receives nothing of it and may press nothing', async () => {
    const { dm, alice, bob, id, set, systemId } = await fight();
    const cover = modifier('Cover, half', 'ac', '+2');
    await set([cover]);
    await alice.combat.setConditions({ id, conditions: ['Prone'] });
    await alice.entity.setField({ id, fieldId: 'resistances', value: ['Fire'] });
    await alice.entity.setField({ id, fieldId: 'concentration', value: 'Bless' });
    await alice.entity.setField({ id, fieldId: 'exhaustion', value: 2 });

    const seen = await bob.entity.get({ id });
    expect(seen.combat).toBeNull();
    const text = JSON.stringify(seen);
    for (const word of ['Cover, half', 'Prone', 'Fire', 'Bless', 'combat_modifiers', 'conditions', 'exhaustion', 'resistances', 'concentration'])
      expect(text, word).not.toContain(word);

    expect(await code(bob.combat.hp({ id, action: 'damage', amount: 5 }))).toBe('FORBIDDEN');
    expect(await code(bob.combat.setActive({ id, modifierId: cover.id, active: false }))).toBe('FORBIDDEN');
    expect(await code(bob.combat.setConditions({ id, conditions: [] }))).toBe('FORBIDDEN');
    expect(await code(bob.combat.setConditionList({ systemId, extra: ['Bobbed'] }))).toBe('FORBIDDEN');
    const after = (await dm.entity.get({ id })).values;
    expect([after.hp, after.conditions, (after.combat_modifiers as Modifier[])[0]!.active]).toEqual([20, ['Prone'], true]);

    // A stat the DM opened to Bob comes as it is stored: the modifiers and their names stay closed.
    await dm.entity.setFieldVisibility({ id, nodeId: 'ac_row', audience: ALL });
    const opened = await bob.entity.get({ id });
    expect(opened.values.ac).toBe(12);
    expect(opened.combat).toBeNull();
    expect(JSON.stringify(opened)).not.toContain('Cover, half');
  });

  it('the owner ticks Active; only the DM extends the list of conditions', async () => {
    const { dm, alice, id, set, view, systemId } = await fight();
    const cover = modifier('Cover, half', 'ac', '+2', { active: false });
    await set([cover]);
    await alice.combat.setActive({ id, modifierId: cover.id, active: true });
    expect((await view()).stats.ac).toMatchObject({ value: 14 });
    await alice.combat.setActive({ id, modifierId: cover.id, active: false });
    expect((await view()).stats.ac).toBeUndefined();
    expect(await code(alice.combat.setActive({ id, modifierId: 'gone', active: true }))).toBe('BAD_REQUEST');
    // Each tick is a logged change of the field.
    expect((await dm.entity.history({ id })).filter((c) => c.key === 'combat_modifiers')).toHaveLength(3);

    expect(await alice.combat.conditionList({ systemId })).toEqual({ base: CONDITIONS_5E, extra: [] });
    expect(await code(alice.combat.setConditionList({ systemId, extra: ['Bleeding'] }))).toBe('FORBIDDEN');
    // A condition that is not on the list is refused, also when the field is written directly.
    expect(await code(alice.combat.setConditions({ id, conditions: ['Bleeding'] }))).toBe('BAD_REQUEST');
    expect(await code(alice.entity.setField({ id, fieldId: 'conditions', value: ['Bleeding'] }))).toBe('FORBIDDEN');
    expect(await code(dm.entity.setField({ id, fieldId: 'conditions', value: ['Bleeding'] }))).toBe('FORBIDDEN');

    await dm.combat.setConditionList({ systemId, extra: [' Bleeding ', 'prone', 'Bleeding', 'Dazed'] });
    expect((await alice.combat.conditionList({ systemId })).extra).toEqual(['Bleeding', 'Dazed']);
    await alice.combat.setConditions({ id, conditions: ['Bleeding', 'Prone', 'Bleeding'] });
    expect((await alice.entity.get({ id })).values.conditions).toEqual(['Prone', 'Bleeding']);
    // Taken off the list, a condition the character has may stay or go, and cannot be taken again.
    await dm.combat.setConditionList({ systemId, extra: ['Dazed'] });
    await alice.combat.setConditions({ id, conditions: ['Bleeding'] });
    await alice.combat.setConditions({ id, conditions: [] });
    expect((await alice.entity.get({ id })).values.conditions).toBeUndefined();
    expect(await code(alice.combat.setConditions({ id, conditions: ['Bleeding'] }))).toBe('BAD_REQUEST');

    // What the DM alone may change stays the DM's on the owner's own character.
    expect(await code(alice.entity.setField({ id, fieldId: 'kind', value: 'npc' }))).toBe('FORBIDDEN');
  });

  it('the list of conditions travels with the export', async () => {
    const { dm, systemId } = await fight();
    await dm.combat.setConditionList({ systemId, extra: ['Bleeding'] });
    const exported = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    expect(exported.system.settings.conditions).toEqual(['Bleeding']);
    const copy = await dm.system.import({ data: exported });
    expect((await dm.combat.conditionList({ systemId: copy.systemId })).extra).toEqual(['Bleeding']);
  });
});

describe('the DM table', () => {
  it('shows the changed value beside the stored one', async () => {
    const { dm, id, set, systemId } = await fight();
    await dm.dmTable.setColumns({ systemId, columns: ['ac', 'initiative', 'hp', 'save_dex'] });
    await set([modifier('Mage Armor', 'ac', '13 + DEX', { kind: 'set' }), modifier('Bless', 'save', '+1d4'), modifier('Alert', 'initiative', '+5', { active: false })]);
    const cells = (await dm.dmTable.get({ systemId })).rows.find((r) => r.id === id)!.cells;
    expect(cells.ac).toEqual({ value: 12, editable: true, shown: { base: 12, value: 15, add: 0, dice: [], mods: [{ text: '=15', name: 'Mage Armor' }] } });
    expect(cells.save_dex).toMatchObject({ value: 2, shown: { value: 2, dice: ['+1d4'] } });
    expect(cells.initiative).toEqual({ value: 3, editable: false });
    expect(cells.hp).toEqual({ value: 20, editable: true });
  });
});

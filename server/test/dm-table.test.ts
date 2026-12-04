import { describe, expect, it } from 'vitest';
import { DEFAULT_DM_TABLE_COLUMNS } from '../src/dm-table';
import { code, world } from './helpers';

// The DM summary table of the Characters page (task D2).

const ALL = { all: true, players: [], parties: [] };

/** Two characters: Alice's with Spellcasting, and an NPC of the DM without it. */
async function party() {
  const w = await world(['alice']);
  const alice = w.players.alice!;
  const caster = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Caster' });
  const npc = await w.dm.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Guard' });
  await w.dm.entity.setVisibility({ id: npc.id, audience: ALL });
  await w.dm.entity.setModules({ id: caster.id, modules: ['spellcasting'] });
  for (const [fieldId, value] of [
    ['level', 3],
    ['hp', 21],
    ['str', 14],
    ['slots_1', { cur: 2, max: 4 }],
  ] as const)
    await w.dm.entity.setField({ id: caster.id, fieldId, value });
  await w.dm.entity.setField({ id: npc.id, fieldId: 'hp', value: 9 });
  return { ...w, alice, caster, npc };
}

describe('the DM summary table', () => {
  it('starts with level, hit points, armor class and the six abilities; the DM alone chooses the columns', async () => {
    const { dm, alice, systemId } = await party();
    const table = await dm.dmTable.get({ systemId });
    expect(table.columns).toEqual(DEFAULT_DM_TABLE_COLUMNS);
    // Cell-sized fields of the sheet and of its modules are offered; long texts, tables, lists and galleries are not.
    const offered = table.options.map((o) => o.key);
    for (const key of ['level', 'hp', 'ac', 'str', 'str_mod', 'hit_dice', 'death_success', 'status', 'race', 'save_dex_prof', 'slots_1', 'ki', 'spell_dc'])
      expect(offered, key).toContain(key);
    for (const key of ['description', 'attacks', 'tags', 'gallery', 'portrait', 'classes', 'talents', 'spells_1', 'gm_secrets'])
      expect(offered, key).not.toContain(key);
    expect(table.options.find((o) => o.key === 'str')).toMatchObject({ short: 'STR', label: 'Strength (STR)', module: null });
    expect(table.options.find((o) => o.key === 'hp')).toMatchObject({ short: 'Current HP', label: 'Hit Points (HP) – Current HP' });
    expect(table.options.find((o) => o.key === 'str_mod')).toMatchObject({ short: 'STR Modifier', type: 'computed' });
    expect(table.options.find((o) => o.key === 'slots_1')).toMatchObject({ label: 'Spell Slots – 1st Circle' });
    expect(table.options.find((o) => o.key === 'slots_1')).toMatchObject({ section: 'Spellcasting', module: 'spellcasting', type: 'pool' });

    expect(await code(alice.dmTable.setColumns({ systemId, columns: ['hp'] }))).toBe('FORBIDDEN');
    expect(await code(dm.dmTable.setColumns({ systemId, columns: ['description'] }))).toBe('BAD_REQUEST');
    // Kept in the DM's own order, without doubles.
    await dm.dmTable.setColumns({ systemId, columns: ['slots_1', 'hp', 'hp', 'str_mod'] });
    expect((await dm.dmTable.get({ systemId })).columns).toEqual(['slots_1', 'hp', 'str_mod']);
    // No columns at all is a choice too.
    await dm.dmTable.setColumns({ systemId, columns: [] });
    expect((await dm.dmTable.get({ systemId })).columns).toEqual([]);
    // The other choices of the System stay as they were.
    expect((await dm.system.get({ systemId })).inventoryColumns).toEqual([]);
  });

  it('refuses its data to a player', async () => {
    const { alice, systemId } = await party();
    expect(await code(alice.dmTable.get({ systemId }))).toBe('FORBIDDEN');
  });

  it('shows the values of the sheet; a field the character lacks has no cell', async () => {
    const { dm, systemId, caster, npc } = await party();
    await dm.dmTable.setColumns({ systemId, columns: ['level', 'hp', 'str', 'str_mod', 'slots_1'] });
    const { rows } = await dm.dmTable.get({ systemId });
    const sheet = await dm.entity.get({ id: caster.id });
    const row = rows.find((r) => r.id === caster.id)!;
    for (const key of ['level', 'hp', 'str', 'str_mod', 'slots_1']) expect(row.cells[key]!.value, key).toEqual(sheet.values[key] ?? null);
    expect(row.cells.str_mod).toEqual({ value: 2, editable: false }); // computed: read-only
    expect(row.cells.hp).toEqual({ value: 21, editable: true });
    expect(row.cells.slots_1).toEqual({ value: { cur: 2, max: 4 }, editable: true });
    const guard = rows.find((r) => r.id === npc.id)!;
    expect(guard.cells.hp).toEqual({ value: 9, editable: true });
    expect(guard.cells.level).toEqual({ value: null, editable: true });
    expect(guard.cells.slots_1).toBeUndefined(); // no Spellcasting module
  });

  it('an edit of a cell is the edit of the sheet: checked, logged and undone the same way', async () => {
    const { dm, systemId, caster } = await party();
    await dm.dmTable.setColumns({ systemId, columns: ['hp', 'slots_1', 'str_mod'] });
    // The table saves a cell with entity.setField, so the sheet's checks hold.
    expect(await code(dm.entity.setField({ id: caster.id, fieldId: 'slots_1', value: { cur: 5, max: 1000 } }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.setField({ id: caster.id, fieldId: 'str_mod', value: 4 }))).toBe('FORBIDDEN');
    await dm.entity.setField({ id: caster.id, fieldId: 'hp', value: 13 });
    await dm.entity.setField({ id: caster.id, fieldId: 'slots_1', value: { cur: 1, max: 4 } });
    const cells = (await dm.dmTable.get({ systemId })).rows.find((r) => r.id === caster.id)!.cells;
    expect(cells.hp!.value).toBe(13);
    expect(cells.slots_1!.value).toEqual({ cur: 1, max: 4 });
    expect((await dm.entity.get({ id: caster.id })).values.hp).toBe(13);

    const history = await dm.entity.history({ id: caster.id });
    const hp = history.find((c) => c.target === 'field' && c.key === 'hp')!;
    expect(hp).toMatchObject({ oldValue: 21, newValue: 13, label: 'Current HP', userName: 'The DM', canRevert: true });
    await dm.entity.revert({ changeId: hp.id });
    expect((await dm.dmTable.get({ systemId })).rows.find((r) => r.id === caster.id)!.cells.hp!.value).toBe(21);
  });

  it('the choice survives the export, a copy and a restore; an older file still imports', async () => {
    const { dm, systemId } = await party();
    await dm.dmTable.setColumns({ systemId, columns: ['hp', 'ac', 'slots_1'] });
    const exported = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    expect(exported.system.settings.dmTable).toEqual({ columns: ['hp', 'ac', 'slots_1'] });
    const copy = await dm.system.import({ data: exported });
    expect((await dm.dmTable.get({ systemId: copy.systemId })).columns).toEqual(['hp', 'ac', 'slots_1']);
    const other = await world([]);
    const restored = await other.dm.system.import({ data: exported, mode: 'restore' });
    expect((await other.dm.dmTable.get({ systemId: restored.systemId })).columns).toEqual(['hp', 'ac', 'slots_1']);
    delete exported.system.settings.dmTable;
    const old = await dm.system.import({ data: exported });
    expect((await dm.dmTable.get({ systemId: old.systemId })).columns).toEqual(DEFAULT_DM_TABLE_COLUMNS);
  });
});

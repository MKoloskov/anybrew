import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// The columns of the inventory table and the carried weight (tasks I2 and I4).

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

/** Alice's character with a rare sword from the library. */
async function armed() {
  const w = await world(['alice']);
  const alice = w.players.alice!;
  const sheet = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Rogue' });
  const sword = await w.dm.entity.create({ systemId: w.systemId, typeKey: 'item', name: 'Longsword' });
  await w.dm.entity.setVisibility({ id: sword.id, audience: ALL });
  for (const [fieldId, value] of [
    ['weight', 3],
    ['value', 15],
    ['scarcity', 'rare'],
    ['itype', 'Weapon'],
  ] as const)
    await w.dm.entity.setField({ id: sword.id, fieldId, value });
  const { id: linkId } = await alice.entity.link({ fromId: sheet.id, kind: 'owns', toId: sword.id, data: { quantity: 2 } });
  const rowOf = async (c: Client) => (await c.entity.links({ id: sheet.id })).find((l) => l.id === linkId)!;
  return { ...w, alice, sheet, sword, linkId, rowOf };
}

describe('inventory columns', () => {
  it('the DM chooses the columns for everyone; a player cannot', async () => {
    const { dm, alice, systemId } = await armed();
    const system = await dm.system.get({ systemId });
    expect(system.inventoryColumns).toEqual([]);
    expect(system.inventoryColumnOptions.map((o) => o.key)).toEqual(['weight', 'value', 'scarcity', 'itype']);
    expect(system.inventoryColumnOptions.find((o) => o.key === 'scarcity')!.options.map((o) => o.label)).toEqual([
      'Common',
      'Uncommon',
      'Rare',
      'Very Rare',
      'Fabled',
    ]);

    expect(await code(alice.system.setInventoryColumns({ systemId, columns: ['weight'] }))).toBe('FORBIDDEN');
    expect(await code(dm.system.setInventoryColumns({ systemId, columns: ['tags'] as never }))).toBe('BAD_REQUEST');
    // Kept in the order of the list of options, without doubles.
    await dm.system.setInventoryColumns({ systemId, columns: ['itype', 'weight', 'weight', 'scarcity'] });
    expect((await dm.system.get({ systemId })).inventoryColumns).toEqual(['weight', 'scarcity', 'itype']);
    expect((await alice.system.get({ systemId })).inventoryColumns).toEqual(['weight', 'scarcity', 'itype']);
    // The card fields are a choice of their own and stay as they were.
    expect((await dm.system.get({ systemId })).cardFields).toEqual([]);
  });

  it('the choice survives the export, a copy and a restore; an older file still imports', async () => {
    const { dm, systemId } = await armed();
    await dm.system.setInventoryColumns({ systemId, columns: ['weight', 'value'] });
    const exported = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    expect(exported.system.settings.inventoryColumns).toEqual(['weight', 'value']);
    const copy = await dm.system.import({ data: exported });
    expect((await dm.system.get({ systemId: copy.systemId })).inventoryColumns).toEqual(['weight', 'value']);
    const other = await world([]);
    const restored = await other.dm.system.import({ data: exported, mode: 'restore' });
    expect((await other.dm.system.get({ systemId: restored.systemId })).inventoryColumns).toEqual(['weight', 'value']);
    delete exported.system.settings.inventoryColumns;
    const old = await dm.system.import({ data: exported });
    expect((await dm.system.get({ systemId: old.systemId })).inventoryColumns).toEqual([]);
  });

  it('each owned item carries the values of its column fields, and a copy its own values', async () => {
    const { alice, linkId, rowOf } = await armed();
    expect((await rowOf(alice)).other.item).toEqual({ weight: 3, value: 15, scarcity: 'rare', itype: 'Weapon' });
    await alice.entity.updateLink({ linkId, data: { overrides: { values: { weight: 5, scarcity: 'fabled' } } } });
    const row = await rowOf(alice);
    expect(row.other.item).toEqual({ weight: 3, value: 15, scarcity: 'rare', itype: 'Weapon' });
    expect(row.data.overrides).toEqual({ values: { weight: 5, scarcity: 'fabled' } });
  });

  it('a player receives no column value of an item field hidden from them', async () => {
    const { dm, alice, sheet, sword, linkId, rowOf } = await armed();
    await dm.entity.setFieldVisibility({ id: sword.id, nodeId: 'weight', audience: DM_ONLY });
    await dm.entity.setFieldVisibility({ id: sword.id, nodeId: 'scarcity', audience: DM_ONLY });
    await dm.entity.updateLink({ linkId, data: { overrides: { values: { weight: 7, value: 20 } } } });
    expect((await rowOf(dm)).other.item).toEqual({ weight: 3, value: 15, scarcity: 'rare', itype: 'Weapon' });
    const seen = await rowOf(alice);
    expect(seen.other.item).toEqual({ value: 15, itype: 'Weapon' });
    expect(seen.data.overrides).toEqual({ values: { value: 20 } });
    const all = JSON.stringify(await alice.entity.links({ id: sheet.id }));
    expect(all).not.toContain('rare');
    expect(all).not.toContain('"weight"');
  });

  it('the character schema gives three encumbrance thresholds from Strength', async () => {
    const { alice, sheet } = await armed();
    await alice.entity.setField({ id: sheet.id, fieldId: 'str', value: 12 });
    const values = (await alice.entity.get({ id: sheet.id })).values;
    expect([values.enc_medium, values.enc_heavy, values.enc_max]).toEqual([60, 120, 180]);
  });
});

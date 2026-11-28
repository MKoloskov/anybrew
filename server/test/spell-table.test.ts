import { describe, expect, it } from 'vitest';
import { code, world } from './helpers';

// Task S2: the spell table. What a player's rows carry, and the saved views of the System.

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

/** One open spell with every kind of table property set, and Alice. */
async function library() {
  const w = await world(['alice']);
  const alice = w.players.alice!;
  const { id } = await w.dm.entity.create({ systemId: w.systemId, typeKey: 'spell', name: 'Prism Lance' });
  await w.dm.entity.setVisibility({ id, audience: ALL });
  for (const [fieldId, value] of [
    ['circle', 2],
    ['school', 'Evocation'],
    ['domain', ['Arcane']],
    ['casting_time', ['Standard']],
    ['ritual', false],
    ['range', '60 ft'],
    ['legality', 'Licensed'],
    ['scarcity', 'Rare'],
    ['l33tness', 'A'],
    ['status', 'draft'],
  ] as const)
    await w.dm.entity.setField({ id, fieldId, value });
  const rowOf = async (c: typeof alice) => (await c.entity.list({ systemId: w.systemId, typeKey: 'spell' })).find((r) => r.id === id)!;
  return { ...w, alice, id, rowOf };
}

const view = {
  name: 'Rare evocations',
  columns: ['circle', 'scarcity', 'l33tness', 'range'],
  filters: { school: 'Evocation', scarcity: 'Rare' },
  sort: [{ key: 'scarcity', down: true }],
  grouping: null,
};

describe('the spell table (S2)', () => {
  it('a row carries the table properties, but a player gets none she may not see', async () => {
    const { dm, alice, id, systemId, rowOf } = await library();
    expect((await rowOf(dm)).info.spell).toEqual({
      domain: ['Arcane'],
      casting_time: ['Standard'],
      ritual: false,
      range: '60 ft',
      legality: 'Licensed',
      scarcity: 'Rare',
      l33tness: 'A',
      status: 'draft',
    });
    // L33tness and Status are DM-only: not in her row, not a column or filter for her.
    const hers = await rowOf(alice);
    expect(hers.info.spell).toEqual({ domain: ['Arcane'], casting_time: ['Standard'], ritual: false, range: '60 ft', legality: 'Licensed', scarcity: 'Rare' });
    const keys = (await alice.system.get({ systemId })).spellTable.properties.map((p) => p.key);
    expect(keys).not.toContain('l33tness');
    expect(keys).not.toContain('status');
    expect(keys).toContain('legality');
    expect((await dm.system.get({ systemId })).spellTable.properties.map((p) => p.key)).toEqual(expect.arrayContaining(['l33tness', 'status']));
    // A property the DM closed on this one spell leaves her row too.
    await dm.entity.setFieldVisibility({ id, nodeId: 'legality', audience: DM_ONLY });
    expect((await rowOf(alice)).info.spell).not.toHaveProperty('legality');
    expect((await rowOf(dm)).info.spell.legality).toBe('Licensed');
    expect(JSON.stringify(await alice.entity.list({ systemId, typeKey: 'spell' }))).not.toContain('Licensed');
    // The options of a choice come in the order of its scale.
    expect((await dm.system.get({ systemId })).spellTable.properties.find((p) => p.key === 'l33tness')!.options).toEqual(['S', 'A', 'B', 'C', 'D']);
  });

  it('the built-in views leave out what a player may not see, and Drafts to assess is the DM’s', async () => {
    const { dm, alice, systemId } = await library();
    const dmViews = (await dm.system.get({ systemId })).spellTable.views;
    expect(dmViews.map((v) => v.name)).toEqual(['All spells', 'By level', 'Drafts to assess']);
    const all = dmViews.find((v) => v.id === 'all')!;
    expect(all.columns).toContain('l33tness');
    expect(all.sort).toEqual([
      { key: 'l33tness', down: false },
      { key: 'circle', down: false },
    ]);
    expect(dmViews.find((v) => v.id === 'drafts')!.filters).toEqual({ status: 'draft' });
    expect(dmViews.find((v) => v.id === 'by-level')!.grouping).toBe('circle');

    const herViews = (await alice.system.get({ systemId })).spellTable.views;
    expect(herViews.map((v) => v.name)).toEqual(['All spells', 'By level']);
    for (const v of herViews) {
      expect(v.columns).not.toContain('l33tness');
      expect(v.columns).not.toContain('status');
    }
    expect(herViews.find((v) => v.id === 'all')!.sort).toEqual([{ key: 'circle', down: false }]);
  });

  it('the DM saves, renames and deletes a view for everyone; a player cannot', async () => {
    const { dm, alice, systemId } = await library();
    expect(await code(alice.spellView.save({ systemId, view }))).toBe('FORBIDDEN');
    expect(await code(dm.spellView.save({ systemId, view: { ...view, columns: ['nope'] } }))).toBe('BAD_REQUEST');
    expect(await code(dm.spellView.save({ systemId, view: { ...view, filters: { nope: 'x' } } }))).toBe('BAD_REQUEST');
    expect(await code(dm.spellView.save({ systemId, view: { ...view, name: ' ' } }))).toBe('BAD_REQUEST');

    const { id } = await dm.spellView.save({ systemId, view });
    const saved = (await dm.system.get({ systemId })).spellTable.views.find((v) => v.id === id)!;
    expect(saved).toEqual({ id, builtIn: false, ...view });
    // She uses it, without the DM-only column.
    const hers = (await alice.system.get({ systemId })).spellTable.views.find((v) => v.id === id)!;
    expect(hers.columns).toEqual(['circle', 'scarcity', 'range']);
    expect(hers.filters).toEqual(view.filters);

    expect(await code(alice.spellView.rename({ systemId, id, name: 'Mine' }))).toBe('FORBIDDEN');
    expect(await code(alice.spellView.delete({ systemId, id }))).toBe('FORBIDDEN');
    await dm.spellView.rename({ systemId, id, name: 'Rare blasts' });
    expect((await alice.system.get({ systemId })).spellTable.views.find((v) => v.id === id)!.name).toBe('Rare blasts');
    // A built-in view is not a saved one.
    expect(await code(dm.spellView.rename({ systemId, id: 'all', name: 'Everything' }))).toBe('NOT_FOUND');
    expect(await code(dm.spellView.delete({ systemId, id: 'drafts' }))).toBe('NOT_FOUND');

    await dm.spellView.delete({ systemId, id });
    expect((await dm.system.get({ systemId })).spellTable.views.map((v) => v.id)).toEqual(['all', 'by-level', 'drafts']);
    // The other settings of the System are untouched.
    expect((await dm.system.get({ systemId })).inventoryColumns).toEqual([]);
  });

  it('the saved views survive the export, a copy and a restore; an older file still imports', async () => {
    const { dm, systemId } = await library();
    const { id } = await dm.spellView.save({ systemId, view });
    const exported = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    expect(exported.system.settings.spellViews).toEqual([{ id, ...view }]);
    const copy = await dm.system.import({ data: exported });
    expect((await dm.system.get({ systemId: copy.systemId })).spellTable.views.find((v) => v.id === id)).toEqual({ id, builtIn: false, ...view });
    const other = await world([]);
    const restored = await other.dm.system.import({ data: exported, mode: 'restore' });
    expect((await other.dm.system.get({ systemId: restored.systemId })).spellTable.views.find((v) => v.id === id)!.name).toBe('Rare evocations');
    delete exported.system.settings.spellViews;
    const old = await dm.system.import({ data: exported });
    expect((await dm.system.get({ systemId: old.systemId })).spellTable.views.map((v) => v.id)).toEqual(['all', 'by-level', 'drafts']);
  });
});

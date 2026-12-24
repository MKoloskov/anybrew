import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { systems } from '../src/db/schema';
import { START_VIEWS } from '../src/dm-table-views';
import { code, world } from './helpers';

// The saved views of the DM summary table (task D3).

const filters = { tab: 'pc' as const, tags: ['party'], campaign: '', noOwner: false };

describe('the views of the DM table', () => {
  it('offers the three start views while none is saved, each with columns that exist', async () => {
    const { dm, systemId } = await world([]);
    const { views, options } = await dm.dmTable.get({ systemId });
    expect(views.map((v) => [v.name, v.start])).toEqual([
      ['Combat', true],
      ['Travel', true],
      ['Downtime', true],
    ]);
    const offered = new Set(options.map((o) => o.key));
    for (const v of START_VIEWS) for (const key of v.columns) expect(offered.has(key), `${v.name}: ${key}`).toBe(true);
    // The Conditions are a column (read-only in the table, changed by a bulk action).
    expect(options.find((o) => o.key === 'conditions')).toMatchObject({ label: 'Conditions', several: true });
    // A start view is no saved view: it is not renamed, overwritten or deleted.
    expect(await code(dm.dmTable.renameView({ systemId, id: 'combat', name: 'Fight' }))).toBe('NOT_FOUND');
    expect(await code(dm.dmTable.overwriteView({ systemId, id: 'combat', view: { columns: ['hp'], filters } }))).toBe('NOT_FOUND');
    expect(await code(dm.dmTable.deleteView({ systemId, id: 'travel' }))).toBe('NOT_FOUND');
  });

  it('the DM saves, renames, overwrites and deletes a view; the start views give way to the saved ones', async () => {
    const { dm, systemId } = await world([]);
    expect(await code(dm.dmTable.saveView({ systemId, view: { name: 'Bad', columns: ['description'], filters } }))).toBe('BAD_REQUEST');
    expect(await code(dm.dmTable.saveView({ systemId, view: { name: ' ', columns: ['hp'], filters } }))).toBe('BAD_REQUEST');
    const { id } = await dm.dmTable.saveView({ systemId, view: { name: 'Combat', columns: ['hp', 'ac', 'hp'], filters } });
    const { id: second } = await dm.dmTable.saveView({ systemId, view: { name: 'Arena', columns: ['level'], filters: { ...filters, tab: 'all', tags: [] } } });
    let views = (await dm.dmTable.get({ systemId })).views;
    // By name, without doubles; no start view while one is saved.
    expect(views.map((v) => v.name)).toEqual(['Arena', 'Combat']);
    expect(views.find((v) => v.id === id)).toEqual({ id, name: 'Combat', columns: ['hp', 'ac'], filters, start: false });

    await dm.dmTable.renameView({ systemId, id, name: 'Battle' });
    await dm.dmTable.overwriteView({ systemId, id, view: { columns: ['hp_temp', 'conditions'], filters: { tab: 'npc', tags: [], campaign: 'none', noOwner: true } } });
    views = (await dm.dmTable.get({ systemId })).views;
    expect(views.find((v) => v.id === id)).toEqual({
      id,
      name: 'Battle',
      columns: ['hp_temp', 'conditions'],
      filters: { tab: 'npc', tags: [], campaign: 'none', noOwner: true },
      start: false,
    });
    expect(await code(dm.dmTable.overwriteView({ systemId, id, view: { columns: ['nope'], filters } }))).toBe('BAD_REQUEST');

    await dm.dmTable.deleteView({ systemId, id });
    expect((await dm.dmTable.get({ systemId })).views.map((v) => v.id)).toEqual([second]);
    await dm.dmTable.deleteView({ systemId, id: second });
    // With the last one gone, the start views are offered again.
    expect((await dm.dmTable.get({ systemId })).views.map((v) => v.id)).toEqual(['combat', 'travel', 'downtime']);
    // The table without a view keeps its own column choice.
    expect((await dm.dmTable.get({ systemId })).columns).toEqual(['level', 'hp', 'hp_max', 'ac', 'str', 'dex', 'con', 'int', 'wis', 'cha']);
  });

  it('the table gives the cells of the columns of a view; a column that no longer exists is read without it', async () => {
    const { db, dm, systemId } = await world([]);
    const guard = await dm.entity.create({ systemId, typeKey: 'character', name: 'Guard' });
    await dm.entity.setField({ id: guard.id, fieldId: 'hp_temp', value: 4 });
    const { id } = await dm.dmTable.saveView({ systemId, view: { name: 'Temp', columns: ['hp_temp'], filters } });
    // A field taken out of the sheet since the view was saved.
    const system = db.select().from(systems).where(eq(systems.id, systemId)).get()!;
    const stored = system.settings.dmTableViews!.map((v) => ({ ...v, columns: ['old_field', ...v.columns] }));
    db.update(systems).set({ settings: { ...system.settings, dmTableViews: stored } }).where(eq(systems.id, systemId)).run();
    const table = await dm.dmTable.get({ systemId, columns: ['old_field', 'hp_temp'] });
    expect(table.views.find((v) => v.id === id)!.columns).toEqual(['hp_temp']);
    expect(table.rows.find((r) => r.id === guard.id)!.cells).toEqual({ hp_temp: { value: 4, editable: true } });
  });

  it('a player is refused everything and receives no view', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const alice = players.alice!;
    const { id } = await dm.dmTable.saveView({ systemId, view: { name: 'Secret plans', columns: ['hp'], filters } });
    for (const call of [
      alice.dmTable.get({ systemId }),
      alice.dmTable.saveView({ systemId, view: { name: 'Mine', columns: ['hp'], filters } }),
      alice.dmTable.renameView({ systemId, id, name: 'Mine' }),
      alice.dmTable.overwriteView({ systemId, id, view: { columns: [], filters } }),
      alice.dmTable.deleteView({ systemId, id }),
    ])
      expect(await code(call)).toBe('FORBIDDEN');
    expect(JSON.stringify(await alice.system.get({ systemId }))).not.toContain('Secret plans');
    expect((await dm.dmTable.get({ systemId })).views.map((v) => v.name)).toEqual(['Secret plans']);
  });

  it('the views travel with the export, a copy and a restore; a campaign of a view follows the copy', async () => {
    const { dm, systemId } = await world([]);
    const { id: campaignId } = await dm.system.createCampaign({ systemId, name: 'Coast' });
    const view = { name: 'Coast party', columns: ['hp', 'ac'], filters: { tab: 'pc' as const, tags: ['party'], campaign: campaignId, noOwner: false } };
    const { id } = await dm.dmTable.saveView({ systemId, view });
    const exported = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    expect(exported.system.settings.dmTableViews).toEqual([{ id, ...view }]);

    const copy = await dm.system.import({ data: exported });
    const copied = (await dm.dmTable.get({ systemId: copy.systemId })).views;
    const newCampaign = (await dm.system.get({ systemId: copy.systemId })).campaigns[0]!.id;
    expect(newCampaign).not.toBe(campaignId);
    expect(copied).toEqual([{ id, ...view, filters: { ...view.filters, campaign: newCampaign }, start: false }]);

    const other = await world([]);
    const restored = await other.dm.system.import({ data: exported, mode: 'restore' });
    expect((await other.dm.dmTable.get({ systemId: restored.systemId })).views).toEqual([{ id, ...view, start: false }]);

    delete exported.system.settings.dmTableViews;
    const old = await dm.system.import({ data: exported });
    expect((await dm.dmTable.get({ systemId: old.systemId })).views.map((v) => v.id)).toEqual(['combat', 'travel', 'downtime']);
  });
});

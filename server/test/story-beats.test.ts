import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// Story beats (task W4): who makes and orders them, their status, the entries they involve and who sees what.

const EVERYONE = { all: true, players: [], parties: [] };

async function storyWorld() {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const beat = async (name: string, campaignIds: string[] = []) =>
    (await w.dm.entity.create({ systemId: w.systemId, typeKey: 'storybeat', name, campaignIds })).id;
  const open = (id: string) => w.dm.entity.setVisibility({ id, audience: EVERYONE });
  const names = async (c: Client) =>
    (await c.entity.list({ systemId: w.systemId, typeKey: 'storybeat' }))
      .sort((a, b) => a.beat!.order - b.beat!.order)
      .map((r) => r.name);
  const involve = (c: Client, fromId: string, toId: string) => c.entity.link({ fromId, kind: 'involves', toId });
  return { ...w, alice, bob, beat, open, names, involve };
}

describe('story beats', () => {
  it('only the DM creates beats; a new beat is planned, DM-only and at the end', async () => {
    const { dm, alice, systemId, beat, names } = await storyWorld();
    expect(await code(alice.entity.create({ systemId, typeKey: 'storybeat', name: 'Mine' }))).toBe('FORBIDDEN');
    const a = await beat('Arrival');
    await beat('Betrayal');
    const e = await dm.entity.get({ id: a });
    expect(e.access?.visibility).toEqual({ all: false, players: [], parties: [] });
    expect(e.values.status).toBe('planned');
    expect(await names(dm)).toEqual(['Arrival', 'Betrayal']);
    const row = (await dm.entity.list({ systemId, typeKey: 'storybeat' })).find((r) => r.id === a)!;
    expect(row.beat).toMatchObject({ status: 'planned', session: null });
    // The order is the server's: nobody writes it through the sheet.
    expect(await code(dm.entity.setField({ id: a, fieldId: 'order', value: 99 }))).toBe('FORBIDDEN');
  });

  it('only the DM orders beats; a move writes the moved beat alone, and the order survives deletes', async () => {
    const { dm, alice, systemId, beat, names, open } = await storyWorld();
    const orders = async () => Object.fromEntries((await dm.entity.list({ systemId, typeKey: 'storybeat' })).map((r) => [r.id, r.beat!.order]));
    const a = await beat('A');
    const b = await beat('B');
    const c = await beat('C');
    const d = await beat('D');
    await open(a);
    expect(await code(alice.story.move({ id: a, afterId: c }))).toBe('FORBIDDEN');

    const ordersBefore = await orders();
    expect(await dm.story.move({ id: a, afterId: c })).toEqual({ written: 1 });
    expect(await names(dm)).toEqual(['B', 'C', 'A', 'D']);
    const after = await orders();
    for (const id of [b, c, d]) expect(after[id]).toBe(ordersBefore[id]);

    await dm.story.move({ id: d, afterId: null });
    expect(await names(dm)).toEqual(['D', 'B', 'C', 'A']);
    await dm.story.move({ id: d, afterId: a });
    expect(await names(dm)).toEqual(['B', 'C', 'A', 'D']);

    await dm.entity.delete({ id: c });
    expect(await names(dm)).toEqual(['B', 'A', 'D']);
    const e = await beat('E');
    expect(await names(dm)).toEqual(['B', 'A', 'D', 'E']);
    await dm.entity.restore({ id: c });
    expect(await names(dm)).toEqual(['B', 'C', 'A', 'D', 'E']);
    await dm.story.move({ id: e, afterId: b });
    expect(await names(dm)).toEqual(['B', 'E', 'C', 'A', 'D']);

    // Many moves into one gap: when the numbers run out the beats are numbered afresh and the order holds.
    for (let i = 0; i < 80; i++) await dm.story.move({ id: i % 2 ? e : c, afterId: b });
    expect(await names(dm)).toEqual(['B', 'E', 'C', 'A', 'D']);

    expect(await code(dm.story.move({ id: a, afterId: a }))).toBe('BAD_REQUEST');
    expect(await code(dm.story.move({ id: a, afterId: 'nope' }))).toBe('BAD_REQUEST');
  });

  it('refuses a status that is not one of the four', async () => {
    const { dm, beat } = await storyWorld();
    const a = await beat('A');
    for (const status of ['planned', 'in_play', 'done', 'dropped']) expect(await code(dm.entity.setField({ id: a, fieldId: 'status', value: status }))).toBe('OK');
    expect(await code(dm.entity.setField({ id: a, fieldId: 'status', value: 'lost' }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.setField({ id: a, fieldId: 'status', value: 3 }))).toBe('BAD_REQUEST');
    expect((await dm.entity.get({ id: a })).values.status).toBe('dropped');
  });

  it('a player receives only the opened beats of their campaigns, without the DM notes', async () => {
    const { dm, alice, bob, systemId, beat, open, names } = await storyWorld();
    const { id: campaignA } = await dm.system.createCampaign({ systemId, name: 'Campaign A' });
    const { id: campaignB } = await dm.system.createCampaign({ systemId, name: 'Campaign B' });
    await dm.system.updateCampaign({ systemId, campaignId: campaignA, memberIds: [alice.userId()] });
    await dm.system.updateCampaign({ systemId, campaignId: campaignB, memberIds: [bob.userId()] });
    const openA = await beat('Open in A', [campaignA]);
    const hiddenA = await beat('Hidden in A', [campaignA]);
    const openB = await beat('Open in B', [campaignB]);
    await open(openA);
    await open(openB);
    await dm.entity.setField({ id: openA, fieldId: 'dm_notes', value: 'the twist' });
    expect(await names(alice)).toEqual(['Open in A']);
    expect(await names(bob)).toEqual(['Open in B']);
    expect(await code(alice.entity.get({ id: hiddenA }))).toBe('NOT_FOUND');
    expect(await code(alice.entity.get({ id: openB }))).toBe('NOT_FOUND');
    const sent = JSON.stringify([await alice.entity.list({ systemId }), await alice.entity.get({ id: openA })]);
    for (const hidden of ['Hidden in A', 'Open in B', 'the twist']) expect(sent).not.toContain(hidden);
  });

  it('involved entries: the DM links them; a player sees only the visible ones, and an entry lists only visible beats', async () => {
    const { dm, alice, systemId, beat, open, involve } = await storyWorld();
    const hero = (await dm.entity.create({ systemId, typeKey: 'character', name: 'Hero' })).id;
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });
    const city = (await dm.entity.create({ systemId, typeKey: 'wiki', name: 'Open City' })).id;
    await open(city);
    const lair = (await dm.entity.create({ systemId, typeKey: 'wiki', name: 'Secret Lair' })).id;
    const shown = await beat('Shown beat');
    const secret = await beat('Secret beat');
    await open(shown);
    for (const to of [hero, city, lair]) await involve(dm, shown, to);
    await involve(dm, secret, hero);

    // Wrong links are refused.
    expect(await code(involve(dm, shown, city))).toBe('BAD_REQUEST');
    expect(await code(involve(dm, shown, secret))).toBe('BAD_REQUEST');
    expect(await code(involve(dm, city, hero))).toBe('BAD_REQUEST');
    expect(await code(involve(alice, hero, city))).toBe('FORBIDDEN');

    const involved = async (c: Client, id: string) =>
      (await c.entity.links({ id })).filter((l) => l.kind === 'involves' && l.direction === 'out').map((l) => l.other.name).sort();
    const beatsOf = async (c: Client, id: string) =>
      (await c.entity.links({ id })).filter((l) => l.kind === 'involves' && l.direction === 'in').map((l) => l.other.name).sort();
    expect(await involved(dm, shown)).toEqual(['Hero', 'Open City', 'Secret Lair']);
    expect(await involved(alice, shown)).toEqual(['Hero', 'Open City']);
    expect(await beatsOf(dm, hero)).toEqual(['Secret beat', 'Shown beat']);
    expect(await beatsOf(alice, hero)).toEqual(['Shown beat']);
    expect(JSON.stringify(await alice.entity.links({ id: hero }))).not.toContain('Secret beat');
    expect(JSON.stringify(await alice.entity.links({ id: shown }))).not.toContain('Secret Lair');

    // A player cannot take an entry out of a beat; the DM can.
    const link = (await dm.entity.links({ id: shown })).find((l) => l.other.id === city)!;
    expect(await code(alice.entity.unlink({ linkId: link.id }))).not.toBe('OK');
    expect(await code(dm.entity.unlink({ linkId: link.id }))).toBe('OK');
    expect(await involved(dm, shown)).toEqual(['Hero', 'Secret Lair']);
  });
});

describe('story beats in export and import', () => {
  async function storyExport() {
    const w = await storyWorld();
    const hero = (await w.dm.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Hero' })).id;
    const a = await w.beat('First');
    const b = await w.beat('Second');
    const c = await w.beat('Third');
    await w.dm.story.move({ id: c, afterId: null });
    await w.dm.story.move({ id: a, afterId: b });
    await w.involve(w.dm, b, hero);
    await w.dm.entity.setField({ id: b, fieldId: 'status', value: 'in_play' });
    expect(await w.names(w.dm)).toEqual(['Third', 'Second', 'First']);
    return { ...w, data: JSON.parse(JSON.stringify(await w.dm.system.export({ systemId: w.systemId }))) };
  }
  const story = async (c: Client, systemId: string) => {
    const rows = (await c.entity.list({ systemId, typeKey: 'storybeat' })).sort((x, y) => x.beat!.order - y.beat!.order);
    const out = [];
    for (const r of rows)
      out.push([r.name, r.beat!.status, (await c.entity.links({ id: r.id })).filter((l) => l.kind === 'involves').map((l) => l.other.name)]);
    return out;
  };
  const expected = [
    ['Third', 'planned', []],
    ['Second', 'in_play', ['Hero']],
    ['First', 'planned', []],
  ];

  it('keeps the order, the status and the links in a copy', async () => {
    const { dm, data } = await storyExport();
    const { systemId } = await dm.system.import({ data });
    expect(await story(dm, systemId)).toEqual(expected);
  });

  it('keeps them in a restore on another server', async () => {
    const { data } = await storyExport();
    const fresh = await world([]);
    const { systemId } = await fresh.dm.system.import({ data, mode: 'restore' });
    expect(await story(fresh.dm, systemId)).toEqual(expected);
  });
});

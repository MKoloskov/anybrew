import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// Session logs and the campaign overview (task W5): who makes them, what they touch and who sees what.

const EVERYONE = { all: true, players: [], parties: [] };

async function sessionWorld() {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const { id: campaignA } = await w.dm.system.createCampaign({ systemId: w.systemId, name: 'Campaign A' });
  const { id: campaignB } = await w.dm.system.createCampaign({ systemId: w.systemId, name: 'Campaign B' });
  await w.dm.system.updateCampaign({ systemId: w.systemId, campaignId: campaignA, memberIds: [alice.userId()] });
  await w.dm.system.updateCampaign({ systemId: w.systemId, campaignId: campaignB, memberIds: [bob.userId()] });
  const log = async (name: string, campaignIds: string[] = []) =>
    (await w.dm.entity.create({ systemId: w.systemId, typeKey: 'session', name, campaignIds })).id;
  const beat = async (name: string, campaignIds: string[] = []) =>
    (await w.dm.entity.create({ systemId: w.systemId, typeKey: 'storybeat', name, campaignIds })).id;
  const open = (id: string) => w.dm.entity.setVisibility({ id, audience: EVERYONE });
  const touch = (c: Client, fromId: string, toId: string) => c.entity.link({ fromId, kind: 'touches', toId });
  const logs = async (c: Client) => (await c.entity.list({ systemId: w.systemId, typeKey: 'session' })).map((r) => r.name).sort();
  const touched = async (c: Client, id: string) =>
    (await c.entity.links({ id })).filter((l) => l.kind === 'touches' && l.direction === 'out').map((l) => l.other.name).sort();
  const touchedBy = async (c: Client, id: string) =>
    (await c.entity.links({ id })).filter((l) => l.kind === 'touches' && l.direction === 'in').map((l) => l.other.name).sort();
  const overviewOf = async (c: Client, campaignId: string) =>
    (await c.system.get({ systemId: w.systemId })).campaigns.find((x) => x.id === campaignId)?.overview;
  return { ...w, alice, bob, campaignA, campaignB, log, beat, open, touch, logs, touched, touchedBy, overviewOf };
}

describe('session logs', () => {
  it('only the DM makes a log; a new log is DM-only, with its number, date and summary', async () => {
    const { dm, alice, systemId, log } = await sessionWorld();
    expect(await code(alice.entity.create({ systemId, typeKey: 'session', name: 'Mine' }))).toBe('FORBIDDEN');
    const a = await log('The ford');
    const e = await dm.entity.get({ id: a });
    expect(e.access?.visibility).toEqual({ all: false, players: [], parties: [] });
    await dm.entity.setField({ id: a, fieldId: 'number', value: 4 });
    await dm.entity.setField({ id: a, fieldId: 'date', value: '2026-03-12' });
    await dm.entity.setField({ id: a, fieldId: 'summary', value: '<p>The party crossed the ford.</p><script>x()</script>' });
    const row = (await dm.entity.list({ systemId, typeKey: 'session' })).find((r) => r.id === a)!;
    expect(row.log).toMatchObject({ number: 4, date: '2026-03-12', excerpt: 'The party crossed the ford.' });
    expect((await dm.entity.get({ id: a })).values.summary).not.toContain('script');
  });

  it('only the DM links beats; wrong links are refused', async () => {
    const { dm, alice, log, beat, open, touch, touched } = await sessionWorld();
    const a = await log('One');
    const b = await beat('Beat');
    const note = (await dm.entity.create({ systemId: (await dm.system.list())[0]!.id, typeKey: 'note', name: 'A note' })).id;
    await open(a);
    await open(b);
    expect(await code(touch(alice, a, b))).toBe('FORBIDDEN');
    expect(await code(touch(dm, a, b))).toBe('OK');
    expect(await code(touch(dm, a, b))).toBe('BAD_REQUEST');
    expect(await code(touch(dm, a, note))).toBe('BAD_REQUEST');
    expect(await code(touch(dm, b, a))).toBe('BAD_REQUEST');
    expect(await code(touch(dm, note, b))).toBe('BAD_REQUEST');
    expect(await touched(dm, a)).toEqual(['Beat']);
    // A player cannot take a beat off a log; the DM can.
    const link = (await dm.entity.links({ id: a })).find((l) => l.kind === 'touches')!;
    expect(await code(alice.entity.unlink({ linkId: link.id }))).not.toBe('OK');
    expect(await code(dm.entity.unlink({ linkId: link.id }))).toBe('OK');
    expect(await touched(dm, a)).toEqual([]);
  });

  it('a player receives only the opened logs of their campaigns, without the DM notes, and the touched beats they may see', async () => {
    const { dm, alice, bob, systemId, campaignA, campaignB, log, beat, open, touch, logs, touched, touchedBy } = await sessionWorld();
    const openA = await log('Open in A', [campaignA]);
    const hiddenA = await log('Hidden in A', [campaignA]);
    const openB = await log('Open in B', [campaignB]);
    await open(openA);
    await open(openB);
    await dm.entity.setField({ id: openA, fieldId: 'dm_notes', value: 'the twist' });
    const shown = await beat('Shown beat', [campaignA]);
    const secret = await beat('Secret beat', [campaignA]);
    await open(shown);
    await touch(dm, openA, shown);
    await touch(dm, openA, secret);
    expect(await logs(alice)).toEqual(['Open in A']);
    expect(await logs(bob)).toEqual(['Open in B']);
    expect(await code(alice.entity.get({ id: hiddenA }))).toBe('NOT_FOUND');
    expect(await code(alice.entity.get({ id: openB }))).toBe('NOT_FOUND');
    expect(await touched(dm, openA)).toEqual(['Secret beat', 'Shown beat']);
    expect(await touched(alice, openA)).toEqual(['Shown beat']);
    expect(await touchedBy(dm, shown)).toEqual(['Open in A']);
    expect(await touchedBy(alice, shown)).toEqual(['Open in A']);
    // The log of a beat is DM-only until opened: a reader of the beat does not get it.
    const late = await log('Late', [campaignA]);
    await touch(dm, late, shown);
    expect(await touchedBy(alice, shown)).toEqual(['Open in A']);
    const sent = JSON.stringify([await alice.entity.list({ systemId }), await alice.entity.get({ id: openA }), await alice.entity.links({ id: openA })]);
    for (const hidden of ['Hidden in A', 'Open in B', 'the twist', 'Secret beat', 'Late']) expect(sent).not.toContain(hidden);
  });
});

describe('the campaign overview', () => {
  it('is set by the DM only, sent to the members of that campaign and nobody else, and cleaned', async () => {
    const { dm, alice, bob, systemId, campaignA, campaignB, overviewOf } = await sessionWorld();
    expect(await code(alice.system.updateCampaign({ systemId, campaignId: campaignA, overview: '<p>mine</p>' }))).toBe('FORBIDDEN');
    await dm.system.updateCampaign({ systemId, campaignId: campaignA, overview: '<p>The <b>Long</b> Road</p><script>x()</script><img src=x onerror=y()>' });
    const text = await overviewOf(dm, campaignA);
    expect(text).toContain('<strong>Long</strong>');
    expect(text).not.toMatch(/script|onerror|<img/);
    expect(await overviewOf(alice, campaignA)).toBe(text);
    expect(await overviewOf(bob, campaignA)).toBeUndefined();
    expect(JSON.stringify(await bob.system.get({ systemId }))).not.toContain('Long');
    expect(await overviewOf(dm, campaignB)).toBe('');
    // A change of name or members leaves the overview alone; an empty text clears it.
    await dm.system.updateCampaign({ systemId, campaignId: campaignA, name: 'Renamed' });
    expect(await overviewOf(dm, campaignA)).toBe(text);
    await dm.system.updateCampaign({ systemId, campaignId: campaignA, overview: '' });
    expect(await overviewOf(dm, campaignA)).toBe('');
  });
});

describe('session logs in export and import', () => {
  async function logExport() {
    const w = await sessionWorld();
    const a = await w.log('First session', [w.campaignA]);
    const beatId = await w.beat('The beat');
    await w.touch(w.dm, a, beatId);
    await w.dm.entity.setField({ id: a, fieldId: 'number', value: 1 });
    await w.dm.system.updateCampaign({ systemId: w.systemId, campaignId: w.campaignA, overview: '<p>Overview of A</p>' });
    return { ...w, data: JSON.parse(JSON.stringify(await w.dm.system.export({ systemId: w.systemId }))) };
  }
  const read = async (c: Client, systemId: string) => {
    const [first] = await c.entity.list({ systemId, typeKey: 'session' });
    const links = (await c.entity.links({ id: first!.id })).filter((l) => l.kind === 'touches').map((l) => l.other.name);
    const campaigns = (await c.system.get({ systemId })).campaigns.map((x) => [x.name, x.overview]);
    return { name: first!.name, number: first!.log!.number, links, campaigns };
  };
  const expected = { name: 'First session', number: 1, links: ['The beat'], campaigns: [['Campaign A', '<p>Overview of A</p>'], ['Campaign B', '']] };

  it('keeps logs, links and the overview in a copy', async () => {
    const { dm, data } = await logExport();
    const { systemId } = await dm.system.import({ data });
    expect(await read(dm, systemId)).toEqual(expected);
  });

  it('keeps them in a restore on another server, and cleans an overview that was edited in the file', async () => {
    const { data } = await logExport();
    const fresh = await world([]);
    const { systemId } = await fresh.dm.system.import({ data, mode: 'restore' });
    expect(await read(fresh.dm, systemId)).toEqual(expected);
    data.campaigns[0].overview = '<p>ok</p><script>x()</script>';
    const again = await world([]);
    const restored = await again.dm.system.import({ data, mode: 'restore' });
    expect((await again.dm.system.get({ systemId: restored.systemId })).campaigns[0]!.overview).toBe('<p>ok</p>');
  });
});

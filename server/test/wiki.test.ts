import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import fs from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { registerArchiveRoutes } from '../src/archive';
import { registerFileRoutes } from '../src/files';
import { code, world, type Client } from './helpers';
import { testDir } from './tmp';

// The world wiki: pages, their parent pages and who sees what of the tree (task W1).

const EVERYONE = { all: true, players: [], parties: [] };

async function wikiWorld() {
  const w = await world(['alice', 'bob']);
  const page = async (name: string, campaignIds: string[] = []) =>
    (await w.dm.entity.create({ systemId: w.systemId, typeKey: 'wiki', name, campaignIds })).id;
  const setParent = (c: Client, id: string, parentId: string) => c.entity.link({ fromId: id, kind: 'parent', toId: parentId });
  const open = (id: string) => w.dm.entity.setVisibility({ id, audience: EVERYONE });
  const rows = async (c: Client) => (await c.entity.list({ systemId: w.systemId, typeKey: 'wiki' })).map((r) => ({ name: r.name, parentId: r.parentId }));
  return { ...w, alice: w.players.alice!, bob: w.players.bob!, page, setParent, open, rows };
}

describe('wiki pages', () => {
  it('the DM makes pages and sets their parents; the list carries the parent', async () => {
    const { dm, page, setParent, rows } = await wikiWorld();
    const world_ = await page('World');
    const city = await page('City');
    const inn = await page('Inn');
    await setParent(dm, city, world_);
    await setParent(dm, inn, city);
    expect(await rows(dm)).toEqual([
      { name: 'City', parentId: world_ },
      { name: 'Inn', parentId: city },
      { name: 'World', parentId: null },
    ]);
    const links = await dm.entity.links({ id: city });
    expect(links.map((l) => [l.kind, l.direction, l.other.name]).sort()).toEqual([
      ['parent', 'in', 'Inn'],
      ['parent', 'out', 'World'],
    ]);
  });

  it('is DM-only when made, and has the summary, categories, text and DM notes', async () => {
    const { dm, page } = await wikiWorld();
    const id = await page('Secret page');
    const e = await dm.entity.get({ id });
    expect(e.access?.visibility).toEqual({ all: false, players: [], parties: [] });
    await dm.entity.setField({ id, fieldId: 'categories', value: ['Places', 'Cities'] });
    await dm.entity.setField({ id, fieldId: 'text', value: '<p>Hello</p>' });
    expect((await dm.entity.get({ id })).values).toMatchObject({ categories: ['Places', 'Cities'], text: '<p>Hello</p>' });
  });

  it('refuses a second parent, a wrong type, another System, the page itself and a cycle', async () => {
    const { dm, systemId, page, setParent } = await wikiWorld();
    const a = await page('A');
    const b = await page('B');
    const c = await page('C');
    await setParent(dm, b, a);
    await setParent(dm, c, b);
    expect(await code(setParent(dm, b, c))).toBe('BAD_REQUEST');
    expect(await code(setParent(dm, c, a))).toBe('BAD_REQUEST');
    expect(await code(setParent(dm, a, a))).toBe('BAD_REQUEST');
    // A cycle: A under C, while C is under B under A.
    expect(await code(setParent(dm, a, c))).toBe('BAD_REQUEST');
    expect(await code(setParent(dm, a, b))).toBe('BAD_REQUEST');
    const note = (await dm.entity.create({ systemId, typeKey: 'note', name: 'A note' })).id;
    expect(await code(setParent(dm, a, note))).toBe('BAD_REQUEST');
    expect(await code(setParent(dm, note, a))).toBe('BAD_REQUEST');
    const { systemId: other } = await dm.system.create({ name: 'Other System' });
    const foreign = (await dm.entity.create({ systemId: other, typeKey: 'wiki', name: 'Foreign' })).id;
    expect(await code(setParent(dm, a, foreign))).toBe('BAD_REQUEST');
    // After the parent is cleared, a new one may be set.
    const link = (await dm.entity.links({ id: c })).find((l) => l.kind === 'parent' && l.direction === 'out')!;
    await dm.entity.unlink({ linkId: link.id });
    expect(await code(setParent(dm, c, a))).toBe('OK');
  });

  it('a player cannot create a wiki page, nor set a parent on a page they own', async () => {
    const { dm, systemId, alice, page, setParent, open } = await wikiWorld();
    expect(await code(alice.entity.create({ systemId, typeKey: 'wiki', name: 'Mine' }))).toBe('FORBIDDEN');
    const a = await page('A');
    const b = await page('B');
    await open(a);
    await dm.entity.setOwner({ id: b, ownerId: alice.userId() });
    expect(await code(setParent(alice, b, a))).toBe('FORBIDDEN');
  });

  it('a player gets an opened child of a hidden parent at the top level, with no trace of the parent', async () => {
    const { dm, systemId, alice, page, setParent, open, rows } = await wikiWorld();
    const secret = await page('Hidden Cult');
    const child = await page('Old Temple');
    const hiddenChild = await page('Cult Leader');
    const opened = await page('Open Grandchild');
    await setParent(dm, child, secret);
    await setParent(dm, hiddenChild, child);
    await setParent(dm, opened, child);
    await open(child);
    await open(opened);

    expect(await rows(alice)).toEqual([
      { name: 'Old Temple', parentId: null },
      { name: 'Open Grandchild', parentId: child },
    ]);
    const childLinks = await alice.entity.links({ id: child });
    expect(childLinks.map((l) => l.other.name)).toEqual(['Open Grandchild']);
    // Nothing of the hidden parent or the hidden child is sent anywhere.
    const sent = JSON.stringify([await alice.entity.list({ systemId }), childLinks, await alice.entity.get({ id: child })]);
    for (const hidden of [secret, hiddenChild, 'Hidden Cult', 'Cult Leader']) expect(sent).not.toContain(hidden);
    expect(await code(alice.entity.get({ id: secret }))).toBe('NOT_FOUND');
    // The DM-only notes of an opened page stay closed.
    await dm.entity.setField({ id: child, fieldId: 'dm_notes', value: 'the cult hides here' });
    expect(JSON.stringify(await alice.entity.get({ id: child }))).not.toContain('the cult hides here');
  });

  it('a page filed under a campaign is closed to a player of another campaign', async () => {
    const { dm, systemId, alice, bob, page, open, rows } = await wikiWorld();
    const { id: campaignA } = await dm.system.createCampaign({ systemId, name: 'Campaign A' });
    const { id: campaignB } = await dm.system.createCampaign({ systemId, name: 'Campaign B' });
    await dm.system.updateCampaign({ systemId, campaignId: campaignA, memberIds: [alice.userId()] });
    await dm.system.updateCampaign({ systemId, campaignId: campaignB, memberIds: [bob.userId()] });
    const id = await page('Campaign A lore', [campaignA]);
    await open(id);
    expect((await rows(alice)).map((r) => r.name)).toEqual(['Campaign A lore']);
    expect(await rows(bob)).toEqual([]);
    expect(await code(bob.entity.get({ id }))).toBe('NOT_FOUND');
  });

  it('deleting a parent leaves its children at the top level, free for a new parent', async () => {
    const { dm, page, setParent, rows } = await wikiWorld();
    const parent = await page('Parent');
    const child = await page('Child');
    const other = await page('Other');
    await setParent(dm, child, parent);
    await dm.entity.delete({ id: parent });
    expect(await rows(dm)).toEqual([
      { name: 'Child', parentId: null },
      { name: 'Other', parentId: null },
    ]);
    expect(await code(setParent(dm, child, other))).toBe('OK');
    // Restoring the parent does not take the child back.
    await dm.entity.restore({ id: parent });
    expect((await rows(dm)).find((r) => r.name === 'Child')?.parentId).toBe(other);
  });
});

describe('the wiki tree in export and import', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  async function treeWorld() {
    const w = await wikiWorld();
    const top = await w.page('Top');
    const under = await w.page('Under');
    await w.setParent(w.dm, under, top);
    const uploads = testDir('anybrew-wiki-');
    dirs.push(uploads);
    const app = Fastify();
    await app.register(cookie);
    registerFileRoutes(app, w.db, 'sid', uploads);
    registerArchiveRoutes(app, w.db, 'sid', uploads);
    return { ...w, app, top, under };
  }
  const treeOf = async (c: Client, systemId: string) =>
    (await c.entity.list({ systemId, typeKey: 'wiki' })).map((r) => [r.name, r.parentId]);

  it('keeps the tree in a JSON copy and a ZIP copy', async () => {
    const { dm, app, systemId } = await treeWorld();
    const data = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    expect(data.links.filter((l: { kind: string }) => l.kind === 'parent')).toHaveLength(1);
    const check = async (copyId: string) => {
      const tree = await treeOf(dm, copyId);
      const topId = (await dm.entity.list({ systemId: copyId, typeKey: 'wiki' })).find((r) => r.name === 'Top')!.id;
      expect(tree).toEqual([
        ['Top', null],
        ['Under', topId],
      ]);
    };
    await check((await dm.system.import({ data })).systemId);

    const zip = await app.inject({ method: 'GET', url: `/api/export/${systemId}`, cookies: { sid: dm.token() } });
    const res = await app.inject({
      method: 'POST',
      url: '/api/import',
      headers: { 'content-type': 'application/zip' },
      cookies: { sid: dm.token() },
      payload: zip.rawPayload,
    });
    expect(res.statusCode).toBe(200);
    await check(res.json().systemId);
  });

  it('keeps the tree in a restore on another server', async () => {
    const old = await treeWorld();
    const data = JSON.parse(JSON.stringify(await old.dm.system.export({ systemId: old.systemId })));
    const fresh = await world([]);
    const { systemId } = await fresh.dm.system.import({ data, mode: 'restore' });
    expect(await treeOf(fresh.dm, systemId)).toEqual([
      ['Top', null],
      ['Under', old.top],
    ]);
  });
});

import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import fs from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { registerArchiveRoutes } from '../src/archive';
import { registerFileRoutes } from '../src/files';
import { code, world, type Client } from './helpers';
import { testDir } from './tmp';

// The inventory on the character sheet (task I1): the data of Character –owns→ Item links.

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

/** Alice's character with a sword from the library; Bob is another player of the System. */
async function armed() {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const sheet = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Rogue' });
  const sword = await w.dm.entity.create({ systemId: w.systemId, typeKey: 'item', name: 'Longsword' });
  await w.dm.entity.setVisibility({ id: sword.id, audience: ALL });
  await w.dm.entity.setField({ id: sword.id, fieldId: 'weight', value: 3 });
  await w.dm.entity.setField({ id: sword.id, fieldId: 'description', value: '<p>A plain blade.</p>' });
  const { id: linkId } = await alice.entity.link({ fromId: sheet.id, kind: 'owns', toId: sword.id, data: { quantity: 1 } });
  const dataOf = async (c: Client) => (await c.entity.links({ id: sheet.id })).find((l) => l.id === linkId)?.data;
  return { ...w, alice, bob, sheet, sword, linkId, dataOf };
}

describe('the data of an item a character owns', () => {
  it('the owner and the DM change quantity, marks, container, notes and overrides', async () => {
    const { dm, alice, linkId, dataOf, sword } = await armed();
    await alice.entity.updateLink({ linkId, data: { quantity: 2, equipped: true, container: ' Backpack ', note: 'Notched' } });
    expect(await dataOf(alice)).toEqual({ quantity: 2, equipped: true, container: 'Backpack', note: 'Notched' });
    await dm.entity.updateLink({ linkId, data: { attuned: true, equipped: false, overrides: { name: 'Frostbite', nameRu: 'Морозец', values: { weight: 4 } } } });
    expect(await dataOf(alice)).toEqual({
      quantity: 2,
      equipped: false,
      attuned: true,
      container: 'Backpack',
      note: 'Notched',
      overrides: { name: 'Frostbite', nameRu: 'Морозец', values: { weight: 4 } },
    });
    // Empty texts and null take a key away; the library item itself is not changed.
    await alice.entity.updateLink({ linkId, data: { container: '', note: null, overrides: { name: 'Frostbite', values: { weight: null } } } });
    expect(await dataOf(alice)).toEqual({ quantity: 2, equipped: false, attuned: true, overrides: { name: 'Frostbite' } });
    expect((await dm.entity.get({ id: sword.id })).values.weight).toBe(3);
    expect((await dm.entity.get({ id: sword.id })).name).toBe('Longsword');
    // The item page still lists who has it, with how many.
    const holders = await alice.entity.links({ id: sword.id });
    expect(holders.map((l) => [l.direction, l.other.name, l.data.quantity])).toEqual([['in', 'Rogue', 2]]);
  });

  it('refuses a wrong shape, an unknown override field and a wrong value type', async () => {
    const { dm, alice, sheet, sword, linkId, dataOf } = await armed();
    const wrong = [
      { quantity: -1 },
      { quantity: 1.5 },
      { quantity: 10_000 },
      { quantity: '3' },
      { equipped: 'yes' },
      { container: 'x'.repeat(81) },
      { colour: 'red' },
      { overrides: { name: 'X', price: 3 } },
      { overrides: { values: { sharpness: 3 } } },
      { overrides: { values: { weight: 'heavy' } } },
      { overrides: { values: { tags: [1, 2] } } },
      { overrides: 'Frostbite' },
    ];
    for (const data of wrong) expect(await code(alice.entity.updateLink({ linkId, data })), JSON.stringify(data)).toBe('BAD_REQUEST');
    expect(await dataOf(alice)).toEqual({ quantity: 1 });
    // Adding an item checks the same shape; other kinds of link keep their free data.
    expect(await code(alice.entity.link({ fromId: sheet.id, kind: 'owns', toId: sword.id, data: { quantity: 'many' } }))).toBe('BAD_REQUEST');
    const spell = await dm.entity.create({ systemId: (await dm.entity.get({ id: sheet.id })).systemId, typeKey: 'spell', name: 'Light' });
    await dm.entity.setVisibility({ id: spell.id, audience: ALL });
    const { id: knows } = await alice.entity.link({ fromId: sheet.id, kind: 'knows', toId: spell.id, data: { source: 'Wizard' } });
    await alice.entity.updateLink({ linkId: knows, data: { memorized: true } });
    expect((await alice.entity.links({ id: sheet.id })).find((l) => l.id === knows)!.data).toEqual({ source: 'Wizard', memorized: true });
  });

  it('another player cannot change the link and receives nothing of the inventory', async () => {
    const { dm, bob, sheet, sword, linkId, dataOf } = await armed();
    expect(await code(bob.entity.updateLink({ linkId, data: { quantity: 5 } }))).toBe('NOT_FOUND');
    await dm.entity.setVisibility({ id: sheet.id, audience: ALL });
    expect(await code(bob.entity.updateLink({ linkId, data: { quantity: 5 } }))).toBe('FORBIDDEN');
    expect(await code(bob.entity.updateLink({ linkId: 'no-such-link', data: {} }))).toBe('NOT_FOUND');
    expect(await bob.entity.links({ id: sheet.id })).toEqual([]);
    expect(await bob.entity.links({ id: sword.id })).toEqual([]);
    expect(await dataOf(dm)).toEqual({ quantity: 1 });
  });

  it('an override of an item field hidden from the player is not sent to the player', async () => {
    const { dm, alice, sword, linkId, dataOf } = await armed();
    await dm.entity.setFieldVisibility({ id: sword.id, nodeId: 'description', audience: DM_ONLY });
    await dm.entity.updateLink({ linkId, data: { overrides: { values: { description: '<p>Whispers to the DM.</p>', weight: 4 } } } });
    expect((await dataOf(dm))!.overrides).toEqual({ values: { description: '<p>Whispers to the DM.</p>', weight: 4 } });
    expect((await dataOf(alice))!.overrides).toEqual({ values: { weight: 4 } });
    expect(JSON.stringify(await alice.entity.links({ id: sword.id }))).not.toContain('Whispers');
    // She may not override what she cannot see, and her own change keeps what she never received.
    expect(await code(alice.entity.updateLink({ linkId, data: { overrides: { values: { description: 'Mine' } } } }))).toBe('BAD_REQUEST');
    await alice.entity.updateLink({ linkId, data: { overrides: { name: 'Frostbite', values: {} } } });
    expect((await dataOf(dm))!.overrides).toEqual({ name: 'Frostbite', values: { description: '<p>Whispers to the DM.</p>' } });
    expect((await dataOf(alice))!.overrides).toEqual({ name: 'Frostbite' });
    // With only hidden overrides left, she receives no overrides at all.
    await alice.entity.updateLink({ linkId, data: { overrides: null } });
    expect((await dataOf(alice))!.overrides).toBeUndefined();
    expect((await dataOf(dm))!.overrides).toEqual({ values: { description: '<p>Whispers to the DM.</p>' } });
  });

  it('logs each change on the character, in words, and the DM undoes it', async () => {
    const { dm, alice, sheet, linkId, dataOf } = await armed();
    await alice.entity.updateLink({ linkId, data: { quantity: 3 } });
    await alice.entity.updateLink({ linkId, data: { equipped: true, overrides: { name: 'Frostbite' } } });
    // Nothing changes, nothing is logged.
    await alice.entity.updateLink({ linkId, data: { quantity: 3 } });
    const history = await dm.entity.history({ id: sheet.id });
    const linkChanges = history.filter((c) => c.target === 'link');
    expect(linkChanges.map((c) => [c.key, c.label, c.canRevert])).toEqual([
      [linkId, 'Longsword', true],
      [linkId, 'Longsword', true],
      // Adding the item is logged too, and is not undone from here.
      [linkId, 'Longsword', false],
    ]);
    expect(linkChanges[0]).toMatchObject({
      oldValue: { kind: 'owns', data: { quantity: 3 } },
      newValue: { kind: 'owns', data: { quantity: 3, equipped: true, overrides: { name: 'Frostbite' } } },
    });
    expect(await code(alice.entity.revert({ changeId: linkChanges[0]!.id }))).toBe('FORBIDDEN');
    await dm.entity.revert({ changeId: linkChanges[0]!.id });
    expect(await dataOf(alice)).toEqual({ quantity: 3 });
    await dm.entity.revert({ changeId: linkChanges[1]!.id });
    expect(await dataOf(alice)).toEqual({ quantity: 1 });
    // The undo is a change of its own.
    expect((await dm.entity.history({ id: sheet.id })).filter((c) => c.target === 'link')).toHaveLength(5);
    // A link that is gone cannot get its old data back.
    await alice.entity.unlink({ linkId });
    expect(await code(dm.entity.revert({ changeId: linkChanges[0]!.id }))).toBe('BAD_REQUEST');
  });
});

describe('the item data in export and import', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  const full = {
    quantity: 2,
    equipped: true,
    attuned: true,
    container: 'Backpack',
    note: 'Notched',
    overrides: { name: 'Frostbite', nameRu: 'Морозец', values: { weight: 4, description: '<p>Cold.</p>' } },
  };

  async function exported() {
    const w = await armed();
    await w.alice.entity.updateLink({ linkId: w.linkId, data: full });
    const uploads = testDir('anybrew-inventory-');
    dirs.push(uploads);
    const app = Fastify();
    await app.register(cookie);
    registerFileRoutes(app, w.db, 'sid', uploads);
    registerArchiveRoutes(app, w.db, 'sid', uploads);
    return { ...w, app };
  }
  /** The data of the one owns link in a System, as its DM receives it. */
  const ownsIn = async (dm: Client, systemId: string) => {
    const character = (await dm.entity.list({ systemId, typeKey: 'character' })).find((c) => c.name === 'Rogue')!;
    return (await dm.entity.links({ id: character.id })).find((l) => l.kind === 'owns')!.data;
  };

  it('survives the JSON export with a copy and a restore', async () => {
    const w = await exported();
    const data = JSON.parse(JSON.stringify(await w.dm.system.export({ systemId: w.systemId })));
    expect(data.links.find((l: { id: string }) => l.id === w.linkId).data).toEqual(full);
    const { systemId: copy } = await w.dm.system.import({ data });
    expect(await ownsIn(w.dm, copy)).toEqual(full);
    const other = await world([]);
    const { systemId: restored } = await other.dm.system.import({ data, mode: 'restore' });
    expect(await ownsIn(other.dm, restored)).toEqual(full);
  });

  it('survives the ZIP export with a copy and a restore', async () => {
    const w = await exported();
    const res = await w.app.inject({ method: 'GET', url: `/api/export/${w.systemId}`, cookies: { sid: w.dm.token() } });
    expect(res.statusCode).toBe(200);
    const zip = res.rawPayload;
    const copied = await w.app.inject({ method: 'POST', url: '/api/import', headers: { 'content-type': 'application/zip' }, cookies: { sid: w.dm.token() }, payload: zip });
    expect(copied.statusCode).toBe(200);
    expect(await ownsIn(w.dm, copied.json().systemId)).toEqual(full);

    const other = await world([]);
    const uploads = testDir('anybrew-inventory-');
    dirs.push(uploads);
    const app = Fastify();
    await app.register(cookie);
    registerFileRoutes(app, other.db, 'sid', uploads);
    registerArchiveRoutes(app, other.db, 'sid', uploads);
    const restored = await app.inject({ method: 'POST', url: '/api/import?mode=restore', headers: { 'content-type': 'application/zip' }, cookies: { sid: other.dm.token() }, payload: zip });
    expect(restored.statusCode).toBe(200);
    expect(await ownsIn(other.dm, restored.json().systemId)).toEqual(full);
  });
});

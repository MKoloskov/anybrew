import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLASS_MODULE } from '../src/classes';
import { MAX_CONNECTIONS_PER_USER, registerLive, type Notice } from '../src/live-updates';
import { client, world, type Client } from './helpers';

// Live updates (task D1): a real WebSocket against a test server. Who is let in, who is told about
// which change, that nobody is told about what they may not see, and that a notice holds no content.

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

const apps: FastifyInstance[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  for (const a of apps.splice(0)) await a.close();
});

/** A world with the live endpoint listening on a free port. */
async function live(playerNames = ['alice', 'bob']) {
  const w = await world(playerNames);
  const app = Fastify();
  apps.push(app);
  await app.register(cookie);
  await registerLive(app, w.db, 'sid');
  await app.listen({ port: 0, host: '127.0.0.1' });
  const host = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  return { ...w, host, alice: w.players.alice!, bob: w.players.bob! };
}

type Listener = {
  socket: WebSocket;
  /** Every message received, as it came. */
  raw: string[];
  /** The notices received since the last call, once everything sent so far has arrived. */
  take: () => Promise<Notice[]>;
  closed: Promise<number>;
};

function dial(host: string, systemId: string, headers: Record<string, string>): WebSocket {
  const socket = new WebSocket(`ws://${host}/api/live?system=${encodeURIComponent(systemId)}`, { headers });
  sockets.push(socket);
  return socket;
}

const headersOf = (host: string, c: Client) => ({ cookie: `sid=${c.token()}`, origin: `http://${host}` });

/** The HTTP status a connection attempt is refused with, or 101 when it is let in. */
function statusOf(socket: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    socket.on('open', () => resolve(101));
    socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    socket.on('error', reject);
  });
}

/** Connects as `c` and collects what arrives. */
async function listen(host: string, systemId: string, c: Client): Promise<Listener> {
  const socket = dial(host, systemId, headersOf(host, c));
  const raw: string[] = [];
  let taken = 0;
  let pong: (() => void) | null = null;
  socket.on('message', (data) => {
    const text = data.toString();
    if (text === 'pong') pong?.();
    else raw.push(text);
  });
  const closed = new Promise<number>((resolve) => socket.on('close', (codeOf) => resolve(codeOf)));
  expect(await statusOf(socket)).toBe(101);
  const take = async () => {
    // Messages arrive in order, so after the answer to a ping every earlier notice is here.
    await new Promise<void>((resolve) => {
      pong = resolve;
      socket.send('ping');
    });
    const fresh = raw.slice(taken).flatMap((m) => JSON.parse(m) as Notice[]);
    taken = raw.length;
    return fresh;
  };
  return { socket, raw, take, closed };
}

const about = (id: string, type: string): Notice => ({ t: 'entity', id, type });

describe('who is let in', () => {
  it('refuses a connection without a session, from another site, and for a System the person is not in', async () => {
    const { host, dm, alice, systemId } = await live();
    const { systemId: other } = await dm.system.create({ name: 'Another System' });

    expect(await statusOf(dial(host, systemId, { origin: `http://${host}` }))).toBe(401);
    expect(await statusOf(dial(host, systemId, { cookie: 'sid=not-a-session', origin: `http://${host}` }))).toBe(401);
    // A page of another site, and a client that names no site at all.
    expect(await statusOf(dial(host, systemId, { ...headersOf(host, alice), origin: 'http://evil.example' }))).toBe(403);
    expect(await statusOf(dial(host, systemId, { cookie: `sid=${alice.token()}` }))).toBe(403);
    // Not a member answers like a System that does not exist.
    expect(await statusOf(dial(host, other, headersOf(host, alice)))).toBe(404);
    expect(await statusOf(dial(host, 'no-such-system', headersOf(host, alice)))).toBe(404);
    expect(await statusOf(dial(host, other, headersOf(host, dm)))).toBe(101);
    expect(await statusOf(dial(host, systemId, headersOf(host, alice)))).toBe(101);
  });

  it('limits the connections of one account', async () => {
    const { host, alice, bob, systemId } = await live();
    const first = dial(host, systemId, headersOf(host, alice));
    const closed = new Promise<number>((resolve) => first.on('close', (code) => resolve(code)));
    expect(await statusOf(first)).toBe(101);
    for (let i = 1; i < MAX_CONNECTIONS_PER_USER; i++) expect(await statusOf(dial(host, systemId, headersOf(host, alice)))).toBe(101);
    // One more is let in, and the oldest one gives way: a tab that is gone must not lock the person out.
    expect(await statusOf(dial(host, systemId, headersOf(host, alice)))).toBe(101);
    expect(await closed).toBe(4429);
    expect(await statusOf(dial(host, systemId, headersOf(host, bob)))).toBe(101);
  });

  it('ignores what the browser sends except a ping, and closes on a long message', async () => {
    const { host, dm, alice, systemId } = await live();
    const a = await listen(host, systemId, alice);
    a.socket.send('hello');
    a.socket.send(JSON.stringify([{ t: 'system' }]));
    a.socket.send(Buffer.from('ping'));
    expect(await a.take()).toEqual([]);
    const d = await listen(host, systemId, dm);
    expect(await d.take()).toEqual([]);

    a.socket.send('x'.repeat(5000));
    expect(await a.closed).toBe(1009);
  });
});

describe('who is told about a change', () => {
  it('tells the DM and the owner about a field edit, and a player who may not see the entry nothing: also for its links, deletion and restore', async () => {
    const { host, dm, alice, bob, systemId } = await live();
    const { id } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Alice hero' });
    const d = await listen(host, systemId, dm);
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);

    await alice.entity.setField({ id, fieldId: 'race', value: 'Elf' });
    expect(await d.take()).toEqual([about(id, 'character')]);
    expect(await a.take()).toEqual([about(id, 'character')]);
    expect(await b.take()).toEqual([]);

    // A name, a link with its data, the deletion and the restore.
    await dm.entity.rename({ id, name: 'Alice heroine' });
    const { id: itemId, linkId } = await alice.entity.createOneOff({ characterId: id, name: 'Odd key' });
    await alice.entity.updateLink({ linkId, data: { quantity: 3 } });
    await alice.entity.delete({ id });
    await dm.entity.restore({ id });
    expect(await b.take()).toEqual([]);
    const told = await a.take();
    expect(told).toContainEqual(about(id, 'character'));
    expect(told).toContainEqual(about(itemId, 'item'));
    expect(told).toContainEqual({ t: 'list' });
    expect(await d.take()).toEqual(told);

    // A new entry of the DM is DM-only: no player hears of it.
    const { id: noteId } = await dm.entity.create({ systemId, typeKey: 'note', name: 'DM plan' });
    await dm.entity.setField({ id: noteId, fieldId: 'summary', value: 'The plan' });
    expect(await d.take()).toEqual([about(noteId, 'note'), about(noteId, 'note')]);
    expect(await a.take()).toEqual([]);
    expect(await b.take()).toEqual([]);
  });

  it('tells a player when an entry is opened to them and when it is closed again', async () => {
    const { host, dm, alice, bob, systemId } = await live();
    const { id } = await dm.entity.create({ systemId, typeKey: 'note', name: 'Rumour' });
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);

    await dm.entity.setVisibility({ id, audience: { all: false, players: [bob.userId()], parties: [] } });
    expect(await b.take()).toEqual([about(id, 'note'), { t: 'list' }]);
    expect(await a.take()).toEqual([]);

    await dm.entity.setField({ id, fieldId: 'summary', value: 'They say…' });
    expect(await b.take()).toEqual([about(id, 'note')]);
    expect(await a.take()).toEqual([]);

    await dm.entity.setVisibility({ id, audience: DM_ONLY });
    expect(await b.take()).toEqual([about(id, 'note'), { t: 'list' }]);
    await dm.entity.setField({ id, fieldId: 'summary', value: 'Closed again' });
    expect(await b.take()).toEqual([]);
    expect(await a.take()).toEqual([]);
  });

  it('tells about a new owner and about the campaign wall, to those who gain and those who lose', async () => {
    const { host, dm, alice, bob, systemId } = await live();
    const { id: campaignId } = await dm.system.createCampaign({ systemId, name: 'Campaign A' });
    await dm.system.updateCampaign({ systemId, campaignId, memberIds: [alice.userId()] });
    const { id } = await dm.entity.create({ systemId, typeKey: 'note', name: 'Shared' });
    await dm.entity.setVisibility({ id, audience: ALL });
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);

    // Filed under a campaign Bob is not in: he loses it, and hears of nothing after.
    await dm.entity.setCampaigns({ id, campaignIds: [campaignId] });
    expect(await b.take()).toEqual([about(id, 'note'), { t: 'list' }]);
    expect(await a.take()).toEqual([about(id, 'note'), { t: 'list' }]);
    await dm.entity.rename({ id, name: 'Shared in A' });
    expect(await b.take()).toEqual([]);
    expect(await a.take()).toEqual([about(id, 'note')]);

    const { id: heroId } = await dm.entity.create({ systemId, typeKey: 'character', name: 'A hero' });
    await dm.entity.setOwner({ id: heroId, ownerId: bob.userId() });
    expect(await b.take()).toEqual([about(heroId, 'character'), { t: 'list' }]);
    await dm.entity.setOwner({ id: heroId, ownerId: null });
    expect(await b.take()).toEqual([about(heroId, 'character'), { t: 'list' }]);
    expect(await a.take()).toEqual([]);
  });

  it('tells about a character made for a player and one given by an invite link (U14)', async () => {
    const { host, db, dm, alice, bob, systemId } = await live();
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);
    const d = await listen(host, systemId, dm);
    const { id } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Made for Alice', ownerId: alice.userId() });
    expect(await a.take()).toEqual([about(id, 'character'), { t: 'list' }]);
    expect(await b.take()).toEqual([]);
    await d.take();

    const { id: heroId } = await dm.entity.create({ systemId, typeKey: 'character', name: 'On the link' });
    const { token } = await dm.system.createInvite({ systemId, role: 'player', characterId: heroId });
    await d.take();
    await client(db).auth.acceptInvite({ token, username: 'newcomer', displayName: 'Newcomer', password: 'newcomer-password' });
    expect(await d.take()).toEqual(expect.arrayContaining([about(heroId, 'character'), { t: 'list' }]));
  });

  it('tells about a link only who may see both of its ends, and keeps what a character has from other players', async () => {
    const { host, dm, alice, bob, systemId } = await live();
    const { id: heroId } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Alice hero' });
    await dm.entity.setVisibility({ id: heroId, audience: ALL });
    const { id: swordId } = await dm.entity.create({ systemId, typeKey: 'item', name: 'Sword' });
    await dm.entity.setVisibility({ id: swordId, audience: ALL });
    const { id: openId } = await dm.entity.create({ systemId, typeKey: 'note', name: 'Open note' });
    await dm.entity.setVisibility({ id: openId, audience: ALL });
    const { id: hiddenId } = await dm.entity.create({ systemId, typeKey: 'note', name: 'Hidden note' });
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);
    const d = await listen(host, systemId, dm);

    // Bob may see the character from outside and the sword, but not what the character has.
    const { id: linkId } = await alice.entity.link({ fromId: heroId, kind: 'owns', toId: swordId });
    expect(await a.take()).toEqual([about(heroId, 'character'), about(swordId, 'item')]);
    expect(await b.take()).toEqual([]);
    await alice.entity.unlink({ linkId });
    expect(await b.take()).toEqual([]);
    // Its open fields he does receive.
    await alice.entity.rename({ id: heroId, name: 'Alice the bold' });
    expect(await b.take()).toEqual([about(heroId, 'character')]);

    // A link from an open entry to a hidden one is told to the DM only.
    await dm.entity.link({ fromId: openId, kind: 'mentions', toId: hiddenId });
    expect(await d.take()).toContainEqual(about(hiddenId, 'note'));
    expect(await a.take()).toEqual([about(heroId, 'character'), about(swordId, 'item'), about(heroId, 'character')]);
    expect(await b.take()).toEqual([]);
  });

  it('tells about a request only its player and the DMs', async () => {
    const { host, dm, alice, bob, systemId } = await live();
    const d = await listen(host, systemId, dm);
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);

    const { id } = await alice.request.create({ systemId, subject: 'A new spell', body: '<p>May I?</p>' });
    expect(await d.take()).toEqual([{ t: 'requests' }]);
    expect(await a.take()).toEqual([{ t: 'requests' }]);
    await dm.request.reply({ id, body: '<p>Yes.</p>' });
    await dm.request.resolve({ id });
    await dm.request.reopen({ id });
    await dm.request.remove({ id });
    expect(await a.take()).toEqual(Array(4).fill({ t: 'requests' }));
    expect(await d.take()).toEqual(Array(4).fill({ t: 'requests' }));
    // A request the DM opens for Bob reaches Bob and not Alice.
    await dm.request.create({ systemId, subject: 'For Bob', body: '<p>Hello</p>', playerId: bob.userId() });
    expect(await a.take()).toEqual([]);
    expect(await b.take()).toEqual([{ t: 'requests' }]);
  });

  it('tells everyone of the System about its settings, the order of the story only who sees the beat, and a progression entry who sees the character', async () => {
    const { host, dm, alice, bob, systemId } = await live();
    const { systemId: other } = await dm.system.create({ name: 'Another System' });
    const elsewhere = await listen(host, other, dm);
    const d = await listen(host, systemId, dm);
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);

    await dm.system.setCardFields({ systemId, fields: ['race'] });
    expect(await a.take()).toEqual([{ t: 'system' }]);
    expect(await d.take()).toEqual([{ t: 'system' }]);
    await dm.system.createCampaign({ systemId, name: 'Campaign A' });
    expect(await b.take()).toEqual([{ t: 'system' }, { t: 'system' }]);
    await a.take();
    await d.take();

    const { id: first } = await dm.entity.create({ systemId, typeKey: 'storybeat', name: 'First beat' });
    const { id: second } = await dm.entity.create({ systemId, typeKey: 'storybeat', name: 'Second beat' });
    await d.take();
    await dm.story.move({ id: second, afterId: null });
    const moved = await d.take();
    expect(moved.length).toBeGreaterThan(0);
    for (const n of moved) expect([about(first, 'storybeat'), about(second, 'storybeat')]).toContainEqual(n);
    expect(await a.take()).toEqual([]);

    // A class taken writes an entry of the Progression History; its note is told to the owner and the DM.
    const { id: heroId } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Alice hero' });
    const { id: classId } = await dm.entity.create({ systemId, typeKey: 'rule', name: 'Fighter' });
    await dm.entity.setModules({ id: classId, modules: [CLASS_MODULE] });
    await alice.entity.setField({ id: heroId, fieldId: 'classes', value: [{ classId, subclass: null, level: 1 }] });
    const entry = (await alice.progression.list({ id: heroId })).entries[0];
    await a.take();
    await d.take();
    expect(entry).toBeDefined();
    await alice.progression.setNote({ id: entry!.id, note: 'After the siege' });
    expect(await a.take()).toEqual([about(heroId, 'character')]);
    expect(await d.take()).toEqual([about(heroId, 'character')]);
    // Bob hears of the class, which is open to everyone, and of nothing on Alice's sheet.
    expect(await b.take()).toEqual([about(classId, 'rule'), about(classId, 'rule')]);
    // Nothing of this System reaches a connection of another one.
    expect(await elsewhere.take()).toEqual([]);
  });
});

describe('a session that ends', () => {
  it("closes a removed player's connection, and those of a logout and of a password set by the DM", async () => {
    const { host, db, dm, alice, bob, systemId } = await live(['alice', 'bob', 'carol']);
    const carol = client(db);
    await carol.auth.login({ username: 'carol', password: 'carol-password' });
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);
    const c = await listen(host, systemId, carol);
    const d = await listen(host, systemId, dm);

    await dm.system.removeMember({ systemId, userId: alice.userId() });
    expect(await a.closed).toBe(4401);
    await dm.system.resetPassword({ systemId, userId: bob.userId(), newPassword: 'a-new-password' });
    expect(await b.closed).toBe(4401);
    const carolHeaders = headersOf(host, carol);
    await carol.auth.logout();
    expect(await c.closed).toBe(4401);
    // The ended sessions are not let in again; the DM stays connected.
    expect(await statusOf(dial(host, systemId, headersOf(host, alice)))).toBe(404);
    expect(await statusOf(dial(host, systemId, carolHeaders))).toBe(401);
    expect(d.socket.readyState).toBe(WebSocket.OPEN);
    expect((await d.take()).every((n) => n.t === 'system')).toBe(true);
  });
});

describe('what a notice holds', () => {
  it('never a name or a value: only what to ask for again', async () => {
    const { host, dm, alice, bob, systemId } = await live();
    const d = await listen(host, systemId, dm);
    const a = await listen(host, systemId, alice);
    const b = await listen(host, systemId, bob);
    const SECRET = 'XSECRETX';

    const { id } = await dm.entity.create({ systemId, typeKey: 'note', name: `${SECRET} name` });
    await dm.entity.setField({ id, fieldId: 'summary', value: `${SECRET} summary` });
    await dm.entity.setVisibility({ id, audience: ALL });
    await dm.entity.rename({ id, name: `${SECRET} renamed` });
    const { id: heroId } = await alice.entity.create({ systemId, typeKey: 'character', name: `${SECRET} hero` });
    await alice.entity.createOneOff({ characterId: heroId, name: `${SECRET} item` });
    await alice.request.create({ systemId, subject: `${SECRET} subject`, body: `<p>${SECRET} body</p>` });
    await dm.system.rename({ systemId, name: `${SECRET} system` });
    await dm.entity.delete({ id });
    for (const l of [d, a, b]) await l.take();

    const ids = new Set((await dm.entity.list({ systemId })).map((e) => e.id).concat(id));
    const types = new Set((await dm.entity.types({ systemId })).map((t) => t.key));
    expect(d.raw.length).toBeGreaterThan(5);
    expect(b.raw.length).toBeGreaterThan(0);
    for (const message of [...d.raw, ...a.raw, ...b.raw]) {
      expect(message).not.toContain(SECRET);
      for (const n of JSON.parse(message) as Record<string, unknown>[]) {
        expect(['entity', 'list', 'requests', 'system']).toContain(n.t);
        expect(Object.keys(n).filter((k) => !['t', 'id', 'type'].includes(k))).toEqual([]);
        if (n.id !== undefined) expect(ids.has(n.id as string)).toBe(true);
        if (n.type !== undefined) expect(types.has(n.type as string)).toBe(true);
      }
    }
  });
});

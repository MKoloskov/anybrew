import cookie from '@fastify/cookie';
import { eq, sql } from 'drizzle-orm';
import Fastify from 'fastify';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { registerArchiveRoutes } from '../src/archive';
import { entities, files, members as membersTable, systems, users } from '../src/db/schema';
import { registerFileRoutes } from '../src/files';
import { client, code, world, type Client } from './helpers';

// Import of a System that keeps its ids, "restore" (task F17): from one server to another that does not hold it.

// Inside the repository's ignored data folder, not the system temp folder (CLAUDE.md Rule 5).
const tmpRoot = path.resolve(import.meta.dirname, '../data/test-tmp');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'restore-'));
  dirs.push(dir);
  return dir;
};

/** One server: a world with the real file and archive routes and its own uploads folder. */
async function server(playerNames: string[]) {
  const w = await world(playerNames);
  const uploads = tempDir();
  const app = Fastify();
  await app.register(cookie);
  registerFileRoutes(app, w.db, 'sid', uploads);
  registerArchiveRoutes(app, w.db, 'sid', uploads);
  const exportZip = async (c: Client, systemId = w.systemId) =>
    (await app.inject({ method: 'GET', url: `/api/export/${systemId}`, cookies: { sid: c.token() } })).rawPayload;
  const importZip = (c: Client, payload: Buffer | Uint8Array, mode = 'restore') =>
    app.inject({ method: 'POST', url: `/api/import?mode=${mode}`, headers: { 'content-type': 'application/zip' }, cookies: { sid: c.token() }, payload: Buffer.from(payload) });
  const load = (c: Client, fileId: string) => app.inject({ method: 'GET', url: `/api/file/${fileId}`, cookies: { sid: c.token() } });
  const count = (table: typeof systems | typeof entities | typeof files | typeof users) =>
    w.db.select({ n: sql<number>`count(*)` }).from(table).get()!.n;
  const counts = () => ({ systems: count(systems), entities: count(entities), files: count(files), users: count(users), onDisk: fs.readdirSync(uploads).length });
  return { ...w, app, uploads, exportZip, importZip, load, counts };
}

/**
 * The old server: a System with a second DM (carol), two players, a campaign with a party, a character
 * of Alice's with two pictures that Bob may see, an item linked to it, a note, and a request with an answer.
 */
async function oldServer() {
  const s = await server(['alice', 'bob']);
  const { dm, systemId, db, app } = s;
  const alice = s.players.alice!;
  const bob = s.players.bob!;
  const { token } = await dm.system.createInvite({ systemId, role: 'dm' });
  const carol = client(db);
  await carol.auth.acceptInvite({ token, username: 'carol', displayName: 'Carol', password: 'carol-password' });

  const { id: campaignId } = await dm.system.createCampaign({ systemId, name: 'Campaign A' });
  await dm.system.updateCampaign({ systemId, campaignId, memberIds: [alice.userId(), bob.userId()] });
  const { id: partyId } = await dm.system.createParty({ systemId, campaignId, name: 'Party A' });
  await dm.system.updateParty({ systemId, partyId, memberIds: [alice.userId()] });

  const { id: characterId } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Thorin' });
  await dm.entity.setCampaigns({ id: characterId, campaignIds: [campaignId] });
  await dm.entity.setVisibility({ id: characterId, audience: { all: false, players: [bob.userId()], parties: [partyId] } });
  const upload = async (body: string) =>
    (
      await app.inject({
        method: 'POST',
        url: `/api/upload?entityId=${characterId}&fieldId=gallery`,
        headers: { 'content-type': 'image/png' },
        cookies: { sid: alice.token() },
        payload: Buffer.from(body),
      })
    ).json().id as string;
  const main = await upload('picture-main');
  const second = await upload('picture-second');

  const { id: itemId } = await dm.entity.create({ systemId, typeKey: 'item', name: 'Longsword' });
  await dm.entity.link({ fromId: characterId, kind: 'owns', toId: itemId });
  const { id: noteId } = await dm.entity.create({ systemId, typeKey: 'note', name: 'Secret plan' });

  const { id: requestId } = await alice.request.create({ systemId, subject: 'A new spell', body: '<p>May I?</p>' });
  await carol.request.reply({ id: requestId, body: '<p>Yes.</p>' });

  return { ...s, alice, bob, carol, campaignId, partyId, characterId, itemId, noteId, requestId, main, second };
}

type Export = Awaited<ReturnType<Client['system']['export']>>;
/** The export with the ids of people swapped, to compare the same System on two servers. */
const withPeople = (data: Export, swap: [string, string][]) => {
  let text = JSON.stringify(data);
  for (const [from, to] of swap) text = text.split(JSON.stringify(from)).join(JSON.stringify(to));
  return JSON.parse(text) as Export;
};
const byId = <T extends { userId: string }>(rows: T[]) => [...rows].sort((a, b) => a.userId.localeCompare(b.userId));

describe('restore on another server', () => {
  it('brings the System back with every id, its pictures and its people', async () => {
    const old = await oldServer();
    // The new server has its own DM account with the same login name, and Alice has made an account there too.
    const fresh = await server(['alice']);
    const zip = await old.exportZip(old.dm);
    const before = await old.dm.system.export({ systemId: old.systemId });

    const res = await fresh.importZip(fresh.dm, zip);
    expect(res.statusCode).toBe(200);
    expect(res.json().systemId).toBe(old.systemId);

    // The same objects under the same ids: the same export, apart from the two people who have other accounts here.
    const after = await fresh.dm.system.export({ systemId: old.systemId });
    const expected = withPeople(before, [
      [old.dm.userId(), fresh.dm.userId()],
      [old.alice.userId(), fresh.players.alice!.userId()],
    ]);
    for (const part of ['entities', 'links', 'translations', 'files', 'requests', 'changes', 'schemaVersion'] as const)
      expect(after[part], part).toEqual(expected[part]);
    // The members of a group are a set: their order is not kept.
    const groups = <T extends { memberIds: string[] }>(rows: T[]) => rows.map((g) => ({ ...g, memberIds: [...g.memberIds].sort() }));
    expect(groups(after.campaigns)).toEqual(groups(expected.campaigns));
    expect(groups(after.parties)).toEqual(groups(expected.parties));
    expect(byId(after.members)).toEqual(byId(expected.members));
    // The name is taken on this server; the card fields were never chosen, which is stored as an empty choice.
    expect(after.system).toEqual({ ...expected.system, name: 'Test System (restored)', settings: { cardFields: [] } });
    expect(after.entities.map((e) => e.id).sort()).toEqual([old.characterId, old.itemId, old.noteId].sort());

    // Pictures load under their old ids with the same bytes.
    const loaded = await fresh.load(fresh.dm, old.second);
    expect(loaded.statusCode).toBe(200);
    expect(loaded.body).toBe('picture-second');
    expect(fs.readdirSync(fresh.uploads).sort()).toEqual([`${old.main}.png`, `${old.second}.png`].sort());

    // Alice's account on this server is taken as Alice: she owns her character and reads her request.
    const alice = fresh.players.alice!;
    expect((await alice.entity.get({ id: old.characterId })).name).toBe('Thorin');
    expect((await alice.request.get({ id: old.requestId })).messages).toHaveLength(2);
    expect(await code(alice.entity.get({ id: old.noteId }))).toBe('NOT_FOUND');
  });

  it('makes a missing account again under its old id, without a password, and the DM sets one', async () => {
    const old = await oldServer();
    const fresh = await server(['alice']);
    await fresh.importZip(fresh.dm, await old.exportZip(old.dm));

    const made = fresh.db.select().from(users).where(eq(users.id, old.bob.userId())).get()!;
    expect(made.username).toBe('bob');
    expect(made.passwordHash).toBe('');
    // Nobody can log in to it: not with the old password, not with an empty one.
    const bob = client(fresh.db);
    expect(await code(bob.auth.login({ username: 'bob', password: 'bob-password' }))).toBe('UNAUTHORIZED');
    expect(await code(bob.auth.login({ username: 'bob', password: '' }))).toBe('UNAUTHORIZED');

    // The DM is told, and only the DM.
    const flagged = async (c: Client) =>
      (await c.system.get({ systemId: old.systemId })).members.filter((m) => m.needsPassword).map((m) => m.displayName).sort();
    expect(await flagged(fresh.dm)).toEqual(['Carol', 'bob']);
    expect(await flagged(fresh.players.alice!)).toEqual([]);

    await fresh.dm.system.resetPassword({ systemId: old.systemId, userId: old.bob.userId(), newPassword: 'new-bob-password' });
    await bob.auth.login({ username: 'bob', password: 'new-bob-password' });
    // Bob is in the campaign and was let in on Thorin: he receives the character as before.
    expect((await bob.entity.get({ id: old.characterId })).name).toBe('Thorin');
    expect(await code(bob.request.get({ id: old.requestId }))).toBe('NOT_FOUND');

    // A DM whose account was made again gets a password the same way, once.
    await fresh.dm.system.resetPassword({ systemId: old.systemId, userId: old.carol.userId(), newPassword: 'new-carol-password' });
    expect(await flagged(fresh.dm)).toEqual([]);
    expect(await code(fresh.dm.system.resetPassword({ systemId: old.systemId, userId: old.carol.userId(), newPassword: 'another-password' }))).toBe('FORBIDDEN');
  });

  it('restores a JSON export too, without pictures', async () => {
    const old = await oldServer();
    const fresh = await server([]);
    const data = JSON.parse(JSON.stringify(await old.dm.system.export({ systemId: old.systemId })));
    const { systemId } = await fresh.dm.system.import({ data, mode: 'restore' });
    expect(systemId).toBe(old.systemId);
    expect((await fresh.dm.entity.get({ id: old.characterId })).name).toBe('Thorin');
    expect(fresh.counts().files).toBe(0);
  });

  it('leaves a picture file that is already there, and refuses when it is another picture', async () => {
    const old = await oldServer();
    const zip = await old.exportZip(old.dm);

    const copied = await server([]);
    fs.writeFileSync(path.join(copied.uploads, `${old.main}.png`), 'picture-main');
    expect((await copied.importZip(copied.dm, zip)).statusCode).toBe(200);
    expect((await copied.load(copied.dm, old.main)).body).toBe('picture-main');

    const other = await server([]);
    fs.writeFileSync(path.join(other.uploads, `${old.second}.png`), 'something else');
    const before = other.counts();
    const res = await other.importZip(other.dm, zip);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('another picture');
    expect(other.counts()).toEqual(before);
    expect(fs.readFileSync(path.join(other.uploads, `${old.second}.png`), 'utf8')).toBe('something else');
  });
});

describe('restore is refused', () => {
  it('on the server that holds the System, with nothing changed', async () => {
    const old = await oldServer();
    const zip = await old.exportZip(old.dm);
    const before = old.counts();
    const res = await old.importZip(old.dm, zip);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('already on this server, as "Test System"');
    expect(old.counts()).toEqual(before);

    const data = JSON.parse(JSON.stringify(await old.dm.system.export({ systemId: old.systemId })));
    expect(await code(old.dm.system.import({ data, mode: 'restore' }))).toBe('CONFLICT');
    expect(old.counts()).toEqual(before);
  });

  it('a second time on the new server', async () => {
    const old = await oldServer();
    const fresh = await server([]);
    const zip = await old.exportZip(old.dm);
    expect((await fresh.importZip(fresh.dm, zip)).statusCode).toBe(200);
    const before = fresh.counts();
    expect((await fresh.importZip(fresh.dm, zip)).statusCode).toBe(409);
    expect(fresh.counts()).toEqual(before);
  });

  it('when any single object of the file is already here, whatever the System id says', async () => {
    const old = await oldServer();
    const entries = unzipSync(new Uint8Array(await old.exportZip(old.dm)));
    const data = JSON.parse(strFromU8(entries['export.json']!));
    const before = old.counts();
    const attempt = async (change: (d: typeof data) => void) => {
      const edited = JSON.parse(JSON.stringify(data));
      edited.system.id = 'another-system-id';
      change(edited);
      const res = await old.importZip(old.dm, zipSync({ ...entries, 'export.json': strToU8(JSON.stringify(edited)) }));
      expect(old.counts()).toEqual(before);
      return res;
    };
    const fresh = (rows: { id: string }[]) => rows.forEach((r, i) => (r.id = `fresh-${i}-${r.id}`));
    // Everything is here already.
    const all = await attempt(() => {});
    expect(all.statusCode).toBe(409);
    expect(all.json().error).toContain('in "Test System"');
    // Only one message of a request is here; every other id is new.
    const one = await attempt((d) => {
      for (const part of ['campaigns', 'parties', 'entities', 'links', 'requests', 'files']) fresh(d[part]);
    });
    expect(one.statusCode).toBe(409);
    // Only one picture is here.
    const picture = await attempt((d) => {
      for (const part of ['campaigns', 'parties', 'entities', 'links', 'requests']) fresh(d[part]);
      for (const r of d.requests) fresh(r.messages);
      fresh(d.files.slice(1));
    });
    expect(picture.statusCode).toBe(409);
  });

  it('for a player: only someone who runs a System may restore', async () => {
    const old = await oldServer();
    const fresh = await server(['alice']);
    const zip = await old.exportZip(old.dm);
    const before = fresh.counts();
    const res = await fresh.importZip(fresh.players.alice!, zip);
    expect(res.statusCode).toBe(403);
    const data = JSON.parse(JSON.stringify(await old.dm.system.export({ systemId: old.systemId })));
    expect(await code(fresh.players.alice!.system.import({ data, mode: 'restore' }))).toBe('FORBIDDEN');
    expect(fresh.counts()).toEqual(before);
  });

  it('for a player: a copy import is refused too, through both doors, and nothing is written', async () => {
    const old = await oldServer();
    const fresh = await server(['alice']);
    const zip = await old.exportZip(old.dm);
    const before = fresh.counts();
    const members0 = fresh.db.select().from(membersTable).all().length;
    const res = await fresh.importZip(fresh.players.alice!, zip, 'copy');
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('Only a DM can import a System');
    const data = JSON.parse(JSON.stringify(await old.dm.system.export({ systemId: old.systemId })));
    expect(await code(fresh.players.alice!.system.import({ data }))).toBe('FORBIDDEN');
    expect(await code(fresh.players.alice!.system.import({ data, mode: 'copy' }))).toBe('FORBIDDEN');
    expect(fresh.counts()).toEqual(before);
    expect(fresh.db.select().from(membersTable).all()).toHaveLength(members0);
    // A DM still imports a copy.
    const ok = await fresh.importZip(fresh.dm, zip, 'copy');
    expect(ok.statusCode).toBe(200);
    expect(fresh.counts().systems).toBe(before.systems + 1);
  });

  it('for a file with damaged ids, and for an unknown kind of import', async () => {
    const old = await oldServer();
    const fresh = await server([]);
    const data = JSON.parse(JSON.stringify(await old.dm.system.export({ systemId: old.systemId })));
    const bad = JSON.parse(JSON.stringify(data));
    bad.entities[0].id = '../../outside';
    expect(await code(fresh.dm.system.import({ data: bad, mode: 'restore' }))).toBe('BAD_REQUEST');
    const twice = JSON.parse(JSON.stringify(data));
    twice.entities[1].id = twice.entities[0].id;
    expect(await code(fresh.dm.system.import({ data: twice, mode: 'restore' }))).toBe('BAD_REQUEST');
    expect((await fresh.importZip(fresh.dm, await old.exportZip(old.dm), 'merge')).statusCode).toBe(400);
    expect(fresh.counts().systems).toBe(1);
  });
});

describe('import as a copy', () => {
  it('still gives new ids and makes no accounts', async () => {
    const old = await oldServer();
    const fresh = await server([]);
    const res = await fresh.importZip(fresh.dm, await old.exportZip(old.dm), 'copy');
    expect(res.statusCode).toBe(200);
    expect(res.json().systemId).not.toBe(old.systemId);
    expect(fresh.counts().users).toBe(1);
    expect(fresh.db.select().from(entities).where(eq(entities.id, old.characterId)).get()).toBeUndefined();
  });
});

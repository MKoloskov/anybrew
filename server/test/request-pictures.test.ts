import cookie from '@fastify/cookie';
import { eq, isNull } from 'drizzle-orm';
import Fastify from 'fastify';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { registerArchiveRoutes } from '../src/archive';
import { requestFiles, requests } from '../src/db/schema';
import { registerFileRoutes } from '../src/files';
import { MAX_IMAGE_BYTES, MAX_WAITING_PICTURES, WAITING_PICTURE_MS } from '../src/images';
import { client, code, world, type Client } from './helpers';

// Pictures in the messages of Player Requests (task U4b, PLAN.md 10.4): who receives a picture,
// what may be attached to a message, and the export and both kinds of import.

// Inside the repository's ignored data folder, not the system temp folder (CLAUDE.md Rule 5).
const tmpRoot = path.resolve(import.meta.dirname, '../data/test-tmp');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'request-pictures-'));
  dirs.push(dir);
  return dir;
};

/** One server: a world with the real picture and archive routes and its own uploads folder. */
async function server(playerNames = ['alice', 'bob']) {
  const w = await world(playerNames);
  const uploads = tempDir();
  const app = Fastify();
  await app.register(cookie);
  registerFileRoutes(app, w.db, 'sid', uploads);
  registerArchiveRoutes(app, w.db, 'sid', uploads);
  const cookies = (c: Client | null): Record<string, string> => (c ? { sid: c.token() } : {});

  const upload = (c: Client | null, body: string | Buffer, systemId = w.systemId, mime = 'image/png') =>
    app.inject({ method: 'POST', url: `/api/request-upload?systemId=${systemId}`, headers: { 'content-type': mime }, cookies: cookies(c), payload: Buffer.from(body) });
  /** Uploads a picture and gives its id. */
  const picture = async (c: Client, body: string, systemId = w.systemId) => {
    const res = await upload(c, body, systemId);
    expect(res.statusCode).toBe(200);
    return res.json().id as string;
  };
  const load = (c: Client | null, id: string) => app.inject({ method: 'GET', url: `/api/request-file/${id}`, cookies: cookies(c) });
  const loadAsEntityPicture = (c: Client, id: string) => app.inject({ method: 'GET', url: `/api/file/${id}`, cookies: cookies(c) });
  const exportZip = async (c: Client, systemId = w.systemId) =>
    (await app.inject({ method: 'GET', url: `/api/export/${systemId}`, cookies: cookies(c) })).rawPayload;
  const importZip = (c: Client, payload: Buffer | Uint8Array, mode = 'copy') =>
    app.inject({ method: 'POST', url: `/api/import?mode=${mode}`, headers: { 'content-type': 'application/zip' }, cookies: cookies(c), payload: Buffer.from(payload) });
  const rows = () => w.db.select().from(requestFiles).all();
  const onDisk = () => fs.readdirSync(uploads).sort();
  return { ...w, alice: w.players.alice!, bob: w.players.bob, app, uploads, upload, picture, load, loadAsEntityPicture, exportZip, importZip, rows, onDisk };
}

/** Alice's request with two pictures on its first message, and the DM's answer with one. */
async function pictured() {
  const s = await server();
  const first = await s.picture(s.alice, 'picture-first');
  const second = await s.picture(s.alice, 'picture-second');
  const { id } = await s.alice.request.create({ systemId: s.systemId, subject: 'My map', body: '<p>Look at this</p>', fileIds: [first, second] });
  const answer = await s.picture(s.dm, 'picture-answer');
  await s.dm.request.reply({ id, body: '<p>And this</p>', fileIds: [answer] });
  return { ...s, bob: s.bob!, id, first, second, answer };
}

describe('a picture of a message', () => {
  it('goes to the request\'s player and the DMs, in the order it was sent', async () => {
    const { db, dm, alice, systemId, id, first, second, answer, load } = await pictured();
    for (const c of [alice, dm]) {
      expect((await c.request.get({ id })).messages.map((m) => m.pictures)).toEqual([[first, second], [answer]]);
      for (const [fileId, body] of [[first, 'picture-first'], [second, 'picture-second'], [answer, 'picture-answer']] as const) {
        const res = await load(c, fileId);
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toBe('image/png');
        expect(res.body).toBe(body);
      }
    }
    // A second DM sees it too.
    const { token } = await dm.system.createInvite({ systemId, role: 'dm' });
    const carol = client(db);
    await carol.auth.acceptInvite({ token, username: 'carol', displayName: 'Carol', password: 'carol-password' });
    expect((await load(carol, first)).statusCode).toBe(200);
  });

  it('answers everyone else exactly like a picture that does not exist', async () => {
    const { db, dm, alice, bob, first, answer, load, loadAsEntityPicture } = await pictured();
    const missing = await load(alice, 'no-such-picture');
    expect(missing.statusCode).toBe(404);
    // Another player of the System, and nobody logged in.
    for (const res of [await load(bob, first), await load(bob, answer), await load(null, first)]) {
      expect(res.statusCode).toBe(404);
      expect(res.body).toBe(missing.body);
    }
    // The DM of another System.
    const { systemId: other } = await dm.system.create({ name: 'Second' });
    const { token } = await dm.system.createInvite({ systemId: other, role: 'dm' });
    const carol = client(db);
    await carol.auth.acceptInvite({ token, username: 'carol', displayName: 'Carol', password: 'carol-password' });
    expect((await load(carol, first)).statusCode).toBe(404);
    // The address of entity pictures never serves it, also not to those who may see it.
    expect((await loadAsEntityPicture(alice, first)).statusCode).toBe(404);
    expect((await loadAsEntityPicture(dm, first)).statusCode).toBe(404);
  });

  it('is served to nobody before its message is sent', async () => {
    const { dm, alice, picture, load } = await server();
    const waiting = await picture(alice, 'not-sent-yet');
    expect((await load(alice, waiting)).statusCode).toBe(404);
    expect((await load(dm, waiting)).statusCode).toBe(404);
  });

  it('is lost to a player removed from the System, and seen again when added back', async () => {
    const { dm, alice, systemId, first, load } = await pictured();
    await dm.system.removeMember({ systemId, userId: alice.userId() });
    expect((await load(alice, first)).statusCode).toBe(404);
    expect((await load(dm, first)).statusCode).toBe(200);
    const { token } = await dm.system.createInvite({ systemId, role: 'player' });
    await alice.auth.joinWithInvite({ token });
    expect((await load(alice, first)).statusCode).toBe(200);
  });

  it('is no longer served when the DM deletes the request; the file stays for the clean-up', async () => {
    const { dm, alice, id, first, load, rows, onDisk } = await pictured();
    const files = onDisk();
    await dm.request.remove({ id });
    expect((await load(alice, first)).statusCode).toBe(404);
    expect((await load(dm, first)).statusCode).toBe(404);
    expect(rows()).toEqual([]);
    expect(onDisk()).toEqual(files);
  });
});

describe('uploading', () => {
  it('is for members of the System only', async () => {
    const { db, dm, upload, rows, onDisk } = await server();
    expect((await upload(null, 'x')).statusCode).toBe(401);
    const { systemId: other } = await dm.system.create({ name: 'Second' });
    const { token } = await dm.system.createInvite({ systemId: other, role: 'player' });
    const carol = client(db);
    await carol.auth.acceptInvite({ token, username: 'carol', displayName: 'Carol', password: 'carol-password' });
    expect((await upload(carol, 'x')).statusCode).toBe(404);
    expect((await upload(carol, 'x', 'no-such-system')).statusCode).toBe(404);
    expect(rows()).toEqual([]);
    expect(onDisk()).toEqual([]);
  });

  it('takes PNG, JPEG, WebP and GIF up to 8 MB, and nothing else', async () => {
    const { alice, upload, rows, onDisk } = await server();
    expect((await upload(alice, '<svg/>', undefined, 'image/svg+xml')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await upload(alice, 'text', undefined, 'text/plain')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await upload(alice, Buffer.alloc(MAX_IMAGE_BYTES + 1))).statusCode).toBe(413);
    expect(rows()).toEqual([]);
    expect(onDisk()).toEqual([]);
    for (const mime of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) expect((await upload(alice, 'x', undefined, mime)).statusCode).toBe(200);
    expect(onDisk().map((n) => path.extname(n)).sort()).toEqual(['.gif', '.jpg', '.png', '.webp']);
  });

  it('lets only so many pictures wait, and clears the uploader\'s old ones', async () => {
    const { db, alice, bob, upload, picture, rows, onDisk } = await server();
    const mine: string[] = [];
    for (let i = 0; i < MAX_WAITING_PICTURES; i++) mine.push(await picture(alice, `waiting-${i}`));
    const refused = await upload(alice, 'one-too-many');
    expect(refused.statusCode).toBe(429);
    expect(rows()).toHaveLength(MAX_WAITING_PICTURES);
    // Someone else is not held up by it.
    const bobs = await picture(bob!, 'bobs');

    // A day later Alice's forgotten pictures go, rows and files, with her next upload. Bob's stay.
    db.update(requestFiles).set({ createdAt: Date.now() - WAITING_PICTURE_MS - 1000 }).where(isNull(requestFiles.messageId)).run();
    const next = await picture(alice, 'a-day-later');
    expect(rows().map((f) => f.id).sort()).toEqual([bobs, next].sort());
    expect(onDisk()).toEqual([`${bobs}.png`, `${next}.png`].sort());
    expect(mine).not.toContain(next);
  });

  it('never clears a picture that was sent', async () => {
    const { db, alice, first, second, picture, load, rows } = await pictured();
    db.update(requestFiles).set({ createdAt: Date.now() - WAITING_PICTURE_MS - 1000 }).run();
    await picture(alice, 'later');
    expect(rows()).toHaveLength(4);
    expect((await load(alice, first)).statusCode).toBe(200);
    expect((await load(alice, second)).statusCode).toBe(200);
  });
});

describe('sending a message with pictures', () => {
  it('takes a picture without text, and still refuses a message with neither', async () => {
    const { alice, dm, systemId, picture } = await server();
    const only = await picture(alice, 'only-a-picture');
    const { id } = await alice.request.create({ systemId, subject: 'Screenshot', body: '', fileIds: [only] });
    expect((await dm.request.get({ id })).messages.map((m) => [m.body, m.pictures])).toEqual([['', [only]]]);
    expect(await code(alice.request.reply({ id, body: '<p> </p>' }))).toBe('BAD_REQUEST');
    expect(await code(alice.request.create({ systemId, subject: 'Empty', body: '' }))).toBe('BAD_REQUEST');
  });

  it('attaches only the sender\'s own waiting pictures of this System, each once', async () => {
    const { db, dm, alice, bob, systemId, id, first, picture, rows } = await pictured();
    const before = rows();
    const messages = async () => (await dm.request.get({ id })).messages.length;
    const count = await messages();
    const waiting = await picture(alice, 'alices-waiting');

    // Someone else's upload: the DM cannot send Alice's waiting picture, and Bob cannot start a request with it.
    expect(await code(dm.request.reply({ id, body: '<p>x</p>', fileIds: [waiting] }))).toBe('BAD_REQUEST');
    expect(await code(bob.request.create({ systemId, subject: 'Mine now', body: '<p>x</p>', fileIds: [waiting] }))).toBe('BAD_REQUEST');
    // A picture that already belongs to a message, the same picture twice, one that does not exist.
    expect(await code(alice.request.reply({ id, body: '<p>x</p>', fileIds: [first] }))).toBe('BAD_REQUEST');
    expect(await code(alice.request.reply({ id, body: '<p>x</p>', fileIds: [waiting, waiting] }))).toBe('BAD_REQUEST');
    expect(await code(alice.request.reply({ id, body: '<p>x</p>', fileIds: [waiting, 'no-such-picture'] }))).toBe('BAD_REQUEST');
    // A picture uploaded in another System.
    const { systemId: other } = await dm.system.create({ name: 'Second' });
    const elsewhere = await picture(dm, 'from-the-other-system', other);
    expect(await code(dm.request.reply({ id, body: '<p>x</p>', fileIds: [elsewhere] }))).toBe('BAD_REQUEST');

    // Nothing was sent and nothing was attached: no message without its pictures.
    expect(await messages()).toBe(count);
    expect(await bob.request.list({ systemId })).toEqual([]);
    expect(db.select().from(requests).all()).toHaveLength(1);
    expect(rows().filter((f) => f.messageId)).toEqual(before);
    // The waiting picture is still Alice's to send.
    await alice.request.reply({ id, body: '<p>Now</p>', fileIds: [waiting] });
    expect((await dm.request.get({ id })).messages.at(-1)!.pictures).toEqual([waiting]);
  });

  it('carries 10 pictures at most', async () => {
    const { alice, id, picture } = await pictured();
    const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push(await picture(alice, `p-${i}`));
    expect(await code(alice.request.reply({ id, body: '<p>Many</p>', fileIds: ids }))).toBe('BAD_REQUEST');
    await alice.request.reply({ id, body: '<p>Many</p>', fileIds: ids.slice(0, 10) });
    expect((await alice.request.get({ id })).messages.at(-1)!.pictures).toEqual(ids.slice(0, 10));
  });

  it('attaches nothing to a resolved request', async () => {
    const { dm, alice, id, picture, rows } = await pictured();
    await dm.request.resolve({ id });
    const late = await picture(alice, 'too-late');
    expect(await code(alice.request.reply({ id, body: '<p>One more</p>', fileIds: [late] }))).toBe('CONFLICT');
    expect(rows().find((f) => f.id === late)!.messageId).toBeNull();
  });
});

describe('export and import', () => {
  const read = (zip: Uint8Array | Buffer) => {
    const entries = unzipSync(new Uint8Array(zip));
    return { entries, data: JSON.parse(strFromU8(entries['export.json']!)) };
  };
  const names = (entries: Record<string, Uint8Array>) => Object.keys(entries).filter((n) => !n.endsWith('/')).sort();

  it('the ZIP holds the pictures of messages, not the ones never sent or missing from disk', async () => {
    const { dm, alice, uploads, first, second, answer, picture, exportZip } = await pictured();
    await picture(alice, 'never-sent');
    fs.rmSync(path.join(uploads, `${second}.png`));
    const { entries, data } = read(await exportZip(dm));
    expect(names(entries)).toEqual(['export.json', `pictures/${first}.png`, `pictures/${answer}.png`].sort());
    expect(strFromU8(entries[`pictures/${answer}.png`]!)).toBe('picture-answer');
    expect(data.requests[0].messages.map((m: { files: { id: string }[] }) => m.files.map((f) => f.id))).toEqual([[first], [answer]]);
    expect(data.requests[0].messages[0].files[0]).toMatchObject({ mime: 'image/png', size: 'picture-first'.length, createdBy: alice.userId() });
  });

  it('a copy brings them in under new ids, for the same people only', async () => {
    const { dm, alice, bob, id, first, second, answer, exportZip, importZip, load, rows, onDisk } = await pictured();
    const res = await importZip(dm, await exportZip(dm));
    expect(res.statusCode).toBe(200);
    const copy = res.json().systemId as string;

    const [request] = await alice.request.list({ systemId: copy });
    expect(request!.id).not.toBe(id);
    const messages = (await alice.request.get({ id: request!.id })).messages;
    const copied = messages.flatMap((m) => m.pictures);
    expect(messages.map((m) => m.pictures.length)).toEqual([2, 1]);
    expect(copied.some((p) => [first, second, answer].includes(p))).toBe(false);
    expect(await Promise.all(copied.map(async (p) => (await load(alice, p)).body))).toEqual(['picture-first', 'picture-second', 'picture-answer']);
    expect((await load(dm, copied[0]!)).statusCode).toBe(200);
    expect((await load(bob, copied[0]!)).statusCode).toBe(404);
    // The uploader is kept, and the original is untouched.
    expect(rows().filter((f) => f.systemId === copy).map((f) => f.createdBy)).toEqual([alice.userId(), alice.userId(), dm.userId()]);
    expect((await load(alice, first)).body).toBe('picture-first');
    expect(rows()).toHaveLength(6);
    expect(onDisk()).toHaveLength(6);
  });

  it('a request that is left out brings no pictures: nothing of it is written', async () => {
    const { dm, exportZip, importZip, rows, onDisk } = await pictured();
    const { entries, data } = read(await exportZip(dm));
    data.requests[0].playerId = 'someone-unknown';
    const before = { rows: rows().length, files: onDisk() };
    const res = await importZip(dm, zipSync({ ...entries, 'export.json': strToU8(JSON.stringify(data)) }));
    expect(res.statusCode).toBe(200);
    expect(await dm.request.list({ systemId: res.json().systemId })).toEqual([]);
    expect(rows()).toHaveLength(before.rows);
    expect(onDisk()).toEqual(before.files);
  });

  it('a JSON file brings the messages without pictures, and a file from before pictures still imports', async () => {
    const { dm, systemId, rows } = await pictured();
    const data = await dm.system.export({ systemId });
    expect(data.requests[0]!.messages.map((m) => m.files.length)).toEqual([2, 1]);
    const { systemId: copy } = await dm.system.import({ data });
    const [request] = await dm.request.list({ systemId: copy });
    expect((await dm.request.get({ id: request!.id })).messages.map((m) => [m.body, m.pictures])).toEqual([
      ['<p>Look at this</p>', []],
      ['<p>And this</p>', []],
    ]);

    const old = { ...data, requests: data.requests.map((r) => ({ ...r, messages: r.messages.map(({ files: _gone, ...m }) => m) })) };
    const { systemId: older } = await dm.system.import({ data: old });
    expect(await dm.request.list({ systemId: older })).toHaveLength(1);
    expect(rows()).toHaveLength(3);
  });

  it('a picture of a type we do not accept, or beyond 10 on one message, is left out', async () => {
    const { dm, exportZip, importZip, load } = await pictured();
    const { entries, data } = read(await exportZip(dm));
    const [sample] = data.requests[0].messages[0].files;
    const extra: Record<string, Uint8Array> = {};
    const added = Array.from({ length: 12 }, (_, i) => {
      extra[`pictures/extra-picture-${i}.png`] = strToU8(`extra-${i}`);
      return { ...sample, id: `extra-picture-${i}` };
    });
    extra['pictures/drawing-picture.svg'] = strToU8('<svg/>');
    data.requests[0].messages[1].files = [{ ...sample, id: 'drawing-picture', mime: 'image/svg+xml' }, ...added];
    const res = await importZip(dm, zipSync({ ...entries, ...extra, 'export.json': strToU8(JSON.stringify(data)) }));
    expect(res.statusCode).toBe(200);
    const [request] = await dm.request.list({ systemId: res.json().systemId });
    const pictures = (await dm.request.get({ id: request!.id })).messages[1]!.pictures;
    expect(pictures).toHaveLength(10);
    expect(await Promise.all(pictures.map(async (p) => (await load(dm, p)).body))).toEqual(Array.from({ length: 10 }, (_, i) => `extra-${i}`));
  });

  it('a restore keeps their ids, and is refused when one of them is already on the server', async () => {
    const old = await pictured();
    const fresh = await server(['alice']);
    const zip = await old.exportZip(old.dm);
    const res = await fresh.importZip(fresh.dm, zip, 'restore');
    expect(res.statusCode).toBe(200);
    expect(res.json().systemId).toBe(old.systemId);

    // The same pictures under the same ids, for Alice's account on this server and its DM.
    const alice = fresh.alice;
    expect((await alice.request.get({ id: old.id })).messages.map((m) => m.pictures)).toEqual([[old.first, old.second], [old.answer]]);
    expect((await fresh.load(alice, old.second)).body).toBe('picture-second');
    expect((await fresh.load(fresh.dm, old.answer)).body).toBe('picture-answer');
    expect(fresh.onDisk()).toEqual([old.first, old.second, old.answer].map((p) => `${p}.png`).sort());
    // The uploaders are the accounts of this server.
    const by = new Map(fresh.rows().map((f) => [f.id, f.createdBy]));
    expect([by.get(old.first), by.get(old.answer)]).toEqual([alice.userId(), fresh.dm.userId()]);

    // A file where only one request picture is already here; every other id is new.
    const { entries, data } = read(zip);
    data.system.id = 'another-system-id';
    for (const r of data.requests) {
      r.id = `fresh-${r.id}`;
      for (const m of r.messages) {
        m.id = `fresh-${m.id}`;
        m.files = m.files.filter((f: { id: string }) => f.id === old.answer);
      }
    }
    const before = { rows: fresh.rows(), files: fresh.onDisk(), requests: fresh.db.select().from(requests).all().length };
    const again = await fresh.importZip(fresh.dm, zipSync({ ...entries, 'export.json': strToU8(JSON.stringify(data)) }), 'restore');
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toContain('already on this server');
    expect({ rows: fresh.rows(), files: fresh.onDisk(), requests: fresh.db.select().from(requests).all().length }).toEqual(before);

    // The same file where the id is free but another picture lies under it on disk.
    fresh.db.delete(requestFiles).where(eq(requestFiles.id, old.answer)).run();
    fs.writeFileSync(path.join(fresh.uploads, `${old.answer}.png`), 'another-picture');
    const blocked = await fresh.importZip(fresh.dm, zipSync({ ...entries, 'export.json': strToU8(JSON.stringify(data)) }), 'restore');
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toContain('another picture with the same id');
    expect(fresh.db.select().from(requests).all()).toHaveLength(before.requests);
  });
});

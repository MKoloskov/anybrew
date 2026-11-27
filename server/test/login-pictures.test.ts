import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { writeBackup } from '../src/backup';
import { files, loginPictures, requestFiles } from '../src/db/schema';
import { registerFileRoutes } from '../src/files';
import { MAX_IMAGE_BYTES } from '../src/images';
import { MAX_LOGIN_PICTURES, MAX_LOGIN_TITLE, registerLoginPictureRoutes } from '../src/login-pictures';
import { client, world, type Client } from './helpers';
import { testDir } from './tmp';

// The pictures of the login page (task V7, PLAN.md 11.5): the only pictures served without a login.
// A DM manages them; everything else that was ever uploaded stays behind the login.

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  const dir = testDir('login-pictures-');
  dirs.push(dir);
  return dir;
};

/** One server: a world with the real picture routes, the uploads folder and the login pictures folder. */
async function server() {
  const w = await world(['alice']);
  const root = tempDir();
  const uploads = path.join(root, 'uploads');
  const folder = path.join(root, 'login-pictures');
  const app = Fastify();
  await app.register(cookie);
  registerFileRoutes(app, w.db, 'sid', uploads);
  registerLoginPictureRoutes(app, w.db, 'sid', folder);
  const cookies = (c: Client | null): Record<string, string> => (c ? { sid: c.token() } : {});

  const upload = (c: Client | null, body: string | Buffer, title = '', systemId = w.systemId, mime = 'image/png') =>
    app.inject({
      method: 'POST',
      url: `/api/login-pictures/${systemId}?title=${encodeURIComponent(title)}`,
      headers: { 'content-type': mime },
      cookies: cookies(c),
      payload: Buffer.from(body),
    });
  /** Uploads a login picture as the DM and gives its id. */
  const picture = async (body: string, title = '', systemId = w.systemId) => {
    const res = await upload(w.dm, body, title, systemId);
    expect(res.statusCode, res.body).toBe(200);
    return res.json().id as string;
  };
  const mine = (c: Client | null, systemId = w.systemId) => app.inject({ method: 'GET', url: `/api/login-pictures/${systemId}`, cookies: cookies(c) });
  const retitle = (c: Client | null, id: string, title: unknown) =>
    app.inject({ method: 'PATCH', url: `/api/login-picture/${id}`, cookies: cookies(c), payload: { title } });
  const reorder = (c: Client | null, ids: unknown, systemId = w.systemId) =>
    app.inject({ method: 'PUT', url: `/api/login-pictures/${systemId}/order`, cookies: cookies(c), payload: { ids } });
  const remove = (c: Client | null, id: string) => app.inject({ method: 'DELETE', url: `/api/login-picture/${id}`, cookies: cookies(c) });
  // Without a login.
  const list = () => app.inject({ method: 'GET', url: '/api/login-pictures' });
  const load = (id: string, c: Client | null = null) => app.inject({ method: 'GET', url: `/api/login-picture/${id}`, cookies: cookies(c) });
  const rows = () => w.db.select().from(loginPictures).all();
  const onDisk = () => fs.readdirSync(folder).sort();
  return { ...w, alice: w.players.alice!, app, root, uploads, folder, cookies, upload, picture, mine, retitle, reorder, remove, list, load, rows, onDisk };
}

/** A second System with its own DM, who has nothing to do with the first one. */
async function otherSystem(s: Awaited<ReturnType<typeof server>>) {
  const { systemId } = await s.dm.system.create({ name: 'Second' });
  const { token } = await s.dm.system.createInvite({ systemId, role: 'dm' });
  const carol = client(s.db);
  await carol.auth.acceptInvite({ token, username: 'carol', displayName: 'Carol', password: 'carol-password' });
  await carol.system.removeMember({ systemId, userId: s.dm.userId() });
  return { systemId, carol };
}

describe('the DM of a System', () => {
  it('uploads pictures with titles, changes a title, reorders and removes them', async () => {
    const { dm, systemId, picture, mine, retitle, reorder, remove, rows, onDisk, list, load } = await server();
    const gate = await picture('gate-bytes', 'The Brass Gate');
    const harbour = await picture('harbour-bytes', '  Harbour\n at   dusk ');
    const plain = await picture('plain-bytes');
    expect((await mine(dm)).json()).toEqual([
      { id: gate, title: 'The Brass Gate' },
      { id: harbour, title: 'Harbour at dusk' },
      { id: plain, title: '' },
    ]);
    expect(onDisk()).toEqual([`${gate}.png`, `${harbour}.png`, `${plain}.png`].sort());
    const row = rows().find((r) => r.id === gate)!;
    expect(row).toMatchObject({ systemId, mime: 'image/png', size: 'gate-bytes'.length, createdBy: dm.userId(), position: 0 });

    const renamed = await retitle(dm, plain, 'The Long Road');
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toEqual({ id: plain, title: 'The Long Road' });
    // A title may be emptied again; one that is too long, or not a text, is refused.
    expect((await retitle(dm, gate, '')).statusCode).toBe(200);
    expect((await retitle(dm, gate, 'x'.repeat(MAX_LOGIN_TITLE))).statusCode).toBe(200);
    expect((await retitle(dm, gate, 'x'.repeat(MAX_LOGIN_TITLE + 1))).statusCode).toBe(400);
    expect((await retitle(dm, gate, 7)).statusCode).toBe(400);
    expect((await retitle(dm, gate, 'The Brass Gate')).statusCode).toBe(200);

    const moved = await reorder(dm, [plain, gate, harbour]);
    expect(moved.statusCode).toBe(200);
    expect(moved.json().map((p: { id: string }) => p.id)).toEqual([plain, gate, harbour]);
    expect((await list()).json()).toEqual([
      { id: plain, title: 'The Long Road' },
      { id: gate, title: 'The Brass Gate' },
      { id: harbour, title: 'Harbour at dusk' },
    ]);
    // An order that is not every picture of the System once is refused, and nothing moves.
    for (const bad of [[plain, gate], [plain, gate, gate], [plain, gate, 'no-such-picture'], 'gate', undefined])
      expect((await reorder(dm, bad)).statusCode).toBe(400);
    expect((await mine(dm)).json().map((p: { id: string }) => p.id)).toEqual([plain, gate, harbour]);

    expect((await remove(dm, gate)).statusCode).toBe(200);
    expect((await mine(dm)).json().map((p: { id: string }) => p.id)).toEqual([plain, harbour]);
    expect((await load(harbour)).statusCode).toBe(200);
    // A picture added after a removal goes to the end.
    const late = await picture('late-bytes', 'Late');
    expect((await mine(dm)).json().map((p: { id: string }) => p.id)).toEqual([plain, harbour, late]);
  });

  it('holds 20 pictures at most; another System has its own 20', async () => {
    const s = await server();
    for (let i = 0; i < MAX_LOGIN_PICTURES; i++) await s.picture(`picture-${i}`, `Picture ${i}`);
    const refused = await s.upload(s.dm, 'one-too-many', 'One too many');
    expect(refused.statusCode).toBe(400);
    expect(s.rows()).toHaveLength(MAX_LOGIN_PICTURES);
    expect(s.onDisk()).toHaveLength(MAX_LOGIN_PICTURES);

    const { systemId: other, carol } = await otherSystem(s);
    expect((await s.upload(carol, 'carols', 'Carol\'s', other)).statusCode).toBe(200);
    // Removing one makes room again.
    expect((await s.remove(s.dm, s.rows().find((r) => r.systemId === s.systemId)!.id)).statusCode).toBe(200);
    expect((await s.upload(s.dm, 'fits-again')).statusCode).toBe(200);
  });

  it('may send PNG, JPEG, WebP and GIF up to 8 MB with a title of up to 120 characters, and nothing else', async () => {
    const { dm, upload, rows, onDisk } = await server();
    expect((await upload(dm, '<svg/>', '', undefined, 'image/svg+xml')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await upload(dm, 'text', '', undefined, 'text/plain')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await upload(dm, '{"a":1}', '', undefined, 'application/json')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await upload(dm, '')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await upload(dm, Buffer.alloc(MAX_IMAGE_BYTES + 1))).statusCode).toBe(413);
    expect((await upload(dm, 'x', 'x'.repeat(MAX_LOGIN_TITLE + 1))).statusCode).toBe(400);
    expect(rows()).toEqual([]);
    expect(onDisk()).toEqual([]);
    expect((await upload(dm, Buffer.alloc(MAX_IMAGE_BYTES), 'x'.repeat(MAX_LOGIN_TITLE))).statusCode).toBe(200);
    for (const mime of ['image/jpeg', 'image/webp', 'image/gif']) expect((await upload(dm, 'x', '', undefined, mime)).statusCode).toBe(200);
    expect(onDisk().map((n) => path.extname(n)).sort()).toEqual(['.gif', '.jpg', '.png', '.webp']);
  });
});

describe('everyone else', () => {
  it('a player, the DM of another System and a stranger manage nothing, and get the answer of something that does not exist', async () => {
    const s = await server();
    const { alice, dm, systemId } = s;
    const gate = await s.picture('gate-bytes', 'The Brass Gate');
    const harbour = await s.picture('harbour-bytes', 'Harbour');
    const { systemId: other, carol } = await otherSystem(s);
    // The DM of the first System is no member of the second one.
    expect((await s.mine(dm, other)).statusCode).toBe(404);

    const missing = { list: await s.mine(dm, 'no-such-system'), picture: await s.remove(dm, 'no-such-picture-id') };
    expect(missing.list.statusCode).toBe(404);
    expect(missing.picture.statusCode).toBe(404);

    for (const who of [alice, carol]) {
      for (const res of [
        await s.mine(who),
        await s.upload(who, 'intruder', 'Intruder'),
        await s.reorder(who, [harbour, gate]),
        await s.retitle(who, gate, 'Mine now'),
        await s.remove(who, gate),
      ]) {
        expect(res.statusCode).toBe(404);
        expect(res.body).toBe(missing.list.body);
        expect(res.body).not.toContain('Brass');
      }
    }
    // Nobody logged in: asked to log in, for a real System and for one that does not exist alike.
    for (const id of [systemId, 'no-such-system']) {
      expect((await s.mine(null, id)).statusCode).toBe(401);
      expect((await s.upload(null, 'x', '', id)).statusCode).toBe(401);
      expect((await s.reorder(null, [], id)).statusCode).toBe(401);
    }
    for (const id of [gate, 'no-such-picture-id']) {
      expect((await s.retitle(null, id, 'x')).statusCode).toBe(401);
      expect((await s.remove(null, id)).statusCode).toBe(401);
    }
    // Carol cannot move a picture of the first System into the order of her own.
    expect((await s.reorder(carol, [gate, harbour], other)).statusCode).toBe(400);

    // Nothing changed.
    expect((await s.mine(dm)).json()).toEqual([
      { id: gate, title: 'The Brass Gate' },
      { id: harbour, title: 'Harbour' },
    ]);
    expect(s.onDisk()).toEqual([`${gate}.png`, `${harbour}.png`].sort());
  });
});

describe('without a login', () => {
  it('the list holds id and title only, of all Systems together, and each picture is served', async () => {
    const s = await server();
    const gate = await s.picture('gate-bytes', 'The Brass Gate');
    const { systemId: other, carol } = await otherSystem(s);
    const res = await s.upload(carol, 'tower-bytes', 'The Tower', other, 'image/jpeg');
    const tower = res.json().id as string;

    const list = await s.list();
    expect(list.statusCode).toBe(200);
    const pictures = list.json() as Record<string, unknown>[];
    expect(pictures).toHaveLength(2);
    expect(pictures).toEqual(expect.arrayContaining([{ id: gate, title: 'The Brass Gate' }, { id: tower, title: 'The Tower' }]));
    for (const p of pictures) expect(Object.keys(p).sort()).toEqual(['id', 'title']);
    // No System, no account.
    for (const secret of [s.systemId, other, 'Test System', 'Second', s.dm.userId(), carol.userId(), 'Carol', 'The DM'])
      expect(list.body).not.toContain(secret);

    const served = await s.load(gate);
    expect(served.statusCode).toBe(200);
    expect(served.body).toBe('gate-bytes');
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.headers['cache-control']).toBe('public, max-age=86400');
    expect((await s.load(tower)).headers['content-type']).toBe('image/jpeg');
    // The same for someone who is logged in.
    expect((await s.load(gate, s.alice)).body).toBe('gate-bytes');
  });

  it('an entity picture and a request picture are still refused, at their own addresses and at the new one', async () => {
    const s = await server();
    const { dm, alice, systemId, app, cookies } = s;
    const gate = await s.picture('gate-bytes', 'The Brass Gate');

    // A portrait everyone in the System may see, and a picture sent with a request.
    const { id: entityId } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Pictured' });
    await dm.entity.setVisibility({ id: entityId, audience: { all: true, players: [], parties: [] } });
    const portraitUpload = await app.inject({
      method: 'POST',
      url: `/api/upload?entityId=${entityId}&fieldId=portrait`,
      headers: { 'content-type': 'image/png' },
      cookies: cookies(dm),
      payload: Buffer.from('portrait-bytes'),
    });
    expect(portraitUpload.statusCode).toBe(200);
    const portrait = portraitUpload.json().id as string;
    const requestUpload = await app.inject({
      method: 'POST',
      url: `/api/request-upload?systemId=${systemId}`,
      headers: { 'content-type': 'image/png' },
      cookies: cookies(alice),
      payload: Buffer.from('request-bytes'),
    });
    const requestPicture = requestUpload.json().id as string;
    await alice.request.create({ systemId, subject: 'My map', body: '<p>Look</p>', fileIds: [requestPicture] });
    const get = (url: string, c: Client | null = null) => app.inject({ method: 'GET', url, cookies: cookies(c) });
    // They are real: their own people load them.
    expect((await get(`/api/file/${portrait}`, alice)).body).toBe('portrait-bytes');
    expect((await get(`/api/request-file/${requestPicture}`, alice)).body).toBe('request-bytes');

    const missing = await s.load('no-such-picture-id');
    expect(missing.statusCode).toBe(404);
    // Without a login, at their own addresses.
    expect((await get(`/api/file/${portrait}`)).statusCode).toBe(404);
    expect((await get(`/api/request-file/${requestPicture}`)).statusCode).toBe(404);
    // At the login picture address they do not exist: for nobody, with or without a login.
    for (const id of [portrait, requestPicture])
      for (const who of [null, alice, dm]) {
        const res = await s.load(id, who);
        expect(res.statusCode).toBe(404);
        expect(res.body).toBe(missing.body);
      }
    // Addresses that are not an id never reach the disk.
    for (const id of ['..%2Fuploads%2F' + portrait, '..%2F..%2Fanybrew.db', `${portrait}.png`, `${gate}.png`, 'a', '%2e%2e'])
      expect((await s.load(id)).statusCode).toBe(404);

    // A login picture is no entity picture and no request picture either.
    expect((await get(`/api/file/${gate}`, dm)).statusCode).toBe(404);
    expect((await get(`/api/request-file/${gate}`, dm)).statusCode).toBe(404);
    expect(s.db.select().from(files).all().map((f) => f.id)).toEqual([portrait]);
    expect(s.db.select().from(requestFiles).all().map((f) => f.id)).toEqual([requestPicture]);
    expect(fs.readdirSync(s.uploads).sort()).toEqual([`${portrait}.png`, `${requestPicture}.png`].sort());
    expect(s.onDisk()).toEqual([`${gate}.png`]);
    expect((await s.list()).json()).toEqual([{ id: gate, title: 'The Brass Gate' }]);
  });

  it('a removed picture is gone from the list, the address and the disk', async () => {
    const s = await server();
    const gate = await s.picture('gate-bytes', 'The Brass Gate');
    const harbour = await s.picture('harbour-bytes', 'Harbour');
    expect((await s.remove(s.dm, gate)).statusCode).toBe(200);
    expect((await s.list()).json()).toEqual([{ id: harbour, title: 'Harbour' }]);
    expect((await s.load(gate)).statusCode).toBe(404);
    expect(s.onDisk()).toEqual([`${harbour}.png`]);
    expect(s.rows().map((r) => r.id)).toEqual([harbour]);
    // Removing it twice is "not found".
    expect((await s.remove(s.dm, gate)).statusCode).toBe(404);
    // A row whose file is lost answers "not found" as well.
    fs.rmSync(path.join(s.folder, `${harbour}.png`));
    expect((await s.load(harbour)).statusCode).toBe(404);
  });
});

describe('the backup command', () => {
  it('copies the login pictures folder like the uploads folder', async () => {
    const root = tempDir();
    const dbFile = path.join(root, 'anybrew.db');
    const { openDb } = await import('../src/db');
    // Closed at once: Windows cannot remove the folder of a database that is still open.
    openDb(dbFile).$client.close();
    fs.mkdirSync(path.join(root, 'uploads'));
    fs.mkdirSync(path.join(root, 'login-pictures'));
    fs.writeFileSync(path.join(root, 'uploads', 'portrait.png'), 'portrait');
    fs.writeFileSync(path.join(root, 'login-pictures', 'gate.png'), 'gate');
    const backups = path.join(root, 'backups');

    expect(await writeBackup(dbFile, backups)).toMatchObject({ pictures: 1, loginPictures: 1 });
    expect(fs.readdirSync(path.join(backups, 'login-pictures'))).toEqual(['gate.png']);
    expect(fs.readFileSync(path.join(backups, 'login-pictures', 'gate.png'), 'utf8')).toBe('gate');
    expect(fs.readdirSync(path.join(backups, 'uploads'))).toEqual(['portrait.png']);
    // A second run copies nothing again, and a picture removed from the page stays in the backup.
    fs.rmSync(path.join(root, 'login-pictures', 'gate.png'));
    expect(await writeBackup(dbFile, backups)).toMatchObject({ pictures: 0, loginPictures: 0 });
    expect(fs.readdirSync(path.join(backups, 'login-pictures'))).toEqual(['gate.png']);
  });
});

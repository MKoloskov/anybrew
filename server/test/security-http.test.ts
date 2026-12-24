import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { zipSync, strToU8 } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { registerSecurityHeaders, SECURITY_HEADERS } from '../src/security-headers';
import { PEOPLE, securityWorld, type SecurityWorld, type Who } from './security-world';

// Task F6: the ways out of the server that are not tRPC: pictures, request pictures, login pictures,
// the ZIP export and import. Every route is on the list below; each is called by the people who may
// not use it, and a refusal must read exactly like "there is no such thing".

/** A NEW ROUTE MUST BE ADDED HERE, with who may use it, or the first test fails. */
const ROUTES = [
  'POST /api/upload', // whoever may edit the picture field of the entry
  'GET /api/file/:id', // whoever may see a field that holds the picture
  'POST /api/request-upload', // members of the System
  'GET /api/request-file/:id', // the player of the request and the DMs
  'GET /api/export/:systemId', // a DM of the System
  'POST /api/import', // someone who runs a System
  'GET /api/login-pictures', // everyone: the login page
  'GET /api/login-picture/:id', // everyone: the login page
  'GET /api/login-pictures/:systemId', // a DM of the System
  'POST /api/login-pictures/:systemId', // a DM of the System
  'PUT /api/login-pictures/:systemId/order', // a DM of the System
  'PATCH /api/login-picture/:id', // a DM of the System
  'DELETE /api/login-picture/:id', // a DM of the System
  'GET /api/live', // a member of the System, from a page of the same site (security-app.test.ts)
];

let w: SecurityWorld;
let before: Record<string, string>;
beforeAll(async () => {
  w = await securityWorld();
  before = w.dump();
});
afterAll(() => w.close());

type Call = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url: string; type?: string; body?: Buffer | string };
const send = (p: Who, c: Call) =>
  w.app.inject({ method: c.method, url: c.url, cookies: w.cookiesOf(w.who[p]), headers: c.type ? { 'content-type': c.type } : {}, payload: c.body });
const shape = (res: { statusCode: number; body: string }) => ({ status: res.statusCode, body: res.body });
const NOT_FOUND = { status: 404, body: '{"error":"Not found"}' };
const LOG_IN = { status: 401, body: '{"error":"Log in first"}' };

describe('the routes outside tRPC', () => {
  it('are the ones on the list of this file, and the list is the routes of the real server', async () => {
    // The real server (app.ts), as server.ts builds it, without the web app: its routes are the ones below,
    // besides tRPC, which has its own lists. A route that is not on the list fails here.
    const real: string[] = [];
    const app = await buildApp({
      db: w.db,
      dataDir: w.uploads,
      webDist: `${w.uploads}/no-web-app`,
      cookieName: 'sid',
      production: false,
      logger: false,
      onRoute: (r) => {
        for (const method of [r.method].flat()) if (method !== 'HEAD' && !r.url.startsWith('/trpc')) real.push(`${method} ${r.url}`);
      },
    });
    await app.close();
    expect(real.sort()).toEqual([...ROUTES].sort());
    // The pieces this file builds itself serve the same routes, apart from the live connection.
    expect([...w.routes].sort()).toEqual(ROUTES.filter((r) => r !== 'GET /api/live').sort());
  });

  it('serve each picture to the people who may see it, and answer everyone else as if it did not exist', async () => {
    for (const picture of w.pictures)
      for (const p of PEOPLE) {
        const res = shape(await send(p, { method: 'GET', url: picture.url }));
        const none = shape(await send(p, { method: 'GET', url: picture.url.replace(picture.id, 'no-such-picture-00000') }));
        expect(none).toEqual(NOT_FOUND);
        const live = picture.seenBy.has(p);
        expect({ who: p, picture: picture.body, ...res }).toEqual({ who: p, picture: picture.body, ...(live ? { status: 200, body: picture.body } : none) });
      }
  });

  it('never serve a picture at the address of another kind of picture', async () => {
    for (const picture of w.pictures)
      for (const kind of ['file', 'request-file', 'login-picture']) {
        const url = `/api/${kind}/${picture.id}`;
        if (url === picture.url) continue;
        expect(shape(await send('dm', { method: 'GET', url }))).toEqual(NOT_FOUND);
      }
    for (const kind of ['file', 'request-file']) expect(shape(await send('dm', { method: 'GET', url: `/api/${kind}/${w.loginPicture}` }))).toEqual(NOT_FOUND);
  });

  it('serve pictures as pictures only, never as a page', async () => {
    for (const picture of w.pictures.filter((p) => p.seenBy.has('dm'))) {
      const res = await send('dm', { method: 'GET', url: picture.url });
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toContain('private');
    }
    // What is not one of the four picture types is not taken, whatever it is called.
    for (const type of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'application/octet-stream', 'text/plain'])
      for (const url of [`/api/upload?entityId=${w.borin}&fieldId=gallery`, `/api/request-upload?systemId=${w.S}`, `/api/login-pictures/${w.S}`]) {
        const res = await send(url.includes('login') ? 'dm' : 'bob', { method: 'POST', url, type, body: Buffer.from('<svg onload="alert(1)"/>') });
        expect({ type, url, refused: res.statusCode >= 400 }).toEqual({ type, url, refused: true });
      }
    expect(w.dump()).toEqual(before);
    // A picture id is never a path.
    for (const id of ['..%2F..%2Fanybrew.db', '..%2Fsecurity', '%2Fetc%2Fpasswd', 'a'.repeat(200)])
      for (const kind of ['file', 'request-file', 'login-picture']) expect([404, 414]).toContain((await send('dm', { method: 'GET', url: `/api/${kind}/${id}` })).statusCode);
  });

  it('take a picture only from someone who may edit its field, and a request picture only from a member', async () => {
    const upload = (p: Who, entityId: string, fieldId: string) => send(p, { method: 'POST', url: `/api/upload?entityId=${entityId}&fieldId=${fieldId}`, type: 'image/png', body: Buffer.from('PICTURE-INTRUDER') });
    for (const p of ['visitor', 'erin'] as const) expect(shape(await upload(p, w.borin, 'gallery'))).toEqual(LOG_IN);
    // Another player's character, a hidden one, one of another System, a field that is not a picture, a field that is not there.
    for (const p of ['alice', 'carol', 'dave', 'zed'] as const)
      for (const [entityId, fieldId] of [[w.borin, 'gallery'], [w.borin, 'portrait'], [w.npc, 'portrait'], [w.guard, 'portrait'], ['no-such-entry-0000000', 'portrait']] as const)
        expect({ who: p, entityId, ...shape(await upload(p, entityId, fieldId)) }).toEqual({ who: p, entityId, ...NOT_FOUND });
    for (const fieldId of ['notes', 'gm_secrets', 'no_such_field']) expect(shape(await upload('bob', w.borin, fieldId))).toEqual(NOT_FOUND);

    const request = (p: Who, systemId: string) => send(p, { method: 'POST', url: `/api/request-upload?systemId=${systemId}`, type: 'image/png', body: Buffer.from('PICTURE-INTRUDER') });
    for (const p of ['visitor', 'erin'] as const) expect(shape(await request(p, w.S))).toEqual(LOG_IN);
    for (const p of ['dave', 'zed'] as const) expect(shape(await request(p, w.S))).toEqual(NOT_FOUND);
    for (const p of ['alice', 'bob', 'carol', 'dm'] as const) expect(shape(await request(p, w.T))).toEqual(NOT_FOUND);
    expect(w.dump()).toEqual(before);
  });

  it('give the export of a System to its DM only', async () => {
    const none = (p: Who) => send(p, { method: 'GET', url: '/api/export/no-such-system-000000' });
    for (const p of ['visitor', 'erin', 'alice', 'bob', 'carol', 'dave', 'zed'] as const) {
      const res = shape(await send(p, { method: 'GET', url: `/api/export/${w.S}` }));
      expect({ who: p, ...res }).toEqual({ who: p, ...NOT_FOUND });
      expect(res).toEqual(shape(await none(p)));
    }
    expect(shape(await send('dm', { method: 'GET', url: `/api/export/${w.T}` }))).toEqual(NOT_FOUND);
    const mine = await send('dm', { method: 'GET', url: `/api/export/${w.S}` });
    expect(mine.statusCode).toBe(200);
    expect(mine.headers['cache-control']).toBe('no-store');
    // No password, session or invite leaves with an export.
    const text = JSON.stringify(await w.who.dm.system.export({ systemId: w.S }));
    for (const word of ['passwordHash', 'argon2', 'tokenHash', w.openInvite, w.who.dm.token(), w.who.bob.token()]) expect(text).not.toContain(word);
  });

  it('take an import only from someone who runs a System, and say so before the file is read', async () => {
    const zip = Buffer.from(zipSync({ 'export.json': strToU8('{}') }));
    const post = (p: Who, mode = 'copy') => send(p, { method: 'POST', url: `/api/import?mode=${mode}`, type: 'application/zip', body: zip });
    for (const p of ['visitor', 'erin'] as const) expect(shape(await post(p))).toEqual(LOG_IN);
    for (const p of ['alice', 'bob', 'carol', 'dave'] as const) {
      expect(shape(await post(p))).toEqual({ status: 403, body: '{"error":"Only a DM can import a System"}' });
      expect(shape(await post(p, 'restore'))).toEqual({ status: 403, body: '{"error":"Only a DM can restore a System"}' });
    }
    // The refusal does not wait for the body: a body that could not even be read as a ZIP gets the same answer.
    const broken = await w.app.inject({ method: 'POST', url: '/api/import', cookies: {}, headers: { 'content-type': 'application/zip', 'content-length': '999999999999' }, payload: 'x' });
    expect(shape(broken)).toEqual(LOG_IN);
    expect((await post('dm')).statusCode).toBe(400); // a DM's file is read, and this one is not an export
    expect(w.dump()).toEqual(before);
  });

  it('let only the DM of a System manage its login pictures; everyone else is told there is nothing', async () => {
    const calls = (systemId: string, id: string): Call[] => [
      { method: 'GET', url: `/api/login-pictures/${systemId}` },
      { method: 'POST', url: `/api/login-pictures/${systemId}?title=Mine`, type: 'image/png', body: Buffer.from('PICTURE-INTRUDER') },
      { method: 'PUT', url: `/api/login-pictures/${systemId}/order`, type: 'application/json', body: JSON.stringify({ ids: [id] }) },
      { method: 'PATCH', url: `/api/login-picture/${id}`, type: 'application/json', body: JSON.stringify({ title: 'Changed' }) },
      { method: 'DELETE', url: `/api/login-picture/${id}` },
    ];
    for (const c of calls(w.S, w.loginPicture)) {
      for (const p of ['visitor', 'erin'] as const) expect({ call: c.url, ...shape(await send(p, c)) }).toEqual({ call: c.url, ...LOG_IN });
      for (const p of ['alice', 'bob', 'carol', 'dave', 'zed'] as const) expect({ who: p, call: c.url, ...shape(await send(p, c)) }).toEqual({ who: p, call: c.url, ...NOT_FOUND });
    }
    expect(w.dump()).toEqual(before);
    // What the login page shows to anyone: an id and a title, nothing of the System or its people.
    const open = await send('visitor', { method: 'GET', url: '/api/login-pictures' });
    expect(open.json()).toEqual([{ id: w.loginPicture, title: 'Open title' }]);
    expect((await send('visitor', { method: 'GET', url: `/api/login-picture/${w.loginPicture}` })).body).toBe('PICTURE-LOGIN');
  });

  it('wrote no picture file for any refused upload', async () => {
    const fs = await import('node:fs');
    const all = fs.readdirSync(w.uploads, { recursive: true }).map(String);
    for (const name of all) {
      const file = `${w.uploads}/${name}`;
      if (fs.statSync(file).isFile()) expect(fs.readFileSync(file, 'utf8')).not.toContain('INTRUDER');
    }
  });
});

describe('the headers of every answer', () => {
  it('forbid type guessing, framing by other sites and sending the address on', async () => {
    const app = Fastify();
    await app.register(cookie);
    registerSecurityHeaders(app);
    app.get('/page', (_req, reply) => reply.type('text/html').send('<p>hello</p>'));
    app.get('/picture', (_req, reply) => reply.header('x-content-type-options', 'nosniff').type('image/png').send('x'));
    for (const url of ['/page', '/picture', '/no-such-page']) {
      const res = await app.inject({ method: 'GET', url });
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect({ url, name, value: res.headers[name] }).toEqual({ url, name, value });
    }
    expect(Object.keys(SECURITY_HEADERS)).toEqual(['x-content-type-options', 'x-frame-options', 'referrer-policy', 'content-security-policy']);
    expect(SECURITY_HEADERS).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin' });
    await app.close();
  });
});

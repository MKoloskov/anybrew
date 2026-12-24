import cookie from '@fastify/cookie';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { hash, verify } from '@node-rs/argon2';
import { eq } from 'drizzle-orm';
import Fastify from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { registerArchiveRoutes } from '../src/archive';
import { NO_PASSWORD, userFromToken } from '../src/auth';
import type { DB } from '../src/db';
import { users } from '../src/db/schema';
import { registerFileRoutes } from '../src/files';
import { MAX_IMAGE_BYTES } from '../src/images';
import { addressKey, FILE_PROCEDURES, limitClock, LIMITS } from '../src/limits';
import { registerLoginPictureRoutes } from '../src/login-pictures';
import { registerBodyLimits, trustedProxy } from '../src/request-limits';
import { appRouter, type AppRouter } from '../src/router';
import type { Ctx } from '../src/trpc';
import { world, type Client } from './helpers';
import { testDir } from './tmp';

// Task F27: the limits on failed logins, on uploads and on the size of a call (Security-review.md,
// points A and E). The clock of the limits is moved here; nothing waits.

// The real password hashing, watched: the tests count how often a hash is checked or made.
vi.mock('@node-rs/argon2', async (original) => {
  const real = await original<typeof import('@node-rs/argon2')>();
  return { ...real, hash: vi.fn(real.hash), verify: vi.fn(real.verify) };
});
const checks = () => vi.mocked(verify).mock.calls.length;
const hashes = () => vi.mocked(hash).mock.calls.length;

const realNow = limitClock.now;
let moved = 0;
/** Moves the clock of the limits forward. */
const pass = (ms: number) => {
  moved += ms;
};
limitClock.now = () => realNow() + moved;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const dirs: string[] = [];
const apps: { close: () => Promise<unknown> }[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A caller that comes from an address, as the server makes one for every request. */
function from(db: DB, ip: string | undefined, session: { token: string | null } = { token: null }) {
  return appRouter.createCaller(() => ({
    db,
    ip,
    token: session.token,
    user: userFromToken(db, session.token ?? undefined),
    setSession: (next) => {
      session.token = next;
    },
  }));
}
/** The answer of a call in one line. */
const said = async (call: Promise<unknown>) => {
  try {
    await call;
    return 'OK';
  } catch (e) {
    return `${(e as { code?: string }).code}: ${(e as Error).message}`;
  }
};
const WRONG = 'UNAUTHORIZED: Wrong name or password';
const closed = (minutes: number) => `TOO_MANY_REQUESTS: Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
/** A new address for every call. */
let last = 0;
const someone = () => `198.51.${Math.floor(++last / 250)}.${(last % 250) + 1}`;

describe('failed logins', () => {
  it('are counted per login name: the tenth is still answered, the eleventh is refused without a look at the password', async () => {
    const { db } = await world(['alice', 'bob']);
    const login = (username: string, password: string) => said(from(db, someone()).auth.login({ username, password }));
    for (let i = 1; i <= LIMITS.loginFailures; i++) expect({ i, answer: await login('alice', 'wrong-password') }).toEqual({ i, answer: WRONG });

    const before = checks();
    expect(await login('alice', 'wrong-password')).toBe(closed(15));
    // Also the right password is refused now, and no hash was checked for either.
    expect(await login('alice', 'alice-password')).toBe(closed(15));
    expect(checks()).toBe(before);
    // Refused attempts do not make the wait longer, and another name is not touched.
    expect(await login('bob', 'bob-password')).toBe('OK');

    pass(14 * MINUTE);
    expect(await login('alice', 'alice-password')).toBe(closed(1));
    pass(MINUTE);
    expect(await login('alice', 'alice-password')).toBe('OK');
  });

  it('are counted per address, whatever the names', async () => {
    const { db } = await world(['alice']);
    const login = (ip: string, username: string, password = 'wrong-password') => said(from(db, ip).auth.login({ username, password }));
    for (let i = 1; i <= LIMITS.loginFailures; i++) expect({ i, answer: await login('203.0.113.4', `name${i}`) }).toEqual({ i, answer: WRONG });
    const before = checks();
    expect(await login('203.0.113.4', 'another')).toBe(closed(15));
    expect(await login('203.0.113.4', 'alice', 'alice-password')).toBe(closed(15));
    expect(checks()).toBe(before);
    // The same person from another address, and the same address in its IPv6-mapped spelling.
    expect(await login('203.0.113.5', 'alice', 'alice-password')).toBe('OK');
    expect(await login('::ffff:203.0.113.4', 'alice', 'alice-password')).toBe(closed(15));

    pass(15 * MINUTE);
    expect(await login('203.0.113.4', 'alice', 'alice-password')).toBe('OK');
  });

  it('count a home with IPv6 as one address: its whole /64 range', async () => {
    const { db } = await world([]);
    for (let i = 1; i <= LIMITS.loginFailures; i++)
      expect(await said(from(db, `2001:db8:1:2::${i.toString(16)}`).auth.login({ username: `name${i}`, password: 'wrong-password' }))).toBe(WRONG);
    expect(await said(from(db, '2001:db8:1:2:aaaa:bbbb:cccc:dddd').auth.login({ username: 'another', password: 'wrong-password' }))).toBe(closed(15));
    expect(await said(from(db, '2001:db8:1:3::1').auth.login({ username: 'another', password: 'wrong-password' }))).toBe(WRONG);

    expect(addressKey('203.0.113.4')).toBe('203.0.113.4');
    expect(addressKey('::ffff:203.0.113.4')).toBe('203.0.113.4');
    expect(addressKey('2001:0DB8:0001:0002:0000:0000:0000:0001')).toBe('2001:db8:1:2::/64');
    expect(addressKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(addressKey('::1')).toBe('0:0:0:0::/64');
    expect(addressKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  });

  it('a successful login clears the count of its name, and is not counted for its address', async () => {
    const { db } = await world(['alice']);
    const login = (ip: string, username: string, password: string) => said(from(db, ip).auth.login({ username, password }));
    for (let round = 0; round < 3; round++) {
      for (let i = 1; i < LIMITS.loginFailures; i++) expect(await login(someone(), 'alice', 'wrong-password')).toBe(WRONG);
      expect(await login(someone(), 'alice', 'alice-password')).toBe('OK');
    }
    // The address: nine failures and any number of good logins leave room for one more failure, and no more.
    for (let i = 1; i < LIMITS.loginFailures; i++) expect(await login('203.0.113.9', `name${i}`, 'wrong-password')).toBe(WRONG);
    for (let i = 0; i < 5; i++) expect(await login('203.0.113.9', 'alice', 'alice-password')).toBe('OK');
    expect(await login('203.0.113.9', 'name10', 'wrong-password')).toBe(WRONG);
    expect(await login('203.0.113.9', 'alice', 'alice-password')).toBe(closed(15));
  });

  it('close a name that does not exist exactly like one that does, so the limit tells nothing about names', async () => {
    const { db } = await world(['alice']);
    const answers = async (username: string) => {
      const all: string[] = [];
      for (let i = 0; i <= LIMITS.loginFailures; i++) all.push(await said(from(db, someone()).auth.login({ username, password: 'wrong-password' })));
      return all;
    };
    const real = await answers('alice');
    expect(await answers('nobody')).toEqual(real);
    expect(real.at(-1)).toBe(closed(15));
  });

  it('many attempts sent at the same moment cannot slip past the limit together', async () => {
    const { db } = await world(['alice']);
    const before = checks();
    const all = await Promise.all(Array.from({ length: 30 }, () => said(from(db, someone()).auth.login({ username: 'alice', password: 'wrong-password' }))));
    expect(all.filter((a) => a === WRONG)).toHaveLength(LIMITS.loginFailures);
    expect(all.filter((a) => a === closed(15))).toHaveLength(30 - LIMITS.loginFailures);
    expect(checks() - before).toBe(LIMITS.loginFailures);
  });

  it('the hash check runs for a name that exists, one that does not and an account without a password', async () => {
    const { db, players } = await world(['alice', 'bob']);
    db.update(users).set({ passwordHash: NO_PASSWORD }).where(eq(users.id, players.bob!.userId())).run();
    for (const username of ['alice', 'nobody', 'bob']) {
      const before = checks();
      expect(await said(from(db, someone()).auth.login({ username, password: 'wrong-password' }))).toBe(WRONG);
      expect({ username, checks: checks() - before }).toEqual({ username, checks: 1 });
    }
    // The hash an unknown name is checked against is a real one of the same kind: the same work.
    const [known, unknown] = [vi.mocked(verify).mock.calls.at(-3)![0], vi.mocked(verify).mock.calls.at(-2)![0]] as [string, string];
    expect(unknown.split('$').slice(0, 4)).toEqual(known.split('$').slice(0, 4));
    expect(unknown).not.toBe(known);
    // And no password opens an account that has none.
    expect(await said(from(db, someone()).auth.login({ username: 'bob', password: '' }))).toBe(WRONG);
  });

  it('the current password of an open session cannot be guessed without end either', async () => {
    const { db, players } = await world(['alice']);
    const alice = players.alice!;
    const change = (current: string) => said(alice.auth.changePassword({ current, next: 'a-new-password' }));
    for (let i = 1; i <= LIMITS.loginFailures; i++) expect(await change('wrong-password')).toBe('UNAUTHORIZED: Wrong current password');
    expect(await change('alice-password')).toBe(closed(15));
    // The login of the same name has its own count.
    expect(await said(from(db, someone()).auth.login({ username: 'alice', password: 'alice-password' }))).toBe('OK');
    pass(15 * MINUTE);
    expect(await change('alice-password')).toBe('OK');
  });
});

describe('invite links and the first setup', () => {
  it('a link that does not work and a taken name count per address; the link is looked at before a password is hashed', async () => {
    const { db, dm, systemId } = await world(['alice']);
    const link = async () => (await dm.system.createInvite({ systemId, role: 'player' })).token;
    const accept = (ip: string, token: string, username: string) => said(from(db, ip).auth.acceptInvite({ token, username, displayName: username, password: 'some-password' }));
    const DEAD = 'NOT_FOUND: This invite link is used or expired';

    const before = hashes();
    for (let i = 1; i <= LIMITS.loginFailures - 1; i++) expect(await accept('203.0.113.20', `no-such-link-${i}`, `guest${i}`)).toBe(DEAD);
    expect(hashes()).toBe(before);
    // A good link does not count, a taken name does.
    expect(await accept('203.0.113.20', await link(), 'carol')).toBe('OK');
    expect(await accept('203.0.113.20', await link(), 'alice')).toBe('CONFLICT: This login name is taken');
    const good = await link();
    expect(await accept('203.0.113.20', good, 'dora')).toBe(closed(15));
    expect(hashes()).toBe(before + 2);

    // A logged-in person who tries links is counted the same way.
    const session = { token: dm.token() };
    expect(await said(from(db, '203.0.113.20', session).auth.joinWithInvite({ token: 'no-such-link' }))).toBe(closed(15));
    for (let i = 1; i <= LIMITS.loginFailures; i++) expect(await said(from(db, '203.0.113.21', session).auth.joinWithInvite({ token: `no-such-link-${i}` }))).toBe(DEAD);
    expect(await said(from(db, '203.0.113.21', session).auth.joinWithInvite({ token: good }))).toBe(closed(15));

    // Dead links never close the login of the address, and another address still joins.
    expect(await said(from(db, '203.0.113.20').auth.login({ username: 'alice', password: 'alice-password' }))).toBe('OK');
    expect(await accept('203.0.113.22', good, 'dora')).toBe('OK');
    pass(15 * MINUTE);
    expect(await accept('203.0.113.20', await link(), 'erin')).toBe('OK');
  });

  it('the first setup is refused after the first account without hashing a password', async () => {
    const { db } = await world([]);
    const before = hashes();
    for (let i = 0; i < 20; i++)
      expect(await said(from(db, '203.0.113.30').auth.setup({ username: 'intruder', displayName: 'I', password: 'some-password', systemName: 'Mine' }))).toBe('FORBIDDEN: Setup is already done');
    expect(hashes()).toBe(before);
  });
});

// ---- The real routes: tRPC over HTTP, the pictures, the archive ----

async function server(options: { trustProxy?: string } = {}) {
  const w = await world(['alice', 'bob']);
  const root = testDir('limits-');
  dirs.push(root);
  const uploads = path.join(root, 'uploads');
  // As server.ts builds it.
  const app = Fastify({ bodyLimit: LIMITS.otherBodyBytes, trustProxy: trustedProxy(options.trustProxy) });
  apps.push(app);
  await app.register(cookie);
  registerBodyLimits(app, w.db, 'sid');
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: ({ req, res }): Ctx => {
        const token = req.cookies.sid ?? null;
        return { db: w.db, token, user: userFromToken(w.db, token ?? undefined), ip: req.ip, setSession: (next) => (next ? res.setCookie('sid', next, { path: '/' }) : res.clearCookie('sid', { path: '/' })) };
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });
  registerFileRoutes(app, w.db, 'sid', uploads);
  registerArchiveRoutes(app, w.db, 'sid', uploads);
  registerLoginPictureRoutes(app, w.db, 'sid', path.join(root, 'login-pictures'));
  const cookies = (c: Client | null): Record<string, string> => (c ? { sid: c.token() } : {});
  /** One tRPC mutation over HTTP. */
  const call = (c: Client | null, procedure: string, input: unknown, more: { remoteAddress?: string; headers?: Record<string, string> } = {}) =>
    app.inject({ method: 'POST', url: `/trpc/${procedure}`, cookies: cookies(c), headers: { 'content-type': 'application/json', ...more.headers }, payload: JSON.stringify(input), remoteAddress: more.remoteAddress });
  const login = (remoteAddress: string, forwarded: string | null, username: string, password = 'wrong-password') =>
    call(null, 'auth.login', { username, password }, { remoteAddress, headers: forwarded ? { 'x-forwarded-for': forwarded } : {} }).then((r) => r.statusCode);
  return { ...w, alice: w.players.alice!, bob: w.players.bob!, app, uploads, cookies, call, login };
}

describe('the address of a visitor', () => {
  it('is the one the connection comes from when no proxy is set: a forged X-Forwarded-For is ignored', async () => {
    expect(trustedProxy(undefined)).toBe(false);
    expect(trustedProxy('')).toBe(false);
    expect(trustedProxy(' ')).toBe(false);
    const s = await server();
    // Ten failures from one connection address, each claiming to be someone else.
    for (let i = 1; i <= LIMITS.loginFailures; i++) expect(await s.login('203.0.113.40', `192.0.2.${i}`, `name${i}`)).toBe(401);
    expect(await s.login('203.0.113.40', '192.0.2.99', 'alice', 'alice-password')).toBe(429);
    // The addresses that were only claimed are not counted against.
    expect(await s.login('192.0.2.1', null, 'alice', 'alice-password')).toBe(200);
  });

  it('is taken from X-Forwarded-For when the header comes from the proxy that is set, and from nobody else', async () => {
    const PROXY = '10.20.30.40';
    const s = await server({ trustProxy: PROXY });
    // Through the proxy every visitor is counted by their own address.
    for (let i = 1; i <= LIMITS.loginFailures; i++) expect(await s.login(PROXY, '192.0.2.50', `name${i}`)).toBe(401);
    expect(await s.login(PROXY, '192.0.2.50', 'alice', 'alice-password')).toBe(429);
    expect(await s.login(PROXY, '192.0.2.51', 'alice', 'alice-password')).toBe(200);
    // What a visitor wrote into the header before the proxy added the real address does not count: the last entry does.
    expect(await s.login(PROXY, '192.0.2.77, 192.0.2.50', 'alice', 'alice-password')).toBe(429);
    expect(await s.login(PROXY, '192.0.2.50, 192.0.2.52', 'alice', 'alice-password')).toBe(200);

    // Someone who reaches the app without the proxy cannot close another address by naming it,
    for (let i = 1; i <= LIMITS.loginFailures; i++) expect(await s.login('203.0.113.60', '192.0.2.53', `name${i}`)).toBe(401);
    expect(await s.login(PROXY, '192.0.2.53', 'alice', 'alice-password')).toBe(200);
    // and is counted by the address of the connection, whatever the header says.
    expect(await s.login('203.0.113.60', '192.0.2.54', 'alice', 'alice-password')).toBe(429);
  });

  it('the setting names the proxy by address, range or host name, and nothing wider', async () => {
    const one = trustedProxy('10.0.0.5, 2001:db8::5');
    expect(one && [one('10.0.0.5'), one('::ffff:10.0.0.5'), one('2001:db8::5'), one('10.0.0.6'), one('2001:db8::6'), one('not-an-address')]).toEqual([true, true, true, false, false, false]);
    const range = trustedProxy('172.18.0.0/16');
    expect(range && [range('172.18.3.4'), range('172.19.0.1')]).toEqual([true, false]);

    // A host name is asked from DNS; until it answers, and when it does not, nobody is trusted.
    let asked = 0;
    const named = trustedProxy('caddy', async (name) => {
      asked++;
      if (name !== 'caddy') throw new Error('ENOTFOUND');
      return ['10.9.9.9'];
    });
    expect(named && named('10.9.9.9')).toBe(false);
    await vi.waitFor(() => expect(named && named('10.9.9.9')).toBe(true));
    expect(named && named('10.9.9.8')).toBe(false);
    expect(asked).toBe(1);
    const missing = trustedProxy('caddy', async () => Promise.reject(new Error('ENOTFOUND')));
    await new Promise((r) => setTimeout(r, 10));
    expect(missing && missing('10.9.9.9')).toBe(false);

    for (const wide of ['true', '1', '2', 'on', '10.0.0.0/99', '10.0.0.5/x', 'a b', '*', 'caddy/8', '10.0.0.5/8/8'])
      expect(() => trustedProxy(wide), wide).toThrow(/TRUST_PROXY/);
  });

  it('a proxy named by host name is asked again, so a restarted proxy is found at its new address', async () => {
    vi.useFakeTimers();
    try {
      let address = '10.9.9.9';
      const named = trustedProxy('caddy', async () => [address]);
      await vi.advanceTimersByTimeAsync(1);
      expect(named && named('10.9.9.9')).toBe(true);
      address = '10.9.9.10';
      await vi.advanceTimersByTimeAsync(31_000);
      expect(named && [named('10.9.9.9'), named('10.9.9.10')]).toEqual([false, true]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('picture uploads', () => {
  const PNG = Buffer.from('PICTURE');
  async function pictures() {
    const s = await server();
    const sheet = (await s.alice.entity.create({ systemId: s.systemId, typeKey: 'character', name: 'Pictured' })).id;
    const post = (c: Client | null, url: string, body: Buffer = PNG, headers: Record<string, string> = {}) =>
      s.app.inject({ method: 'POST', url, cookies: s.cookies(c), headers: { 'content-type': 'image/png', ...headers }, payload: body });
    const routes = {
      upload: `/api/upload?entityId=${sheet}&fieldId=portrait`,
      request: `/api/request-upload?systemId=${s.systemId}`,
      loginPicture: `/api/login-pictures/${s.systemId}?title=T`,
    };
    return { ...s, sheet, post, routes };
  }

  it('are counted per account per day over all upload routes together, and the refusal says why', async () => {
    const s = await pictures();
    // The DM fills the day through all three routes.
    for (let i = 0; i < LIMITS.uploadsPerDay - 2; i++) {
      const res = await s.post(s.dm, s.routes.upload);
      if (res.statusCode !== 200) expect({ i, status: res.statusCode, body: res.body }).toEqual({ i, status: 200 });
    }
    expect((await s.post(s.dm, s.routes.request)).statusCode).toBe(200);
    expect((await s.post(s.dm, s.routes.loginPicture)).statusCode).toBe(200);

    const files = () => fs.readdirSync(s.uploads, { recursive: true }).length;
    const stored = files();
    const full = { status: 429, body: JSON.stringify({ error: `You have uploaded ${LIMITS.uploadsPerDay} pictures in 24 hours, which is the limit. Try again in 24 hours.` }) };
    for (const url of Object.values(s.routes)) {
      const res = await s.post(s.dm, url);
      expect({ url, status: res.statusCode, body: res.body }).toEqual({ url, ...full });
      // Refused before the body is read: a body that could not be read at all gets the same answer.
      const unread = await s.post(s.dm, url, Buffer.from('x'), { 'content-length': '999999999999' });
      expect({ url, status: unread.statusCode, body: unread.body }).toEqual({ url, ...full });
    }
    expect(files()).toBe(stored);
    // Another account has its own count.
    expect((await s.post(s.alice, s.routes.upload)).statusCode).toBe(200);
    // A refused upload is not counted: the wait does not grow.
    pass(23 * HOUR);
    expect((await s.post(s.dm, s.routes.upload)).json().error).toContain('Try again in 1 hour.');
    pass(HOUR);
    for (const url of Object.values(s.routes)) expect({ url, status: (await s.post(s.dm, url)).statusCode }).toEqual({ url, status: 200 });
  });

  it('an upload that is refused for another reason is not counted', async () => {
    const s = await pictures();
    for (let i = 0; i < LIMITS.uploadsPerDay + 5; i++) {
      expect((await s.post(s.alice, s.routes.upload, PNG, { 'content-type': 'image/svg+xml' })).statusCode).toBe(400);
      expect((await s.post(s.bob, s.routes.upload)).statusCode).toBe(404);
    }
    expect((await s.post(s.alice, s.routes.upload)).statusCode).toBe(200);
  });

  it('every upload route refuses whoever may not upload before the body is read', async () => {
    const s = await pictures();
    const other = (await s.dm.system.create({ name: 'Second' })).systemId;
    // A body announced as far too long and never sent: a route that read the body first would answer 413 or hang.
    const unread = async (c: Client | null, url: string) => {
      const res = await s.post(c, url, Buffer.from('x'), { 'content-length': '999999999999' });
      return { status: res.statusCode, body: res.body };
    };
    const LOG_IN = { status: 401, body: '{"error":"Log in first"}' };
    const NOT_FOUND = { status: 404, body: '{"error":"Not found"}' };
    for (const url of Object.values(s.routes)) expect({ url, ...(await unread(null, url)) }).toEqual({ url, ...LOG_IN });
    // Bob is no owner of the sheet, no member of the second System and no DM.
    expect(await unread(s.bob, s.routes.upload)).toEqual(NOT_FOUND);
    expect(await unread(s.bob, `/api/upload?entityId=${s.sheet}&fieldId=no_such_field`)).toEqual(NOT_FOUND);
    expect(await unread(s.bob, `/api/request-upload?systemId=${other}`)).toEqual(NOT_FOUND);
    expect(await unread(s.bob, s.routes.loginPicture)).toEqual(NOT_FOUND);
    expect(await unread(s.alice, s.routes.loginPicture)).toEqual(NOT_FOUND);
    // What is not a picture is refused by its type alone.
    for (const url of Object.values(s.routes)) {
      const res = await s.post(s.dm, url, Buffer.from('x'), { 'content-type': 'text/html', 'content-length': '999999999999' });
      expect({ url, status: res.statusCode, body: res.body }).toEqual({ url, status: 400, body: '{"error":"Send a PNG, JPEG, WebP or GIF image"}' });
    }
    // The ZIP import already asked first (finding 7 of the review).
    const zip = await s.app.inject({ method: 'POST', url: '/api/import', cookies: s.cookies(s.alice), headers: { 'content-type': 'application/zip', 'content-length': '999999999999' }, payload: 'x' });
    expect({ status: zip.statusCode, body: zip.body }).toEqual({ status: 403, body: '{"error":"Only a DM can import a System"}' });
    // Whoever may upload is asked for the body: the same request from them is not refused at the door.
    expect((await unread(s.alice, s.routes.upload)).status).not.toBe(404);
    expect(fs.readdirSync(s.uploads, { recursive: true }).filter((f) => /\.\w+$/.test(String(f)))).toEqual([]);
  });

  it('a picture keeps its own size limit of 8 MB beside the small limit of the other bodies', async () => {
    const s = await pictures();
    expect(LIMITS.otherBodyBytes).toBeLessThan(200_000);
    expect((await s.post(s.alice, s.routes.upload, Buffer.alloc(200_000, 1))).statusCode).toBe(200);
    expect((await s.post(s.alice, s.routes.upload, Buffer.alloc(MAX_IMAGE_BYTES + 1, 1))).statusCode).toBe(413);
  });
});

describe('the size of a call', () => {
  const padded = (bytes: number) => ({ username: 'alice', password: 'wrong-password', padding: 'x'.repeat(bytes) });
  const TOO_LARGE = { message: 'This is too large to send: 1 MB at most.', code: -32013, data: { code: 'PAYLOAD_TOO_LARGE', httpStatus: 413 } };

  it('a tRPC call holds 1 MB, and a longer one is refused in the words the web app shows', async () => {
    expect(LIMITS.trpcBodyBytes).toBe(1024 * 1024);
    const s = await server();
    // Just under the limit the call reaches its procedure (which refuses the password).
    expect((await s.call(null, 'auth.login', padded(LIMITS.trpcBodyBytes - 200))).statusCode).toBe(401);
    for (const c of [null, s.alice, s.dm]) {
      const res = await s.call(c, 'auth.login', padded(LIMITS.trpcBodyBytes));
      expect({ status: res.statusCode, body: res.json() }).toEqual({ status: 413, body: { error: TOO_LARGE } });
    }
    // A batch of calls is one body and gets one answer per call.
    const batch = await s.app.inject({ method: 'POST', url: '/trpc/auth.login,auth.logout?batch=1', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ 0: padded(LIMITS.trpcBodyBytes), 1: null }) });
    expect({ status: batch.statusCode, body: batch.json() }).toEqual({ status: 413, body: [{ error: TOO_LARGE }, { error: TOO_LARGE }] });
    // Refused before the body is read.
    const unread = await s.app.inject({ method: 'POST', url: '/trpc/auth.login', headers: { 'content-type': 'application/json', 'content-length': '999999999999' }, payload: 'x' });
    expect(unread.statusCode).toBe(413);
  });

  it('a body sent in pieces, without its length, is counted as it arrives', async () => {
    const s = await server();
    const pieces = (bytes: number) => {
      const text = JSON.stringify(padded(bytes));
      const parts: Buffer[] = [];
      for (let at = 0; at < text.length; at += 64 * 1024) parts.push(Buffer.from(text.slice(at, at + 64 * 1024)));
      return s.app.inject({ method: 'POST', url: '/trpc/auth.login', headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' }, payload: Readable.from(parts) });
    };
    expect((await pieces(100_000)).statusCode).toBe(401);
    expect((await pieces(LIMITS.trpcBodyBytes - 200)).statusCode).toBe(401);
    expect((await pieces(LIMITS.trpcBodyBytes)).statusCode).toBe(413);
    expect((await pieces(3 * LIMITS.trpcBodyBytes)).statusCode).toBe(413);
  });

  it('a file call holds 50 MB, but only from someone who runs a System', async () => {
    expect(LIMITS.trpcFileBodyBytes).toBe(50 * 1024 * 1024);
    expect([...FILE_PROCEDURES].sort()).toEqual(['entity.importClass', 'entity.importTalents', 'system.import', 'translation.importFile']);
    const s = await server();
    const file = { data: { padding: 'x'.repeat(2 * LIMITS.trpcBodyBytes) } };
    const inputs: Record<string, unknown> = {
      'system.import': file,
      'translation.importFile': { systemId: s.systemId, ...file },
      'entity.importTalents': { systemId: s.systemId, dryRun: true, ...file },
      'entity.importClass': { systemId: s.systemId, dryRun: true, ...file },
    };
    for (const procedure of FILE_PROCEDURES) {
      // The DM's file is read (and is not a file of that kind); a player's and a visitor's is not read.
      const dm = await s.call(s.dm, procedure, inputs[procedure]);
      expect({ procedure, status: dm.statusCode }).toEqual({ procedure, status: 400 });
      for (const c of [s.alice, null]) expect({ procedure, status: (await s.call(c, procedure, inputs[procedure])).statusCode }).toEqual({ procedure, status: 413 });
    }
    // In a batch the file call keeps its limit.
    const batch = (c: Client | null) =>
      s.app.inject({ method: 'POST', url: '/trpc/system.import,auth.setLanguage?batch=1', cookies: s.cookies(c), headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ 0: file, 1: { language: 'en' } }) });
    expect((await batch(s.alice)).statusCode).toBe(413);
    expect((await batch(s.dm)).json()[0].error.data.code).toBe('BAD_REQUEST');
    // Over 50 MB also the DM is refused, before the body is read.
    const huge = await s.app.inject({ method: 'POST', url: '/trpc/system.import', cookies: s.cookies(s.dm), headers: { 'content-type': 'application/json', 'content-length': String(LIMITS.trpcFileBodyBytes + 1) }, payload: 'x' });
    expect({ status: huge.statusCode, message: huge.json().error.message }).toEqual({ status: 413, message: 'This is too large to send: 50 MB at most.' });
    // A real export still imports over this route.
    const exported = await s.dm.system.export({ systemId: s.systemId });
    expect((await s.call(s.dm, 'system.import', { data: exported, mode: 'copy' })).statusCode).toBe(200);
  });

  it('a JSON body of a route outside tRPC holds 64 kB', async () => {
    expect(LIMITS.otherBodyBytes).toBe(64 * 1024);
    const s = await server();
    const id = (await s.app.inject({ method: 'POST', url: `/api/login-pictures/${s.systemId}?title=T`, cookies: s.cookies(s.dm), headers: { 'content-type': 'image/png' }, payload: Buffer.from('PICTURE') })).json().id as string;
    const retitle = (body: unknown) => s.app.inject({ method: 'PATCH', url: `/api/login-picture/${id}`, cookies: s.cookies(s.dm), payload: body as object });
    expect((await retitle({ title: 'New' })).statusCode).toBe(200);
    expect((await retitle({ title: 'New', padding: 'x'.repeat(LIMITS.otherBodyBytes) })).statusCode).toBe(413);
  });

  it('the data of a link holds 100 kB as it is stored', async () => {
    expect(LIMITS.linkDataBytes).toBe(100 * 1024);
    const { dm, systemId } = await world([]);
    const a = (await dm.entity.create({ systemId, typeKey: 'note', name: 'A' })).id;
    const b = (await dm.entity.create({ systemId, typeKey: 'note', name: 'B' })).id;
    const LONG = 'PAYLOAD_TOO_LARGE: This is too long to save: 100 kB at most.';
    const text = (bytes: number) => 'x'.repeat(bytes);
    expect(await said(dm.entity.link({ fromId: a, kind: 'mentions', toId: b, data: { note: text(LIMITS.linkDataBytes) } }))).toBe(LONG);
    const { id } = await dm.entity.link({ fromId: a, kind: 'mentions', toId: b, data: { note: text(60_000) } });
    // Key by key the data cannot grow past the limit either.
    expect(await said(dm.entity.updateLink({ linkId: id, data: { more: text(60_000) } }))).toBe(LONG);
    expect(await said(dm.entity.updateLink({ linkId: id, data: { more: text(30_000) } }))).toBe('OK');
    expect(await said(dm.entity.updateLink({ linkId: id, data: { note: null, more: text(90_000) } }))).toBe('OK');
    const stored = (await dm.entity.links({ id: a })).find((l) => l.id === id)!;
    expect(Object.keys(stored.data)).toEqual(['more']);
  });
});

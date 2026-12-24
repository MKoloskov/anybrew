import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { LIMITS } from '../src/limits';
import { SECURITY_HEADERS } from '../src/security-headers';
import { securityWorld, type SecurityWorld } from './security-world';
import { testDir } from './tmp';

// Task F30: the real server, built by `buildApp` as server.ts builds it and called with `app.inject`.
// Security-review.md could only read these places: the live connection, the cookie flags, the static files.

let w: SecurityWorld;
let root: string;
let dataDir: string;
let webDist: string;
const apps: { close: () => Promise<unknown> }[] = [];
const PAGE = '<p>THE APP PAGE</p>';

beforeAll(async () => {
  w = await securityWorld();
  root = testDir('security-app-');
  dataDir = path.join(root, 'data');
  webDist = path.join(root, 'web', 'dist');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(webDist, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(webDist, 'index.html'), PAGE);
  fs.writeFileSync(path.join(webDist, 'assets', 'app.js'), 'console.log("ASSET")');
  // Things outside the built web app that must never be served.
  fs.writeFileSync(path.join(dataDir, 'anybrew.db'), 'SECRET-DATABASE');
  fs.mkdirSync(path.join(dataDir, 'uploads'));
  fs.writeFileSync(path.join(dataDir, 'uploads', 'x.png'), 'SECRET-UPLOAD');
  fs.writeFileSync(path.join(root, 'web', 'secret.txt'), 'SECRET-NEXT-TO-DIST');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'SECRET-ABOVE');
});
afterAll(async () => {
  for (const a of apps.splice(0)) await a.close();
  await w.close();
  fs.rmSync(root, { recursive: true, force: true });
});

async function real(options: { production?: boolean; logger?: false | { level: string; stream: { write: (line: string) => void } } } = {}) {
  const app = await buildApp({
    db: w.db,
    dataDir,
    webDist,
    cookieName: 'sid',
    production: options.production ?? false,
    logger: (options.logger ?? false) as never,
  });
  apps.push(app);
  return app;
}

describe('the live connection of the real server', () => {
  const host = 'anybrew.test';
  const refusal = async (headers: Record<string, string>, system = w.S) => {
    const app = await real();
    const res = await app.inject({ method: 'GET', url: `/api/live?system=${system}`, headers: { host, connection: 'upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers } });
    return { status: res.statusCode, body: res.body };
  };

  it('refuses a visitor without a login, a page of another site, and someone who is not a member', async () => {
    const mine = { cookie: `sid=${w.who.bob.token()}`, origin: `http://${host}` };
    expect(await refusal({ origin: `http://${host}` })).toEqual({ status: 401, body: '{"error":"Log in first"}' });
    expect(await refusal({ cookie: mine.cookie, origin: 'http://evil.example' })).toEqual({ status: 403, body: '{"error":"Forbidden"}' });
    expect(await refusal({ cookie: mine.cookie })).toEqual({ status: 403, body: '{"error":"Forbidden"}' });
    // Not a member of the System, or a System that does not exist: the same answer.
    const notFound = { status: 404, body: '{"error":"Not found"}' };
    expect(await refusal({ cookie: `sid=${w.who.zed.token()}`, origin: mine.origin })).toEqual(notFound);
    expect(await refusal({ cookie: `sid=${w.who.dave.token()}`, origin: mine.origin })).toEqual(notFound);
    expect(await refusal(mine, 'no-such-system-000000')).toEqual(notFound);
  });

  it('accepts a member of the System from a page of the same site', async () => {
    const app = await real();
    await app.ready();
    const ws = await app.injectWS(`/api/live?system=${w.S}`, { headers: { host, origin: `http://${host}`, cookie: `sid=${w.who.bob.token()}` } });
    const pong = new Promise<string>((resolve) => ws.once('message', (data) => resolve(String(data))));
    ws.send('ping');
    expect(await pong).toBe('pong');
    ws.terminate();
  });
});

describe('the session cookie of the real server', () => {
  const login = async (production: boolean) => {
    const app = await real({ production });
    const res = await app.inject({ method: 'POST', url: '/trpc/auth.login', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ username: 'dm', password: 'dm-password' }) });
    expect(res.statusCode).toBe(200);
    const header = res.headers['set-cookie'];
    return [header].flat().join('; ');
  };

  it('is not readable by scripts, not sent from other sites, and sent over HTTPS only in production', async () => {
    const dev = await login(false);
    expect(dev).toMatch(/^sid=/);
    expect(dev).toContain('HttpOnly');
    expect(dev).toMatch(/SameSite=Lax/i);
    expect(dev).toContain('Path=/');
    expect(dev).not.toMatch(/Secure/i);

    const site = await login(true);
    expect(site).toContain('HttpOnly');
    expect(site).toMatch(/SameSite=Lax/i);
    expect(site).toMatch(/Secure/i);
    expect(site).toMatch(/Max-Age=\d+/i);
  });
});

describe('the static files of the real server', () => {
  it('serve the web app and its files, and the app page for an unknown address', async () => {
    const app = await real();
    expect((await app.inject({ method: 'GET', url: '/' })).body).toBe(PAGE);
    expect((await app.inject({ method: 'GET', url: '/assets/app.js' })).body).toBe('console.log("ASSET")');
    for (const url of ['/some/page', '/campaigns/abc/entries', '/assets/missing.js']) {
      const res = await app.inject({ method: 'GET', url });
      expect({ url, status: res.statusCode, body: res.body }).toEqual({ url, status: 200, body: PAGE });
    }
    // What belongs to the server stays an error, not a page.
    for (const url of ['/api/nothing', '/trpc/nothing']) expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
  });

  it('give nothing from outside web/dist: no path out of it, no file of the data folder', async () => {
    const app = await real();
    const urls = [
      '/../secret.txt', '/../../secret.txt', '/%2e%2e/secret.txt', '/%2e%2e/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%2f..%2fsecret.txt', '/%2e%2e%2fsecret.txt',
      '/assets/../../secret.txt', '/assets/%2e%2e/%2e%2e/secret.txt', '/assets/..%5c..%5csecret.txt', '/..%5csecret.txt', '/%252e%252e/secret.txt', '/.%2e/secret.txt', '/%c0%ae%c0%ae/secret.txt',
      '/../data/anybrew.db', '/../../data/anybrew.db', '/%2e%2e/data/anybrew.db', '/data/anybrew.db', '/anybrew.db', '/uploads/x.png', '/data/uploads/x.png', '/../data/uploads/x.png', '/%00', '/index.html%00.txt',
    ];
    for (const url of urls) {
      const res = await app.inject({ method: 'GET', url });
      expect({ url, leaked: /SECRET/.test(res.body) }).toEqual({ url, leaked: false });
      // Either the app page or a refusal (the static plugin answers 403 to a path that leaves its folder).
      expect({ url, ok: [200, 400, 403, 404].includes(res.statusCode) && (res.statusCode !== 200 || res.body === PAGE) }).toEqual({ url, ok: true });
    }
  });
});

describe('every answer of the real server', () => {
  it('carries the security headers: pages, files, errors, tRPC and the routes outside it', async () => {
    const app = await real();
    const dm = { sid: w.who.dm.token() };
    const calls: { method: 'GET' | 'POST'; url: string; cookies?: Record<string, string> }[] = [
      { method: 'GET', url: '/' },
      { method: 'GET', url: '/assets/app.js' },
      { method: 'GET', url: '/some/page' },
      { method: 'GET', url: '/../secret.txt' },
      { method: 'GET', url: '/api/nothing' },
      { method: 'GET', url: '/api/login-pictures' },
      { method: 'GET', url: `/api/export/${w.S}`, cookies: dm },
      { method: 'GET', url: `/api/export/${w.S}` },
      { method: 'GET', url: `/api/live?system=${w.S}` },
      { method: 'GET', url: '/trpc/auth.status' },
      { method: 'GET', url: '/trpc/no.such.procedure' },
      { method: 'POST', url: '/trpc/auth.logout' },
    ];
    for (const c of calls) {
      const res = await app.inject({ method: c.method, url: c.url, cookies: c.cookies, headers: c.method === 'POST' ? { 'content-type': 'application/json' } : {}, payload: c.method === 'POST' ? '{}' : undefined });
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect({ call: `${c.method} ${c.url}`, name, value: res.headers[name] }).toEqual({ call: `${c.method} ${c.url}`, name, value });
    }
  });
});

describe('a lockout in the log of the real server', () => {
  it('writes one line, with the name and the address and without the password, however often it is tried after', async () => {
    const lines: string[] = [];
    const app = await real({ logger: { level: 'warn', stream: { write: (line: string) => lines.push(line) } } });
    const address = '203.0.113.77';
    const password = 'PASSWORD-THAT-MUST-NOT-BE-LOGGED';
    const tryLogin = (username: string) =>
      app.inject({ method: 'POST', url: '/trpc/auth.login', remoteAddress: address, headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ username, password }) });

    for (let i = 1; i < LIMITS.loginFailures; i++) await tryLogin('erin');
    expect(lines).toEqual([]);
    await tryLogin('erin'); // the tenth failure closes the name and the address
    expect(lines).toHaveLength(1);
    for (let i = 0; i < 5; i++) expect((await tryLogin('erin')).statusCode).toBe(429);
    expect(lines).toHaveLength(1);

    const line = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(line.level).toBe(40); // warn
    expect(line).toMatchObject({ lockout: 'login', limit: 'name and address', name: 'erin', address });
    expect(lines[0]).not.toContain(password);
    // Nothing of the request but the name and the address is in it.
    expect(lines[0]).not.toMatch(/payload|body|headers|cookie/i);
  });
});

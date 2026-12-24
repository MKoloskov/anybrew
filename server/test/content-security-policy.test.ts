import fastifyStatic from '@fastify/static';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import Fastify, { type FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb, type DB } from '../src/db';
import { appRouter } from '../src/router';
import { CONTENT_SECURITY_POLICY, registerSecurityHeaders } from '../src/security-headers';
import type { Ctx } from '../src/trpc';
import { testDir } from './tmp';

// Task F29: the content security policy is on every answer of the server: the pages of the web app
// (static files and the index.html of every app address) and the API. The server is set up here
// the way server/src/server.ts does it, with the headers, tRPC and the built web app.

let db: DB;
let dir: string;
let app: FastifyInstance;
beforeAll(async () => {
  db = openDb(':memory:');
  dir = testDir('csp-');
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><head><script src="/theme.js"></script></head><body></body></html>');
  fs.writeFileSync(path.join(dir, 'theme.js'), '(function () {})();');
  app = Fastify();
  registerSecurityHeaders(app);
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router: appRouter, createContext: (): Ctx => ({ db, token: null, user: null, setSession: () => {} }) },
  });
  await app.register(fastifyStatic, { root: dir });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/trpc') || req.url.startsWith('/api')) return reply.code(404).send({ error: 'Not found' });
    return reply.sendFile('index.html');
  });
});
afterAll(async () => {
  await app.close();
  db.$client.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The policy as a map from directive to its sources. */
function parse(header: unknown): Record<string, string[]> {
  expect(typeof header).toBe('string');
  return Object.fromEntries(
    String(header)
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .filter((words) => words[0])
      .map(([name, ...sources]) => [name!, sources]),
  );
}

describe('the content security policy', () => {
  it('is on an HTML page, a script of the app, an app address, an API answer and a missing API address', async () => {
    for (const url of ['/', '/theme.js', '/s/some-system/characters/abc', '/trpc/auth.status', '/api/no-such-route']) {
      const res = await app.inject({ method: 'GET', url });
      expect({ url, policy: res.headers['content-security-policy'] }).toEqual({ url, policy: CONTENT_SECURITY_POLICY });
    }
    const page = await app.inject({ method: 'GET', url: '/s/some-system' });
    expect(page.headers['content-type']).toContain('text/html');
    const api = await app.inject({ method: 'GET', url: '/trpc/auth.status' });
    expect(api.headers['content-type']).toContain('application/json');
  });

  it('allows the site itself and nothing from outside', () => {
    expect(parse(CONTENT_SECURITY_POLICY)).toEqual({
      'default-src': ["'self'"],
      // No inline script, no eval, no style element added by a script.
      'script-src': ["'self'"],
      'style-src': ["'self'"],
      // data: for the background of index.css, blob: for the previews of pictures before an upload.
      'img-src': ["'self'", 'data:', 'blob:'],
      'font-src': ["'self'"],
      // The API and the WebSocket /api/live, at the site's own address.
      'connect-src': ["'self'"],
      'frame-src': ["'none'"],
      'frame-ancestors': ["'none'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
    });
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe|\*|https?:/);
  });

  it('matches the web app: no inline script in index.html', () => {
    const html = fs.readFileSync(path.resolve(import.meta.dirname, '../../web/index.html'), 'utf8');
    // Every script element of the page loads a file of the site.
    for (const tag of html.match(/<script\b[^>]*>/g) ?? []) expect(tag).toMatch(/\ssrc="\/[^/]/);
    expect(html).not.toMatch(/<style\b|\sstyle=|\son\w+=/i);
  });
});

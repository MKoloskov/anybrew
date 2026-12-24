import type { FastifyInstance } from 'fastify';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Transform } from 'node:stream';
import { userFromToken } from './auth';
import type { DB } from './db';
import { FILE_PROCEDURES, LIMITS, sizeText } from './limits';
import { runsASystem } from './routers/system';

// The part of the limits (task F27) that belongs to the web server: whose word about the visitor's
// address is believed, and how large the body of a tRPC call may be.

type Resolve = (name: string) => Promise<string[]>;
const byDns: Resolve = async (name) => (await lookup(name, { all: true })).map((a) => a.address);
/** How often the address of a proxy that is named by its host name is asked again. */
const RESOLVE_EVERY_MS = 30_000;

/**
 * Whom the server believes about the address of a visitor: the value for Fastify's `trustProxy`.
 *
 * Without a proxy (the owner's PC, the tests) the setting is empty and the answer is `false`: the
 * address is the one the connection comes from, and an `X-Forwarded-For` header is ignored, because
 * any visitor can send one.
 *
 * On the site the app is reached through Caddy, so every connection comes from Caddy and the
 * visitor's address is what Caddy writes into `X-Forwarded-For`. The setting (`TRUST_PROXY`) names
 * exactly that proxy: addresses, ranges (`10.0.0.0/8`) or host names (`caddy`), separated by commas.
 * A host name is asked from DNS at the start and every 30 seconds after, because a container gets
 * its address when it starts. A header from anyone else is still ignored. "Everyone" and a number
 * of hops cannot be set: both would believe a header from whoever connects.
 */
export function trustedProxy(setting: string | undefined, resolve: Resolve = byDns): false | ((address: string) => boolean) {
  const parts = (setting ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return false;

  const fixed: [string, number | null][] = [];
  const names: string[] = [];
  for (const part of parts) {
    const [address = '', prefix, ...rest] = part.split('/');
    const bits = prefix === undefined ? null : Number(prefix);
    const max = isIP(address) === 4 ? 32 : 128;
    if (isIP(address) && rest.length === 0 && (bits === null || (/^\d+$/.test(prefix!) && bits <= max))) fixed.push([address, bits]);
    else if (prefix === undefined && /^(?=.*[a-z])[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(part) && !/^(true|false|on|off|yes|no)$/i.test(part)) names.push(part);
    else throw new Error(`TRUST_PROXY: "${part}" is not an address, a range or a host name. Name the proxy in front of the app, for example "caddy".`);
  }

  const build = (resolved: string[]) => {
    const list = new BlockList();
    for (const [address, bits] of fixed) {
      const family = isIP(address) === 4 ? 'ipv4' : 'ipv6';
      if (bits === null) list.addAddress(address, family);
      else list.addSubnet(address, bits, family);
    }
    for (const address of resolved) if (isIP(address)) list.addAddress(address, isIP(address) === 4 ? 'ipv4' : 'ipv6');
    return list;
  };
  let trusted = build([]);
  if (names.length > 0) {
    const refresh = async () => {
      // A name that does not answer now (the proxy starts after the app) is simply not trusted yet.
      const found = await Promise.all(names.map((name) => resolve(name).catch(() => [] as string[])));
      trusted = build(found.flat());
    };
    void refresh();
    setInterval(() => void refresh(), RESOLVE_EVERY_MS).unref();
  }
  return (address) => isIP(address) !== 0 && trusted.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6');
}

/** The procedures of a tRPC address: `/trpc/a.b,c.d?batch=1` holds two. Null for any other address. */
function proceduresOf(url: string, prefix: string): string[] | null {
  if (!url.startsWith(`${prefix}/`)) return null;
  const path = url.slice(prefix.length + 1).split('?')[0]!;
  try {
    return decodeURIComponent(path).split(',');
  } catch {
    return [path];
  }
}

const TOO_LARGE = (limit: number) => `This is too large to send: ${sizeText(limit)} at most.`;

/**
 * The size of a tRPC call. Register it before the tRPC plugin.
 *
 * A call may be `LIMITS.trpcBodyBytes` long. Only a call that carries a file (FILE_PROCEDURES), from
 * someone who is logged in and runs a System, may be `LIMITS.trpcFileBodyBytes` long: who sends it
 * is asked before the body is read, as for the ZIP import. Fastify's own limit of the route is that
 * larger number; the smaller one is held here, per request.
 */
export function registerBodyLimits(app: FastifyInstance, db: DB, cookieName: string, prefix = '/trpc') {
  app.addHook('onRoute', (route) => {
    if (route.url.startsWith(`${prefix}/`)) route.bodyLimit = LIMITS.trpcFileBodyBytes;
  });

  const limitOf = (procedures: string[], cookies: Record<string, string | undefined>) => {
    if (!procedures.some((p) => FILE_PROCEDURES.includes(p))) return LIMITS.trpcBodyBytes;
    const user = userFromToken(db, cookies[cookieName] ?? undefined);
    return user && runsASystem(db, user.id) ? LIMITS.trpcFileBodyBytes : LIMITS.trpcBodyBytes;
  };
  const limits = new WeakMap<object, number>();

  // A body whose length is told in advance is refused before it is read, in the form of a tRPC
  // error, so the web app shows these words.
  app.addHook('onRequest', async (req, reply) => {
    const procedures = req.method === 'POST' ? proceduresOf(req.url, prefix) : null;
    if (!procedures) return;
    const limit = limitOf(procedures, req.cookies);
    limits.set(req, limit);
    if (!(Number(req.headers['content-length'] ?? 0) > limit)) return;
    const error = { error: { message: TOO_LARGE(limit), code: -32013, data: { code: 'PAYLOAD_TOO_LARGE', httpStatus: 413 } } };
    const batch = (req.query as { batch?: string }).batch !== undefined;
    return reply.code(413).send(batch ? procedures.map(() => error) : error);
  });

  // A body sent in pieces, without its length, is counted as it arrives.
  app.addHook('preParsing', async (req, _reply, payload) => {
    const limit = limits.get(req);
    if (limit === undefined || req.headers['content-length'] !== undefined) return payload;
    let seen = 0;
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        seen += chunk.length;
        if (seen > limit) done(Object.assign(new Error(TOO_LARGE(limit)), { statusCode: 413 }));
        else done(null, chunk);
      },
    });
    return payload.pipe(counted);
  });
}

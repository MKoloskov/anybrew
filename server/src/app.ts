import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { SESSION_MAX_AGE_SECONDS, userFromToken } from './auth';
import type { DB } from './db';
import { registerArchiveRoutes } from './archive';
import { registerFileRoutes } from './files';
import { registerLive } from './live-updates';
import { LIMITS } from './limits';
import { LOGIN_PICTURES_FOLDER, registerLoginPictureRoutes } from './login-pictures';
import { registerBodyLimits, trustedProxy } from './request-limits';
import { appRouter, type AppRouter } from './router';
import { registerSecurityHeaders } from './security-headers';
import type { Ctx } from './trpc';

// The whole web server, built and not started (task F30): server.ts reads the environment, opens the
// database, calls this and listens; the security tests call it and use `app.inject`.

export type AppOptions = {
  db: DB;
  /** The folder of the database file: the pictures and the login pictures are kept next to it. */
  dataDir: string;
  /** The built web app; served when the folder exists. */
  webDist: string;
  cookieName: string;
  /** The value of TRUST_PROXY (request-limits.ts); empty on the PC. */
  trustProxy?: string;
  /** True on the site: the session cookie is then only sent over HTTPS. */
  production: boolean;
  /** Fastify's logger; the server logs at `warn`. */
  logger?: FastifyServerOptions['logger'];
  /** Called for every route as it is registered; the tests use it to list the routes. */
  onRoute?: (route: { method: string | string[]; url: string }) => void;
};

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { db, dataDir, webDist, cookieName, production } = options;

  // The sizes and the trusted proxy are task F27: limits.ts holds the numbers, request-limits.ts the rules.
  // TRUST_PROXY is empty on the PC and names Caddy on the site (deploy/compose.yml).
  const app = Fastify({
    logger: options.logger ?? { level: 'warn' },
    bodyLimit: LIMITS.otherBodyBytes,
    trustProxy: trustedProxy(options.trustProxy),
    routerOptions: { maxParamLength: 5000 },
  });
  if (options.onRoute) app.addHook('onRoute', options.onRoute);
  await app.register(cookie);
  registerBodyLimits(app, db, cookieName);
  // Live updates: a WebSocket at /api/live that tells the open pages what to ask for again (task D1).
  // Registered before the routes, so that it sees every one of them.
  await registerLive(app, db, cookieName);
  registerSecurityHeaders(app);

  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: ({ req, res }): Ctx => {
        const token = req.cookies[cookieName] ?? null;
        return {
          db,
          token,
          user: userFromToken(db, token ?? undefined),
          ip: req.ip,
          log: req.log,
          setSession: (next) => {
            if (next)
              res.setCookie(cookieName, next, {
                httpOnly: true,
                sameSite: 'lax',
                secure: production,
                path: '/',
                maxAge: SESSION_MAX_AGE_SECONDS,
              });
            else res.clearCookie(cookieName, { path: '/' });
          },
        };
      },
      onError: ({ error, path: procedure }) => {
        if (error.code === 'INTERNAL_SERVER_ERROR') app.log.error({ procedure, err: error }, 'request failed');
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });

  const uploads = path.join(dataDir, 'uploads');
  registerFileRoutes(app, db, cookieName, uploads);
  registerArchiveRoutes(app, db, cookieName, uploads);
  registerLoginPictureRoutes(app, db, cookieName, path.join(dataDir, LOGIN_PICTURES_FOLDER));

  // In production the built web app is served by this same process.
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/trpc') || req.url.startsWith('/api')) return reply.code(404).send({ error: 'Not found' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}

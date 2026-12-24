import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, asc, eq, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import fs from 'node:fs';
import path from 'node:path';
import { userFromToken } from './auth';
import type { DB } from './db';
import { loginPictures } from './db/schema';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from './images';
import { countUpload, uploadRefusal } from './limits';
import { viewerFor } from './trpc';

export { LOGIN_PICTURES_FOLDER } from './backup-uploads';

// The pictures of the login page (PLAN.md 11.5, task V7). The login page is open to anyone who has
// the address of the site, so these are the only pictures served without a login. A DM puts them
// here on purpose; they have their own table and their own folder, and this address serves nothing
// else: no row of `files` or `request_files`, and nothing from the uploads folder.

/** Most login pictures one System may hold. */
export const MAX_LOGIN_PICTURES = 20;
/** Longest title of a login picture. */
export const MAX_LOGIN_TITLE = 120;

const ID = /^[\w-]{10,40}$/;

/** A title as it is stored: plain text on one line. Null when it is not a text or too long. */
function cleanTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const title = value.replace(/\s+/g, ' ').trim();
  return title.length <= MAX_LOGIN_TITLE ? title : null;
}

export function registerLoginPictureRoutes(app: FastifyInstance, db: DB, cookieName: string, dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  // The picture routes of files.ts register the same body readers; whichever comes first does it.
  for (const mime of Object.keys(IMAGE_TYPES))
    if (!app.hasContentTypeParser(mime))
      app.addContentTypeParser(mime, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  const userOf = (cookies: Record<string, string | undefined>) => userFromToken(db, cookies[cookieName] ?? undefined);
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'Not found' });
  const diskPath = (row: { id: string; mime: string }) => path.join(dir, `${row.id}.${IMAGE_TYPES[row.mime]}`);
  /** True for a DM of the System. A player, a stranger and a System that does not exist are all false. */
  const isDm = (userId: string, systemId: string) => {
    try {
      return viewerFor(db, userId, systemId).role === 'dm';
    } catch {
      return false;
    }
  };
  const ofSystem = (systemId: string) =>
    db
      .select({ id: loginPictures.id, title: loginPictures.title })
      .from(loginPictures)
      .where(eq(loginPictures.systemId, systemId))
      .orderBy(asc(loginPictures.position), asc(loginPictures.createdAt))
      .all();

  // ---- Public: no login ----

  /** What the login page shows: id and title only. Nothing says which System or person a picture comes from. */
  app.get('/api/login-pictures', (_req, reply) =>
    reply.header('cache-control', 'no-store').send(
      db
        .select({ id: loginPictures.id, title: loginPictures.title })
        .from(loginPictures)
        .orderBy(asc(loginPictures.systemId), asc(loginPictures.position), asc(loginPictures.createdAt))
        .all(),
    ),
  );

  app.get('/api/login-picture/:id', (req, reply) => {
    const { id } = req.params as { id: string };
    const row = ID.test(id) ? db.select().from(loginPictures).where(eq(loginPictures.id, id)).get() : undefined;
    if (!row || !IMAGE_TYPES[row.mime] || !fs.existsSync(diskPath(row))) return notFound(reply);
    return reply
      .header('content-type', row.mime)
      .header('cache-control', 'public, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .send(fs.readFileSync(diskPath(row)));
  });

  // ---- The DM of a System manages its pictures. Everyone else gets "not found". ----

  app.get('/api/login-pictures/:systemId', (req, reply) => {
    const user = userOf(req.cookies);
    if (!user) return reply.code(401).send({ error: 'Log in first' });
    const { systemId } = req.params as { systemId: string };
    if (!isDm(user.id, systemId)) return notFound(reply);
    return reply.header('cache-control', 'no-store').send(ofSystem(systemId));
  });

  // Asked twice: before the body of the request is read (so only a DM's picture is taken in at all,
  // task F27) and again when the picture is stored.
  const NOT_A_PICTURE = 'Send a PNG, JPEG, WebP or GIF image';
  const mayAdd = (req: FastifyRequest) => {
    const refusal = (refused: number, error: string) => ({ refused, error });
    const user = userOf(req.cookies);
    if (!user) return refusal(401, 'Log in first');
    const { systemId } = req.params as { systemId: string };
    if (!isDm(user.id, systemId)) return refusal(404, 'Not found');
    const mime = String(req.headers['content-type'] ?? '').split(';')[0]!.trim();
    const extension = IMAGE_TYPES[mime];
    if (!extension) return refusal(400, NOT_A_PICTURE);
    const title = cleanTitle((req.query as { title?: unknown }).title ?? '');
    if (title === null) return refusal(400, `A title holds ${MAX_LOGIN_TITLE} characters at most`);
    const inSystem = eq(loginPictures.systemId, systemId);
    const { n, last } = db.select({ n: sql<number>`count(*)`, last: sql<number | null>`max(${loginPictures.position})` }).from(loginPictures).where(inSystem).get()!;
    if (n >= MAX_LOGIN_PICTURES) return refusal(400, `The login page holds ${MAX_LOGIN_PICTURES} pictures of a system at most`);
    const tooMany = uploadRefusal(db, user.id);
    if (tooMany) return refusal(429, tooMany);
    return { user, systemId, mime, extension, title, last };
  };
  const addFirst = async (req: FastifyRequest, reply: FastifyReply) => {
    const may = mayAdd(req);
    if ('refused' in may) return reply.code(may.refused).send({ error: may.error });
  };

  app.post('/api/login-pictures/:systemId', { onRequest: addFirst }, (req, reply) => {
    const may = mayAdd(req);
    if ('refused' in may) return reply.code(may.refused).send({ error: may.error });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return reply.code(400).send({ error: NOT_A_PICTURE });
    const { user, systemId, mime, extension, title, last } = may;

    const id = nanoid();
    fs.writeFileSync(path.join(dir, `${id}.${extension}`), req.body);
    db.insert(loginPictures)
      .values({ id, systemId, title, position: (last ?? -1) + 1, mime, size: req.body.length, createdBy: user.id, createdAt: Date.now() })
      .run();
    countUpload(db, user.id);
    return reply.send({ id, title });
  });

  /** The new order: every picture of the System, each once. */
  app.put('/api/login-pictures/:systemId/order', (req, reply) => {
    const user = userOf(req.cookies);
    if (!user) return reply.code(401).send({ error: 'Log in first' });
    const { systemId } = req.params as { systemId: string };
    if (!isDm(user.id, systemId)) return notFound(reply);
    const ids = (req.body as { ids?: unknown } | null)?.ids;
    const current = ofSystem(systemId).map((p) => p.id);
    if (!Array.isArray(ids) || ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every((id) => current.includes(id)))
      return reply.code(400).send({ error: 'Send every picture of the system once' });
    db.transaction((tx) => {
      ids.forEach((id: string, position) =>
        tx.update(loginPictures).set({ position }).where(and(eq(loginPictures.id, id), eq(loginPictures.systemId, systemId))).run(),
      );
    });
    return reply.send(ofSystem(systemId));
  });

  /** The picture `id` when the caller is a DM of its System. */
  const managed = (userId: string, id: string) => {
    const row = ID.test(id) ? db.select().from(loginPictures).where(eq(loginPictures.id, id)).get() : undefined;
    return row && isDm(userId, row.systemId) ? row : undefined;
  };

  app.patch('/api/login-picture/:id', (req, reply) => {
    const user = userOf(req.cookies);
    if (!user) return reply.code(401).send({ error: 'Log in first' });
    const row = managed(user.id, (req.params as { id: string }).id);
    if (!row) return notFound(reply);
    const title = cleanTitle((req.body as { title?: unknown } | null)?.title);
    if (title === null) return reply.code(400).send({ error: `A title holds ${MAX_LOGIN_TITLE} characters at most` });
    db.update(loginPictures).set({ title }).where(eq(loginPictures.id, row.id)).run();
    return reply.send({ id: row.id, title });
  });

  app.delete('/api/login-picture/:id', (req, reply) => {
    const user = userOf(req.cookies);
    if (!user) return reply.code(401).send({ error: 'Log in first' });
    const row = managed(user.id, (req.params as { id: string }).id);
    if (!row) return notFound(reply);
    db.delete(loginPictures).where(eq(loginPictures.id, row.id)).run();
    fs.rmSync(diskPath(row), { force: true });
    return reply.send({ ok: true });
  });
}

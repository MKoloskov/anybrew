import type { FastifyInstance } from 'fastify';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import fs from 'node:fs';
import path from 'node:path';
import { userFromToken } from './auth';
import type { DB } from './db';
import { files, requestFiles } from './db/schema';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_WAITING_PICTURES, WAITING_PICTURE_MS } from './images';
import { attachImage, canSeeFile, fieldAccess, GALLERY_MAX, galleryOf } from './routers/entity';
import { visibleRequestFile } from './routers/request';
import { viewerFor } from './trpc';

// Uploaded images. They are stored as files next to the database and served only to people
// who may see a field that holds them, through the same visibility rules as everything else.

export function registerFileRoutes(app: FastifyInstance, db: DB, cookieName: string, uploadsDir: string) {
  fs.mkdirSync(uploadsDir, { recursive: true });
  for (const mime of Object.keys(IMAGE_TYPES))
    app.addContentTypeParser(mime, { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_req, body, done) => done(null, body));

  const userOf = (cookies: Record<string, string | undefined>) => userFromToken(db, cookies[cookieName] ?? undefined);

  app.post('/api/upload', (req, reply) => {
    const user = userOf(req.cookies);
    if (!user) return reply.code(401).send({ error: 'Log in first' });
    const { entityId, fieldId } = req.query as { entityId?: string; fieldId?: string };
    const mime = String(req.headers['content-type'] ?? '').split(';')[0]!.trim();
    const extension = IMAGE_TYPES[mime];
    if (!entityId || !fieldId || !extension || !Buffer.isBuffer(req.body))
      return reply.code(400).send({ error: 'Send a PNG, JPEG, WebP or GIF image' });

    const access = fieldAccess(db, user.id, entityId, fieldId);
    // A field the caller cannot see or edit answers exactly like one that does not exist.
    // Nothing is uploaded into a field that only marks pictures of a gallery (`of`).
    if (!access || !access.canEdit || access.field.of || (access.field.type !== 'image' && access.field.type !== 'gallery'))
      return reply.code(404).send({ error: 'Not found' });
    if (access.field.type === 'gallery' && galleryOf(access.field, access.row.values).length >= GALLERY_MAX)
      return reply.code(400).send({ error: `A gallery holds ${GALLERY_MAX} pictures at most` });

    const id = nanoid();
    fs.writeFileSync(path.join(uploadsDir, `${id}.${extension}`), req.body);
    attachImage(db, access.row, fieldId, user.id, { id, mime, size: req.body.length });
    return reply.send({ id });
  });

  app.get('/api/file/:id', (req, reply) => {
    const user = userOf(req.cookies);
    const { id } = req.params as { id: string };
    const file = user && /^[\w-]{10,40}$/.test(id) ? db.select().from(files).where(eq(files.id, id)).get() : undefined;
    const allowed = !!file && !!user && canSeeFile(db, user.id, file);
    const diskPath = file ? path.join(uploadsDir, `${file.id}.${IMAGE_TYPES[file.mime]}`) : '';
    if (!file || !allowed || !fs.existsSync(diskPath)) return reply.code(404).send({ error: 'Not found' });
    return reply
      .header('content-type', file.mime)
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .send(fs.readFileSync(diskPath));
  });

  // Pictures of request messages (PLAN.md 10.4). They have their own table and their own address,
  // because the rule for who may see them is another one: the request's player and the DMs.

  /**
   * A picture for a message that is about to be sent. Any member of the System may upload one;
   * it is served to nobody until request.create or request.reply attaches it to a message.
   */
  app.post('/api/request-upload', (req, reply) => {
    const user = userOf(req.cookies);
    if (!user) return reply.code(401).send({ error: 'Log in first' });
    const { systemId } = req.query as { systemId?: string };
    const mime = String(req.headers['content-type'] ?? '').split(';')[0]!.trim();
    const extension = IMAGE_TYPES[mime];
    if (!systemId || !extension || !Buffer.isBuffer(req.body))
      return reply.code(400).send({ error: 'Send a PNG, JPEG, WebP or GIF image' });
    try {
      viewerFor(db, user.id, systemId);
    } catch {
      return reply.code(404).send({ error: 'Not found' });
    }

    // A send that failed halfway leaves pictures that belong to no message. The uploader's old ones
    // are removed here, and only so many may wait at once, so nobody fills the disk this way.
    const waiting = and(eq(requestFiles.createdBy, user.id), isNull(requestFiles.messageId));
    const now = Date.now();
    for (const old of db.select().from(requestFiles).where(and(waiting, lt(requestFiles.createdAt, now - WAITING_PICTURE_MS))).all()) {
      db.delete(requestFiles).where(and(eq(requestFiles.id, old.id), isNull(requestFiles.messageId))).run();
      fs.rmSync(path.join(uploadsDir, `${old.id}.${IMAGE_TYPES[old.mime]}`), { force: true });
    }
    if (db.select({ n: sql<number>`count(*)` }).from(requestFiles).where(waiting).get()!.n >= MAX_WAITING_PICTURES)
      return reply.code(429).send({ error: 'Too many pictures are waiting to be sent. Send your message, or try again tomorrow.' });

    const id = nanoid();
    fs.writeFileSync(path.join(uploadsDir, `${id}.${extension}`), req.body);
    db.insert(requestFiles).values({ id, systemId, messageId: null, mime, size: req.body.length, createdBy: user.id, createdAt: now }).run();
    return reply.send({ id });
  });

  app.get('/api/request-file/:id', (req, reply) => {
    const user = userOf(req.cookies);
    const { id } = req.params as { id: string };
    const file = user && /^[\w-]{1,64}$/.test(id) ? visibleRequestFile(db, user.id, id) : undefined;
    const diskPath = file ? path.join(uploadsDir, `${file.id}.${IMAGE_TYPES[file.mime]}`) : '';
    if (!file || !fs.existsSync(diskPath)) return reply.code(404).send({ error: 'Not found' });
    return reply
      .header('content-type', file.mime)
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .send(fs.readFileSync(diskPath));
  });
}

import path from 'node:path';
import { buildApp } from './app';
import { openDb } from './db';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_FILE = process.env.DB_FILE ?? path.resolve(import.meta.dirname, '../data/anybrew.db');

// The set-up of the server is in app.ts (task F30); this file only reads the environment and listens.
const app = await buildApp({
  db: openDb(DB_FILE),
  dataDir: path.dirname(DB_FILE),
  webDist: path.resolve(import.meta.dirname, '../../web/dist'),
  cookieName: 'sid',
  trustProxy: process.env.TRUST_PROXY,
  production: process.env.NODE_ENV === 'production',
});

await app.listen({ port: PORT, host: HOST });
console.log(`AnyBrew server on http://${HOST}:${PORT}  (database: ${DB_FILE})`);

// Copies the live database to data/backups with a timestamp and keeps the newest 30 copies,
// and copies new uploaded pictures into data/backups/uploads (shared by all copies, never pruned),
// and the pictures of the login page into data/backups/login-pictures in the same way.
// Safe to run while the server is running: SQLite's backup API takes a consistent snapshot.
// Run: npm run backup. `npm run backup:copy` does the same and then copies the result off the repository.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { LOGIN_PICTURES_FOLDER, mirrorUploads } from './backup-uploads';

export const KEEP = 30;
export const defaultDbFile = () => process.env.DB_FILE ?? path.resolve(import.meta.dirname, '../data/anybrew.db');
export const defaultBackupDir = (dbFile: string) => process.env.BACKUP_DIR ?? path.join(path.dirname(dbFile), 'backups');

/** Keeps the newest `keep` timestamped copies (`anybrew-<time>.db`) in `dir`. */
export function pruneCopies(dir: string, keep = KEEP) {
  const old = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('anybrew-') && f.endsWith('.db'))
    .sort()
    .reverse()
    .slice(keep);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
}

/** Writes one backup and returns where it went and how many pictures were new. */
export async function writeBackup(dbFile = defaultDbFile(), dir = defaultBackupDir(dbFile)) {
  if (!fs.existsSync(dbFile)) throw new Error(`No database at ${dbFile}`);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `anybrew-${stamp}.db`);

  const db = new Database(dbFile, { readonly: true });
  await db.backup(target);
  db.close();
  pruneCopies(dir);

  // Pictures after the database, so every picture the copy lists is already on disk.
  const pictures = mirrorUploads(path.join(path.dirname(dbFile), 'uploads'), path.join(dir, 'uploads'));
  const loginPictures = mirrorUploads(path.join(path.dirname(dbFile), LOGIN_PICTURES_FOLDER), path.join(dir, LOGIN_PICTURES_FOLDER));
  return { target, dir, pictures, loginPictures };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  try {
    const { target, dir, pictures, loginPictures } = await writeBackup();
    console.log(`Backup written: ${target}`);
    console.log(`Pictures copied: ${pictures} new, into ${path.join(dir, 'uploads')}`);
    console.log(`Login page pictures copied: ${loginPictures} new, into ${path.join(dir, LOGIN_PICTURES_FOLDER)}`);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}

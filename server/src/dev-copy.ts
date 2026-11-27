// Starts the app for the current branch on a copy of the live data, so an unmerged migration never
// touches the live database. The copy lives in data/branches/<branch>/ and is made once, from the
// live database and its pictures; later runs keep working on it. `-- --fresh` makes a new copy.
// It runs on its own ports (web 5174, server 3002), so it can run next to the live app on main.
// Run from the repository folder: npm run dev:copy   (or: npm run dev:copy -- --fresh)
import Database from 'better-sqlite3';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { LOGIN_PICTURES_FOLDER, mirrorUploads } from './backup-uploads';
import { currentBranch, LIVE_DB_FILE } from './db/live-guard';

const WEB_PORT = 5174;
const API_PORT = 3002;
const fresh = process.argv.includes('--fresh');

const branch = currentBranch() ?? 'no-git';
const folderName = branch.replace(/[^\w.-]+/g, '-');
const dataDir = path.resolve(import.meta.dirname, '../data/branches', folderName);
const dbFile = path.join(dataDir, 'anybrew.db');
const liveUploads = path.join(path.dirname(LIVE_DB_FILE), 'uploads');

if (fresh && fs.existsSync(dataDir)) {
  fs.rmSync(dataDir, { recursive: true });
  console.log(`Removed the old copy for "${branch}".`);
}

if (!fs.existsSync(dbFile)) {
  fs.mkdirSync(dataDir, { recursive: true });
  if (fs.existsSync(LIVE_DB_FILE)) {
    // SQLite's backup API takes a consistent snapshot, even while the live app is running.
    const live = new Database(LIVE_DB_FILE, { readonly: true });
    await live.backup(dbFile);
    live.close();
    const pictures =
      mirrorUploads(liveUploads, path.join(dataDir, 'uploads')) +
      mirrorUploads(path.join(path.dirname(LIVE_DB_FILE), LOGIN_PICTURES_FOLDER), path.join(dataDir, LOGIN_PICTURES_FOLDER));
    console.log(`Copied the live database and ${pictures} pictures for branch "${branch}" into ${dataDir}`);
  } else {
    console.log(`No live database yet; branch "${branch}" starts empty in ${dataDir}`);
  }
} else {
  console.log(`Using the existing copy for branch "${branch}" in ${dataDir} (add -- --fresh for a new one).`);
}

const repoRoot = path.resolve(import.meta.dirname, '../..');
const children: ChildProcess[] = [];
const run = (label: string, args: string[], env: Record<string, string>) => {
  // On Windows npm is a .cmd file, which needs a shell to start. The arguments are fixed words.
  const child = spawn(`npm ${args.join(' ')}`, { cwd: repoRoot, env: { ...process.env, ...env }, stdio: 'inherit', shell: true });
  child.on('exit', (code) => {
    console.log(`${label} stopped (${code ?? 'killed'}).`);
    for (const other of children) if (other !== child) other.kill();
    process.exitCode = code ?? 0;
  });
  children.push(child);
};

run('server', ['run', 'dev', '-w', 'server'], { DB_FILE: dbFile, PORT: String(API_PORT) });
run('web', ['run', 'dev', '-w', 'web', '--', '--port', String(WEB_PORT), '--strictPort'], { API_PORT: String(API_PORT) });
console.log(`\nBranch "${branch}" on a copy of the data: http://localhost:${WEB_PORT}  (close this window to stop)\n`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => children.forEach((c) => c.kill()));

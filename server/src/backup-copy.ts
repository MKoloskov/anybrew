// Nightly backup on the owner's PC: writes a backup (as `npm run backup`) and then copies the whole
// backups folder, database copies and pictures, to a folder outside the repository.
// The target is X:\Campaign Manager\backups next to the repository, unless a folder is given:
//   npm run backup:copy                 or   npm run backup:copy -- "E:\Other folder"
// Only new or changed files are copied; the target keeps the newest 30 timestamped copies, like the
// source, and never loses a picture. Each run adds one line to backup-log.txt in the target.
// The Windows scheduled task that runs it every night is set up by scripts\install-backup-task.ps1.
import fs from 'node:fs';
import path from 'node:path';
import { LOGIN_PICTURES_FOLDER, mirrorUploads } from './backup-uploads';
import { pruneCopies, writeBackup } from './backup';

const target = path.resolve(process.argv[2] ?? path.resolve(import.meta.dirname, '../../../backups'));
const log = (line: string) => {
  fs.mkdirSync(target, { recursive: true });
  fs.appendFileSync(path.join(target, 'backup-log.txt'), `${new Date().toISOString()}  ${line}\n`);
  console.log(line);
};

/** Copies the database copies at the top of `from` that `to` does not have yet (or has with another size). */
function mirrorCopies(from: string, to: string): number {
  let copied = 0;
  for (const name of fs.readdirSync(from)) {
    const source = path.join(from, name);
    // Only finished database copies; the -wal and -shm files of an open database are left out.
    if (!name.endsWith('.db') || !fs.statSync(source).isFile()) continue;
    const dest = path.join(to, name);
    if (fs.existsSync(dest) && fs.statSync(dest).size === fs.statSync(source).size) continue;
    fs.copyFileSync(source, `${dest}.part`);
    fs.renameSync(`${dest}.part`, dest);
    copied++;
  }
  return copied;
}

try {
  const { target: written, dir } = await writeBackup();
  fs.mkdirSync(target, { recursive: true });
  const copies = mirrorCopies(dir, target);
  pruneCopies(target);
  const pictures =
    mirrorUploads(path.join(dir, 'uploads'), path.join(target, 'uploads')) +
    mirrorUploads(path.join(dir, LOGIN_PICTURES_FOLDER), path.join(target, LOGIN_PICTURES_FOLDER));
  log(`OK  ${path.basename(written)}; copied ${copies} database copies and ${pictures} pictures to ${target}`);
} catch (e) {
  log(`FAILED  ${(e as Error).message}`);
  process.exit(1);
}

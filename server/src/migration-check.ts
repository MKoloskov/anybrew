// Numbering of migrations, checked in CI (task F15).
//   npm run migrations:check -w server
// Two numbered lists: the table migrations in server/drizzle (+ meta/_journal.json and meta/NNNN_snapshot.json),
// and the schema changes in src/schemas/versions.ts. Both must be consecutive, and a branch must continue
// what origin/main has: nothing of main changed, nothing inserted before its end.
// (`schema:check` already checks the order of the versions in the list and the schema fingerprints; this adds
// the table migrations, repeated numbers, and the comparison with main.)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { schemaMigrations } from './schemas/versions';

export const VERSIONS_FILE = 'server/src/schemas/versions.ts';
export const DRIZZLE_DIR = 'server/drizzle';
const JOURNAL = `${DRIZZLE_DIR}/meta/_journal.json`;

export type JournalEntry = { idx: number; tag: string; [k: string]: unknown };
/** The table migrations as they are on disk (or in a git tree): file name → content, for the .sql files and the snapshots. */
export type DrizzleState = {
  sql: Record<string, string>; // '0000_far_psylocke.sql' → text
  snapshots: Record<string, string>; // '0000_snapshot.json' → text
  journal: JournalEntry[];
};

const lf = (s: string) => s.replace(/\r\n/g, '\n');

/** Checks consecutive-from-0000, repeats, and that .sql files, journal entries and snapshots match each other. */
export function checkTableMigrations(state: DrizzleState): string[] {
  const errors: string[] = [];
  const sqlNames = Object.keys(state.sql).sort();
  const num = (name: string) => /^(\d{4})_/.exec(name)?.[1];

  // .sql files: numbers
  const byNumber = new Map<string, string[]>();
  for (const name of sqlNames) {
    const n = num(name);
    if (n === undefined) {
      errors.push(`${DRIZZLE_DIR}/${name}: the name does not start with a four-digit number (NNNN_name.sql).`);
      continue;
    }
    byNumber.set(n, [...(byNumber.get(n) ?? []), name]);
  }
  for (const [n, names] of byNumber)
    if (names.length > 1) errors.push(`${DRIZZLE_DIR}: the migration number ${n} is used more than once: ${names.join(', ')}.`);
  const numbers = [...byNumber.keys()].map(Number).sort((a, b) => a - b);
  // only the first gap is reported (the rest follows from it)
  const gap = numbers.findIndex((n, i) => n !== i);
  if (gap >= 0) errors.push(`${DRIZZLE_DIR}: the .sql files are not consecutive from 0000: expected ${String(gap).padStart(4, '0')} but found ${String(numbers[gap]).padStart(4, '0')}.`);

  // journal
  state.journal.forEach((e, i) => {
    if (e.idx !== i) errors.push(`${JOURNAL}: entry ${i} has idx ${e.idx}; idx must run 0, 1, 2… in order.`);
  });
  const tags = state.journal.map((e) => e.tag);
  const seen = new Set<string>();
  for (const t of tags) {
    if (seen.has(t)) errors.push(`${JOURNAL}: the tag "${t}" appears more than once.`);
    seen.add(t);
  }
  const sqlTags = new Set(sqlNames.map((n) => n.replace(/\.sql$/, '')));
  for (const t of tags) if (!sqlTags.has(t)) errors.push(`${JOURNAL}: the entry "${t}" has no file ${DRIZZLE_DIR}/${t}.sql.`);
  for (const t of sqlTags) if (!seen.has(t)) errors.push(`${DRIZZLE_DIR}/${t}.sql: the file has no entry in ${JOURNAL}.`);
  state.journal.forEach((e, i) => {
    const want = String(i).padStart(4, '0');
    if (!e.tag.startsWith(`${want}_`)) errors.push(`${JOURNAL}: entry ${i} is "${e.tag}" but should start with ${want}_.`);
  });

  // snapshots: one NNNN_snapshot.json per migration
  const snapNames = Object.keys(state.snapshots).sort();
  const snapNumbers = new Map<string, string[]>();
  for (const name of snapNames) {
    const n = /^(\d{4})_snapshot\.json$/.exec(name)?.[1];
    if (n === undefined) errors.push(`${DRIZZLE_DIR}/meta/${name}: the name is not NNNN_snapshot.json.`);
    else snapNumbers.set(n, [...(snapNumbers.get(n) ?? []), name]);
  }
  for (const n of byNumber.keys())
    if (!snapNumbers.has(n)) errors.push(`${DRIZZLE_DIR}/meta/${n}_snapshot.json: missing, but ${byNumber.get(n)![0]} exists.`);
  for (const n of snapNumbers.keys())
    if (!byNumber.has(n)) errors.push(`${DRIZZLE_DIR}/meta/${n}_snapshot.json: the snapshot has no ${DRIZZLE_DIR}/${n}_*.sql file.`);
  return errors;
}

/** The versions of `schemaMigrations`, in list order. Must be 1, 2, 3… */
export function checkSchemaVersions(versions: number[]): string[] {
  const errors: string[] = [];
  const seen = new Set<number>();
  versions.forEach((v, i) => {
    if (seen.has(v)) errors.push(`${VERSIONS_FILE}: the version ${v} appears more than once (entry ${i + 1} of the list).`);
    seen.add(v);
  });
  const expectedSeq = versions.map((_, i) => i + 1);
  const firstBad = versions.findIndex((v, i) => v !== expectedSeq[i]);
  if (firstBad >= 0 && !errors.length)
    errors.push(`${VERSIONS_FILE}: the versions are not consecutive from 1: entry ${firstBad + 1} has version ${versions[firstBad]}, expected ${firstBad + 1}.`);
  else if (firstBad >= 0)
    errors.push(`${VERSIONS_FILE}: the versions are not consecutive from 1 (${versions.join(', ')}).`);
  return errors;
}

/** The text between the brackets of `export const schemaMigrations … = [ … ]`, or null if it is not found. */
export function extractMigrationsBody(source: string): string | null {
  const m = /export\s+const\s+schemaMigrations\b[^=]*=\s*\[/.exec(source);
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 1;
  for (let i = start; i < source.length; i++) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') i = source.indexOf('\n', i) < 0 ? source.length : source.indexOf('\n', i);
    else if (c === '/' && source[i + 1] === '*') i = source.indexOf('*/', i + 2) < 0 ? source.length : source.indexOf('*/', i + 2) + 1;
    else if (c === "'" || c === '"' || c === '`') {
      for (i++; i < source.length && source[i] !== c; i++) if (source[i] === '\\') i++;
    } else if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') {
      if (--depth === 0) return source.slice(start, i);
    }
  }
  return null;
}

const trimList = (body: string) => lf(body).trimEnd().replace(/,$/, '').trimEnd();

/** Is the list of `main` still there, unchanged and in the same order, with new entries only after it? */
export function checkSchemaListAgainstMain(main: { source: string; versions: number[] }, branch: { source: string; versions: number[] }): string[] {
  const errors: string[] = [];
  const mainBody = extractMigrationsBody(main.source);
  const branchBody = extractMigrationsBody(branch.source);
  if (mainBody === null || branchBody === null) {
    return [`${VERSIONS_FILE}: cannot find "export const schemaMigrations … = [" in the ${mainBody === null ? 'file of origin/main' : 'file on the branch'}, so it cannot be compared.`];
  }
  const mainV = main.versions;
  if (branch.versions.length < mainV.length || mainV.some((v, i) => branch.versions[i] !== v)) {
    errors.push(
      `${VERSIONS_FILE}: the schema changes of origin/main (versions ${mainV.join(', ') || 'none'}) are not at the start of the list on the branch (versions ${branch.versions.join(', ') || 'none'}). Entries may only be added after the last one of main.`,
    );
  }
  const a = trimList(mainBody);
  const b = trimList(branchBody);
  if (!b.startsWith(a)) {
    errors.push(`${VERSIONS_FILE}: an entry that exists on origin/main was changed, moved or has a new entry inserted before it. The text of the list on main must stay as it is; add new entries only after the last one.`);
  } else {
    const rest = b.slice(a.length);
    if (a && rest && !/^\s*,/.test(rest)) errors.push(`${VERSIONS_FILE}: the last entry of origin/main was changed (the list continues without a comma after it).`);
  }
  return errors;
}

/** Every migration file, journal entry and snapshot of `main` is on the branch, unchanged; new ones only come after. */
export function checkDrizzleAgainstMain(main: DrizzleState, branch: DrizzleState): string[] {
  const errors: string[] = [];
  const compareFiles = (kind: string, dir: string, m: Record<string, string>, b: Record<string, string>) => {
    for (const name of Object.keys(m).sort()) {
      if (!(name in b)) errors.push(`${dir}/${name}: exists on origin/main but is missing or renamed on the branch (${kind}).`);
      else if (lf(m[name] ?? '') !== lf(b[name] ?? '')) errors.push(`${dir}/${name}: exists on origin/main but its content was changed on the branch (${kind}).`);
    }
  };
  compareFiles('table migration', DRIZZLE_DIR, main.sql, branch.sql);
  compareFiles('migration snapshot', `${DRIZZLE_DIR}/meta`, main.snapshots, branch.snapshots);
  main.journal.forEach((e, i) => {
    const b = branch.journal[i];
    if (!b) errors.push(`${JOURNAL}: entry ${i} ("${e.tag}") exists on origin/main but is missing on the branch.`);
    else if (JSON.stringify(e) !== JSON.stringify(b)) errors.push(`${JOURNAL}: entry ${i} was "${e.tag}" on origin/main but is ${JSON.stringify(b.tag)} / changed on the branch.`);
  });
  // new migrations must be numbered after the last one of main
  const lastMain = Math.max(-1, ...Object.keys(main.sql).map((n) => Number(n.slice(0, 4))));
  for (const name of Object.keys(branch.sql))
    if (!(name in main.sql) && Number(name.slice(0, 4)) <= lastMain)
      errors.push(`${DRIZZLE_DIR}/${name}: a new migration must come after the last one of origin/main (${String(lastMain).padStart(4, '0')}), not before or at it.`);
  return errors;
}

// ---- reading from disk and from git ---------------------------------------------------------------------------------

const repoRoot = path.resolve(import.meta.dirname, '../..');
const git = (...args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

function readDrizzleFromDisk(): DrizzleState {
  const dir = path.join(repoRoot, DRIZZLE_DIR);
  const sql: Record<string, string> = {};
  const snapshots: Record<string, string> = {};
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.sql')) sql[f] = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const f of fs.readdirSync(path.join(dir, 'meta'))) if (f !== '_journal.json') snapshots[f] = fs.readFileSync(path.join(dir, 'meta', f), 'utf8');
  const journal = (JSON.parse(fs.readFileSync(path.join(repoRoot, JOURNAL), 'utf8')) as { entries: JournalEntry[] }).entries;
  return { sql, snapshots, journal };
}

function readDrizzleFromGit(ref: string): DrizzleState {
  const files = git('ls-tree', '-r', '--name-only', ref, '--', DRIZZLE_DIR).split('\n').filter(Boolean);
  const sql: Record<string, string> = {};
  const snapshots: Record<string, string> = {};
  for (const f of files) {
    const name = path.posix.basename(f);
    if (f === JOURNAL) continue;
    if (f.endsWith('.sql')) sql[name] = git('show', `${ref}:${f}`);
    else if (f.startsWith(`${DRIZZLE_DIR}/meta/`)) snapshots[name] = git('show', `${ref}:${f}`);
  }
  const journal = (JSON.parse(git('show', `${ref}:${JOURNAL}`)) as { entries: JournalEntry[] }).entries;
  return { sql, snapshots, journal };
}

/** The versions of the list in a versions.ts text, read by importing a copy of it (as a file URL: a Windows path is no import address). */
async function versionsOfSource(source: string): Promise<number[]> {
  const dir = path.join(repoRoot, 'server/src/schemas');
  const file = path.join(dir, `.versions-main-${process.pid}.ts`);
  fs.writeFileSync(file, source);
  try {
    const mod = (await import(`${pathToFileURL(file).href}?t=${Date.now()}`)) as { schemaMigrations: { version: number }[] };
    return mod.schemaMigrations.map((m) => m.version);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function main() {
  const ref = 'origin/main';
  const errors: string[] = [];
  const branchDrizzle = readDrizzleFromDisk();
  const branchVersions = schemaMigrations.map((m) => m.version);

  errors.push(...checkTableMigrations(branchDrizzle));
  errors.push(...checkSchemaVersions(branchVersions));

  let mainOk = true;
  try {
    git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  } catch {
    mainOk = false;
  }
  if (!mainOk) {
    console.log(`NOTE: ${ref} cannot be read (no such ref; run "git fetch origin main" first). Part 3, the comparison with main, is SKIPPED.`);
  } else {
    errors.push(...checkDrizzleAgainstMain(readDrizzleFromGit(ref), branchDrizzle));
    const mainSource = git('show', `${ref}:${VERSIONS_FILE}`);
    const branchSource = fs.readFileSync(path.join(repoRoot, VERSIONS_FILE), 'utf8');
    errors.push(...checkSchemaListAgainstMain({ source: mainSource, versions: await versionsOfSource(mainSource) }, { source: branchSource, versions: branchVersions }));
  }

  if (errors.length) {
    console.log(`Migration numbering is broken (${errors.length}):\n`);
    for (const e of errors) console.log(`- ${e}`);
    process.exit(1);
  }
  console.log(`Migration numbering is fine: ${branchDrizzle.journal.length} table migrations, ${branchVersions.length} schema changes${mainOk ? `, both continue ${ref}` : ' (not compared with main)'}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) void main();

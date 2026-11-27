import fs from 'node:fs';
import path from 'node:path';

// The live database on this PC. Only `main` may open it: a branch can carry a table migration or a
// schema change that is not merged yet, and once such a change has run, `main` refuses to start on
// that database ("newer version of the app"). Branches work on a copy: `npm run dev:copy`.

export const LIVE_DB_FILE = path.resolve(import.meta.dirname, '../../data/anybrew.db');
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** The checked-out branch of the repository, or null when there is no repository. */
export function currentBranch(repoRoot = REPO_ROOT): string | null {
  try {
    let gitDir = path.join(repoRoot, '.git');
    // In a git worktree `.git` is a file that points at the real folder.
    if (fs.statSync(gitDir).isFile()) {
      const pointer = fs.readFileSync(gitDir, 'utf8').match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
      if (!pointer) return null;
      gitDir = path.resolve(repoRoot, pointer);
    }
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    // A detached HEAD is not `main` either, so it counts as a branch of its own.
    return head.match(/^ref:\s*refs\/heads\/(.+)$/)?.[1] ?? 'detached HEAD';
  } catch {
    return null;
  }
}

/**
 * Throws when `file` is the live database and the code is not on `main`.
 * Off for the production server (no repository there) and when ANYBREW_ALLOW_LIVE_DB=1 is set.
 */
export function guardLiveDb(file: string, branch: string | null = currentBranch()) {
  if (file === ':memory:' || path.resolve(file) !== LIVE_DB_FILE) return;
  if (process.env.NODE_ENV === 'production' || process.env.ANYBREW_ALLOW_LIVE_DB === '1') return;
  if (branch === null || branch === 'main') return;
  throw new Error(
    `Refusing to open the live database from branch "${branch}": an unmerged migration would change it for good.\n` +
      'Start this branch on a copy of the data with: npm run dev:copy\n' +
      '(Switch to main to work on the live data. ANYBREW_ALLOW_LIVE_DB=1 skips this check.)',
  );
}

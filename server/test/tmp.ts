import fs from 'node:fs';
import path from 'node:path';

// Test folders live in the repository's ignored data folder, not the system temp folder:
// on the owner's Windows PC the system temp folder is on a drive where project files are forbidden (CLAUDE.md Rule 5).
export const TMP_ROOT = path.resolve(import.meta.dirname, '../data/test-tmp');

/** A new, empty folder inside TMP_ROOT whose name starts with `prefix`. The test removes it. */
export function testDir(prefix: string): string {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TMP_ROOT, prefix));
}

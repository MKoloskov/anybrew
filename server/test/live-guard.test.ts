import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { currentBranch, guardLiveDb, LIVE_DB_FILE } from '../src/db/live-guard';
import { testDir } from './tmp';

// Task F14: a branch never opens the live database; it works on a copy (npm run dev:copy).
describe('live database guard', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('lets main open the live database', () => {
    expect(() => guardLiveDb(LIVE_DB_FILE, 'main')).not.toThrow();
  });

  it('refuses the live database on any other branch, a detached HEAD included', () => {
    delete process.env.NODE_ENV;
    delete process.env.ANYBREW_ALLOW_LIVE_DB;
    expect(() => guardLiveDb(LIVE_DB_FILE, 'f11-ci')).toThrow('npm run dev:copy');
    expect(() => guardLiveDb(LIVE_DB_FILE, 'detached HEAD')).toThrow('Refusing');
  });

  it('lets a branch open any other database: a copy, a test file, memory', () => {
    const copy = path.resolve(path.dirname(LIVE_DB_FILE), 'branches/f11-ci/anybrew.db');
    expect(() => guardLiveDb(copy, 'f11-ci')).not.toThrow();
    expect(() => guardLiveDb(':memory:', 'f11-ci')).not.toThrow();
  });

  it('is off in production, without a repository, and when asked', () => {
    process.env.NODE_ENV = 'production';
    expect(() => guardLiveDb(LIVE_DB_FILE, 'f11-ci')).not.toThrow();
    delete process.env.NODE_ENV;
    expect(() => guardLiveDb(LIVE_DB_FILE, null)).not.toThrow();
    process.env.ANYBREW_ALLOW_LIVE_DB = '1';
    expect(() => guardLiveDb(LIVE_DB_FILE, 'f11-ci')).not.toThrow();
  });

  it('reads the branch from .git, also in a worktree', () => {
    // Inside the repository's data folder. currentBranch reads only this folder's own .git, never a parent's.
    const repo = testDir('anybrew-git-');
    try {
      expect(currentBranch(repo)).toBeNull();
      fs.mkdirSync(path.join(repo, '.git'));
      fs.writeFileSync(path.join(repo, '.git/HEAD'), 'ref: refs/heads/u4b-request-pictures\n');
      expect(currentBranch(repo)).toBe('u4b-request-pictures');
      fs.writeFileSync(path.join(repo, '.git/HEAD'), '4bb2c5a0000000000000000000000000000000aa\n');
      expect(currentBranch(repo)).toBe('detached HEAD');

      const worktree = path.join(repo, 'wt');
      fs.mkdirSync(path.join(repo, 'real-git'));
      fs.mkdirSync(worktree);
      fs.writeFileSync(path.join(repo, 'real-git/HEAD'), 'ref: refs/heads/main\n');
      fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: ../real-git\n');
      expect(currentBranch(worktree)).toBe('main');
    } finally {
      fs.rmSync(repo, { recursive: true });
    }
  });
});

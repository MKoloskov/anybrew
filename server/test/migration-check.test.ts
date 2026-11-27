import { describe, expect, it } from 'vitest';
import {
  checkDrizzleAgainstMain,
  checkSchemaListAgainstMain,
  checkSchemaVersions,
  checkTableMigrations,
  extractMigrationsBody,
  type DrizzleState,
} from '../src/migration-check';

const state = (n: number): DrizzleState => ({
  sql: Object.fromEntries(Array.from({ length: n }, (_, i) => [`${String(i).padStart(4, '0')}_m${i}.sql`, `create table t${i} (id integer);`])),
  snapshots: Object.fromEntries(Array.from({ length: n }, (_, i) => [`${String(i).padStart(4, '0')}_snapshot.json`, `{"i":${i}}`])),
  journal: Array.from({ length: n }, (_, i) => ({ idx: i, tag: `${String(i).padStart(4, '0')}_m${i}`, when: 1000 + i })),
});

describe('table migrations', () => {
  it('accepts a consecutive list', () => expect(checkTableMigrations(state(4))).toEqual([]));

  it('reports a gap', () => {
    const s = state(4);
    delete s.sql['0002_m2.sql'];
    const errors = checkTableMigrations(s);
    expect(errors.join('\n')).toMatch(/server\/drizzle: the \.sql files are not consecutive from 0000: expected 0002 but found 0003/);
  });

  it('reports a repeated number', () => {
    const s = state(3);
    s.sql['0001_other.sql'] = 'select 1;';
    expect(checkTableMigrations(s).join('\n')).toMatch(/migration number 0001 is used more than once: 0001_m1\.sql, 0001_other\.sql/);
  });

  it('reports a file without a journal entry', () => {
    const s = state(3);
    s.journal.pop();
    expect(checkTableMigrations(s)).toContain('server/drizzle/0002_m2.sql: the file has no entry in server/drizzle/meta/_journal.json.');
  });

  it('reports a journal entry without a file, and a missing snapshot', () => {
    const s = state(3);
    delete s.sql['0001_m1.sql'];
    delete s.snapshots['0002_snapshot.json'];
    const text = checkTableMigrations(s).join('\n');
    expect(text).toMatch(/_journal\.json: the entry "0001_m1" has no file/);
    expect(text).toMatch(/0002_snapshot\.json: missing/);
  });

  it('reports a snapshot without a migration', () => {
    const s = state(2);
    s.snapshots['0005_snapshot.json'] = '{}';
    expect(checkTableMigrations(s).join('\n')).toMatch(/0005_snapshot\.json: the snapshot has no server\/drizzle\/0005_\*\.sql file/);
  });
});

describe('schema versions', () => {
  it('accepts 1..n and an empty list', () => {
    expect(checkSchemaVersions([1, 2, 3])).toEqual([]);
    expect(checkSchemaVersions([])).toEqual([]);
  });
  it('reports a gap', () => expect(checkSchemaVersions([1, 3]).join()).toMatch(/versions\.ts: .*not consecutive from 1: entry 2 has version 3/));
  it('reports a repeat', () => expect(checkSchemaVersions([1, 2, 2]).join('\n')).toMatch(/version 2 appears more than once/));
});

const list = (entries: string[]) => `import x from 'y';\nexport const schemaMigrations: SchemaMigration[] = [\n${entries.map((e) => `  ${e},\n`).join('')}];\nexport const z = [1];\n`;
const e1 = `{ version: 1, date: '2026-01-01', what: 'a [b] }', ops: [] }`;
const e2 = `{ version: 2, date: '2026-01-02', what: 'b', ops: [{ op: 'remove', type: 't', id: 'x' }] }`;
const e3 = `{ version: 3, date: '2026-01-03', what: 'c', ops: [] }`;

describe('schema list against main', () => {
  const src = (entries: string[]) => ({ source: list(entries), versions: entries.map((_, i) => i + 1) });
  it('finds the list body even with brackets in strings', () => expect(extractMigrationsBody(list([e1]))).toContain(`'a [b] }'`));
  it('accepts the same list and a new entry at the end', () => {
    expect(checkSchemaListAgainstMain(src([e1, e2]), src([e1, e2]))).toEqual([]);
    expect(checkSchemaListAgainstMain(src([e1, e2]), src([e1, e2, e3]))).toEqual([]);
    expect(checkSchemaListAgainstMain(src([]), src([e1]))).toEqual([]);
  });
  it('reports a changed old entry', () => {
    const changed = e1.replace("what: 'a [b] }'", "what: 'changed'");
    expect(checkSchemaListAgainstMain(src([e1, e2]), src([changed, e2, e3])).join('\n')).toMatch(/versions\.ts: an entry that exists on origin\/main was changed/);
  });
  it('reports an entry inserted before the end', () => {
    const inserted = { source: list([e1, `{ version: 2, date: 'x', what: 'new', ops: [] }`, e2.replace('version: 2', 'version: 3')]), versions: [1, 2, 3] };
    const errors = checkSchemaListAgainstMain(src([e1, e2]), inserted).join('\n');
    expect(errors).toMatch(/not at the start of the list|was changed, moved or has a new entry inserted/);
  });
  it('reports a removed entry', () => expect(checkSchemaListAgainstMain(src([e1, e2]), src([e1])).join('\n')).toMatch(/not at the start of the list/));
});

describe('table migrations against main', () => {
  it('accepts the same state and new migrations at the end', () => {
    expect(checkDrizzleAgainstMain(state(3), state(3))).toEqual([]);
    expect(checkDrizzleAgainstMain(state(3), state(5))).toEqual([]);
  });
  it('reports a changed old migration', () => {
    const b = state(3);
    b.sql['0001_m1.sql'] += '\nalter table t1 add x text;';
    expect(checkDrizzleAgainstMain(state(3), b)).toEqual(['server/drizzle/0001_m1.sql: exists on origin/main but its content was changed on the branch (table migration).']);
  });
  it('ignores line endings', () => {
    const b = state(2);
    b.sql['0000_m0.sql'] = (b.sql['0000_m0.sql'] ?? '').replace(/;/g, ';\r\n');
    const m = state(2);
    m.sql['0000_m0.sql'] = (m.sql['0000_m0.sql'] ?? '').replace(/;/g, ';\n');
    expect(checkDrizzleAgainstMain(m, b)).toEqual([]);
  });
  it('reports a renamed migration and a changed journal entry', () => {
    const b = state(3);
    b.sql['0002_renamed.sql'] = b.sql['0002_m2.sql'] ?? '';
    delete b.sql['0002_m2.sql'];
    b.journal[2] = { idx: 2, tag: '0002_renamed', when: 1002 };
    const text = checkDrizzleAgainstMain(state(3), b).join('\n');
    expect(text).toMatch(/0002_m2\.sql: exists on origin\/main but is missing or renamed/);
    expect(text).toMatch(/_journal\.json: entry 2 was "0002_m2"/);
  });
  it('reports a new migration numbered before the end of main', () => {
    const b = state(3);
    b.sql['0001_late.sql'] = 'select 1;';
    expect(checkDrizzleAgainstMain(state(3), b).join('\n')).toMatch(/0001_late\.sql: a new migration must come after the last one of origin\/main \(0002\)/);
  });
});

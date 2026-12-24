import { describe, expect, it } from 'vitest';
import { changes, entities, links } from '../src/db/schema';
import { code, world, type Client } from './helpers';

// Handbooks (task M4): the handbook file with classes, features, spells and rules; its dry run, its
// import with entries left out, a second import, who may import, what a player receives on a
// handbook's page and an entry's page, a bad file, and the export and the copy.

const DM_ONLY = { all: false, players: [], parties: [] };

const handbookFile = () => ({
  format: 'anybrew-handbook',
  version: 1,
  name: 'M4 Book of Tests',
  description: '<p>A handbook for the tests.</p>',
  source: 'The test suite',
  edition: 'v1',
  classes: [
    {
      anybrew: 'class',
      name: 'M4 Warden',
      hitDie: 8,
      features: [
        { name: 'M4 Watchful', level: 1 },
        { name: 'M4 Stance', level: 2, options: [{ name: 'M4 Oak Stance' }, { name: 'M4 Ash Stance' }] },
      ],
    },
  ],
  features: [
    { name: 'M4 Alert', type: 'Feat', description: '<p>Never surprised.</p>', uses: 1, recharge: 'long rest' },
    { name: 'M4 Exhaustion', type: 'Mechanic', summary: 'Six levels.' },
  ],
  spells: [{ name: 'M4 Spark', circle: 0, range: '30 feet', description: '<p>A small spark.</p>' }],
  rules: [{ name: 'M4 Resting', text: '<p>Short and long rests.</p>' }],
});

const ENTRY_NAMES = ['M4 Alert', 'M4 Ash Stance', 'M4 Exhaustion', 'M4 Oak Stance', 'M4 Resting', 'M4 Spark', 'M4 Stance', 'M4 Warden', 'M4 Watchful'];

const counts = (w: Awaited<ReturnType<typeof world>>) => ({
  entities: w.db.select().from(entities).all().length,
  links: w.db.select().from(links).all().length,
  changes: w.db.select().from(changes).all().length,
});

async function imported(file = handbookFile()) {
  const w = await world(['alice']);
  const r = await w.dm.handbook.import({ systemId: w.systemId, data: file, dryRun: false });
  return { ...w, alice: w.players.alice!, handbookId: r.handbookId! };
}

/** The entries of a handbook's page as `c` receives them, by name. */
const listed = async (c: Client, id: string) => (await c.handbook.page({ id })).entries.map((e) => e.name);
const idOf = async (c: Client, systemId: string, typeKey: string, name: string) => (await c.entity.list({ systemId, typeKey })).find((e) => e.name === name)!.id;

describe('the handbook import', () => {
  it('a dry run lists every part with "new" and writes nothing; after the import it says "update"', async () => {
    const w = await world([]);
    const before = counts(w);
    const review = await w.dm.handbook.import({ systemId: w.systemId, data: handbookFile(), dryRun: true });
    expect(counts(w)).toEqual(before);
    expect(review).toMatchObject({ name: 'M4 Book of Tests', status: 'new', handbookId: null, source: 'The test suite', edition: 'v1' });
    expect(review.classes.map((c) => [c.key, c.status, c.features.map((f) => [f.key, f.status])])).toEqual([
      ['class|m4 warden', 'new', [['class|m4 warden||m4 watchful', 'new'], ['class|m4 warden||m4 stance', 'new']]],
    ]);
    expect(review.features.map((f) => [f.name, f.type, f.status])).toEqual([['M4 Alert', 'Feat', 'new'], ['M4 Exhaustion', 'Mechanic', 'new']]);
    expect(review.spells).toEqual([{ key: 'spell|m4 spark', name: 'M4 Spark', circle: 0, status: 'new' }]);
    expect(review.rules).toEqual([{ key: 'rule|m4 resting', name: 'M4 Resting', status: 'new' }]);

    await w.dm.handbook.import({ systemId: w.systemId, data: handbookFile(), dryRun: false });
    const again = await w.dm.handbook.import({ systemId: w.systemId, data: handbookFile(), dryRun: true });
    expect(again.status).toBe('update');
    expect([...again.classes, ...again.classes[0]!.features, ...again.features, ...again.spells, ...again.rules].every((e) => e.status === 'update')).toBe(true);
    expect(again.classes[0]!.features[1]!.options.map((o) => o.status)).toEqual(['update', 'update']);
  });

  it('creates the handbook and every part, each linked to the handbook once', async () => {
    const { dm, systemId, handbookId } = await imported();
    const handbook = await dm.entity.get({ id: handbookId });
    expect(handbook.typeKey).toBe('rule');
    expect(handbook.modules).toEqual(['handbook']);
    expect(handbook.values).toMatchObject({ body: '<p>A handbook for the tests.</p>', handbook_source: 'The test suite', handbook_edition: 'v1' });
    const page = await dm.handbook.page({ id: handbookId });
    expect(page.isHandbook).toBe(true);
    expect(page.entries.map((e) => e.name)).toEqual(ENTRY_NAMES);
    expect(Object.fromEntries(page.entries.map((e) => [e.name, e.group]))).toEqual({
      'M4 Alert': 'features', 'M4 Ash Stance': 'features', 'M4 Exhaustion': 'features', 'M4 Oak Stance': 'features', 'M4 Resting': 'rules',
      'M4 Spark': 'spells', 'M4 Stance': 'features', 'M4 Warden': 'classes', 'M4 Watchful': 'features',
    });
    expect(page.entries.find((e) => e.name === 'M4 Watchful')).toMatchObject({ ftype: 'Class feature', class: 'M4 Warden' });

    const alert = await dm.entity.get({ id: await idOf(dm, systemId, 'feature', 'M4 Alert') });
    expect(alert.values).toMatchObject({ ftype: 'Feat', uses: '1', recharge: 'long', description: '<p>Never surprised.</p>' });
    const spark = await dm.entity.get({ id: await idOf(dm, systemId, 'spell', 'M4 Spark') });
    expect(spark.values).toMatchObject({ circle: 0, range: '30 feet' });
    const resting = await dm.entity.get({ id: await idOf(dm, systemId, 'rule', 'M4 Resting') });
    expect(resting.values.body).toBe('<p>Short and long rests.</p>');
    expect(resting.modules).toEqual([]);
    // The class works as a class, and its options are tied to their ability.
    expect((await dm.entity.list({ systemId, typeKey: 'rule' })).find((r) => r.name === 'M4 Warden')).toMatchObject({ isClass: true, isHandbook: false });
    expect((await dm.entity.list({ systemId, typeKey: 'rule' })).find((r) => r.name === 'M4 Book of Tests')).toMatchObject({ isClass: false, isHandbook: true });
    const stance = await idOf(dm, systemId, 'feature', 'M4 Stance');
    expect((await dm.entity.links({ id: stance })).filter((l) => l.kind === 'option_of').map((l) => l.other.name).sort()).toEqual(['M4 Ash Stance', 'M4 Oak Stance']);
    // An entry's page names its handbook; its links hold the one link to it.
    expect((await dm.handbook.page({ id: spark.id })).handbooks).toEqual([{ id: handbookId, name: 'M4 Book of Tests', nameRu: null }]);
    expect((await dm.entity.links({ id: spark.id })).filter((l) => l.kind === 'in_handbook').map((l) => [l.direction, l.other.id])).toEqual([['out', handbookId]]);
    // Each link is a logged change of its entry.
    expect((await dm.entity.history({ id: spark.id })).some((c) => c.target === 'link')).toBe(true);
  });

  it('a second import of the same file doubles nothing and updates a changed text', async () => {
    const w = await imported();
    const { dm, systemId, handbookId } = w;
    const before = counts(w);
    const second = await dm.handbook.import({ systemId, data: handbookFile(), dryRun: false });
    expect(second.handbookId).toBe(handbookId);
    expect({ entities: counts(w).entities, links: counts(w).links }).toEqual({ entities: before.entities, links: before.links });

    const changed = handbookFile();
    changed.rules[0]!.text = '<p>Rests, changed.</p>';
    changed.features[0]!.description = '<p>Changed as well.</p>';
    await dm.handbook.import({ systemId, data: changed, dryRun: false });
    expect({ entities: counts(w).entities, links: counts(w).links }).toEqual({ entities: before.entities, links: before.links });
    expect((await dm.entity.get({ id: await idOf(dm, systemId, 'rule', 'M4 Resting') })).values.body).toBe('<p>Rests, changed.</p>');
    expect((await dm.entity.get({ id: await idOf(dm, systemId, 'feature', 'M4 Alert') })).values.description).toBe('<p>Changed as well.</p>');
    expect(await listed(dm, handbookId)).toEqual(ENTRY_NAMES);
    expect((await dm.entity.list({ systemId, typeKey: 'rule' })).filter((r) => r.name === 'M4 Book of Tests')).toHaveLength(1);
  });

  it('an entry left out is not written, and is not linked', async () => {
    const w = await world([]);
    const { dm, systemId } = w;
    const r = await dm.handbook.import({ systemId, data: handbookFile(), dryRun: false, skip: ['spell|m4 spark', 'class|m4 warden||m4 watchful', 'feature|m4 exhaustion'] });
    const names = await listed(dm, r.handbookId!);
    expect(names).toEqual(ENTRY_NAMES.filter((n) => !['M4 Spark', 'M4 Watchful', 'M4 Exhaustion'].includes(n)));
    expect((await dm.entity.list({ systemId, typeKey: 'spell' })).some((s) => s.name === 'M4 Spark')).toBe(false);
    expect((await dm.entity.list({ systemId, typeKey: 'feature' })).some((s) => s.name === 'M4 Watchful' || s.name === 'M4 Exhaustion')).toBe(false);
    // Leaving out a class leaves out its abilities.
    const other = await world([]);
    const r2 = await other.dm.handbook.import({ systemId: other.systemId, data: handbookFile(), dryRun: false, skip: ['class|m4 warden'] });
    expect(await listed(other.dm, r2.handbookId!)).toEqual(['M4 Alert', 'M4 Exhaustion', 'M4 Resting', 'M4 Spark']);
  });

  it('a player cannot import, and gets the refusal the class import gives', async () => {
    const w = await world(['alice']);
    const alice = w.players.alice!;
    const before = counts(w);
    expect(await code(alice.handbook.import({ systemId: w.systemId, data: handbookFile(), dryRun: true }))).toBe('FORBIDDEN');
    expect(await code(alice.handbook.import({ systemId: w.systemId, data: handbookFile(), dryRun: false }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.importClass({ systemId: w.systemId, data: handbookFile().classes[0], dryRun: false }))).toBe('FORBIDDEN');
    expect(counts(w)).toEqual(before);
  });

  it('a bad file is refused with nothing written', async () => {
    const w = await world([]);
    const before = counts(w);
    const bad = (change: (f: ReturnType<typeof handbookFile>) => unknown) => {
      const f = handbookFile();
      return change(f) ?? f;
    };
    const files: unknown[] = [
      { ...handbookFile(), format: 'anybrew-class' },
      { ...handbookFile(), version: 2 },
      bad((f) => void f.spells.push({ name: 'M4 Spark', circle: 1, range: '', description: '' })),
      bad((f) => void ((f.spells[0] as Record<string, unknown>).circle = 'three')),
      bad((f) => void ((f.spells[0] as Record<string, unknown>).no_such_field = 'x')),
      bad((f) => void ((f.features[0] as Record<string, unknown>).recharge = 'at dawn')),
      bad((f) => void ((f.classes[0] as Record<string, unknown>).spellsPrepared = 'many(')),
      // The last entry is bad: the ones before it are not written either.
      bad((f) => void f.rules.push({ name: 'M4 Too Long', text: 'x'.repeat(600_000) })),
    ];
    for (const data of files) {
      for (const dryRun of [true, false]) expect({ data, dryRun, code: await code(w.dm.handbook.import({ systemId: w.systemId, data, dryRun })) }).toMatchObject({ code: 'BAD_REQUEST' });
    }
    expect(counts(w)).toEqual(before);
    await expect(w.dm.handbook.import({ systemId: w.systemId, data: bad((f) => void ((f.spells[0] as Record<string, unknown>).circle = 'three')), dryRun: true })).rejects.toThrow(
      'Spell “M4 Spark”: Field “circle”',
    );
  });

  it('the class import keeps working and never takes a handbook of the same name for its class', async () => {
    const file = handbookFile();
    file.name = 'M4 Warden';
    const { dm, systemId, handbookId } = await imported(file);
    const rules = (await dm.entity.list({ systemId, typeKey: 'rule' })).filter((r) => r.name === 'M4 Warden');
    expect(rules.map((r) => [r.isClass, r.isHandbook]).sort()).toEqual([[false, true], [true, false]]);
    const review = await dm.entity.importClass({ systemId, data: file.classes[0], dryRun: true });
    expect(review.status).toBe('update');
    const { ruleId } = await dm.entity.importClass({ systemId, data: file.classes[0], dryRun: false });
    expect(ruleId).not.toBe(handbookId);
    expect(ruleId).toBe(rules.find((r) => r.isClass)!.id);
    // The handbook lists its class, not itself.
    expect(await listed(dm, handbookId)).toContain('M4 Warden');
    expect((await dm.handbook.page({ id: handbookId })).entries.find((e) => e.name === 'M4 Warden')!.id).toBe(ruleId);
  });
});

describe('what a reader receives', () => {
  it('a player sees on the handbook page only the entries they may see, and a DM-only handbook is not named on an entry page', async () => {
    const { dm, alice, systemId, handbookId } = await imported();
    const spark = await idOf(dm, systemId, 'spell', 'M4 Spark');
    const alert = await idOf(dm, systemId, 'feature', 'M4 Alert');
    // New entries get the audience of the class import: everyone.
    expect(await listed(alice, handbookId)).toEqual(ENTRY_NAMES);
    await dm.entity.setVisibility({ id: spark, audience: DM_ONLY });
    expect(await listed(alice, handbookId)).toEqual(ENTRY_NAMES.filter((n) => n !== 'M4 Spark'));
    expect(await listed(dm, handbookId)).toEqual(ENTRY_NAMES);
    expect(await code(alice.handbook.page({ id: spark }))).toBe('NOT_FOUND');
    expect((await alice.handbook.page({ id: alert })).handbooks.map((h) => h.name)).toEqual(['M4 Book of Tests']);

    await dm.entity.setVisibility({ id: handbookId, audience: DM_ONLY });
    expect(await code(alice.handbook.page({ id: handbookId }))).toBe('NOT_FOUND');
    expect(await alice.handbook.page({ id: alert })).toEqual({ isHandbook: false, entries: [], handbooks: [] });
    expect((await alice.entity.links({ id: alert })).filter((l) => l.kind === 'in_handbook')).toEqual([]);
    const text = JSON.stringify(await alice.handbook.page({ id: alert })) + JSON.stringify(await alice.entity.links({ id: alert }));
    expect(text).not.toContain(handbookId);
    expect(text).not.toContain('Book of Tests');
    expect((await dm.handbook.page({ id: alert })).handbooks.map((h) => h.name)).toEqual(['M4 Book of Tests']);
  });

  it('only the DM ties an entry to a handbook by hand, and only to a handbook', async () => {
    const { dm, alice, systemId, handbookId } = await imported();
    const own = (await alice.entity.create({ systemId, typeKey: 'character', name: 'M4 Hero' })).id;
    expect(await code(alice.entity.link({ fromId: own, kind: 'in_handbook', toId: handbookId }))).toBe('FORBIDDEN');
    const loose = (await dm.entity.create({ systemId, typeKey: 'feature', name: 'M4 Loose' })).id;
    const resting = await idOf(dm, systemId, 'rule', 'M4 Resting');
    expect(await code(dm.entity.link({ fromId: loose, kind: 'in_handbook', toId: resting }))).toBe('BAD_REQUEST');
    await dm.entity.link({ fromId: loose, kind: 'in_handbook', toId: handbookId });
    expect(await listed(dm, handbookId)).toContain('M4 Loose');
    expect((await dm.entity.links({ id: own })).filter((l) => l.kind === 'in_handbook')).toEqual([]);
  });
});

describe('export, copy and restore', () => {
  it('carry the handbook and its links', async () => {
    const { dm, systemId, handbookId } = await imported();
    const data = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));

    const other = await world([]);
    await other.dm.system.import({ data, mode: 'restore' });
    expect(await listed(other.dm, handbookId)).toEqual(ENTRY_NAMES);
    expect((await other.dm.entity.get({ id: handbookId })).modules).toEqual(['handbook']);

    const copy = await dm.system.import({ data, mode: 'copy' });
    const copied = (await dm.entity.list({ systemId: copy.systemId, typeKey: 'rule' })).find((r) => r.name === 'M4 Book of Tests')!;
    expect(copied.id).not.toBe(handbookId);
    expect(copied.isHandbook).toBe(true);
    const page = await dm.handbook.page({ id: copied.id });
    expect(page.entries.map((e) => e.name)).toEqual(ENTRY_NAMES);
    const originals = new Set((await dm.handbook.page({ id: handbookId })).entries.map((e) => e.id));
    expect(page.entries.some((e) => originals.has(e.id))).toBe(false);
    // A copied entry names the copied handbook; importing the file into the copy again doubles nothing.
    expect((await dm.handbook.page({ id: page.entries[0]!.id })).handbooks.map((h) => h.id)).toEqual([copied.id]);
    await dm.handbook.import({ systemId: copy.systemId, data: handbookFile(), dryRun: false });
    expect(await listed(dm, copied.id)).toEqual(ENTRY_NAMES);
  });
});

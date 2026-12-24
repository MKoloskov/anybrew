import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// Class abilities taken by hand (task C6): the Add panel of the DM, the DM-only rule for features,
// an ability given at several levels, undo, Progression History, `levels` in the class file.

const DM_ONLY = { all: false, players: [], parties: [] };

const wizardFile = {
  anybrew: 'class',
  name: 'C6 Wizard',
  hitDie: 6,
  saves: ['int', 'wis'],
  subclassTitle: 'Arcane Tradition',
  subclasses: ['Evoker', 'Diviner'],
  features: [
    { name: 'C6 Spellcasting', level: 1 },
    { name: 'C6 Arcane Recovery', level: 2 },
    { name: 'C6 Ability Score Improvement', levels: [4, 8, 12] },
    { name: 'C6 Signature Spell', level: 7, levels: [11, 7] },
    { name: 'C6 Spell Mastery', level: 18 },
    { name: 'C6 Sculpt Spells', level: 2, subclass: 'Evoker' },
    { name: 'C6 Overchannel', level: 14, subclass: 'Evoker' },
    { name: 'C6 Portent', level: 2, subclass: 'Diviner' },
  ],
};
const rogueFile = { anybrew: 'class', name: 'C6 Rogue', hitDie: 8, features: [{ name: 'C6 Sneak Attack', level: 1 }, { name: 'C6 Evasion', level: 7 }] };

type Offered = Awaited<ReturnType<Client['classAbility']['offered']>>;
/** A block of the panel in few words: "Name · level". */
const lines = (blocks: Offered['class'], classId: string) => blocks.find((b) => b.classId === classId)?.abilities.map((a) => `${a.name} · ${a.level}`);

async function setup() {
  const w = await world(['alice', 'bob']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const wizard = (await dm.entity.importClass({ systemId, data: wizardFile, dryRun: false })).ruleId!;
  const rogue = (await dm.entity.importClass({ systemId, data: rogueFile, dryRun: false })).ruleId!;
  const sheet = (await alice.entity.create({ systemId, typeKey: 'character', name: 'C6 Calissa' })).id;
  const classes = (value: unknown) => dm.entity.setField({ id: sheet, fieldId: 'classes', value });
  const featureId = async (name: string) => (await dm.entity.list({ systemId, typeKey: 'feature' })).find((f) => f.name === name)!.id;
  /** What the character has, as "Name · level gained", sorted. */
  const has = async (c: Client = dm) =>
    (await c.entity.links({ id: sheet }))
      .filter((l) => l.kind === 'has')
      .map((l) => `${l.other.name} · ${typeof l.data.level === 'number' ? l.data.level : '-'}`)
      .sort();
  return { ...w, alice, bob, wizard, rogue, sheet, classes, featureId, has };
}

describe('the class file with levels', () => {
  it('imports the levels of a feature given several times, and the same file again does not double anything', async () => {
    const { dm, systemId, featureId } = await setup();
    const review = await dm.entity.importClass({ systemId, data: wizardFile, dryRun: true });
    expect(review.features.find((f) => f.name === 'C6 Ability Score Improvement')).toMatchObject({ level: 4, levels: [4, 8, 12], status: 'update' });
    expect(review.features.find((f) => f.name === 'C6 Signature Spell')).toMatchObject({ level: 7, levels: [7, 11] });
    expect(review.features.find((f) => f.name === 'C6 Spellcasting')).toMatchObject({ level: 1, levels: [1] });

    const asi = await dm.entity.get({ id: await featureId('C6 Ability Score Improvement') });
    // The Level gained stays, and is the first of the levels.
    expect(asi.values).toMatchObject({ tier: 4, levels: ['4', '8', '12'], class: 'C6 Wizard' });
    expect((await dm.entity.get({ id: await featureId('C6 Signature Spell') })).values).toMatchObject({ tier: 7, levels: ['7', '11'] });
    // A feature of a file without `levels` imports as before: a level and no list.
    const plain = await dm.entity.get({ id: await featureId('C6 Spellcasting') });
    expect(plain.values.tier).toBe(1);
    expect(plain.values.levels).toBeUndefined();

    const count = (await dm.entity.list({ systemId, typeKey: 'feature' })).length;
    await dm.entity.importClass({ systemId, data: wizardFile, dryRun: false });
    expect(await dm.entity.list({ systemId, typeKey: 'feature' })).toHaveLength(count);
    // A later file with more levels updates the feature.
    const longer = { ...wizardFile, features: [{ name: 'C6 Ability Score Improvement', levels: [4, 8, 12, 16] }] };
    await dm.entity.importClass({ systemId, data: longer, dryRun: false });
    expect((await dm.entity.get({ id: asi.id })).values.levels).toEqual(['4', '8', '12', '16']);
    expect(await dm.entity.list({ systemId, typeKey: 'feature' })).toHaveLength(count);

    expect(await code(dm.entity.importClass({ systemId, data: { ...wizardFile, features: [{ name: 'Bad', levels: [0] }] }, dryRun: true }))).toBe('BAD_REQUEST');
  });
});

describe('the Add panel', () => {
  it('offers the abilities of each class up to its level, once per level gained, and a subclass only when it is chosen', async () => {
    const { dm, sheet, classes, wizard, rogue } = await setup();
    // No class: nothing to offer.
    expect(await dm.classAbility.offered({ id: sheet })).toEqual({ class: [], subclass: [] });

    await classes([{ classId: wizard, subclass: null, level: 8 }]);
    // A class gives nothing by itself.
    expect(await dm.entity.links({ id: sheet })).toEqual([]);
    let offered = await dm.classAbility.offered({ id: sheet });
    expect(offered.class).toHaveLength(1);
    expect(offered.class[0]).toMatchObject({ classId: wizard, name: 'C6 Wizard', subclass: null, level: 8 });
    // In level order; the repeated ability once per level; nothing above level 8, nothing of a subclass.
    expect(lines(offered.class, wizard)).toEqual([
      'C6 Spellcasting · 1',
      'C6 Arcane Recovery · 2',
      'C6 Ability Score Improvement · 4',
      'C6 Signature Spell · 7',
      'C6 Ability Score Improvement · 8',
    ]);
    // No subclass chosen: no block at all.
    expect(offered.subclass).toEqual([]);

    // Two classes, each to its own level; the chosen subclass has its block, without the other subclass.
    await classes([
      { classId: wizard, subclass: 'Evoker', level: 3 },
      { classId: rogue, subclass: null, level: 7 },
    ]);
    offered = await dm.classAbility.offered({ id: sheet });
    expect(offered.class.map((b) => [b.name, b.level])).toEqual([['C6 Wizard', 3], ['C6 Rogue', 7]]);
    expect(lines(offered.class, wizard)).toEqual(['C6 Spellcasting · 1', 'C6 Arcane Recovery · 2']);
    expect(lines(offered.class, rogue)).toEqual(['C6 Sneak Attack · 1', 'C6 Evasion · 7']);
    expect(offered.subclass).toHaveLength(1);
    expect(offered.subclass[0]).toMatchObject({ classId: wizard, subclass: 'Evoker', level: 3 });
    expect(lines(offered.subclass, wizard)).toEqual(['C6 Sculpt Spells · 2']);
    expect(JSON.stringify(offered)).not.toContain('C6 Portent');
    expect(JSON.stringify(offered)).not.toContain('C6 Overchannel');
  });

  it('is the DM\'s: a player is refused and receives nothing of it', async () => {
    const { dm, alice, bob, sheet, classes, wizard, has } = await setup();
    await classes([{ classId: wizard, subclass: 'Evoker', level: 4 }]);
    expect(await code(alice.classAbility.offered({ id: sheet }))).toBe('FORBIDDEN');
    expect(await code(alice.classAbility.add({ id: sheet, classId: wizard, part: 'class' }))).toBe('FORBIDDEN');
    // Bob does not see the character at all.
    expect(await code(bob.classAbility.offered({ id: sheet }))).toBe('NOT_FOUND');
    expect(await code(bob.classAbility.add({ id: sheet, classId: wizard, part: 'class' }))).toBe('NOT_FOUND');
    expect(await has()).toEqual([]);
    // What the owner receives about her character does not name what the class would give.
    const received = JSON.stringify([await alice.entity.get({ id: sheet }), await alice.entity.links({ id: sheet }), await alice.entity.classInfo({ id: sheet })]);
    expect(received).not.toContain('C6 Spellcasting');
    expect(received).not.toContain('C6 Sculpt Spells');

    // The DM adds one; the owner sees it on the sheet, with the level gained.
    const [first] = (await dm.classAbility.offered({ id: sheet })).class[0]!.abilities;
    expect(await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: first!.featureId, level: first!.level } })).toEqual({ added: 1, ask: [] });
    expect(await has(alice)).toEqual(['C6 Spellcasting · 1']);
    expect((await alice.entity.links({ id: sheet }))[0]!.data).toEqual({ classId: wizard, level: 1 });
  });

  it('adds one ability, then all of a block, and offers nothing that is taken', async () => {
    const { dm, sheet, classes, wizard, rogue, featureId, has } = await setup();
    await classes([
      { classId: wizard, subclass: 'Evoker', level: 8 },
      { classId: rogue, subclass: null, level: 1 },
    ]);
    const asi = await featureId('C6 Ability Score Improvement');

    // Only what the block offers: not above the level, not of another block, not a class the character lacks.
    expect(await code(dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: asi, level: 12 } }))).toBe('BAD_REQUEST');
    expect(await code(dm.classAbility.add({ id: sheet, classId: wizard, part: 'subclass', only: { featureId: asi, level: 4 } }))).toBe('BAD_REQUEST');
    expect(await code(dm.classAbility.add({ id: sheet, classId: 'nope', part: 'class' }))).toBe('BAD_REQUEST');

    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: asi, level: 8 } });
    expect(await has()).toEqual(['C6 Ability Score Improvement · 8']);
    // The same line a second time is not offered any more.
    expect(await code(dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: asi, level: 8 } }))).toBe('BAD_REQUEST');
    expect(lines((await dm.classAbility.offered({ id: sheet })).class, wizard)).toEqual([
      'C6 Spellcasting · 1',
      'C6 Arcane Recovery · 2',
      'C6 Ability Score Improvement · 4',
      'C6 Signature Spell · 7',
    ]);

    // "Add all up to level 8": everything left in the block, and only that block.
    expect(await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class' })).toEqual({ added: 4, ask: [] });
    expect(await has()).toEqual([
      'C6 Ability Score Improvement · 4',
      'C6 Ability Score Improvement · 8',
      'C6 Arcane Recovery · 2',
      'C6 Signature Spell · 7',
      'C6 Spellcasting · 1',
    ]);
    let offered = await dm.classAbility.offered({ id: sheet });
    expect(lines(offered.class, wizard)).toEqual([]);
    expect(lines(offered.class, rogue)).toEqual(['C6 Sneak Attack · 1']);
    expect(lines(offered.subclass, wizard)).toEqual(['C6 Sculpt Spells · 2']);
    // Pressed again, it adds nothing.
    expect(await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class' })).toEqual({ added: 0, ask: [] });
    expect(await dm.classAbility.add({ id: sheet, classId: wizard, part: 'subclass' })).toEqual({ added: 1, ask: [] });
    expect(await has()).toHaveLength(6);

    // After a level-up the panel holds the new abilities; nothing is added by itself.
    await classes([
      { classId: wizard, subclass: 'Evoker', level: 12 },
      { classId: rogue, subclass: null, level: 1 },
    ]);
    expect(await has()).toHaveLength(6);
    offered = await dm.classAbility.offered({ id: sheet });
    expect(lines(offered.class, wizard)).toEqual(['C6 Signature Spell · 11', 'C6 Ability Score Improvement · 12']);

    // Each added ability is one logged change of its own.
    const log = (await dm.entity.history({ id: sheet })).filter((c) => c.target === 'link');
    expect(log).toHaveLength(6);
    expect(log.every((c) => c.oldValue === null && c.canRevert)).toBe(true);
  });

  it('counts a feature added with the general "+ Add feature" as its first level', async () => {
    const { dm, sheet, classes, wizard, featureId } = await setup();
    await classes([{ classId: wizard, subclass: null, level: 8 }]);
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: await featureId('C6 Ability Score Improvement') });
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: await featureId('C6 Spellcasting') });
    expect(lines((await dm.classAbility.offered({ id: sheet })).class, wizard)).toEqual([
      'C6 Arcane Recovery · 2',
      'C6 Signature Spell · 7',
      'C6 Ability Score Improvement · 8',
    ]);
  });
});

describe('only the DM adds and removes features on a character', () => {
  it('a player cannot link or unlink any feature on their own character, and keeps spells and items', async () => {
    const { dm, alice, systemId, sheet, classes, wizard, featureId } = await setup();
    await classes([{ classId: wizard, subclass: null, level: 4 }]);
    const classFeature = await featureId('C6 Spellcasting');
    const feat = (await dm.entity.create({ systemId, typeKey: 'feature', name: 'C6 Alert' })).id;
    await dm.entity.setField({ id: feat, fieldId: 'ftype', value: 'Feat' });
    const spell = (await dm.entity.create({ systemId, typeKey: 'spell', name: 'C6 Light' })).id;
    const item = (await dm.entity.create({ systemId, typeKey: 'item', name: 'C6 Rope' })).id;

    // Every feature, not only class abilities, and whatever the link is called.
    expect(await code(alice.entity.link({ fromId: sheet, kind: 'has', toId: classFeature }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.link({ fromId: sheet, kind: 'has', toId: feat }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.link({ fromId: sheet, kind: 'has', toId: classFeature, data: { classId: wizard, level: 1 } }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.link({ fromId: sheet, kind: 'owns', toId: feat }))).toBe('FORBIDDEN');
    expect(await dm.entity.links({ id: sheet })).toEqual([]);

    const featLink = (await dm.entity.link({ fromId: sheet, kind: 'has', toId: feat })).id;
    const classLink = (await dm.entity.link({ fromId: sheet, kind: 'has', toId: classFeature, data: { classId: wizard, level: 1 } })).id;
    expect(await code(dm.entity.link({ fromId: sheet, kind: 'has', toId: classFeature, data: { level: 0 } }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.link({ fromId: sheet, kind: 'has', toId: classFeature, data: { level: 'four' } }))).toBe('BAD_REQUEST');
    expect(await code(alice.entity.unlink({ linkId: featLink }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.unlink({ linkId: classLink }))).toBe('FORBIDDEN');
    // Nor does the player change where an ability came from.
    expect(await code(alice.entity.updateLink({ linkId: classLink, data: { level: 3 } }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.updateLink({ linkId: classLink, data: { classId: null } }))).toBe('FORBIDDEN');
    expect((await dm.entity.links({ id: sheet })).find((l) => l.id === classLink)!.data).toEqual({ classId: wizard, level: 1 });
    // A feature that was deleted in the library is still the DM's to take off.
    await dm.entity.delete({ id: feat });
    expect(await code(alice.entity.unlink({ linkId: featLink }))).toBe('FORBIDDEN');
    expect(await code(dm.entity.unlink({ linkId: featLink }))).toBe('OK');
    expect(await code(dm.entity.unlink({ linkId: classLink }))).toBe('OK');

    // What a player could do before stays: spells, items, the fields of the sheet.
    const spellLink = (await alice.entity.link({ fromId: sheet, kind: 'knows', toId: spell })).id;
    const itemLink = (await alice.entity.link({ fromId: sheet, kind: 'owns', toId: item, data: { quantity: 2 } })).id;
    await alice.entity.updateLink({ linkId: itemLink, data: { quantity: 3 } });
    expect(await code(alice.entity.unlink({ linkId: spellLink }))).toBe('OK');
    expect(await code(alice.entity.unlink({ linkId: itemLink }))).toBe('OK');
    expect(await code(alice.entity.setField({ id: sheet, fieldId: 'race', value: 'Elf' }))).toBe('OK');
  });
});

describe('an ability given at several levels', () => {
  it('is linked once per level; one of them is removed alone; the lists count the character once', async () => {
    const { dm, alice, systemId, sheet, classes, wizard, featureId, has } = await setup();
    await classes([{ classId: wizard, subclass: null, level: 8 }]);
    const asi = await featureId('C6 Ability Score Improvement');
    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: asi, level: 4 } });
    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: asi, level: 8 } });

    const rows = (await alice.entity.links({ id: sheet })).filter((l) => l.other.id === asi);
    expect(rows.map((l) => l.data.level).sort()).toEqual([4, 8]);
    expect(new Set(rows.map((l) => l.id)).size).toBe(2);
    // The feature's own page lists both; the feature list names the character once.
    expect((await dm.entity.links({ id: asi })).filter((l) => l.direction === 'in')).toHaveLength(2);
    expect((await dm.entity.list({ systemId, typeKey: 'feature' })).find((f) => f.id === asi)!.holderIds).toEqual([sheet]);

    // The level 4 one goes; the level 8 one stays and level 4 is offered again.
    await dm.entity.unlink({ linkId: rows.find((l) => l.data.level === 4)!.id });
    expect(await has()).toEqual(['C6 Ability Score Improvement · 8']);
    expect(lines((await dm.classAbility.offered({ id: sheet })).class, wizard)).toContain('C6 Ability Score Improvement · 4');
    expect(lines((await dm.classAbility.offered({ id: sheet })).class, wizard)).not.toContain('C6 Ability Score Improvement · 8');
    expect((await dm.entity.list({ systemId, typeKey: 'feature' })).find((f) => f.id === asi)!.holderIds).toEqual([sheet]);
  });
});

describe('History and Progression History', () => {
  it('an added ability is undone in History: the link goes and its entry is marked as undone', async () => {
    const { dm, alice, sheet, classes, wizard, featureId, has } = await setup();
    await classes([{ classId: wizard, subclass: null, level: 8 }]);
    const asi = await featureId('C6 Ability Score Improvement');
    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: asi, level: 4 } });
    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: asi, level: 8 } });

    // Each entry names the class and the level gained.
    const entries = (await alice.progression.list({ id: sheet })).entries.filter((e) => e.kind === 'feature_added');
    expect(entries.map((e) => [e.name, e.detail, e.level, e.by, e.undone]).reverse()).toEqual([
      ['C6 Ability Score Improvement', { className: 'C6 Wizard', gained: 4 }, 8, 'The DM', false],
      ['C6 Ability Score Improvement', { className: 'C6 Wizard', gained: 8 }, 8, 'The DM', false],
    ]);

    const log = await dm.entity.history({ id: sheet });
    const added = log.filter((c) => c.target === 'link' && c.oldValue === null);
    expect(added).toHaveLength(2);
    expect(added.every((c) => c.canRevert && c.label === 'C6 Ability Score Improvement')).toBe(true);
    const levelFour = added.find((c) => (c.newValue as { data: { level: number } }).data.level === 4)!;
    // History is the DM's.
    expect(await code(alice.entity.revert({ changeId: levelFour.id }))).toBe('NOT_FOUND');
    await dm.entity.revert({ changeId: levelFour.id });

    expect(await has()).toEqual(['C6 Ability Score Improvement · 8']);
    const after = (await alice.progression.list({ id: sheet })).entries;
    expect(after.filter((e) => e.kind === 'feature_added').map((e) => [e.detail.gained, e.undone]).reverse()).toEqual([[4, true], [8, false]]);
    // The undo tells nothing twice: no "lost the feature" entry.
    expect(after.some((e) => e.kind === 'feature_removed')).toBe(false);
    // It cannot be undone a second time, and the removal is logged.
    const again = await dm.entity.history({ id: sheet });
    expect(again.find((c) => c.id === levelFour.id)!.canRevert).toBe(false);
    expect(await code(dm.entity.revert({ changeId: levelFour.id }))).toBe('BAD_REQUEST');
    expect(again[0]).toMatchObject({ target: 'link', newValue: null });

    // Removing with the "×" writes its own entry, with the class and the level too.
    const link = (await dm.entity.links({ id: sheet })).find((l) => l.other.id === asi)!;
    await dm.entity.unlink({ linkId: link.id });
    const removed = (await alice.progression.list({ id: sheet })).entries.find((e) => e.kind === 'feature_removed')!;
    expect(removed).toMatchObject({ name: 'C6 Ability Score Improvement', detail: { className: 'C6 Wizard', gained: 8 } });
    // A feature that was added by hand and has no class carries no such detail.
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: asi });
    expect((await alice.progression.list({ id: sheet })).entries[0]).toMatchObject({ kind: 'feature_added', detail: {} });
  });

  it('the name of a class the reader may not see does not leave with the entry', async () => {
    const { dm, alice, sheet, classes, wizard, featureId } = await setup();
    await classes([{ classId: wizard, subclass: null, level: 1 }]);
    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class', only: { featureId: await featureId('C6 Spellcasting'), level: 1 } });
    await dm.entity.setVisibility({ id: wizard, audience: DM_ONLY });
    const forAlice = (await alice.progression.list({ id: sheet })).entries.find((e) => e.kind === 'feature_added')!;
    expect(forAlice).toMatchObject({ name: 'C6 Spellcasting', detail: { gained: 1 } });
    expect(JSON.stringify(await alice.progression.list({ id: sheet }))).not.toContain('C6 Wizard');
    expect(JSON.stringify(await alice.progression.list({ id: sheet }))).not.toContain(wizard);
    const forDm = (await dm.progression.list({ id: sheet })).entries.find((e) => e.kind === 'feature_added')!;
    expect(forDm.detail).toEqual({ className: 'C6 Wizard', gained: 1 });
  });
});

describe('export and import', () => {
  it('a restore and a copy keep the abilities, their class and their level gained', async () => {
    const { dm, systemId, sheet, classes, wizard, featureId } = await setup();
    await classes([{ classId: wizard, subclass: 'Evoker', level: 8 }]);
    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'class' });
    await dm.classAbility.add({ id: sheet, classId: wizard, part: 'subclass' });
    const asi = await featureId('C6 Ability Score Improvement');
    const told = async (c: Client, id: string) =>
      (await c.entity.links({ id }))
        .filter((l) => l.kind === 'has')
        .map((l) => `${l.other.name} · ${l.data.level}`)
        .sort();
    const expected = await told(dm, sheet);
    expect(expected).toHaveLength(6);
    const data = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));

    // Restore on another server: the same ids.
    const other = await world([]);
    await other.dm.system.import({ data, mode: 'restore' });
    expect(await told(other.dm, sheet)).toEqual(expected);
    const restored = (await other.dm.entity.links({ id: sheet })).filter((l) => l.other.id === asi);
    expect(restored.map((l) => l.data).sort((a, b) => Number(a.level) - Number(b.level))).toEqual([
      { classId: wizard, level: 4 },
      { classId: wizard, level: 8 },
    ]);
    // The panel offers nothing that is taken; the Progression History entries came along.
    expect((await other.dm.classAbility.offered({ id: sheet })).class[0]!.abilities).toEqual([]);
    const entries = (await other.dm.progression.list({ id: sheet })).entries.filter((e) => e.kind === 'feature_added');
    expect(entries).toHaveLength(6);
    expect(entries.every((e) => e.detail.className === 'C6 Wizard' && typeof e.detail.gained === 'number')).toBe(true);

    // A copy on the same server: new ids, and the class named by each link is the copied class.
    const copy = await dm.system.import({ data, mode: 'copy' });
    expect(copy.systemId).not.toBe(systemId);
    const copied = (await dm.entity.list({ systemId: copy.systemId, typeKey: 'character' })).find((c) => c.name === 'C6 Calissa')!;
    const copiedClass = (await dm.entity.list({ systemId: copy.systemId, typeKey: 'rule' })).find((r) => r.name === 'C6 Wizard')!;
    expect(copied.id).not.toBe(sheet);
    expect(await told(dm, copied.id)).toEqual(expected);
    const copiedLinks = (await dm.entity.links({ id: copied.id })).filter((l) => l.kind === 'has');
    expect(copiedLinks.every((l) => l.data.classId === copiedClass.id)).toBe(true);
    expect((await dm.classAbility.offered({ id: copied.id })).class[0]!).toMatchObject({ classId: copiedClass.id, abilities: [] });
    // The original is untouched.
    expect(await told(dm, sheet)).toEqual(expected);
  });
});

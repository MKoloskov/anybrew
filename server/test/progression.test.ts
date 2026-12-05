import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { progression } from '../src/db/schema';
import { code, world, type Client } from './helpers';

// Progression History recorded by the app (task U8), and the session of an entry by date (task U13).

const fighterFile = { anybrew: 'class', name: 'Prog Fighter', hitDie: 10, table: { columns: ['Level', 'Ki'], rows: [['1', '1'], ['2', '2'], ['3', '3']] } };
const rogueFile = { anybrew: 'class', name: 'Prog Rogue', hitDie: 8 };
const DM_ONLY = { all: false, players: [], parties: [] };
const ALL = { all: true, players: [], parties: [] };

const NOTE = ['**Talent Branches**', '', 'NINE HELLS', '', '1) Seal Tree (Nine Hells)', '\t1) Name: First Seal {1 PP}', '\t\t1) Type: Minor Upgrade', '\t2) Name: Second Seal {2 PP}', '\t\t1) Type: Major Upgrade'].join('\n');

type Entry = Awaited<ReturnType<Client['progression']['list']>>['entries'][number];
const brief = (e: Entry) => ({ kind: e.kind, name: e.name, level: e.level, ...(e.detail.classLevel !== undefined ? { classLevel: e.detail.classLevel } : {}) });
/** The entries oldest first, in few words. */
const told = async (c: Client, id: string) => (await c.progression.list({ id })).entries.map(brief).reverse();

async function setup() {
  const w = await world(['alice', 'bob']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const fighter = (await dm.entity.importClass({ systemId, data: fighterFile, dryRun: false })).ruleId!;
  const rogue = (await dm.entity.importClass({ systemId, data: rogueFile, dryRun: false })).ruleId!;
  const sheet = (await alice.entity.create({ systemId, typeKey: 'character', name: 'Prog Hero' })).id;
  const make = async (typeKey: string, name: string) => (await dm.entity.create({ systemId, typeKey, name })).id;
  return { ...w, alice, bob, fighter, rogue, sheet, make };
}

describe('progression history is recorded', () => {
  it('writes one entry for a new class, a level-up, a second class, a level-down and a dropped class, with the total level', async () => {
    const { dm, alice, fighter, rogue, sheet } = await setup();
    const classes = (value: unknown) => alice.entity.setField({ id: sheet, fieldId: 'classes', value });

    await classes([{ classId: fighter, subclass: null, level: 1 }]);
    await classes([{ classId: fighter, subclass: null, level: 2 }]);
    // One action with two changes: the entries sit together, under one total level.
    await classes([
      { classId: fighter, subclass: null, level: 3 },
      { classId: rogue, subclass: null, level: 1 },
    ]);
    await classes([
      { classId: fighter, subclass: null, level: 2 },
      { classId: rogue, subclass: null, level: 1 },
    ]);
    await classes([{ classId: fighter, subclass: null, level: 2 }]);

    const page = await alice.progression.list({ id: sheet });
    expect(page.canEdit).toBe(true);
    expect(page.entries.map(brief).reverse()).toEqual([
      { kind: 'class_taken', name: 'Prog Fighter', level: 1, classLevel: 1 },
      { kind: 'level_up', name: 'Prog Fighter', level: 2, classLevel: 2 },
      { kind: 'level_up', name: 'Prog Fighter', level: 4, classLevel: 3 },
      { kind: 'class_taken', name: 'Prog Rogue', level: 4, classLevel: 1 },
      { kind: 'level_down', name: 'Prog Fighter', level: 3, classLevel: 2 },
      { kind: 'class_dropped', name: 'Prog Rogue', level: 2 },
    ]);
    const [down, rogueIn, fighterUp] = [page.entries[1]!, page.entries[2]!, page.entries[3]!];
    expect(fighterUp.detail).toEqual({ classLevel: 3, from: 2 });
    expect(rogueIn.group).toBe(fighterUp.group);
    expect(down.group).not.toBe(fighterUp.group);
    expect(page.entries.every((e) => e.by === 'alice' && e.subjectId !== null && !e.hidden && !e.undone)).toBe(true);
    expect(page.entries.every((e) => Math.abs(e.at - Date.now()) < 60_000)).toBe(true);

    // What the class gives by itself (the Level, the hit dice) is in the change log, not on the page.
    const log = await dm.entity.history({ id: sheet });
    expect(log.some((c) => c.target === 'field' && c.key === 'hit_dice')).toBe(true);
    expect(page.entries).toHaveLength(6);

    // Saving the same list again, or only another subclass, writes nothing.
    await classes([{ classId: fighter, subclass: null, level: 2 }]);
    await classes([{ classId: fighter, subclass: 'Champion', level: 2 }]);
    expect((await alice.progression.list({ id: sheet })).entries).toHaveLength(6);
  });

  it('writes an entry for a feature and a spell added and removed, and for a talent taken and given back', async () => {
    const { dm, alice, fighter, sheet, make } = await setup();
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 3 }] });
    const feat = await make('feature', 'Prog Alert');
    const spell = await make('spell', 'Prog Firebolt');
    const item = await make('item', 'Prog Rope');

    const featLink = (await dm.entity.link({ fromId: sheet, kind: 'has', toId: feat })).id;
    const spellLink = (await alice.entity.link({ fromId: sheet, kind: 'knows', toId: spell })).id;
    // An item is not progression, nor is changing the data of a link.
    await alice.entity.link({ fromId: sheet, kind: 'owns', toId: item });
    await alice.entity.updateLink({ linkId: spellLink, data: { prepared: true } }).catch(() => undefined);
    await dm.entity.unlink({ linkId: featLink });
    await alice.entity.unlink({ linkId: spellLink });

    await dm.entity.setModules({ id: sheet, modules: ['talent_tree'] });
    await dm.entity.importTalents({ id: sheet, markdown: NOTE });
    await alice.entity.setField({ id: sheet, fieldId: 'talents_taken', value: { first_seal: { level: 1 }, second_seal: { level: null } } });
    await alice.entity.setField({ id: sheet, fieldId: 'talents_taken', value: { first_seal: { level: 2 } } });

    expect((await told(alice, sheet)).slice(1)).toEqual([
      { kind: 'feature_added', name: 'Prog Alert', level: 3 },
      { kind: 'spell_added', name: 'Prog Firebolt', level: 3 },
      { kind: 'feature_removed', name: 'Prog Alert', level: 3 },
      { kind: 'spell_removed', name: 'Prog Firebolt', level: 3 },
      { kind: 'talent_taken', name: 'First Seal', level: 3 },
      { kind: 'talent_taken', name: 'Second Seal', level: 3 },
      { kind: 'talent_returned', name: 'Second Seal', level: 3 },
    ]);
    const entries = (await alice.progression.list({ id: sheet })).entries;
    expect(entries.find((e) => e.kind === 'feature_removed')!.by).toBe('The DM');
    // The two talents of one save sit together.
    const taken = entries.filter((e) => e.kind === 'talent_taken');
    expect(taken[0]!.group).toBe(taken[1]!.group);
  });

  it('keeps the name as it was after a rename and a delete', async () => {
    const { dm, alice, sheet, make } = await setup();
    const feat = await make('feature', 'Prog Old Name');
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: feat });
    await dm.entity.rename({ id: feat, name: 'Prog New Name' });
    let [entry] = (await alice.progression.list({ id: sheet })).entries;
    expect(entry).toMatchObject({ name: 'Prog Old Name', subjectId: feat, level: 0 });
    await dm.entity.delete({ id: feat });
    [entry] = (await alice.progression.list({ id: sheet })).entries;
    // The page of a deleted feature cannot be opened, so its id does not leave.
    expect(entry).toMatchObject({ name: 'Prog Old Name', subjectId: null });
  });

  it('marks the entry when the change is undone in History', async () => {
    const { dm, alice, fighter, sheet } = await setup();
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 1 }] });
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 2 }] });
    const levelUp = (await dm.entity.history({ id: sheet })).find((c) => c.key === 'classes')!;
    await dm.entity.revert({ changeId: levelUp.id });

    let entries = (await alice.progression.list({ id: sheet })).entries;
    expect(entries.map((e) => [e.kind, e.undone])).toEqual([
      ['level_up', true],
      ['class_taken', false],
    ]);
    expect((await alice.entity.get({ id: sheet })).values.classes).toEqual([{ classId: fighter, subclass: null, level: 1 }]);

    // An undo that is not the last word on the field is a change like any other: it writes its own entry.
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 3 }] });
    const first = (await dm.entity.history({ id: sheet })).filter((c) => c.key === 'classes').at(-1)!;
    await dm.entity.revert({ changeId: first.id });
    entries = (await alice.progression.list({ id: sheet })).entries;
    expect(entries.map((e) => [e.kind, e.undone])).toEqual([
      ['class_dropped', false],
      ['level_up', false],
      ['level_up', true],
      ['class_taken', false],
    ]);
  });

  it('the owner reads the page; another player receives it only when the page is opened to them', async () => {
    const { dm, alice, bob, fighter, sheet, make } = await setup();
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 1 }] });
    const feat = await make('feature', 'Prog Open Feat');
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: feat });
    expect((await alice.progression.list({ id: sheet })).entries).toHaveLength(2);

    // Bob cannot see the character at all, then sees it without the page.
    expect(await code(bob.progression.list({ id: sheet }))).toBe('NOT_FOUND');
    await dm.entity.setVisibility({ id: sheet, audience: ALL });
    expect(await code(bob.progression.list({ id: sheet }))).toBe('NOT_FOUND');
    expect(JSON.stringify(await bob.entity.get({ id: sheet }))).not.toContain('progression_history');

    // The DM opens the page to everyone: Bob reads, and changes nothing.
    await dm.entity.setFieldVisibility({ id: sheet, nodeId: 'progression_history', audience: ALL });
    const forBob = await bob.progression.list({ id: sheet });
    expect(forBob.canEdit).toBe(false);
    expect(forBob.entries.map((e) => e.name)).toEqual(['Prog Open Feat', 'Prog Fighter']);
    const id = forBob.entries[0]!.id;
    expect(await code(bob.progression.setSession({ id, session: 3 }))).toBe('FORBIDDEN');
    expect(await code(bob.progression.setNote({ id, note: 'mine' }))).toBe('FORBIDDEN');
    expect(await code(bob.progression.setHidden({ id, hidden: true }))).toBe('FORBIDDEN');

    // Closed to the owner as well, the page is the DM's alone.
    await dm.entity.setFieldVisibility({ id: sheet, nodeId: 'progression_history', audience: DM_ONLY });
    expect(await code(alice.progression.list({ id: sheet }))).toBe('NOT_FOUND');
    expect(await code(alice.progression.setSession({ id, session: 3 }))).toBe('NOT_FOUND');
    expect((await dm.progression.list({ id: sheet })).entries).toHaveLength(2);
  });

  it('tells the name of a DM-only feature or spell to the DM only', async () => {
    const { dm, alice, fighter, sheet, make } = await setup();
    const secret = await make('feature', 'Prog Hidden Curse');
    const spell = await make('spell', 'Prog Hidden Spell');
    await dm.entity.setVisibility({ id: secret, audience: DM_ONLY });
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: secret });
    await dm.entity.link({ fromId: sheet, kind: 'knows', toId: spell });
    // The spell is closed after it was added, the class after it was taken.
    await dm.entity.setVisibility({ id: spell, audience: DM_ONLY });
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 1 }] });
    await dm.entity.setVisibility({ id: fighter, audience: DM_ONLY });

    const forDm = await dm.progression.list({ id: sheet });
    expect(forDm.entries.map((e) => [e.kind, e.name, e.subjectId]).reverse()).toEqual([
      ['feature_added', 'Prog Hidden Curse', secret],
      ['spell_added', 'Prog Hidden Spell', spell],
      ['class_taken', 'Prog Fighter', fighter],
    ]);
    const forAlice = await alice.progression.list({ id: sheet });
    expect(forAlice.entries.map((e) => [e.kind, e.name, e.subjectId]).reverse()).toEqual([
      ['feature_added', null, null],
      ['spell_added', null, null],
      ['class_taken', null, null],
    ]);
    const sent = JSON.stringify(forAlice);
    for (const hidden of ['Prog Hidden', 'Prog Fighter', secret, spell, fighter]) expect(sent).not.toContain(hidden);
    // A deleted feature keeps the audience it had.
    await dm.entity.delete({ id: secret });
    expect(JSON.stringify(await alice.progression.list({ id: sheet }))).not.toContain('Prog Hidden');
    expect((await dm.progression.list({ id: sheet })).entries.at(-1)).toMatchObject({ name: 'Prog Hidden Curse', subjectId: null });
  });

  it('the Session value, a note and the hidden mark are set by the owner and the DM', async () => {
    const { dm, alice, sheet, make } = await setup();
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: await make('feature', 'Prog One') });
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: await make('feature', 'Prog Two') });
    const [two, one] = (await alice.progression.list({ id: sheet })).entries.map((e) => e.id) as [number, number];

    await alice.progression.setSession({ id: one, session: 4 });
    await dm.progression.setSession({ id: two, session: 5 });
    await alice.progression.setNote({ id: one, note: '  Chosen after the duel  ' });
    await dm.progression.setNote({ id: two, note: 'A gift' });
    expect(await code(alice.progression.setSession({ id: one, session: -1 }))).toBe('BAD_REQUEST');
    expect(await code(alice.progression.setSession({ id: one, session: 1.5 }))).toBe('BAD_REQUEST');
    expect(await code(alice.progression.setSession({ id: 999_999, session: 1 }))).toBe('NOT_FOUND');
    let entries = (await dm.progression.list({ id: sheet })).entries;
    expect(entries.map((e) => [e.session?.number, e.sessionByHand, e.note])).toEqual([
      [5, true, 'A gift'],
      [4, true, 'Chosen after the duel'],
    ]);
    await alice.progression.setSession({ id: one, session: null });
    await alice.progression.setNote({ id: one, note: '' });
    entries = (await alice.progression.list({ id: sheet })).entries;
    expect([entries[1]!.session, entries[1]!.sessionByHand, entries[1]!.note]).toEqual([null, false, null]);

    // The owner hides a mistake: it is gone for them and kept for the DM, who shows it again.
    await alice.progression.setHidden({ id: two, hidden: true });
    expect((await alice.progression.list({ id: sheet })).entries.map((e) => e.id)).toEqual([one]);
    expect(await code(alice.progression.setHidden({ id: two, hidden: false }))).toBe('NOT_FOUND');
    expect(await code(alice.progression.setNote({ id: two, note: 'x' }))).toBe('NOT_FOUND');
    expect((await dm.progression.list({ id: sheet })).entries.map((e) => [e.id, e.hidden])).toEqual([
      [two, true],
      [one, false],
    ]);
    await dm.progression.setHidden({ id: two, hidden: false });
    expect((await alice.progression.list({ id: sheet })).entries.map((e) => e.id)).toEqual([two, one]);
    // The owner hides, but only the DM shows again.
    await dm.progression.setHidden({ id: one, hidden: true });
    expect(await code(alice.progression.setHidden({ id: one, hidden: false }))).toBe('NOT_FOUND');
  });

  it('says since when it records: a new character from its making, one from before by its start line', async () => {
    const { db, alice, systemId, sheet } = await setup();
    const made = (await alice.entity.get({ id: sheet })).updatedAt;
    const page = await alice.progression.list({ id: sheet });
    expect(page.entries).toEqual([]);
    expect(Math.abs(page.since - made)).toBeLessThan(5_000);
    // What the table migration writes for a character that existed already.
    db.insert(progression).values({ systemId, entityId: sheet, kind: 'start', level: 0, userId: '', at: 1_900_000_000_000 }).run();
    const later = await alice.progression.list({ id: sheet });
    expect(later.since).toBe(1_900_000_000_000);
    expect(later.entries).toEqual([]);
  });

  it('the entries survive export and import, as a copy and as a restore', async () => {
    const { db, dm, alice, systemId, fighter, sheet, make } = await setup();
    const feat = await make('feature', 'Prog Travels');
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 1 }] });
    await alice.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 2 }] });
    await dm.entity.link({ fromId: sheet, kind: 'has', toId: feat });
    const before = (await dm.progression.list({ id: sheet })).entries;
    await dm.progression.setSession({ id: before[0]!.id, session: 7 });
    await dm.progression.setNote({ id: before[0]!.id, note: 'Kept' });
    await dm.progression.setHidden({ id: before[1]!.id, hidden: true });
    db.insert(progression).values({ systemId, entityId: sheet, kind: 'start', level: 0, userId: '', at: 1_900_000_000_000 }).run();

    const file = await dm.system.export({ systemId });
    expect(file.progression).toHaveLength(4);
    const shape = (e: Entry) => ({ kind: e.kind, name: e.name, level: e.level, at: e.at, by: e.by, detail: e.detail, session: e.session, sessionByHand: e.sessionByHand, note: e.note, hidden: e.hidden, undone: e.undone });
    const original = await dm.progression.list({ id: sheet });

    // A copy: new ids everywhere, the same history, pointing at the copied feature and class.
    const copyId = (await dm.system.import({ data: file })).systemId;
    const copies = await dm.entity.list({ systemId: copyId });
    const copySheet = copies.find((e) => e.name === 'Prog Hero')!.id;
    expect(copySheet).not.toBe(sheet);
    const copied = await dm.progression.list({ id: copySheet });
    expect(copied.since).toBe(1_900_000_000_000);
    expect(copied.entries.map(shape)).toEqual(original.entries.map(shape));
    expect(copied.entries[0]!.subjectId).toBe(copies.find((e) => e.name === 'Prog Travels')!.id);
    expect(copied.entries[2]!.subjectId).toBe(copies.find((e) => e.name === 'Prog Fighter')!.id);
    // The original is untouched.
    expect((await dm.progression.list({ id: sheet })).entries.map(shape)).toEqual(original.entries.map(shape));

    // The tie to the change log is carried over: an undo in the copy marks the copied entry.
    const change = (await dm.entity.history({ id: copySheet })).find((c) => c.key === 'classes')!;
    await dm.entity.revert({ changeId: change.id });
    expect((await dm.progression.list({ id: copySheet })).entries.map((e) => [e.kind, e.undone])).toEqual([
      ['feature_added', false],
      ['level_up', true],
      ['class_taken', false],
    ]);

    // A restore on a server that does not hold the System: the same ids, the same history.
    const other = await world([]);
    await other.dm.system.import({ data: file, mode: 'restore' });
    const restored = await other.dm.progression.list({ id: sheet });
    expect(restored.since).toBe(1_900_000_000_000);
    expect(restored.entries.map((e) => ({ ...shape(e), by: null }))).toEqual(original.entries.map((e) => ({ ...shape(e), by: null })));
    expect(restored.entries[0]!.subjectId).toBe(feat);
    expect(await other.dm.system.export({ systemId })).toMatchObject({ progression: file.progression!.map((p) => ({ ...p, userId: expect.any(String) })) });

    // A file from before the recording: its characters get the line that recording starts now.
    const { progression: _none, ...oldFile } = file;
    const oldId = (await dm.system.import({ data: oldFile })).systemId;
    const oldSheet = (await dm.entity.list({ systemId: oldId })).find((e) => e.name === 'Prog Hero')!.id;
    const fromOld = await dm.progression.list({ id: oldSheet });
    expect(fromOld.entries).toEqual([]);
    expect(Math.abs(fromOld.since - Date.now())).toBeLessThan(5_000);
    expect(db.select().from(progression).where(eq(progression.entityId, oldSheet)).all().map((r) => r.kind)).toEqual(['start']);
  });
});

describe('the session of an entry is worked out by the date of the session logs (task U13)', () => {
  /** A moment at noon of a day, in the server's own time zone, as the server reads the day of an entry. */
  const noon = (day: string) => {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, d, 12).getTime();
  };

  async function logs() {
    const w = await setup();
    const { db, dm, systemId } = w;
    const campaign = async (name: string) => (await dm.system.createCampaign({ systemId, name })).id;
    const [a, b, c] = [await campaign('U13 A'), await campaign('U13 B'), await campaign('U13 C')];
    // Alice plays in A and B: a log of those campaigns opened to players reaches her.
    for (const campaignId of [a, b]) await dm.system.updateCampaign({ systemId, campaignId, memberIds: [w.alice.userId()] });
    await dm.entity.setCampaigns({ id: w.sheet, campaignIds: [a, b] });
    /** A session log, DM-only as a new log is. */
    const log = async (number: number | null, date: string | null, campaignIds: string[], name = `U13 log ${number}`) => {
      const id = (await dm.entity.create({ systemId, typeKey: 'session', name, campaignIds })).id;
      if (number !== null) await dm.entity.setField({ id, fieldId: 'number', value: number });
      if (date !== null) await dm.entity.setField({ id, fieldId: 'date', value: date });
      return id;
    };
    const open = (id: string) => dm.entity.setVisibility({ id, audience: ALL });
    /** A new entry (a feature added by the DM), dated at noon of `day`. */
    const entry = async (day: string) => {
      const feature = (await dm.entity.create({ systemId, typeKey: 'feature', name: `U13 feat ${day}` })).id;
      await dm.entity.link({ fromId: w.sheet, kind: 'has', toId: feature });
      const id = (await dm.progression.list({ id: w.sheet })).entries[0]!.id;
      db.update(progression).set({ at: noon(day) }).where(eq(progression.id, id)).run();
      return id;
    };
    /** The session number each entry shows, oldest entry first. */
    const numbers = async (client: Client = dm) => (await client.progression.list({ id: w.sheet })).entries.map((e) => e.session?.number ?? null).reverse();
    return { ...w, a, b, c, log, open, entry, numbers };
  }

  it('takes the log of the character\'s campaigns with the latest date on or before the entry\'s day', async () => {
    const { a, b, c, log, entry, numbers } = await logs();
    await log(3, '2020-01-10', [a]);
    await log(4, '2020-02-10', [b]);
    await log(5, '2020-03-10', [a]);
    await log(9, '2020-02-20', [c]); // another campaign: never counts
    await log(6, null, [a]); // no date: never counts
    await entry('2020-01-05'); // older than every log
    await entry('2020-02-10'); // the day of a log
    await entry('2020-02-15'); // between two logs
    await entry('2020-03-11'); // after the last
    expect(await numbers()).toEqual([null, 4, 4, 5]);
  });

  it('a log written later, a corrected date and a deleted log move the entries by themselves', async () => {
    const { dm, a, log, entry, numbers } = await logs();
    const three = await log(3, '2020-01-10', [a]);
    await entry('2020-02-15');
    expect(await numbers()).toEqual([3]);
    const four = await log(4, '2020-02-12', [a]);
    expect(await numbers()).toEqual([4]);
    await dm.entity.setField({ id: four, fieldId: 'date', value: '2020-02-20' });
    expect(await numbers()).toEqual([3]);
    await dm.entity.setField({ id: three, fieldId: 'date', value: '2020-03-01' });
    expect(await numbers()).toEqual([null]);
    await dm.entity.delete({ id: three });
    await dm.entity.setField({ id: four, fieldId: 'date', value: '2020-02-01' });
    expect(await numbers()).toEqual([4]);
    // Two logs on one day: the higher number.
    await log(7, '2020-02-01', [a]);
    expect(await numbers()).toEqual([7]);
  });

  it('a character without a campaign or without dated logs shows no session; a date field takes only a real day', async () => {
    const { dm, sheet, a, log, entry, numbers } = await logs();
    const id = await log(2, null, [a]);
    await entry('2020-02-15');
    expect(await numbers()).toEqual([null]);
    for (const value of ['12 March', '2020-02-30', '2020-2-3', '2020-02-03T00:00'])
      expect(await code(dm.entity.setField({ id, fieldId: 'date', value }))).toBe('BAD_REQUEST');
    await dm.entity.setField({ id, fieldId: 'date', value: '2020-02-03' });
    expect(await numbers()).toEqual([2]);
    await dm.entity.setCampaigns({ id: sheet, campaignIds: [] });
    expect(await numbers()).toEqual([null]);
    expect((await dm.progression.list({ id: sheet })).sessions).toEqual([]);
  });

  it('a session set by hand wins and is marked; back to auto follows the dates again', async () => {
    const { alice, sheet, a, log, open, entry } = await logs();
    const four = await log(4, '2020-02-10', [a], 'U13 The Ford');
    const five = await log(5, '2020-03-10', [a], 'U13 The Keep');
    await open(four);
    await open(five);
    const id = await entry('2020-02-15');
    const of = async () => (await alice.progression.list({ id: sheet })).entries.find((e) => e.id === id)!;
    expect(await of()).toMatchObject({ session: { id: four, title: 'U13 The Ford', number: 4, date: '2020-02-10' }, sessionByHand: false });
    await alice.progression.setSession({ id, session: 5 });
    expect(await of()).toMatchObject({ session: { id: five, title: 'U13 The Keep', number: 5, date: '2020-03-10' }, sessionByHand: true });
    // A number without a log stays as it was typed.
    await alice.progression.setSession({ id, session: 12 });
    expect(await of()).toMatchObject({ session: { id: null, title: null, number: 12, date: null }, sessionByHand: true });
    await alice.progression.setSession({ id, session: null });
    expect(await of()).toMatchObject({ session: { number: 4 }, sessionByHand: false });
    // The choices are the numbered logs she may open, newest first.
    expect((await alice.progression.list({ id: sheet })).sessions.map((s) => s.number)).toEqual([5, 4]);
  });

  it('of a log the player may not see, she gets the number and the date only, never its title or id', async () => {
    const { dm, alice, sheet, a, log, open, entry } = await logs();
    const hidden = await log(8, '2020-02-10', [a], 'U13 Secret Crypt');
    await entry('2020-02-15');
    const page = await alice.progression.list({ id: sheet });
    expect(page.entries[0]!.session).toEqual({ id: null, title: null, number: 8, date: '2020-02-10' });
    expect(page.sessions).toEqual([]);
    expect(JSON.stringify(page)).not.toContain('U13 Secret Crypt');
    expect(JSON.stringify(page)).not.toContain(hidden);
    // Set by hand to the same number: still the number and the date only.
    await alice.progression.setSession({ id: page.entries[0]!.id, session: 8 });
    const byHand = await alice.progression.list({ id: sheet });
    expect(byHand.entries[0]!.session).toEqual({ id: null, title: null, number: 8, date: '2020-02-10' });
    expect(JSON.stringify(byHand)).not.toContain(hidden);
    // The DM gets the whole log; once it is opened, so does she.
    expect((await dm.progression.list({ id: sheet })).entries[0]!.session).toEqual({ id: hidden, title: 'U13 Secret Crypt', number: 8, date: '2020-02-10' });
    await open(hidden);
    expect((await alice.progression.list({ id: sheet })).entries[0]!.session).toMatchObject({ id: hidden, title: 'U13 Secret Crypt' });
  });

  it('the numbers U11 filled in are dropped and the hand-typed ones stay: in the table migration and in an older export file', async () => {
    // The table migration 0012, on a progression table as U11 left it.
    const sqlite = new Database(':memory:');
    try {
      sqlite.exec('CREATE TABLE `progression` (`id` integer PRIMARY KEY, `session` integer, `session_from_log` integer DEFAULT false NOT NULL)');
      sqlite.exec('INSERT INTO `progression` VALUES (1, 4, 1), (2, 6, 0), (3, NULL, 0)');
      const file = fs.readdirSync(path.resolve(import.meta.dirname, '../drizzle')).find((f) => f.startsWith('0012_'))!;
      for (const statement of fs.readFileSync(path.resolve(import.meta.dirname, '../drizzle', file), 'utf8').split('--> statement-breakpoint')) sqlite.exec(statement);
      expect(sqlite.prepare('SELECT * FROM `progression` ORDER BY `id`').all()).toEqual([
        { id: 1, session: null },
        { id: 2, session: 6 },
        { id: 3, session: null },
      ]);
    } finally {
      sqlite.close();
    }

    // An export file written by U11.
    const { dm, systemId, a, log, entry } = await logs();
    await log(3, '2020-01-10', [a]);
    const one = await entry('2020-02-15');
    const two = await entry('2020-02-16');
    await dm.progression.setSession({ id: two, session: 6 });
    const file = await dm.system.export({ systemId });
    expect(file.progression!.map((p) => [p.session, 'sessionFromLog' in p])).toEqual([
      [null, false],
      [6, false],
    ]);
    const old = { ...file, progression: file.progression!.map((p) => ({ ...p, session: p.session ?? 4, sessionFromLog: p.session === null })) };
    const copyId = (await dm.system.import({ data: old })).systemId;
    const copySheet = (await dm.entity.list({ systemId: copyId })).find((e) => e.name === 'Prog Hero')!.id;
    expect((await dm.progression.list({ id: copySheet })).entries.map((e) => [e.session?.number, e.sessionByHand])).toEqual([
      [6, true],
      [3, false],
    ]);
    expect(one).toBeLessThan(two);
  });
});

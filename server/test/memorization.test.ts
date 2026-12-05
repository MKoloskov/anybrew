import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// Spells Known and Memorization (task U12): the limit of today's list from the class, the own
// number, "does not prepare", several classes, a tick over the limit, Cast, Regain and the day buttons.

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

type ClassPick = [name: string, level: number];

/** Alice's spellcaster with INT 16, WIS 12 and CHA 8, with the classes asked for; Bob is another player. */
async function caster(classes: ClassPick[] = [['Wizard', 2]]) {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const classIds: Record<string, string> = {};
  for (const [name] of classes) classIds[name] = (await w.dm.entity.importClass({ systemId: w.systemId, data: { anybrew: 'class', name }, dryRun: false })).ruleId!;
  const sheet = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Mage' });
  await w.dm.entity.setModules({ id: sheet.id, modules: ['spellcasting'] });
  for (const [fieldId, value] of [['int', 16], ['wis', 12], ['cha', 8]] as const) await alice.entity.setField({ id: sheet.id, fieldId, value });
  if (classes.length)
    await alice.entity.setField({ id: sheet.id, fieldId: 'classes', value: classes.map(([name, level]) => ({ classId: classIds[name]!, subclass: null, level })) });
  /** A spell of the library that the character knows. Returns the id of the link. */
  const know = async (name: string, circle: number, data: Record<string, unknown> = {}, audience = ALL) => {
    const { id } = await w.dm.entity.create({ systemId: w.systemId, typeKey: 'spell', name });
    await w.dm.entity.setVisibility({ id, audience });
    await w.dm.entity.setField({ id, fieldId: 'circle', value: circle });
    return (await w.dm.entity.link({ fromId: sheet.id, kind: 'knows', toId: id, data })).id;
  };
  const dataOf = async (linkId: string, c: Client = w.dm) => (await c.entity.links({ id: sheet.id })).find((l) => l.id === linkId)?.data;
  const tick = (linkId: string, c: Client = alice) => c.entity.updateLink({ linkId, data: { memorized: true } });
  const limits = async (c: Client = alice) => (await c.spells.memorization({ id: sheet.id })).limits;
  const slots = async () => {
    const v = (await w.dm.entity.get({ id: sheet.id })).values;
    return [v.slots_1, v.slots_2, v.slots_3, v.slots_4];
  };
  const setSlots = async (...pools: ([number, number] | null)[]) => {
    for (const [i, pool] of pools.entries()) if (pool) await alice.entity.setField({ id: sheet.id, fieldId: `slots_${i + 1}`, value: { cur: pool[0], max: pool[1] } });
  };
  return { ...w, alice, bob, sheet, classIds, know, dataOf, tick, limits, slots, setSlots };
}

async function message(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'OK';
  } catch (e) {
    return (e as Error).message;
  }
}

describe('"Can memorize" comes from the class', () => {
  it('starts with classic 5E by the name of the class, is never less than 1, and the DM changes the formula', async () => {
    const { dm, alice, classIds, limits } = await caster([['Wizard', 2]]);
    // Wizard: INT modifier 3 + class level 2.
    expect(await limits()).toEqual([
      { key: classIds.Wizard, classId: classIds.Wizard, name: 'Wizard', nameRu: null, mode: 'formula', formula: 'mod(int) + class_level', start: true, broken: false, level: 2, limit: 5, count: 0 },
    ]);
    // The owner may not edit the class formula; the DM may, with the level in the class and the sheet's own fields.
    const wizard = classIds.Wizard!;
    expect(await code(alice.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: '99' }))).toBe('FORBIDDEN');
    await dm.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: 'class_level * 2 + int_mod' });
    expect((await limits())[0]).toMatchObject({ mode: 'formula', formula: 'class_level * 2 + int_mod', start: false, limit: 7 });
    // A formula that gives less than 1 gives 1; one that cannot be read is refused.
    await dm.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: 'mod(cha) - 5' });
    expect((await limits())[0]).toMatchObject({ limit: 1, broken: false });
    expect(await code(dm.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: 'mod(int) +' }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: 'int plus level' }))).toBe('BAD_REQUEST');
    // The two words that are not a formula, in any case of letters.
    await dm.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: 'Does not prepare' });
    expect((await limits())[0]).toMatchObject({ mode: 'none', start: false, limit: null });
    await dm.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: 'no limit' });
    expect((await limits())[0]).toMatchObject({ mode: 'unlimited', start: false, limit: null });
    // Emptied, the start value by the name is back.
    await dm.entity.setField({ id: wizard, fieldId: 'spells_prepared', value: '' });
    expect((await limits())[0]).toMatchObject({ mode: 'formula', start: true, limit: 5 });
  });

  it('gives each classic class its start value, and a class of another name no limit', async () => {
    const { limits } = await caster([['Cleric', 3], ['Druid of the Coast', 1], ['Paladin', 5], ['Bard', 1], ['Sorcerer', 1], ['Warlock', 1], ['Ranger', 1], ['Artificer', 4]]);
    expect((await limits()).map((l) => [l.name, l.mode, l.formula, l.limit, l.start])).toEqual([
      ['Cleric', 'formula', 'mod(wis) + class_level', 4, true],
      ['Druid of the Coast', 'formula', 'mod(wis) + class_level', 2, true],
      // CHA modifier -1 + half of level 5.
      ['Paladin', 'formula', 'mod(cha) + floor(class_level / 2)', 1, true],
      ['Bard', 'none', null, null, true],
      ['Sorcerer', 'none', null, null, true],
      ['Warlock', 'none', null, null, true],
      ['Ranger', 'none', null, null, true],
      ['Artificer', 'unlimited', null, null, true],
    ]);
  });

  it('a character without classes has no limit; a class file may bring the formula', async () => {
    const { dm, systemId, limits } = await caster([]);
    expect(await limits()).toEqual([
      { key: '', classId: null, name: '', nameRu: null, mode: 'unlimited', formula: null, start: true, broken: false, level: null, limit: null, count: 0 },
    ]);
    const file = { anybrew: 'class', name: 'Rune Scribe', spellsPrepared: 'class_level + 2' };
    const { ruleId } = await dm.entity.importClass({ systemId, data: file, dryRun: false });
    expect((await dm.entity.get({ id: ruleId! })).values.spells_prepared).toBe('class_level + 2');
    expect(await code(dm.entity.importClass({ systemId, data: { ...file, spellsPrepared: 'class_level +' }, dryRun: false }))).toBe('BAD_REQUEST');
  });
});

describe('a "Today" tick over the limit', () => {
  it('is refused by the server with the limit in the message; cantrips are not counted', async () => {
    const { dm, alice, sheet, classIds, know, dataOf, tick, limits } = await caster([['Wizard', 1]]);
    await alice.entity.setField({ id: sheet.id, fieldId: 'int', value: 12 }); // 1 + 1 = 2
    const [shield, sleep, web, light] = [await know('Shield', 1), await know('Sleep', 1), await know('Web', 2), await know('Light', 0, { memorized: true })];
    await tick(shield);
    await tick(sleep);
    expect((await limits())[0]).toMatchObject({ limit: 2, count: 2 });
    expect(await message(tick(web))).toBe('The limit is reached: this character can memorize 2 spells as Wizard for a day. Untick another spell first.');
    expect(await code(tick(web, dm))).toBe('BAD_REQUEST');
    expect(await dataOf(web)).toEqual({});
    // Neither as the spell is added.
    const { id: extra } = await dm.entity.create({ systemId: (await dm.entity.get({ id: sheet.id })).systemId, typeKey: 'spell', name: 'Fly' });
    await dm.entity.setField({ id: extra, fieldId: 'circle', value: 3 });
    expect(await code(dm.entity.link({ fromId: sheet.id, kind: 'knows', toId: extra, data: { memorized: true } }))).toBe('BAD_REQUEST');
    // A cantrip takes no place, ticked or not; other data of a ticked spell still changes at the limit.
    expect(await dataOf(light)).toEqual({ memorized: true });
    await alice.entity.updateLink({ linkId: shield, data: { note: 'Always' } });
    // One unticked makes room for one.
    await alice.entity.updateLink({ linkId: sleep, data: { memorized: false } });
    await tick(web);
    expect(await dataOf(web)).toEqual({ memorized: true });
    // A limit lowered later keeps the ticks that are there and takes no new one.
    await dm.entity.setField({ id: classIds.Wizard!, fieldId: 'spells_prepared', value: '1' });
    expect((await limits())[0]).toMatchObject({ limit: 1, count: 2 });
    expect(await code(tick(sleep))).toBe('BAD_REQUEST');
  });

  it('the own number of the DM wins over the formula, and its old hand-filled field is gone', async () => {
    const { dm, alice, sheet, know, tick, limits } = await caster([['Wizard', 2]]);
    expect(await code(alice.entity.setField({ id: sheet.id, fieldId: 'memorize_own', value: 9 }))).toBe('FORBIDDEN');
    expect(await code(dm.entity.setField({ id: sheet.id, fieldId: 'memorize_limit', value: 9 }))).toBe('FORBIDDEN');
    await dm.entity.setField({ id: sheet.id, fieldId: 'memorize_own', value: 1 });
    expect(await limits()).toEqual([{ key: 'own', classId: null, name: '', nameRu: null, mode: 'own', formula: null, start: false, broken: false, level: null, limit: 1, count: 0 }]);
    const [shield, sleep] = [await know('Shield', 1), await know('Sleep', 1)];
    await tick(shield);
    expect(await message(tick(sleep))).toBe('The limit is reached: this character can memorize 1 spell for a day. Untick another spell first.');
    // Without the own number the formula counts again: 3 + 2.
    await dm.entity.setField({ id: sheet.id, fieldId: 'memorize_own', value: null });
    await tick(sleep);
    expect((await limits())[0]).toMatchObject({ mode: 'formula', limit: 5, count: 2 });
  });

  it('a class that does not prepare has every known spell on the list every day, without a limit', async () => {
    const { alice, sheet, know, limits, setSlots, slots } = await caster([['Sorcerer', 3]]);
    const links = [];
    for (const name of ['Shield', 'Sleep', 'Web', 'Fly']) links.push(await know(name, 1));
    const view = await alice.spells.memorization({ id: sheet.id });
    expect(view.spells.map((s) => s.always)).toEqual([true, true, true, true]);
    expect((await limits())[0]).toMatchObject({ mode: 'none', limit: null, count: 0 });
    // Cast without a tick.
    await setSlots([2, 2]);
    await alice.spells.cast({ id: sheet.id, linkId: links[0]!, circle: 1 });
    expect((await slots())[0]).toEqual({ cur: 1, max: 2 });
  });

  it('several classes: each has its own limit, and a spell counts against the class named in its source', async () => {
    const { alice, sheet, classIds, know, tick, limits } = await caster([['Sorcerer', 1], ['Wizard', 1], ['Cleric', 1]]);
    await alice.entity.setField({ id: sheet.id, fieldId: 'int', value: 10 }); // Wizard 0 + 1 = 1; Cleric 1 + 1 = 2
    const bless = await know('Bless', 1, { source: 'Cleric' });
    const cure = await know('Cure Wounds', 1, { source: 'cleric (domain)' });
    const aid = await know('Aid', 2, { source: 'Cleric' });
    const shield = await know('Shield', 1, { source: 'Wizard' });
    const sleep = await know('Sleep', 1, { source: 'Scroll' });
    const charm = await know('Charm', 1, { source: 'Sorcerer' });
    const view = await alice.spells.memorization({ id: sheet.id });
    const of = (linkId: string) => view.spells.find((s) => s.linkId === linkId)!;
    expect([bless, cure, aid, shield, sleep, charm].map((l) => [of(l).limit, of(l).always])).toEqual([
      [classIds.Cleric, false],
      [classIds.Cleric, false],
      [classIds.Cleric, false],
      [classIds.Wizard, false],
      // A source that names no class of the character: the first class that prepares.
      [classIds.Wizard, false],
      [classIds.Sorcerer, true],
    ]);
    await tick(shield);
    expect(await message(tick(sleep))).toContain('1 spell as Wizard');
    await tick(bless);
    await tick(cure);
    expect(await message(tick(aid))).toContain('2 spells as Cleric');
    expect((await limits()).map((l) => [l.name, l.limit, l.count])).toEqual([
      ['Sorcerer', null, 0],
      ['Wizard', 1, 1],
      ['Cleric', 2, 2],
    ]);
    // A ticked spell cannot move into a class that is full.
    expect(await code(alice.entity.updateLink({ linkId: bless, data: { source: 'Wizard' } }))).toBe('BAD_REQUEST');
    await alice.entity.updateLink({ linkId: shield, data: { memorized: false } });
    await alice.entity.updateLink({ linkId: bless, data: { source: 'Wizard' } });
    await tick(aid);
  });
});

describe('Cast, Regain and the day buttons', () => {
  it('a spell goes into a free slot of its own or a higher circle, not a lower one, and not without a free slot', async () => {
    const { alice, sheet, know, dataOf, tick, slots, setSlots } = await caster();
    const web = await know('Web', 2);
    const shield = await know('Shield', 1);
    const light = await know('Light', 0);
    await setSlots([2, 2], [1, 1], [0, 1]);
    const cast = (linkId: string, circle: number) => alice.spells.cast({ id: sheet.id, linkId, circle });
    // Not on today's list yet.
    expect(await message(cast(web, 2))).toBe('“Web” is not on today’s list');
    await tick(web);
    await tick(shield);
    expect(await message(cast(web, 1))).toBe('A spell of circle 2 cannot go into a slot of circle 1');
    await cast(web, 2);
    expect(await dataOf(web)).toEqual({ memorized: true, cast: [2] });
    expect(await message(cast(web, 2))).toBe('No free slot of circle 2');
    expect(await message(cast(web, 3))).toBe('No free slot of circle 3');
    expect(await message(cast(web, 4))).toBe('This character has no slots of circle 4');
    expect(await message(cast(light, 1))).toBe('A cantrip uses no slot');
    expect(await code(cast('no-such-link', 1))).toBe('NOT_FOUND');
    // The same spell twice, once into a higher circle.
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_3', value: { cur: 1, max: 1 } });
    await cast(shield, 1);
    await cast(shield, 3);
    await cast(shield, 1);
    expect(await dataOf(shield)).toEqual({ memorized: true, cast: [1, 1, 3] });
    expect(await slots()).toEqual([{ cur: 0, max: 2 }, { cur: 0, max: 1 }, { cur: 0, max: 1 }, undefined]);
    // Which slots a spell fills cannot be written as link data.
    expect(await code(alice.entity.updateLink({ linkId: web, data: { cast: [] } }))).toBe('BAD_REQUEST');
    expect(await code(alice.entity.updateLink({ linkId: web, data: { cast: null } }))).toBe('BAD_REQUEST');
  });

  it('a cast is two logged changes, and Regain frees one slot', async () => {
    const { dm, alice, sheet, know, dataOf, tick, slots, setSlots } = await caster();
    const shield = await know('Shield', 1, { memorized: true });
    const sleep = await know('Sleep', 1);
    await tick(sleep);
    await setSlots([3, 3]);
    await alice.spells.cast({ id: sheet.id, linkId: shield, circle: 1 });
    const history = await dm.entity.history({ id: sheet.id });
    expect(history.slice(0, 2).map((c) => [c.target, c.target === 'field' ? c.key : c.label, c.canRevert])).toEqual([
      ['link', 'Shield', true],
      ['field', 'slots_1', true],
    ]);
    await alice.spells.cast({ id: sheet.id, linkId: shield, circle: 1 });
    await alice.spells.cast({ id: sheet.id, linkId: sleep, circle: 1 });
    const regain = (linkId?: string) => alice.spells.regain({ id: sheet.id, circle: 1, linkId });
    // Every used slot holds a spell, so there is none to free without naming the spell.
    expect(await message(regain())).toBe('No used slot of circle 1 without a spell');
    await regain(shield);
    expect(await dataOf(shield)).toEqual({ memorized: true, cast: [1] });
    expect((await slots())[0]).toEqual({ cur: 1, max: 3 });
    await regain(sleep);
    expect(await dataOf(sleep)).toEqual({ memorized: true });
    expect(await message(regain(sleep))).toBe('That spell is in no slot of circle 1');
    expect(await message(alice.spells.regain({ id: sheet.id, circle: 4 }))).toBe('This character has no slots of circle 4');
    // A slot used by hand (as before the slots kept names) holds no spell and is freed without one.
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_1', value: { cur: 0, max: 3 } });
    await regain();
    await regain();
    expect((await slots())[0]).toEqual({ cur: 2, max: 3 });
    expect(await code(regain())).toBe('BAD_REQUEST');
    // The pool was filled by hand while a spell still stood in a slot: Regain takes the name away only.
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_1', value: { cur: 3, max: 3 } });
    await regain(shield);
    expect(await dataOf(shield)).toEqual({ memorized: true });
    expect((await slots())[0]).toEqual({ cur: 3, max: 3 });
  });

  it('"New day" frees every slot and keeps the list; "Clear the list" unticks every spell', async () => {
    const { dm, alice, sheet, know, dataOf, tick, slots, setSlots } = await caster();
    const shield = await know('Shield', 1);
    const web = await know('Web', 2);
    await tick(shield);
    await tick(web);
    await setSlots([2, 2], [1, 1]);
    await alice.spells.cast({ id: sheet.id, linkId: shield, circle: 1 });
    await alice.spells.cast({ id: sheet.id, linkId: web, circle: 2 });
    expect(await alice.spells.newDay({ id: sheet.id })).toEqual({ refilled: 2 });
    expect(await slots()).toEqual([{ cur: 2, max: 2 }, { cur: 1, max: 1 }, undefined, undefined]);
    expect(await dataOf(shield)).toEqual({ memorized: true });
    expect(await dataOf(web)).toEqual({ memorized: true });
    // Every freed pool and every emptied slot is its own change, which the DM can undo.
    const day = (await dm.entity.history({ id: sheet.id })).slice(0, 4);
    expect(day.map((c) => c.target).sort()).toEqual(['field', 'field', 'link', 'link']);
    expect(day.every((c) => c.canRevert)).toBe(true);
    expect(await dm.spells.clearMemorized({ id: sheet.id })).toEqual({ cleared: 2 });
    expect(await dataOf(shield)).toEqual({});
    expect(await dataOf(web)).toEqual({});
  });
});

describe('who may use the two pages', () => {
  it('a player who is not the owner receives nothing of them and can do nothing on them', async () => {
    const { dm, alice, bob, sheet, know, tick, setSlots, slots, dataOf } = await caster();
    const shield = await know('Shield', 1);
    await tick(shield);
    await setSlots([2, 2]);
    await alice.spells.cast({ id: sheet.id, linkId: shield, circle: 1 });
    const tries = () => [
      bob.spells.memorization({ id: sheet.id }),
      bob.spells.cast({ id: sheet.id, linkId: shield, circle: 1 }),
      bob.spells.regain({ id: sheet.id, circle: 1, linkId: shield }),
      bob.spells.regain({ id: sheet.id, circle: 1 }),
      bob.spells.newDay({ id: sheet.id }),
      bob.spells.clearMemorized({ id: sheet.id }),
      bob.entity.updateLink({ linkId: shield, data: { memorized: false } }),
    ];
    // A sheet he cannot see answers like one that does not exist.
    for (const t of tries()) expect(await code(t)).toBe('NOT_FOUND');
    await dm.entity.setVisibility({ id: sheet.id, audience: ALL });
    for (const t of tries()) expect(await code(t)).toBe('FORBIDDEN');
    // Of the character he receives the outside view: no spells, no slots, no own number.
    await dm.entity.setField({ id: sheet.id, fieldId: 'memorize_own', value: 4 });
    const seen = await bob.entity.get({ id: sheet.id });
    expect(Object.keys(seen.values).filter((k) => /slots_|memorize|spell/.test(k))).toEqual([]);
    expect(await bob.entity.links({ id: sheet.id })).toEqual([]);
    expect((await slots())[0]).toEqual({ cur: 1, max: 2 });
    expect(await dataOf(shield)).toEqual({ memorized: true, cast: [1] });
  });

  it('the owner does all of it herself; a spell hidden from her stays hidden, also in a slot', async () => {
    const { dm, alice, sheet, know, dataOf, setSlots, slots } = await caster();
    const doom = await know('Whispered Doom', 1, { memorized: true }, DM_ONLY);
    const shield = await know('Shield', 1, { memorized: true });
    await setSlots([2, 2]);
    await dm.spells.cast({ id: sheet.id, linkId: doom, circle: 1 });
    // She does not receive the spell, cannot cast it, and the limit still counts it.
    const view = await alice.spells.memorization({ id: sheet.id });
    expect(view.spells.map((s) => s.linkId)).toEqual([shield]);
    expect(view.limits[0]).toMatchObject({ limit: 5, count: 2 });
    expect(JSON.stringify(view)).not.toContain('Doom');
    expect(await code(alice.spells.cast({ id: sheet.id, linkId: doom, circle: 1 }))).toBe('NOT_FOUND');
    expect(await code(alice.spells.regain({ id: sheet.id, circle: 1, linkId: doom }))).toBe('NOT_FOUND');
    // To her the slot is used without a name; she frees it, and the hidden spell leaves it.
    await alice.spells.regain({ id: sheet.id, circle: 1 });
    expect((await slots())[0]).toEqual({ cur: 2, max: 2 });
    expect(await dataOf(doom)).toEqual({ memorized: true });
    // Tick, cast, regain, a new day and clearing the list are all hers.
    await alice.spells.cast({ id: sheet.id, linkId: shield, circle: 1 });
    await alice.spells.regain({ id: sheet.id, circle: 1, linkId: shield });
    await alice.spells.cast({ id: sheet.id, linkId: shield, circle: 1 });
    expect(await alice.spells.newDay({ id: sheet.id })).toEqual({ refilled: 1 });
    expect(await alice.spells.clearMemorized({ id: sheet.id })).toEqual({ cleared: 1 });
    expect(await dataOf(shield)).toEqual({});
    expect(await dataOf(doom)).toEqual({ memorized: true });
  });
});

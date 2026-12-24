import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// Choices inside an ability (task C7): the options of a feature, what a character chose under each
// link of an ability (an option, a feat, a spell, a typed text), who may choose and who receives what,
// History and Progression History, `choose` and `options` in the class file, export, copy and restore.

const DM_ONLY = { all: false, players: [], parties: [] };
const EVERYONE = { all: true, players: [], parties: [] };

const fighterFile = {
  anybrew: 'class',
  name: 'C7 Fighter',
  hitDie: 10,
  features: [
    {
      name: 'C7 Fighting Style',
      level: 1,
      choose: { count: 1, from: 'options' },
      options: [
        { name: 'C7 Archery', description: '<p>+2 to ranged attack rolls.</p>' },
        { name: 'C7 Defense', nameRu: 'Оборона', description: '<p>+1 to AC in armor.</p>' },
        { name: 'C7 Dueling' },
      ],
    },
    { name: 'C7 Second Wind', level: 1 },
    { name: 'C7 Bonus Feats', level: 2, choose: { count: 2, from: 'feat' } },
    { name: 'C7 Signature Spell', levels: [3, 5], choose: { from: 'spell' } },
    { name: 'C7 Ability Score Improvement', levels: [4, 8], choose: { count: 1, from: 'text', label: 'Ability scores raised' } },
  ],
};

async function setup() {
  const w = await world(['alice', 'bob']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const fighter = (await dm.entity.importClass({ systemId, data: fighterFile, dryRun: false })).ruleId!;
  const sheet = (await alice.entity.create({ systemId, typeKey: 'character', name: 'C7 Brienne' })).id;
  await dm.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: fighter, subclass: null, level: 8 }] });
  const featureId = async (name: string, systemIdOf = systemId) => (await dm.entity.list({ systemId: systemIdOf, typeKey: 'feature' })).find((f) => f.name === name)!.id;
  const make = async (typeKey: string, name: string, fields: Record<string, unknown> = {}, audience?: typeof DM_ONLY) => {
    const { id } = await dm.entity.create({ systemId, typeKey, name });
    for (const [fieldId, value] of Object.entries(fields)) await dm.entity.setField({ id, fieldId, value });
    await dm.entity.setVisibility({ id, audience: audience ?? EVERYONE });
    return id;
  };
  const feats = { alert: await make('feature', 'C7 Alert', { ftype: 'Feat' }), tough: await make('feature', 'C7 Tough', { ftype: 'Feat' }), lucky: await make('feature', 'C7 Lucky', { ftype: 'Feat' }) };
  const spells = {
    fireball: await make('spell', 'C7 Fireball', { circle: 3 }),
    shield: await make('spell', 'C7 Shield', { circle: 1 }),
    secret: await make('spell', 'C7 Secret Spell', { circle: 2 }, DM_ONLY),
  };
  const options = { archery: await featureId('C7 Archery'), defense: await featureId('C7 Defense'), dueling: await featureId('C7 Dueling') };
  /** "Add all up to level 8": every ability of the class, and the links that ask for a choice. */
  const addAll = () => dm.classAbility.add({ id: sheet, classId: fighter, part: 'class' });
  /** The `has` link of an ability of the character, by its name and the level gained. */
  const ability = async (name: string, level: number, c: Client = dm, id = sheet) =>
    (await c.entity.links({ id })).find((l) => l.kind === 'has' && l.other.name === name && l.data.level === level)!;
  /** The names of what is chosen under one ability link, as `c` receives them. */
  const chosen = async (linkId: string, c: Client = dm, id = sheet) =>
    (await c.entity.links({ id }))
      .filter((l) => l.kind === 'chose' && l.data.of === linkId)
      .map((l) => l.other.name)
      .sort();
  return { ...w, alice, bob, fighter, sheet, featureId, make, feats, spells, options, addAll, ability, chosen };
}

describe('the class file with `choose` and `options`', () => {
  it('the review shows them, the import makes the options features of their own, and a second import doubles nothing', async () => {
    const { dm, systemId, featureId, options } = await setup();
    const review = await dm.entity.importClass({ systemId, data: fighterFile, dryRun: true });
    expect(review.features.find((f) => f.name === 'C7 Fighting Style')).toMatchObject({
      status: 'update',
      choose: { count: 1, from: 'options', label: null },
      options: [
        { name: 'C7 Archery', status: 'update' },
        { name: 'C7 Defense', status: 'update' },
        { name: 'C7 Dueling', status: 'update' },
      ],
    });
    // The count is one when the file leaves it out.
    expect(review.features.find((f) => f.name === 'C7 Signature Spell')).toMatchObject({ choose: { count: 1, from: 'spell', label: null }, options: [] });
    expect(review.features.find((f) => f.name === 'C7 Ability Score Improvement')!.choose).toEqual({ count: 1, from: 'text', label: 'Ability scores raised' });
    expect(review.features.find((f) => f.name === 'C7 Second Wind')).toMatchObject({ choose: null, options: [] });

    const style = await dm.entity.get({ id: await featureId('C7 Fighting Style') });
    expect(style.values).toMatchObject({ choose_from: 'options', choose_count: 1, class: 'C7 Fighter', ftype: 'Class feature' });
    expect((await dm.entity.get({ id: await featureId('C7 Bonus Feats') })).values).toMatchObject({ choose_from: 'feat', choose_count: 2 });
    expect((await dm.entity.get({ id: await featureId('C7 Ability Score Improvement') })).values).toMatchObject({ choose_from: 'text', choose_label: 'Ability scores raised' });
    // A feature of a file without them imports as before.
    const plain = (await dm.entity.get({ id: await featureId('C7 Second Wind') })).values;
    expect([plain.choose_from, plain.choose_count, plain.choose_label]).toEqual([undefined, undefined, undefined]);

    // An option is a feature with its own page, Russian name and text, tied to its parent.
    const defense = await dm.entity.get({ id: options.defense });
    expect(defense).toMatchObject({ typeKey: 'feature', name: 'C7 Defense', nameRu: 'Оборона' });
    expect(defense.values).toMatchObject({ ftype: 'Option', class: 'C7 Fighter', description: '<p>+1 to AC in armor.</p>' });
    const ofStyle = (await dm.entity.links({ id: style.id })).filter((l) => l.kind === 'option_of');
    expect(ofStyle.map((l) => [l.direction, l.other.name]).sort()).toEqual([['in', 'C7 Archery'], ['in', 'C7 Defense'], ['in', 'C7 Dueling']]);
    expect((await dm.entity.links({ id: options.defense })).filter((l) => l.kind === 'option_of').map((l) => [l.direction, l.other.id])).toEqual([['out', style.id]]);
    // It is found by the search like every feature.
    expect(JSON.stringify(await dm.search.system({ systemId, query: 'C7 Defense' }))).toContain(options.defense);

    // The same file again: nothing is doubled; a changed text of an option arrives, a new option is added.
    const count = (await dm.entity.list({ systemId, typeKey: 'feature' })).length;
    await dm.entity.importClass({ systemId, data: fighterFile, dryRun: false });
    expect(await dm.entity.list({ systemId, typeKey: 'feature' })).toHaveLength(count);
    expect((await dm.entity.links({ id: style.id })).filter((l) => l.kind === 'option_of')).toHaveLength(3);
    const later = {
      ...fighterFile,
      features: [{ name: 'C7 Fighting Style', level: 1, options: [{ name: 'C7 Defense', description: '<p>+1 to AC while wearing armor.</p>' }, { name: 'C7 Protection' }] }],
    };
    const again = await dm.entity.importClass({ systemId, data: later, dryRun: true });
    // Options without `choose` are a choice of one of them.
    expect(again.features[0]).toMatchObject({ choose: { count: 1, from: 'options' }, options: [{ name: 'C7 Defense', status: 'update' }, { name: 'C7 Protection', status: 'new' }] });
    await dm.entity.importClass({ systemId, data: later, dryRun: false });
    expect(await dm.entity.list({ systemId, typeKey: 'feature' })).toHaveLength(count + 1);
    expect((await dm.entity.get({ id: options.defense })).values.description).toBe('<p>+1 to AC while wearing armor.</p>');
    // An option the file no longer names stays.
    expect((await dm.entity.links({ id: style.id })).filter((l) => l.kind === 'option_of').map((l) => l.other.name).sort()).toEqual(['C7 Archery', 'C7 Defense', 'C7 Dueling', 'C7 Protection']);

    // A bad choice is refused by the review.
    const bad = (choose: unknown, extra: object = {}) => code(dm.entity.importClass({ systemId, data: { ...fighterFile, features: [{ name: 'Bad', level: 1, choose, ...extra }] }, dryRun: true }));
    expect(await bad({ count: 1, from: 'items' })).toBe('BAD_REQUEST');
    expect(await bad({ count: 0, from: 'spell' })).toBe('BAD_REQUEST');
    expect(await bad({ from: 'options' }, { options: [{ name: 'Twice' }, { name: 'twice' }] })).toBe('BAD_REQUEST');
  });

  it('a skipped ability brings no options, and an option is never taken for an ability of the class', async () => {
    const { dm, systemId } = await setup();
    const file = {
      anybrew: 'class',
      name: 'C7 Monk',
      features: [
        { name: 'C7 Way', level: 1, options: [{ name: 'C7 Open Hand' }, { name: 'C7 Stillness' }] },
        // An ability of the class with the name of an option of another ability.
        { name: 'C7 Stillness', level: 7 },
      ],
    };
    const before = (await dm.entity.list({ systemId, typeKey: 'feature' })).length;
    await dm.entity.importClass({ systemId, data: file, dryRun: false, skip: ['|c7 way'] });
    expect(await dm.entity.list({ systemId, typeKey: 'feature' })).toHaveLength(before + 1);
    await dm.entity.importClass({ systemId, data: file, dryRun: false });
    const all = (await dm.entity.list({ systemId, typeKey: 'feature' })).filter((f) => f.info.class === 'C7 Monk');
    expect(all.map((f) => [f.name, f.isOption]).sort()).toEqual([['C7 Open Hand', true], ['C7 Stillness', false], ['C7 Stillness', true], ['C7 Way', false]]);
    // Again: each is found as what it is.
    await dm.entity.importClass({ systemId, data: file, dryRun: false });
    expect((await dm.entity.list({ systemId, typeKey: 'feature' })).filter((f) => f.info.class === 'C7 Monk')).toHaveLength(4);
  });
});

describe('the options of a feature', () => {
  it('are not offered by the Add panel as lines of their own, and are marked in the feature list', async () => {
    const { dm, systemId, sheet, fighter, options } = await setup();
    // Even an option filed as a class feature of the class by hand is no line of the panel.
    await dm.entity.setField({ id: options.archery, fieldId: 'ftype', value: 'Class feature' });
    await dm.entity.setField({ id: options.archery, fieldId: 'tier', value: 1 });
    const offered = (await dm.classAbility.offered({ id: sheet })).class.find((b) => b.classId === fighter)!;
    expect(offered.abilities.map((a) => `${a.name} · ${a.level}`)).toEqual([
      'C7 Fighting Style · 1',
      'C7 Second Wind · 1',
      'C7 Bonus Feats · 2',
      'C7 Signature Spell · 3',
      'C7 Ability Score Improvement · 4',
      'C7 Signature Spell · 5',
      'C7 Ability Score Improvement · 8',
    ]);
    const list = await dm.entity.list({ systemId, typeKey: 'feature' });
    expect(list.filter((f) => f.isOption).map((f) => f.name).sort()).toEqual(['C7 Archery', 'C7 Defense', 'C7 Dueling']);
    expect(list.find((f) => f.name === 'C7 Fighting Style')!.isOption).toBe(false);
  });

  it('are added and removed by the DM only, do not nest, and a removed option stays a feature', async () => {
    const { dm, alice, systemId, featureId, options, make } = await setup();
    const style = await featureId('C7 Fighting Style');
    const wind = await featureId('C7 Second Wind');
    expect(await code(alice.choice.addOption({ parentId: style, name: 'C7 Mine' }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.link({ fromId: wind, kind: 'option_of', toId: style }))).toBe('FORBIDDEN');

    const made = await dm.choice.addOption({ parentId: style, name: 'C7 Great Weapon' });
    expect((await dm.entity.get({ id: made.id })).values).toMatchObject({ ftype: 'Option', class: 'C7 Fighter' });
    expect((await dm.entity.links({ id: style })).filter((l) => l.kind === 'option_of')).toHaveLength(4);
    // The same name twice, an option of an option, an option of something that is no feature.
    expect(await code(dm.choice.addOption({ parentId: style, name: 'c7 great weapon' }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.addOption({ parentId: made.id, name: 'C7 Deeper' }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.addOption({ parentId: await make('spell', 'C7 Not A Feature'), name: 'C7 X' }))).toBe('BAD_REQUEST');
    // An existing feature is tied by hand with the link itself, under the same rules.
    const loose = await make('feature', 'C7 Two-Weapon');
    await dm.entity.link({ fromId: loose, kind: 'option_of', toId: style });
    expect(await code(dm.entity.link({ fromId: loose, kind: 'option_of', toId: wind }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.link({ fromId: style, kind: 'option_of', toId: wind }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.link({ fromId: wind, kind: 'option_of', toId: options.archery }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.link({ fromId: wind, kind: 'option_of', toId: wind }))).toBe('BAD_REQUEST');

    // An option made by hand is seen by whoever sees its parent.
    await dm.entity.setVisibility({ id: wind, audience: DM_ONLY });
    const hidden = await dm.choice.addOption({ parentId: wind, name: 'C7 Hidden Option' });
    expect(await code(alice.entity.get({ id: hidden.id }))).toBe('NOT_FOUND');
    expect(JSON.stringify(await alice.entity.list({ systemId, typeKey: 'feature' }))).not.toContain('C7 Hidden Option');

    // Taken away: the link goes, the feature stays in the library and is no option any more.
    expect(await code(alice.entity.unlink({ linkId: made.linkId }))).toBe('FORBIDDEN');
    await dm.entity.unlink({ linkId: made.linkId });
    expect((await dm.entity.list({ systemId, typeKey: 'feature' })).find((f) => f.id === made.id)).toMatchObject({ name: 'C7 Great Weapon', isOption: false });
  });
});

describe('what a character chose', () => {
  it('adding abilities names the ones that ask for a choice, and each of the four kinds is recorded under its ability', async () => {
    const { dm, alice, systemId, sheet, addAll, ability, chosen, options, feats, spells } = await setup();
    const added = await addAll();
    expect(added.added).toBe(7);
    // All but Second Wind ask, in the order they were added.
    const links = await dm.entity.links({ id: sheet });
    expect(added.ask.map((id) => links.find((l) => l.id === id)!).map((l) => `${l.other.name} · ${l.data.level}`)).toEqual([
      'C7 Fighting Style · 1',
      'C7 Bonus Feats · 2',
      'C7 Signature Spell · 3',
      'C7 Ability Score Improvement · 4',
      'C7 Signature Spell · 5',
      'C7 Ability Score Improvement · 8',
    ]);
    // The sheet says what each ability asks for; skipped, nothing is chosen.
    expect((await ability('C7 Fighting Style', 1)).choose).toEqual({ count: 1, from: 'options', label: null });
    expect((await ability('C7 Bonus Feats', 2, alice)).choose).toEqual({ count: 2, from: 'feat', label: null });
    expect((await ability('C7 Second Wind', 1)).choose).toBeNull();
    expect(links.filter((l) => l.kind === 'chose')).toEqual([]);

    const style = await ability('C7 Fighting Style', 1);
    const bonus = await ability('C7 Bonus Feats', 2);
    const sig3 = await ability('C7 Signature Spell', 3);
    const asi4 = await ability('C7 Ability Score Improvement', 4);

    // What the dialog offers.
    const asked = await dm.choice.get({ linkId: style.id });
    expect(asked).toMatchObject({ name: 'C7 Fighting Style', level: 1, choose: { count: 1, from: 'options' }, picked: [], text: null });
    expect(asked.candidates.map((c) => c.name)).toEqual(['C7 Archery', 'C7 Defense', 'C7 Dueling']);
    expect((await dm.choice.get({ linkId: bonus.id })).candidates.map((c) => c.name)).toEqual(['C7 Alert', 'C7 Lucky', 'C7 Tough']);
    expect((await dm.choice.get({ linkId: sig3.id })).candidates.map((c) => [c.name, c.circle])).toEqual([['C7 Fireball', 3], ['C7 Secret Spell', 2], ['C7 Shield', 1]]);
    expect((await dm.choice.get({ linkId: asi4.id })).candidates).toEqual([]);

    await dm.choice.set({ linkId: style.id, picks: [options.archery] });
    await dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.tough] });
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });
    await dm.choice.set({ linkId: asi4.id, text: '  +2 Strength ' });
    expect(await chosen(style.id)).toEqual(['C7 Archery']);
    expect(await chosen(bonus.id)).toEqual(['C7 Alert', 'C7 Tough']);
    expect(await chosen(sig3.id)).toEqual(['C7 Fireball']);
    expect((await ability('C7 Ability Score Improvement', 4)).data).toMatchObject({ level: 4, choice: '+2 Strength' });
    expect((await dm.choice.get({ linkId: bonus.id })).picked.sort()).toEqual([feats.alert, feats.tough].sort());
    expect((await dm.choice.get({ linkId: asi4.id })).text).toBe('+2 Strength');

    // A chosen option or feat is no row of its own on the ability pages: the character still has its seven abilities.
    const after = await dm.entity.links({ id: sheet });
    expect(after.filter((l) => l.kind === 'has')).toHaveLength(7);
    expect(after.filter((l) => l.kind === 'chose')).toHaveLength(4);
    // Nor does a chosen entry list the character among those that have it.
    expect((await dm.entity.links({ id: options.archery })).filter((l) => l.other.typeKey === 'character')).toEqual([]);
    expect((await dm.entity.links({ id: spells.fireball })).filter((l) => l.other.typeKey === 'character')).toEqual([]);
    expect((await dm.entity.list({ systemId, typeKey: 'spell' })).find((s) => s.id === spells.fireball)!.holderIds).toEqual([]);
  });

  it('refuses more than the stated number, the same entry twice, and what the ability does not offer', async () => {
    const { dm, sheet, addAll, ability, chosen, options, feats, spells, featureId } = await setup();
    await addAll();
    const style = await ability('C7 Fighting Style', 1);
    const bonus = await ability('C7 Bonus Feats', 2);
    const sig3 = await ability('C7 Signature Spell', 3);
    const asi4 = await ability('C7 Ability Score Improvement', 4);
    const wind = await ability('C7 Second Wind', 1);

    expect(await code(dm.choice.set({ linkId: style.id, picks: [options.archery, options.defense] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.tough, feats.lucky] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.alert] }))).toBe('BAD_REQUEST');
    // Not one of what the ability offers: a spell or a feat among options, an option among feats, a class feature, an id that is nothing.
    expect(await code(dm.choice.set({ linkId: style.id, picks: [spells.fireball] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: style.id, picks: [feats.alert] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: bonus.id, picks: [options.archery] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: sig3.id, picks: [await featureId('C7 Second Wind')] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: sig3.id, picks: ['no-such-entry-0000000'] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: sig3.id, picks: [sheet] }))).toBe('BAD_REQUEST');
    // A text where an entry is asked for, an entry where a text is asked for, anything where nothing is asked for.
    expect(await code(dm.choice.set({ linkId: style.id, text: 'Archery' }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: asi4.id, picks: [feats.alert] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: wind.id, picks: [feats.alert] }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: wind.id, text: 'x' }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: asi4.id, text: 'x'.repeat(201) }))).toBe('BAD_REQUEST');
    expect(await code(dm.choice.set({ linkId: 'no-such-link-00000000' }))).toBe('NOT_FOUND');
    expect((await dm.entity.links({ id: sheet })).filter((l) => l.kind === 'chose')).toEqual([]);
    // A deleted option cannot be chosen.
    await dm.entity.delete({ id: options.dueling });
    expect(await code(dm.choice.set({ linkId: style.id, picks: [options.dueling] }))).toBe('BAD_REQUEST');

    // The general link routes do not make, change or remove a choice, for the DM either.
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });
    await dm.choice.set({ linkId: asi4.id, text: '+2 Strength' });
    const choice = (await dm.entity.links({ id: sheet })).find((l) => l.kind === 'chose')!;
    expect(await code(dm.entity.link({ fromId: sheet, kind: 'chose', toId: spells.shield, data: { of: sig3.id } }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.updateLink({ linkId: choice.id, data: { of: style.id } }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.unlink({ linkId: choice.id }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.updateLink({ linkId: asi4.id, data: { choice: 'By hand' } }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.link({ fromId: sheet, kind: 'has', toId: await featureId('C7 Second Wind'), data: { choice: 'By hand' } }))).toBe('BAD_REQUEST');
    expect(await chosen(sig3.id)).toEqual(['C7 Fireball']);
    expect((await ability('C7 Ability Score Improvement', 4)).data.choice).toBe('+2 Strength');
  });

  it('a choice is changed and removed, and two links of one ability hold different choices', async () => {
    const { dm, sheet, addAll, ability, chosen, options, feats, spells } = await setup();
    await addAll();
    const style = await ability('C7 Fighting Style', 1);
    const bonus = await ability('C7 Bonus Feats', 2);
    const sig3 = await ability('C7 Signature Spell', 3);
    const sig5 = await ability('C7 Signature Spell', 5);
    const asi4 = await ability('C7 Ability Score Improvement', 4);
    const asi8 = await ability('C7 Ability Score Improvement', 8);

    await dm.choice.set({ linkId: style.id, picks: [options.archery] });
    await dm.choice.set({ linkId: style.id, picks: [options.defense] });
    expect(await chosen(style.id)).toEqual(['C7 Defense']);
    // One of two is swapped; the one that stays keeps its link.
    await dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.tough] });
    const kept = (await dm.entity.links({ id: sheet })).find((l) => l.kind === 'chose' && l.other.id === feats.alert)!.id;
    await dm.choice.set({ linkId: bonus.id, picks: [feats.lucky, feats.alert] });
    expect(await chosen(bonus.id)).toEqual(['C7 Alert', 'C7 Lucky']);
    expect((await dm.entity.links({ id: sheet })).find((l) => l.kind === 'chose' && l.other.id === feats.alert)!.id).toBe(kept);
    // Saved again as it is: nothing is written.
    const logged = (await dm.entity.history({ id: sheet })).length;
    await dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.lucky] });
    expect(await dm.entity.history({ id: sheet })).toHaveLength(logged);

    // The same spell may be chosen under each of the two links, and each link has its own choice.
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });
    await dm.choice.set({ linkId: sig5.id, picks: [spells.fireball] });
    await dm.choice.set({ linkId: sig5.id, picks: [spells.shield] });
    await dm.choice.set({ linkId: asi4.id, text: '+2 Strength' });
    await dm.choice.set({ linkId: asi8.id, text: '+1 Dexterity, +1 Constitution' });
    expect(await chosen(sig3.id)).toEqual(['C7 Fireball']);
    expect(await chosen(sig5.id)).toEqual(['C7 Shield']);
    expect((await ability('C7 Ability Score Improvement', 4)).data.choice).toBe('+2 Strength');
    expect((await ability('C7 Ability Score Improvement', 8)).data.choice).toBe('+1 Dexterity, +1 Constitution');

    // Removed: the entries and the text go, the ability stays.
    await dm.choice.set({ linkId: bonus.id, picks: [] });
    await dm.choice.set({ linkId: asi4.id, text: null });
    expect(await chosen(bonus.id)).toEqual([]);
    expect((await ability('C7 Ability Score Improvement', 4)).data).toEqual({ classId: asi4.data.classId, level: 4 });

    // Removing an ability removes its choices, and only its own.
    await dm.entity.unlink({ linkId: sig3.id });
    const left = await dm.entity.links({ id: sheet });
    expect(left.filter((l) => l.kind === 'chose').map((l) => [l.other.name, l.data.of]).sort()).toEqual([['C7 Defense', style.id], ['C7 Shield', sig5.id]]);
    // Each removed choice is a logged change of the character, before the ability's own.
    const log = (await dm.entity.history({ id: sheet })).slice(0, 2);
    expect(log.map((c) => [(c.oldValue as { kind: string }).kind, c.label, c.newValue])).toEqual([['has', 'C7 Signature Spell', null], ['chose', 'C7 Fireball', null]]);
  });

  it('a chosen spell is not a known spell', async () => {
    const { dm, alice, sheet, addAll, ability, spells } = await setup();
    await addAll();
    const sig3 = await ability('C7 Signature Spell', 3);
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });
    expect((await alice.entity.links({ id: sheet })).filter((l) => l.kind === 'knows')).toEqual([]);
    expect(JSON.stringify(await alice.spells.memorization({ id: sheet }))).not.toContain('C7 Fireball');
    expect(JSON.stringify(await alice.spells.memorization({ id: sheet }))).not.toContain(spells.fireball);
    // Unless it is also added there, which is a link of its own and leaves the choice alone.
    const known = await alice.entity.link({ fromId: sheet, kind: 'knows', toId: spells.fireball });
    await alice.entity.unlink({ linkId: known.id });
    expect((await alice.entity.links({ id: sheet })).filter((l) => l.kind === 'chose').map((l) => l.other.name)).toEqual(['C7 Fireball']);
  });
});

describe('who may choose and who receives what', () => {
  it('only the DM chooses; the owner sees the choices and changes nothing; another player receives nothing', async () => {
    const { dm, alice, bob, systemId, sheet, addAll, ability, chosen, options, spells } = await setup();
    await addAll();
    const style = await ability('C7 Fighting Style', 1);
    const sig3 = await ability('C7 Signature Spell', 3);
    const asi4 = await ability('C7 Ability Score Improvement', 4);
    await dm.choice.set({ linkId: style.id, picks: [options.archery] });
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });
    await dm.choice.set({ linkId: asi4.id, text: '+2 Strength' });

    // The owner: refused everywhere, by the general link routes too.
    expect(await code(alice.choice.get({ linkId: style.id }))).toBe('FORBIDDEN');
    expect(await code(alice.choice.set({ linkId: style.id, picks: [options.defense] }))).toBe('FORBIDDEN');
    expect(await code(alice.choice.set({ linkId: style.id, picks: [] }))).toBe('FORBIDDEN');
    expect(await code(alice.choice.set({ linkId: asi4.id, text: '+2 Charisma' }))).toBe('FORBIDDEN');
    const choice = (await alice.entity.links({ id: sheet })).find((l) => l.kind === 'chose' && l.other.id === options.archery)!;
    expect(await code(alice.entity.link({ fromId: sheet, kind: 'chose', toId: options.defense, data: { of: style.id } }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.unlink({ linkId: choice.id }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.updateLink({ linkId: choice.id, data: { of: sig3.id } }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.updateLink({ linkId: asi4.id, data: { choice: '+2 Charisma' } }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.updateLink({ linkId: asi4.id, data: { choice: null } }))).toBe('FORBIDDEN');
    // She sees all of it.
    expect(await chosen(style.id, alice)).toEqual(['C7 Archery']);
    expect(await chosen(sig3.id, alice)).toEqual(['C7 Fireball']);
    expect((await ability('C7 Ability Score Improvement', 4, alice)).data.choice).toBe('+2 Strength');
    expect((await ability('C7 Ability Score Improvement', 4, alice)).choose).toEqual({ count: 1, from: 'text', label: 'Ability scores raised' });
    expect((await dm.entity.links({ id: sheet })).filter((l) => l.kind === 'chose')).toHaveLength(2);

    // Another player: the character does not exist for him.
    for (const call of [bob.choice.get({ linkId: style.id }), bob.choice.set({ linkId: style.id, picks: [] }), bob.entity.links({ id: sheet })]) expect(await code(call)).toBe('NOT_FOUND');
    // Opened to everyone, the character shows its outside view: nothing of what it has or chose.
    await dm.entity.setVisibility({ id: sheet, audience: EVERYONE });
    expect(await bob.entity.links({ id: sheet })).toEqual([]);
    expect(await code(bob.choice.get({ linkId: style.id }))).toBe('FORBIDDEN');
    expect(await code(bob.choice.set({ linkId: style.id, picks: [options.defense] }))).toBe('FORBIDDEN');
    const forBob = JSON.stringify([
      await bob.entity.get({ id: sheet }),
      await bob.entity.links({ id: options.archery }),
      await bob.entity.links({ id: spells.fireball }),
      await bob.entity.list({ systemId }),
    ]);
    expect(forBob).not.toContain('+2 Strength');
    expect(forBob).not.toContain(style.id);
    expect(forBob).not.toContain(choice.id);
    expect(await chosen(style.id)).toEqual(['C7 Archery']);
  });

  it('a chosen entry the owner may not see is not named to her, nor is a choice under an ability hidden from her', async () => {
    const { dm, alice, sheet, addAll, ability, chosen, spells, options, featureId } = await setup();
    await addAll();
    const sig3 = await ability('C7 Signature Spell', 3);
    const sig5 = await ability('C7 Signature Spell', 5);
    const style = await ability('C7 Fighting Style', 1);
    // A DM-only spell chosen for a player's character.
    await dm.choice.set({ linkId: sig3.id, picks: [spells.secret] });
    await dm.choice.set({ linkId: sig5.id, picks: [spells.fireball] });
    await dm.choice.set({ linkId: style.id, picks: [options.archery] });
    const secretLink = (await dm.entity.links({ id: sheet })).find((l) => l.kind === 'chose' && l.other.id === spells.secret)!.id;
    expect(await chosen(sig3.id)).toEqual(['C7 Secret Spell']);

    const received = async () =>
      JSON.stringify([await alice.entity.get({ id: sheet }), await alice.entity.links({ id: sheet }), await alice.progression.list({ id: sheet }), await alice.entity.classInfo({ id: sheet })]);
    expect(await chosen(sig3.id, alice)).toEqual([]);
    expect(await chosen(sig5.id, alice)).toEqual(['C7 Fireball']);
    for (const mark of ['C7 Secret Spell', spells.secret, secretLink]) expect(await received()).not.toContain(mark);
    // Progression History tells her that a spell was chosen, without its name.
    const entries = (await alice.progression.list({ id: sheet })).entries.filter((e) => e.detail.choice);
    expect(entries.map((e) => [e.kind, e.name, e.subjectId, e.detail.ofName]).reverse()).toEqual([
      ['spell_added', null, null, 'C7 Signature Spell'],
      ['spell_added', 'C7 Fireball', spells.fireball, 'C7 Signature Spell'],
      ['feature_added', 'C7 Archery', options.archery, 'C7 Fighting Style'],
    ]);

    // The ability itself hidden from her: its row, what was chosen under it and its name stay on the server.
    await dm.entity.setVisibility({ id: await featureId('C7 Fighting Style'), audience: DM_ONLY });
    const archeryLink = (await dm.entity.links({ id: sheet })).find((l) => l.kind === 'chose' && l.other.id === options.archery)!.id;
    const links = await alice.entity.links({ id: sheet });
    expect(links.some((l) => l.other.name === 'C7 Fighting Style')).toBe(false);
    expect(links.some((l) => l.other.id === options.archery)).toBe(false);
    for (const mark of ['C7 Fighting Style', style.id, archeryLink]) expect(await received()).not.toContain(mark);
    expect((await alice.progression.list({ id: sheet })).entries.find((e) => e.name === 'C7 Archery')!.detail).toEqual({ choice: true });
    // The DM still has all of it.
    expect(await chosen(style.id)).toEqual(['C7 Archery']);
    expect((await dm.progression.list({ id: sheet })).entries.find((e) => e.name === 'C7 Secret Spell')!.detail).toEqual({ choice: true, ofName: 'C7 Signature Spell' });
  });
});

describe('History and Progression History', () => {
  it('each choice is a logged change that History undoes; a typed choice too', async () => {
    const { dm, alice, sheet, addAll, ability, chosen, feats, spells } = await setup();
    await addAll();
    const bonus = await ability('C7 Bonus Feats', 2);
    const sig3 = await ability('C7 Signature Spell', 3);
    const asi4 = await ability('C7 Ability Score Improvement', 4);
    await dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.tough] });
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });

    let log = await dm.entity.history({ id: sheet });
    const choosing = log.filter((c) => c.target === 'link' && (c.newValue as { kind?: string } | null)?.kind === 'chose');
    expect(choosing.map((c) => [c.label, c.canRevert]).reverse()).toEqual([['C7 Alert', true], ['C7 Tough', true], ['C7 Fireball', true]]);
    // Progression History: a chosen feat and a chosen spell have their entry, which names the ability.
    const told = async () =>
      (await alice.progression.list({ id: sheet })).entries
        .filter((e) => e.detail.choice)
        .map((e) => [e.kind, e.name, e.detail.ofName, e.undone])
        .reverse();
    expect(await told()).toEqual([
      ['feature_added', 'C7 Alert', 'C7 Bonus Feats', false],
      ['feature_added', 'C7 Tough', 'C7 Bonus Feats', false],
      ['spell_added', 'C7 Fireball', 'C7 Signature Spell', false],
    ]);

    // History is the DM's. The choosing of Tough is taken back: the link goes, its entry is marked as undone.
    const tough = choosing.find((c) => c.label === 'C7 Tough')!;
    expect(await code(alice.entity.revert({ changeId: tough.id }))).toBe('NOT_FOUND');
    await dm.entity.revert({ changeId: tough.id });
    expect(await chosen(bonus.id)).toEqual(['C7 Alert']);
    expect((await told())[1]).toEqual(['feature_added', 'C7 Tough', 'C7 Bonus Feats', true]);
    expect((await told()).some((e) => e[0] === 'feature_removed')).toBe(false);
    log = await dm.entity.history({ id: sheet });
    expect(log.find((c) => c.id === tough.id)!.canRevert).toBe(false);
    expect(await code(dm.entity.revert({ changeId: tough.id }))).toBe('BAD_REQUEST');

    // A removed choice writes its entry, and its removing is undone: it is back under the same ability.
    await dm.choice.set({ linkId: sig3.id, picks: [] });
    expect((await told()).at(-1)).toEqual(['spell_removed', 'C7 Fireball', 'C7 Signature Spell', false]);
    log = await dm.entity.history({ id: sheet });
    expect(log[0]).toMatchObject({ target: 'link', label: 'C7 Fireball', newValue: null, canRevert: true });
    await dm.entity.revert({ changeId: log[0]!.id });
    expect(await chosen(sig3.id)).toEqual(['C7 Fireball']);
    expect((await dm.entity.history({ id: sheet })).find((c) => c.id === log[0]!.id)!.canRevert).toBe(false);
    expect(await code(dm.entity.revert({ changeId: log[0]!.id }))).toBe('BAD_REQUEST');
    // Not past the count: with another spell chosen meanwhile, the removed one does not come back on top.
    await dm.choice.set({ linkId: sig3.id, picks: [spells.shield] });
    const swapped = (await dm.entity.history({ id: sheet })).find((c) => c.label === 'C7 Fireball' && c.newValue === null && c.canRevert)!;
    expect(await code(dm.entity.revert({ changeId: swapped.id }))).toBe('BAD_REQUEST');
    expect(await chosen(sig3.id)).toEqual(['C7 Shield']);

    // The typed choice is a change of the ability's link, undone like any other; it writes no Progression History entry.
    const before = (await alice.progression.list({ id: sheet })).entries.length;
    await dm.choice.set({ linkId: asi4.id, text: '+2 Strength' });
    await dm.choice.set({ linkId: asi4.id, text: '+2 Dexterity' });
    expect((await alice.progression.list({ id: sheet })).entries).toHaveLength(before);
    log = await dm.entity.history({ id: sheet });
    expect(log[0]).toMatchObject({ target: 'link', key: asi4.id, label: 'C7 Ability Score Improvement', canRevert: true });
    expect((log[0]!.newValue as { data: { choice: string } }).data.choice).toBe('+2 Dexterity');
    await dm.entity.revert({ changeId: log[0]!.id });
    expect((await ability('C7 Ability Score Improvement', 4)).data.choice).toBe('+2 Strength');
  });

  it('undoing the adding of an ability takes its choices along', async () => {
    const { dm, alice, sheet, addAll, ability, chosen, feats, spells } = await setup();
    await addAll();
    const bonus = await ability('C7 Bonus Feats', 2);
    const sig3 = await ability('C7 Signature Spell', 3);
    await dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.tough] });
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });
    const adding = (await dm.entity.history({ id: sheet })).find((c) => c.key === bonus.id && c.oldValue === null)!;
    expect(adding.canRevert).toBe(true);
    await dm.entity.revert({ changeId: adding.id });

    const links = await dm.entity.links({ id: sheet });
    expect(links.some((l) => l.id === bonus.id)).toBe(false);
    expect(links.filter((l) => l.kind === 'chose').map((l) => l.other.name)).toEqual(['C7 Fireball']);
    expect(await chosen(sig3.id)).toEqual(['C7 Fireball']);
    // The removed choices are logged, and none of them can be brought back without the ability.
    const log = (await dm.entity.history({ id: sheet })).slice(0, 3);
    expect(log.map((c) => [(c.oldValue as { kind: string }).kind, c.newValue, c.canRevert])).toEqual([['has', null, false], ['chose', null, false], ['chose', null, false]]);
    // Progression History: the ability and its two feats are marked as undone, and nothing is told as lost.
    const entries = (await alice.progression.list({ id: sheet })).entries;
    expect(entries.filter((e) => e.undone).map((e) => e.name).sort()).toEqual(['C7 Alert', 'C7 Bonus Feats', 'C7 Tough']);
    expect(entries.some((e) => e.kind === 'feature_removed' || e.kind === 'spell_removed')).toBe(false);
    // The ability is offered again, and added again it starts without a choice.
    const again = await dm.classAbility.add({ id: sheet, classId: bonus.data.classId as string, part: 'class' });
    expect(again.added).toBe(1);
    expect(await chosen(again.ask[0]!)).toEqual([]);
  });
});

describe('export, copy and restore', () => {
  it('carry the options, the choices and the typed text; a copy gives a choice the new id of its ability link', async () => {
    const { dm, systemId, sheet, addAll, ability, options, feats, spells } = await setup();
    await addAll();
    const style = await ability('C7 Fighting Style', 1);
    const bonus = await ability('C7 Bonus Feats', 2);
    const sig3 = await ability('C7 Signature Spell', 3);
    const sig5 = await ability('C7 Signature Spell', 5);
    const asi8 = await ability('C7 Ability Score Improvement', 8);
    await dm.choice.set({ linkId: style.id, picks: [options.defense] });
    await dm.choice.set({ linkId: bonus.id, picks: [feats.alert, feats.lucky] });
    await dm.choice.set({ linkId: sig3.id, picks: [spells.fireball] });
    await dm.choice.set({ linkId: sig5.id, picks: [spells.secret] });
    await dm.choice.set({ linkId: asi8.id, text: '+2 Constitution' });

    /** Every ability of a character with what is under it: "Name · level: chosen, chosen | text". */
    const told = async (c: Client, id: string) => {
      const links = await c.entity.links({ id });
      return links
        .filter((l) => l.kind === 'has')
        .map((l) => {
          const under = links.filter((x) => x.kind === 'chose' && x.data.of === l.id).map((x) => x.other.name).sort();
          return `${l.other.name} · ${l.data.level}: ${under.join(', ')} | ${typeof l.data.choice === 'string' ? l.data.choice : ''}`;
        })
        .sort();
    };
    const expected = await told(dm, sheet);
    expect(expected).toEqual([
      'C7 Ability Score Improvement · 4:  | ',
      'C7 Ability Score Improvement · 8:  | +2 Constitution',
      'C7 Bonus Feats · 2: C7 Alert, C7 Lucky | ',
      'C7 Fighting Style · 1: C7 Defense | ',
      'C7 Second Wind · 1:  | ',
      'C7 Signature Spell · 3: C7 Fireball | ',
      'C7 Signature Spell · 5: C7 Secret Spell | ',
    ]);
    const data = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));

    // Restore on another server: the same ids.
    const other = await world([]);
    await other.dm.system.import({ data, mode: 'restore' });
    expect(await told(other.dm, sheet)).toEqual(expected);
    const restored = await other.dm.entity.links({ id: sheet });
    expect(restored.filter((l) => l.kind === 'chose').map((l) => [l.other.id, l.data.of]).sort()).toEqual(
      [[options.defense, style.id], [feats.alert, bonus.id], [feats.lucky, bonus.id], [spells.fireball, sig3.id], [spells.secret, sig5.id]].sort(),
    );
    expect((await other.dm.entity.links({ id: style.other.id })).filter((l) => l.kind === 'option_of')).toHaveLength(3);
    expect((await other.dm.choice.get({ linkId: style.id })).picked).toEqual([options.defense]);
    // The choice still works there, and the Progression History entries came along.
    await other.dm.choice.set({ linkId: style.id, picks: [options.archery] });
    expect((await other.dm.progression.list({ id: sheet })).entries.filter((e) => e.detail.choice && e.detail.ofName === 'C7 Bonus Feats')).toHaveLength(2);

    // A copy on the same server: new ids everywhere, and each choice names the copied link of its ability.
    const copy = await dm.system.import({ data, mode: 'copy' });
    expect(copy.systemId).not.toBe(systemId);
    const copied = (await dm.entity.list({ systemId: copy.systemId, typeKey: 'character' })).find((c) => c.name === 'C7 Brienne')!;
    expect(copied.id).not.toBe(sheet);
    expect(await told(dm, copied.id)).toEqual(expected);
    const links = await dm.entity.links({ id: copied.id });
    const has = new Set(links.filter((l) => l.kind === 'has').map((l) => l.id));
    const choices = links.filter((l) => l.kind === 'chose');
    expect(choices).toHaveLength(5);
    expect(choices.every((l) => typeof l.data.of === 'string' && has.has(l.data.of))).toBe(true);
    const old = new Set([style.id, bonus.id, sig3.id, sig5.id, asi8.id, sheet, options.defense, feats.alert, spells.fireball]);
    expect(links.some((l) => old.has(l.id) || old.has(String(l.data.of)) || old.has(l.other.id))).toBe(false);
    // The copied ability offers the copied options, and its choice is changed there without touching the original.
    const copiedStyle = links.find((l) => l.kind === 'has' && l.other.name === 'C7 Fighting Style')!;
    const asked = await dm.choice.get({ linkId: copiedStyle.id });
    expect(asked.candidates.map((c) => c.name)).toEqual(['C7 Archery', 'C7 Defense', 'C7 Dueling']);
    expect(asked.candidates.some((c) => Object.values(options).includes(c.id))).toBe(false);
    expect(asked.picked).toEqual([asked.candidates.find((c) => c.name === 'C7 Defense')!.id]);
    await dm.choice.set({ linkId: copiedStyle.id, picks: [asked.candidates.find((c) => c.name === 'C7 Dueling')!.id] });
    expect(await told(dm, sheet)).toEqual(expected);
    // The Progression History of the copy names the copied ability to the DM.
    expect((await dm.progression.list({ id: copied.id })).entries.filter((e) => e.detail.choice && e.detail.ofName === 'C7 Signature Spell')).toHaveLength(2);
  });
});

import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// Limited uses of a feature (task C8): Uses and Recharge on a feature, the used-of-maximum counter on
// the character's link, the DM's own maximum, the short and the long rest, undo, rights, two links of
// one feature, `uses` and `recharge` in the class file, export and import.

const classFile = {
  anybrew: 'class',
  name: 'C8 Warden',
  hitDie: 8,
  features: [
    // A number, as a class file writes it in a string or as a number.
    { name: 'C8 Second Wind', level: 1, uses: '2', recharge: 'short rest' },
    // A formula that grows with the level.
    { name: 'C8 Rally', level: 2, uses: 'floor(level / 2)', recharge: 'Long rest' },
    { name: 'C8 Last Stand', level: 3, uses: 1, recharge: 'none' },
    // Given twice: one counter per link.
    { name: 'C8 Surge', levels: [2, 4], uses: '1', recharge: 'short' },
    // No uses at all: no counter.
    { name: 'C8 Keen Eye', level: 1 },
  ],
};

type Links = Awaited<ReturnType<Client['entity']['links']>>;

async function setup() {
  const w = await world(['alice', 'bob']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const warden = (await dm.entity.importClass({ systemId, data: classFile, dryRun: false })).ruleId!;
  const sheet = (await alice.entity.create({ systemId, typeKey: 'character', name: 'C8 Mira' })).id;
  const level = (n: number) => dm.entity.setField({ id: sheet, fieldId: 'classes', value: [{ classId: warden, subclass: null, level: n }] });
  await level(4);
  await dm.classAbility.add({ id: sheet, classId: warden, part: 'class' });
  const links = (c: Client = dm) => c.entity.links({ id: sheet });
  /** The link of a feature on the character, the one gained at `at` for a feature linked twice. */
  const linkOf = async (name: string, at?: number, c: Client = dm) =>
    (await links(c)).find((l) => l.other.name === name && (at === undefined || l.data.level === at))!;
  /** The counters of the character in few words: "Name · used/max". */
  const counters = async (c: Client = dm) =>
    (await links(c))
      .filter((l) => l.uses)
      .map((l) => `${l.other.name}${l.other.name === 'C8 Surge' ? `@${l.data.level}` : ''} · ${l.uses!.used}/${l.uses!.max}`)
      .sort();
  return { ...w, alice, bob, warden, sheet, level, links, linkOf, counters };
}

const used = (l: Links[number]) => l.uses?.used;

describe('the class file with uses and recharge', () => {
  it('imports Uses and Recharge; a file without them imports as before; the same file again does not double anything', async () => {
    const { dm, systemId } = await setup();
    const features = async () => await dm.entity.list({ systemId, typeKey: 'feature' });
    const values = async (name: string) => (await dm.entity.get({ id: (await features()).find((f) => f.name === name)!.id })).values;
    expect(await values('C8 Second Wind')).toMatchObject({ uses: '2', recharge: 'short' });
    expect(await values('C8 Rally')).toMatchObject({ uses: 'floor(level / 2)', recharge: 'long' });
    expect(await values('C8 Last Stand')).toMatchObject({ uses: '1', recharge: 'none' });
    const plain = await values('C8 Keen Eye');
    expect(plain.uses).toBeUndefined();
    expect(plain.recharge).toBeUndefined();

    const review = await dm.entity.importClass({ systemId, data: classFile, dryRun: true });
    expect(review.features.find((f) => f.name === 'C8 Rally')).toMatchObject({ uses: 'floor(level / 2)', recharge: 'long', status: 'update' });

    const count = (await features()).length;
    await dm.entity.importClass({ systemId, data: classFile, dryRun: false });
    expect(await features()).toHaveLength(count);
    // A later file changes the uses; a file without them leaves them as they are.
    await dm.entity.importClass({ systemId, data: { ...classFile, features: [{ name: 'C8 Second Wind', level: 1, uses: '3', recharge: 'long rest' }] }, dryRun: false });
    expect(await values('C8 Second Wind')).toMatchObject({ uses: '3', recharge: 'long' });
    await dm.entity.importClass({ systemId, data: { ...classFile, features: [{ name: 'C8 Second Wind', level: 1 }] }, dryRun: false });
    expect(await values('C8 Second Wind')).toMatchObject({ uses: '3', recharge: 'long' });
    expect(await features()).toHaveLength(count);

    const bad = { ...classFile, features: [{ name: 'Bad', level: 1, uses: '1', recharge: 'at dawn' }] };
    expect(await code(dm.entity.importClass({ systemId, data: bad, dryRun: true }))).toBe('BAD_REQUEST');
  });
});

describe('the counter', () => {
  it('takes its maximum from a number and from a formula that changes with the level; a feature without uses has none', async () => {
    const { level, counters, linkOf } = await setup();
    expect(await counters()).toEqual(['C8 Last Stand · 0/1', 'C8 Rally · 0/2', 'C8 Second Wind · 0/2', 'C8 Surge@2 · 0/1', 'C8 Surge@4 · 0/1']);
    expect((await linkOf('C8 Keen Eye')).uses).toBeNull();
    expect((await linkOf('C8 Rally')).uses).toMatchObject({ formula: 'floor(level / 2)', recharge: 'long', own: false });
    await level(8);
    expect(await counters()).toContain('C8 Rally · 0/4');
  });

  it('is ticked up to its maximum and not past it; the DM\'s own maximum wins over the Uses', async () => {
    const { dm, alice, linkOf, counters } = await setup();
    const wind = (await linkOf('C8 Second Wind')).id;
    await alice.limitedUses.use({ linkId: wind, used: 1 });
    await alice.limitedUses.use({ linkId: wind, used: 2 });
    expect(used(await linkOf('C8 Second Wind'))).toBe(2);
    expect(await code(alice.limitedUses.use({ linkId: wind, used: 3 }))).toBe('BAD_REQUEST');
    // A feature without uses has nothing to tick.
    expect(await code(alice.limitedUses.use({ linkId: (await linkOf('C8 Keen Eye')).id, used: 1 }))).toBe('BAD_REQUEST');
    // The use counter cannot be written past its routes.
    expect(await code(alice.entity.updateLink({ linkId: wind, data: { used: 50 } }))).toBe('BAD_REQUEST');
    expect(await code(alice.entity.updateLink({ linkId: wind, data: { max: 50 } }))).toBe('BAD_REQUEST');

    // The DM's own maximum: higher, then lower (the spent uses come down to it), then back to the feature's.
    await dm.limitedUses.setMax({ linkId: wind, max: 5 });
    expect((await linkOf('C8 Second Wind', undefined, alice)).uses).toMatchObject({ used: 2, max: 5, own: true });
    await alice.limitedUses.use({ linkId: wind, used: 5 });
    await dm.limitedUses.setMax({ linkId: wind, max: 3 });
    expect((await linkOf('C8 Second Wind')).uses).toMatchObject({ used: 3, max: 3 });
    await dm.limitedUses.setMax({ linkId: wind, max: null });
    expect(await counters()).toContain('C8 Second Wind · 2/2');
    // An own maximum on a feature without Uses gives it a counter.
    await dm.limitedUses.setMax({ linkId: (await linkOf('C8 Keen Eye')).id, max: 1 });
    expect(await counters()).toContain('C8 Keen Eye · 0/1');
    // Only the DM sets it, the owner included.
    expect(await code(alice.limitedUses.setMax({ linkId: wind, max: 9 }))).toBe('FORBIDDEN');
  });

  it('has one counter per link for a feature linked twice', async () => {
    const { alice, linkOf, counters } = await setup();
    await alice.limitedUses.use({ linkId: (await linkOf('C8 Surge', 4)).id, used: 1 });
    expect(await counters()).toEqual(expect.arrayContaining(['C8 Surge@2 · 0/1', 'C8 Surge@4 · 1/1']));
  });

  it('is the owner\'s and the DM\'s: nobody else ticks it or rests, and nothing of it is sent to other players', async () => {
    const { dm, alice, bob, sheet, linkOf } = await setup();
    const wind = (await linkOf('C8 Second Wind')).id;
    await dm.limitedUses.use({ linkId: wind, used: 1 });
    // Bob does not see the character: it does not exist for him.
    expect(await code(bob.limitedUses.use({ linkId: wind, used: 0 }))).toBe('NOT_FOUND');
    expect(await code(bob.limitedUses.rest({ id: sheet, kind: 'long' }))).toBe('NOT_FOUND');
    expect(await code(bob.limitedUses.setMax({ linkId: wind, max: 1 }))).toBe('NOT_FOUND');
    // Bob sees the character now, and still may change nothing of it and receives none of its abilities.
    await dm.entity.setVisibility({ id: sheet, audience: { all: true, players: [], parties: [] } });
    expect(await code(bob.limitedUses.use({ linkId: wind, used: 0 }))).toBe('FORBIDDEN');
    expect(await code(bob.limitedUses.rest({ id: sheet, kind: 'long' }))).toBe('FORBIDDEN');
    expect(await code(bob.limitedUses.setMax({ linkId: wind, max: 1 }))).toBe('FORBIDDEN');
    expect(await bob.entity.links({ id: sheet })).toEqual([]);
    const featureId = (await linkOf('C8 Second Wind')).other.id;
    expect((await bob.entity.links({ id: featureId })).filter((l) => l.other.id === sheet)).toEqual([]);
    expect(JSON.stringify(await bob.entity.get({ id: sheet }))).not.toContain('C8 Second Wind');
    expect(used(await linkOf('C8 Second Wind'))).toBe(1);
    // The owner and the DM both may.
    await alice.limitedUses.use({ linkId: wind, used: 2 });
    await dm.limitedUses.use({ linkId: wind, used: 0 });
    expect(used(await linkOf('C8 Second Wind', undefined, alice))).toBe(0);
    expect((await alice.limitedUses.rest({ id: sheet, kind: 'short' })).reset).toBe(0);
  });
});

describe('the rests', () => {
  async function spent() {
    const s = await setup();
    for (const [name, at, n] of [['C8 Second Wind', undefined, 2], ['C8 Rally', undefined, 2], ['C8 Last Stand', undefined, 1], ['C8 Surge', 2, 1], ['C8 Surge', 4, 1]] as const)
      await s.alice.limitedUses.use({ linkId: (await s.linkOf(name, at)).id, used: n });
    return s;
  }

  it('a short rest resets the short-rest counters, a long rest those and the long-rest ones; a counter by hand stays', async () => {
    const { alice, sheet, counters } = await spent();
    const lastStand = async () => (await counters()).find((c) => c.startsWith('C8 Last Stand'));
    // Last Stand has Recharge "none": no rest resets it.
    expect(await lastStand()).toBe('C8 Last Stand · 1/1');
    expect(await alice.limitedUses.rest({ id: sheet, kind: 'short' })).toEqual({ reset: 3 });
    expect(await counters()).toEqual(['C8 Last Stand · 1/1', 'C8 Rally · 2/2', 'C8 Second Wind · 0/2', 'C8 Surge@2 · 0/1', 'C8 Surge@4 · 0/1']);
    expect(await alice.limitedUses.rest({ id: sheet, kind: 'long' })).toEqual({ reset: 1 });
    expect(await counters()).toEqual(['C8 Last Stand · 1/1', 'C8 Rally · 0/2', 'C8 Second Wind · 0/2', 'C8 Surge@2 · 0/1', 'C8 Surge@4 · 0/1']);
    // A rest with nothing to reset writes nothing.
    expect(await alice.limitedUses.rest({ id: sheet, kind: 'long' })).toEqual({ reset: 0 });
  });

  it('a long rest resets both kinds at once, as one change that the DM undoes as a whole', async () => {
    const { dm, alice, sheet, counters, linkOf } = await spent();
    const before = await counters();
    const fieldsBefore = (await dm.entity.get({ id: sheet })).values;
    expect(await dm.limitedUses.rest({ id: sheet, kind: 'long' })).toEqual({ reset: 4 });
    expect(await counters()).toEqual(['C8 Last Stand · 1/1', 'C8 Rally · 0/2', 'C8 Second Wind · 0/2', 'C8 Surge@2 · 0/1', 'C8 Surge@4 · 0/1']);
    // A rest here touches the ability counters only: no field of the sheet changed.
    expect((await dm.entity.get({ id: sheet })).values).toEqual(fieldsBefore);

    const history = await dm.entity.history({ id: sheet });
    const rests = history.filter((c) => c.target === 'rest');
    expect(rests).toHaveLength(1);
    expect(rests[0]).toMatchObject({ key: 'long', canRevert: true });
    // The owner does not undo: History is the DM's.
    expect(await code(alice.entity.revert({ changeId: rests[0]!.id }))).toBe('NOT_FOUND');
    await dm.entity.revert({ changeId: rests[0]!.id });
    expect(await counters()).toEqual(before);
    const undo = (await dm.entity.history({ id: sheet }))[0]!;
    expect(undo).toMatchObject({ target: 'rest', key: 'undo', canRevert: false });

    // A tick is its own change and is undone alone.
    await alice.limitedUses.use({ linkId: (await linkOf('C8 Second Wind')).id, used: 1 });
    const tick = (await dm.entity.history({ id: sheet }))[0]!;
    expect(tick).toMatchObject({ target: 'link', canRevert: true });
    await dm.entity.revert({ changeId: tick.id });
    expect(used(await linkOf('C8 Second Wind'))).toBe(2);
  });
});

describe('export and import', () => {
  it('the counters and the own maximum travel with the export, a restore and a copy', async () => {
    const { dm, alice, systemId, sheet, linkOf, counters } = await setup();
    await alice.limitedUses.use({ linkId: (await linkOf('C8 Second Wind')).id, used: 1 });
    await alice.limitedUses.use({ linkId: (await linkOf('C8 Surge', 4)).id, used: 1 });
    await dm.limitedUses.setMax({ linkId: (await linkOf('C8 Rally')).id, max: 6 });
    await alice.limitedUses.use({ linkId: (await linkOf('C8 Rally')).id, used: 5 });
    await alice.limitedUses.rest({ id: sheet, kind: 'short' });
    await alice.limitedUses.use({ linkId: (await linkOf('C8 Second Wind')).id, used: 2 });
    const expected = await counters();
    expect(expected).toEqual(['C8 Last Stand · 0/1', 'C8 Rally · 5/6', 'C8 Second Wind · 2/2', 'C8 Surge@2 · 0/1', 'C8 Surge@4 · 0/1']);
    const data = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));

    const told = async (c: Client, id: string) =>
      (await c.entity.links({ id }))
        .filter((l) => l.uses)
        .map((l) => `${l.other.name}${l.other.name === 'C8 Surge' ? `@${l.data.level}` : ''} · ${l.uses!.used}/${l.uses!.max}`)
        .sort();

    // Restore on another server: the same ids, the same counters, and the rest is still undone as a whole.
    const other = await world([]);
    await other.dm.system.import({ data, mode: 'restore' });
    expect(await told(other.dm, sheet)).toEqual(expected);
    const rest = (await other.dm.entity.history({ id: sheet })).find((c) => c.target === 'rest')!;
    await other.dm.entity.revert({ changeId: rest.id });
    // The counters get the counts they had before that rest, a later tick included.
    expect(await told(other.dm, sheet)).toEqual(['C8 Last Stand · 0/1', 'C8 Rally · 5/6', 'C8 Second Wind · 1/2', 'C8 Surge@2 · 0/1', 'C8 Surge@4 · 1/1']);

    // A copy on the same server: new ids, the same counters, and its rest undoes on the copy alone.
    const copy = await dm.system.import({ data, mode: 'copy' });
    const copied = (await dm.entity.list({ systemId: copy.systemId, typeKey: 'character' })).find((c) => c.name === 'C8 Mira')!;
    expect(copied.id).not.toBe(sheet);
    expect(await told(dm, copied.id)).toEqual(expected);
    const copiedRest = (await dm.entity.history({ id: copied.id })).find((c) => c.target === 'rest')!;
    await dm.entity.revert({ changeId: copiedRest.id });
    expect(await told(dm, copied.id)).toContain('C8 Surge@4 · 1/1');
    expect(await counters()).toEqual(expected);
  });
});

import { describe, expect, it } from 'vitest';
import { code, world, type Client } from './helpers';

// Known and memorized spells, spell slots and the day buttons of the Spells Known page (tasks S4 and U7).

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

/** Alice's spellcaster who knows Fireball from the library; Bob is another player of the System. */
async function caster() {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const sheet = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Mage' });
  await w.dm.entity.setModules({ id: sheet.id, modules: ['spellcasting'] });
  const spell = async (name: string, circle: number, audience = ALL) => {
    const { id } = await w.dm.entity.create({ systemId: w.systemId, typeKey: 'spell', name });
    await w.dm.entity.setVisibility({ id, audience });
    await w.dm.entity.setField({ id, fieldId: 'circle', value: circle });
    return id;
  };
  const fireball = await spell('Fireball', 3);
  await w.dm.entity.setField({ id: fireball, fieldId: 'casting_time', value: ['Standard'] });
  await w.dm.entity.setField({ id: fireball, fieldId: 'concentration', value: 'No' });
  await w.dm.entity.setField({ id: fireball, fieldId: 'ritual', value: false });
  const { id: linkId } = await alice.entity.link({ fromId: sheet.id, kind: 'knows', toId: fireball, data: {} });
  const dataOf = async (c: Client, id = linkId) => (await c.entity.links({ id: sheet.id })).find((l) => l.id === id)?.data;
  return { ...w, alice, bob, sheet, spell, fireball, linkId, dataOf };
}

describe('the data of a spell a character knows', () => {
  it('the owner and the DM set memorized, source and note; another player cannot', async () => {
    const { dm, alice, bob, sheet, linkId, dataOf } = await caster();
    await alice.entity.updateLink({ linkId, data: { memorized: true, source: ' Wizard ' } });
    expect(await dataOf(alice)).toEqual({ memorized: true, source: 'Wizard' });
    await dm.entity.updateLink({ linkId, data: { note: 'From the red book', known: false } });
    expect(await dataOf(alice)).toEqual({ memorized: true, source: 'Wizard', note: 'From the red book', known: false });
    // Defaults and empty texts are not stored.
    await alice.entity.updateLink({ linkId, data: { memorized: false, known: true, note: '', source: null } });
    expect(await dataOf(alice)).toEqual({});

    expect(await code(bob.entity.updateLink({ linkId, data: { memorized: true } }))).toBe('NOT_FOUND');
    await dm.entity.setVisibility({ id: sheet.id, audience: ALL });
    expect(await code(bob.entity.updateLink({ linkId, data: { memorized: true } }))).toBe('FORBIDDEN');
    expect(await code(bob.spells.newDay({ id: sheet.id }))).toBe('FORBIDDEN');
    expect(await code(bob.spells.clearMemorized({ id: sheet.id }))).toBe('FORBIDDEN');
    expect(await dataOf(dm)).toEqual({});
  });

  it('refuses a wrong value, on a change and when the spell is added', async () => {
    const { alice, sheet, spell, linkId, dataOf } = await caster();
    const wrong = [{ memorized: 'yes' }, { known: 1 }, { source: 'x'.repeat(81) }, { source: 7 }, { note: 'x'.repeat(2001) }, { prepared: true }, { quantity: 2 }];
    for (const data of wrong) expect(await code(alice.entity.updateLink({ linkId, data })), JSON.stringify(data)).toBe('BAD_REQUEST');
    expect(await dataOf(alice)).toEqual({});
    const shield = await spell('Shield', 1);
    expect(await code(alice.entity.link({ fromId: sheet.id, kind: 'knows', toId: shield, data: { memorized: 'always' } }))).toBe('BAD_REQUEST');
  });

  it('a change is in the History, in its own entry, and the DM undoes it', async () => {
    const { dm, alice, sheet, linkId, dataOf } = await caster();
    await alice.entity.updateLink({ linkId, data: { memorized: true } });
    await alice.entity.updateLink({ linkId, data: { source: 'Wizard' } });
    const changes = (await dm.entity.history({ id: sheet.id })).filter((c) => c.target === 'link');
    expect(changes.map((c) => [c.label, c.canRevert])).toEqual([
      ['Fireball', true],
      ['Fireball', true],
      ['Fireball', false],
    ]);
    expect(changes[0]).toMatchObject({ oldValue: { kind: 'knows', data: { memorized: true } }, newValue: { kind: 'knows', data: { memorized: true, source: 'Wizard' } } });
    await dm.entity.revert({ changeId: changes[0]!.id });
    expect(await dataOf(alice)).toEqual({ memorized: true });
    await dm.entity.revert({ changeId: changes[1]!.id });
    expect(await dataOf(alice)).toEqual({});
  });

  it('sends casting time, Concentration and Ritual only as far as the viewer may see them', async () => {
    const { dm, alice, sheet, fireball } = await caster();
    const info = async (c: Client) => (await c.entity.links({ id: sheet.id })).find((l) => l.other.id === fireball)!.other.spell;
    expect(await info(alice)).toEqual({ castingTime: ['Standard'], concentration: false, ritual: false });
    await dm.entity.setFieldVisibility({ id: fireball, nodeId: 'spell_casting', audience: DM_ONLY });
    expect(await info(alice)).toEqual({ castingTime: [], concentration: null, ritual: null });
    expect(await info(dm)).toEqual({ castingTime: ['Standard'], concentration: false, ritual: false });
  });

  it('the spell page still lists the characters that know it', async () => {
    const { dm, alice, fireball } = await caster();
    for (const c of [dm, alice]) expect((await c.entity.links({ id: fireball })).map((l) => [l.direction, l.other.name])).toEqual([['in', 'Mage']]);
  });
});

describe('what other players receive', () => {
  it('another player who sees the character from outside receives no spells, sources or marks', async () => {
    const { dm, alice, bob, sheet, linkId } = await caster();
    await alice.entity.updateLink({ linkId, data: { memorized: true, source: 'Wizard' } });
    await dm.entity.setVisibility({ id: sheet.id, audience: ALL });
    expect((await bob.entity.get({ id: sheet.id })).name).toBe('Mage');
    expect(await bob.entity.links({ id: sheet.id })).toEqual([]);
    // When the DM opens the page to him, he receives the spells, and nothing else the character has.
    const sword = await dm.entity.create({ systemId: (await dm.entity.get({ id: sheet.id })).systemId, typeKey: 'item', name: 'Dagger' });
    await dm.entity.setVisibility({ id: sword.id, audience: ALL });
    await alice.entity.link({ fromId: sheet.id, kind: 'owns', toId: sword.id, data: { quantity: 1 } });
    await dm.entity.setFieldVisibility({ id: sheet.id, nodeId: 'spell_stats', audience: ALL });
    expect((await bob.entity.links({ id: sheet.id })).map((l) => [l.kind, l.other.name, l.data])).toEqual([['knows', 'Fireball', { memorized: true, source: 'Wizard' }]]);
  });

  it('a DM-only spell on the list is not sent to the owner, and keeps its mark when she clears hers', async () => {
    const { dm, alice, sheet, spell, linkId, dataOf } = await caster();
    const secret = await spell('Whispered Doom', 2, DM_ONLY);
    const { id: secretLink } = await dm.entity.link({ fromId: sheet.id, kind: 'knows', toId: secret, data: { memorized: true, source: 'Patron' } });
    const hers = await alice.entity.links({ id: sheet.id });
    expect(hers.map((l) => l.other.name)).toEqual(['Fireball']);
    expect(JSON.stringify(hers)).not.toContain('Whispered');
    expect(JSON.stringify(hers)).not.toContain('Patron');
    expect(await code(alice.entity.updateLink({ linkId: secretLink, data: { memorized: false } }))).toBe('NOT_FOUND');
    await alice.entity.updateLink({ linkId, data: { memorized: true } });
    expect(await alice.spells.clearMemorized({ id: sheet.id })).toEqual({ cleared: 1 });
    expect(await dataOf(dm)).toEqual({});
    expect(await dataOf(dm, secretLink)).toEqual({ memorized: true, source: 'Patron' });
  });
});

describe('the day buttons', () => {
  it('"New day" fills every slot pool, leaves the memorized marks, and is undone', async () => {
    const { dm, alice, sheet, linkId, dataOf } = await caster();
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_1', value: { cur: 1, max: 4 } });
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_2', value: { cur: 0, max: 2 } });
    await alice.entity.setField({ id: sheet.id, fieldId: 'slots_3', value: { cur: 1, max: 1 } });
    await alice.entity.updateLink({ linkId, data: { memorized: true } });
    expect(await alice.spells.newDay({ id: sheet.id })).toEqual({ refilled: 2 });
    const values = (await alice.entity.get({ id: sheet.id })).values;
    expect([values.slots_1, values.slots_2, values.slots_3]).toEqual([{ cur: 4, max: 4 }, { cur: 2, max: 2 }, { cur: 1, max: 1 }]);
    expect(await dataOf(alice)).toEqual({ memorized: true });
    // Each refilled pool is its own change; undoing one puts that pool back.
    const history = await dm.entity.history({ id: sheet.id });
    const refill = history.filter((c) => c.target === 'field' && (c.key === 'slots_1' || c.key === 'slots_2')).slice(0, 2);
    expect(refill.map((c) => [c.key, c.canRevert])).toEqual(
      expect.arrayContaining([
        ['slots_1', true],
        ['slots_2', true],
      ]),
    );
    for (const c of refill) await dm.entity.revert({ changeId: c.id });
    const back = (await alice.entity.get({ id: sheet.id })).values;
    expect([back.slots_1, back.slots_2]).toEqual([{ cur: 1, max: 4 }, { cur: 0, max: 2 }]);
  });

  it('"Clear memorized" unticks every spell, each as a change that is undone', async () => {
    const { dm, alice, sheet, spell, linkId, dataOf } = await caster();
    const shield = await spell('Shield', 1);
    const { id: shieldLink } = await alice.entity.link({ fromId: sheet.id, kind: 'knows', toId: shield, data: { memorized: true, source: 'Wizard' } });
    await alice.entity.updateLink({ linkId, data: { memorized: true } });
    expect(await dm.spells.clearMemorized({ id: sheet.id })).toEqual({ cleared: 2 });
    expect(await dataOf(alice)).toEqual({});
    expect(await dataOf(alice, shieldLink)).toEqual({ source: 'Wizard' });
    const cleared = (await dm.entity.history({ id: sheet.id })).filter((c) => c.target === 'link').slice(0, 2);
    expect(cleared.every((c) => c.canRevert)).toBe(true);
    for (const c of cleared) await dm.entity.revert({ changeId: c.id });
    expect(await dataOf(alice)).toEqual({ memorized: true });
    expect(await dataOf(alice, shieldLink)).toEqual({ memorized: true, source: 'Wizard' });
  });

  it('the limit of memorized spells is a number field of Spell Stats, filled by the owner', async () => {
    const { alice, sheet } = await caster();
    await alice.entity.setField({ id: sheet.id, fieldId: 'memorize_limit', value: 3 });
    const mine = await alice.entity.get({ id: sheet.id });
    expect(mine.values.memorize_limit).toBe(3);
    expect(mine.editableFields).toContain('memorize_limit');
  });
});

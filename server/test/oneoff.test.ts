import { describe, expect, it } from 'vitest';
import { code, world } from './helpers';

// One-off items of a character (task I5): made by whoever may edit the character, seen by its owner and the DM only.

async function table() {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const sheet = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Rogue' });
  const other = await bob.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Cleric' });
  const letter = await alice.entity.createOneOff({ characterId: sheet.id, name: 'Sealed letter', quantity: 2 });
  return { ...w, alice, bob, sheet, other, letter };
}

describe('one-off items', () => {
  it('a player makes one on their own character, in one step, and cannot elsewhere', async () => {
    const { dm, alice, bob, sheet, other, letter, systemId } = await table();
    const links = await alice.entity.links({ id: sheet.id });
    expect(links.map((l) => [l.kind, l.other.name, l.data.quantity])).toEqual([['owns', 'Sealed letter', 2]]);
    const item = await alice.entity.get({ id: letter.id });
    expect(item.values.oneoff).toBe(true);
    expect(item.ownerId).toBe(alice.userId());
    expect(item.canEdit).toBe(true);
    expect(await code(bob.entity.createOneOff({ characterId: sheet.id, name: 'Spy' }))).not.toBe('OK');
    expect(await code(alice.entity.createOneOff({ characterId: other.id, name: 'Spy' }))).not.toBe('OK');
    // A player still cannot make a library item, or link a one-off mark by hand.
    expect(await code(alice.entity.create({ systemId, typeKey: 'item', name: 'Sword' }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.setField({ id: letter.id, fieldId: 'oneoff', value: false }))).toBe('FORBIDDEN');
    expect(await code(dm.entity.setField({ id: letter.id, fieldId: 'oneoff', value: false }))).toBe('FORBIDDEN');
    expect((await alice.entity.get({ id: letter.id })).editableFields).not.toContain('oneoff');
    // The DM may make one on a character too; it belongs to the character's owner.
    const dmMade = await dm.entity.createOneOff({ characterId: sheet.id, name: 'Trophy' });
    expect((await dm.entity.get({ id: dmMade.id })).ownerId).toBe(alice.userId());
    // The owner edits it: rename, fields, and the quantity on the link.
    await alice.entity.rename({ id: letter.id, name: 'Opened letter' });
    await alice.entity.setField({ id: letter.id, fieldId: 'weight', value: 1 });
    await alice.entity.updateLink({ linkId: letter.linkId, data: { quantity: 3, container: 'Satchel' } });
    expect((await alice.entity.get({ id: letter.id })).name).toBe('Opened letter');
  });

  it('another player receives nothing of it, in a list or through the character', async () => {
    const { dm, alice, bob, sheet, letter, systemId } = await table();
    await dm.entity.setVisibility({ id: sheet.id, audience: { all: true, players: [], parties: [] } });
    expect((await bob.entity.list({ systemId, typeKey: 'item' })).map((r) => r.name)).toEqual([]);
    expect(await code(bob.entity.get({ id: letter.id }))).toBe('NOT_FOUND');
    expect(await bob.entity.links({ id: sheet.id })).toEqual([]);
    const ofAlice = await alice.entity.list({ systemId, typeKey: 'item' });
    expect(ofAlice.map((r) => [r.name, r.oneOff])).toEqual([['Sealed letter', true]]);
    expect((await dm.entity.list({ systemId, typeKey: 'item' })).map((r) => [r.name, r.oneOff])).toEqual([['Sealed letter', true]]);
  });

  it('is marked apart from library items in the list', async () => {
    const { dm, alice, systemId } = await table();
    const sword = await dm.entity.create({ systemId, typeKey: 'item', name: 'Longsword' });
    await dm.entity.setVisibility({ id: sword.id, audience: { all: true, players: [], parties: [] } });
    const rows = await alice.entity.list({ systemId, typeKey: 'item' });
    expect(rows.map((r) => [r.name, r.oneOff])).toEqual([['Longsword', false], ['Sealed letter', true]]);
  });

  it('removing it from the inventory deletes the item, and the DM can restore it', async () => {
    const { dm, alice, sheet, letter, systemId } = await table();
    await alice.entity.unlink({ linkId: letter.linkId });
    expect(await alice.entity.links({ id: sheet.id })).toEqual([]);
    expect(await code(alice.entity.get({ id: letter.id }))).toBe('NOT_FOUND');
    expect((await dm.entity.listDeleted({ systemId })).map((e) => e.name)).toEqual(['Sealed letter']);
    await dm.entity.restore({ id: letter.id });
    expect((await alice.entity.links({ id: sheet.id })).map((l) => l.other.name)).toEqual(['Sealed letter']);
  });

  it('the DM turns it into a library item', async () => {
    const { dm, alice, bob, letter, systemId } = await table();
    expect(await code(alice.entity.makeLibraryItem({ id: letter.id }))).toBe('FORBIDDEN');
    await dm.entity.makeLibraryItem({ id: letter.id });
    const item = await dm.entity.get({ id: letter.id });
    expect(item.values.oneoff).toBeUndefined();
    expect(item.ownerId).toBeNull();
    expect((await bob.entity.list({ systemId, typeKey: 'item' })).map((r) => [r.name, r.oneOff])).toEqual([['Sealed letter', false]]);
    expect((await alice.entity.get({ id: letter.id })).canEdit).toBe(false);
    expect(await code(dm.entity.makeLibraryItem({ id: letter.id }))).toBe('BAD_REQUEST');
  });

  it('survives export and import', async () => {
    const w = await table();
    const data = JSON.parse(JSON.stringify(await w.dm.system.export({ systemId: w.systemId })));
    const { systemId: copy } = await w.dm.system.import({ data });
    const items = await w.dm.entity.list({ systemId: copy, typeKey: 'item' });
    expect(items.map((r) => [r.name, r.oneOff])).toEqual([['Sealed letter', true]]);
    const other = await world([]);
    const { systemId: restored } = await other.dm.system.import({ data, mode: 'restore' });
    expect((await other.dm.entity.list({ systemId: restored, typeKey: 'item' })).map((r) => [r.name, r.oneOff])).toEqual([['Sealed letter', true]]);
  });
});

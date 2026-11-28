import { describe, expect, it } from 'vitest';
import { code, world } from './helpers';

// Spell lists as entities (task S3).

const DM_ONLY = { all: false, players: [], parties: [] };

async function listWorld() {
  const w = await world(['alice']);
  const make = async (typeKey: string, name: string) => (await w.dm.entity.create({ systemId: w.systemId, typeKey, name })).id;
  const add = (listId: string, spellId: string) => w.dm.entity.link({ fromId: listId, kind: 'lists', toId: spellId });
  const rows = async (c: typeof w.dm) => c.entity.list({ systemId: w.systemId, typeKey: 'spell' });
  return { ...w, alice: w.players.alice!, make, add, rows };
}

describe('spell lists', () => {
  it('the DM makes a list, adds spells and sees them in the spell rows', async () => {
    const { dm, make, add, rows, systemId } = await listWorld();
    const wizard = await make('spelllist', 'Wizard');
    const bolt = await make('spell', 'Bolt');
    const fireball = await make('spell', 'Fireball');
    await dm.entity.setField({ id: wizard, fieldId: 'description', value: 'Arcane spells' });
    await add(wizard, bolt);
    await add(wizard, fireball);
    const all = await rows(dm);
    expect(all.find((r) => r.id === bolt)!.listIds).toEqual([wizard]);
    expect(all.find((r) => r.id === fireball)!.listIds).toEqual([wizard]);
    const lists = await dm.entity.list({ systemId, typeKey: 'spelllist' });
    expect(lists.map((l) => l.name)).toEqual(['Wizard']);
    expect((await dm.entity.get({ id: wizard })).values.description).toBe('Arcane spells');
    const links = await dm.entity.links({ id: wizard });
    expect(links.map((l) => [l.kind, l.direction, l.other.name]).sort()).toEqual([
      ['lists', 'out', 'Bolt'],
      ['lists', 'out', 'Fireball'],
    ]);
    // The list is open to players when made, like a spell.
    expect((await dm.entity.get({ id: wizard })).access?.visibility).toEqual({ all: true, players: [], parties: [] });
  });

  it('a spell may be in two lists', async () => {
    const { dm, make, add, rows } = await listWorld();
    const a = await make('spelllist', 'A');
    const b = await make('spelllist', 'B');
    const s = await make('spell', 'S');
    await add(a, s);
    await add(b, s);
    expect((await rows(dm)).find((r) => r.id === s)!.listIds.sort()).toEqual([a, b].sort());
  });

  it('refuses a wrong pair of types, another kind and a double', async () => {
    const { dm, make, add } = await listWorld();
    const list = await make('spelllist', 'L');
    const other = await make('spelllist', 'M');
    const spell = await make('spell', 'S');
    const feature = await make('feature', 'F');
    await add(list, spell);
    expect(await code(add(list, spell))).toBe('BAD_REQUEST');
    expect(await code(add(spell, list))).toBe('BAD_REQUEST');
    expect(await code(add(list, other))).toBe('BAD_REQUEST');
    expect(await code(add(list, feature))).toBe('BAD_REQUEST');
    expect(await code(add(feature, spell))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.link({ fromId: list, kind: 'knows', toId: spell }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.link({ fromId: spell, kind: 'related', toId: list }))).toBe('BAD_REQUEST');
  });

  it('a player cannot make or change a list', async () => {
    const { alice, dm, make, add, systemId } = await listWorld();
    const list = await make('spelllist', 'L');
    const spell = await make('spell', 'S');
    expect(await code(alice.entity.create({ systemId, typeKey: 'spelllist', name: 'Mine' }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.link({ fromId: list, kind: 'lists', toId: spell }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.rename({ id: list, name: 'X' }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.setField({ id: list, fieldId: 'description', value: 'x' }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.delete({ id: list }))).toBe('FORBIDDEN');
    await add(list, spell);
    const link = (await dm.entity.links({ id: list }))[0]!;
    expect(await code(alice.entity.unlink({ linkId: link.id }))).toBe('FORBIDDEN');
    // She sees the list and its spell.
    expect((await alice.entity.list({ systemId, typeKey: 'spelllist' })).map((l) => l.name)).toEqual(['L']);
    expect((await alice.entity.links({ id: list })).map((l) => l.other.name)).toEqual(['S']);
  });

  it('a player is not told of a DM-only list, nor of a hidden spell in a visible list', async () => {
    const { alice, dm, make, add, rows, systemId } = await listWorld();
    const open = await make('spelllist', 'Open');
    const secret = await make('spelllist', 'Secret list');
    const shown = await make('spell', 'Shown');
    const hidden = await make('spell', 'Hidden');
    await dm.entity.setVisibility({ id: secret, audience: DM_ONLY });
    await dm.entity.setVisibility({ id: hidden, audience: DM_ONLY });
    await add(open, shown);
    await add(open, hidden);
    await add(secret, shown);

    expect((await alice.entity.list({ systemId, typeKey: 'spelllist' })).map((l) => l.name)).toEqual(['Open']);
    const seen = await rows(alice);
    expect(seen.map((r) => r.name)).toEqual(['Shown']);
    expect(seen[0]!.listIds).toEqual([open]);
    expect((await alice.entity.links({ id: open })).map((l) => l.other.name)).toEqual(['Shown']);
    expect(await code(alice.entity.get({ id: secret }))).toBe('NOT_FOUND');
    expect(await code(alice.entity.links({ id: secret }))).toBe('NOT_FOUND');
    expect((await alice.entity.links({ id: shown })).map((l) => l.other.name)).toEqual(['Open']);
    // The DM sees both.
    expect((await rows(dm)).find((r) => r.id === shown)!.listIds.sort()).toEqual([open, secret].sort());
  });

  it('deleting a list leaves its spells; restoring brings the list back', async () => {
    const { dm, make, add, rows } = await listWorld();
    const list = await make('spelllist', 'L');
    const spell = await make('spell', 'S');
    await add(list, spell);
    await dm.entity.delete({ id: list });
    const after = await rows(dm);
    expect(after.map((r) => r.name)).toEqual(['S']);
    expect(after[0]!.listIds).toEqual([]);
    expect((await dm.entity.links({ id: spell })).length).toBe(0);
    await dm.entity.restore({ id: list });
    expect((await rows(dm))[0]!.listIds).toEqual([list]);
  });

  it('lists and their links travel in the export and both kinds of import', async () => {
    const { dm, make, add, systemId } = await listWorld();
    const list = await make('spelllist', 'L');
    const spell = await make('spell', 'S');
    await add(list, spell);
    const data = JSON.parse(JSON.stringify(await dm.system.export({ systemId })));
    const elsewhere = await world([]);
    for (const [importer, mode] of [[dm, 'copy'], [elsewhere.dm, 'restore']] as const) {
      const { systemId: copy } = await importer.system.import({ data: JSON.parse(JSON.stringify(data)), mode });
      const lists = await importer.entity.list({ systemId: copy, typeKey: 'spelllist' });
      const spells = await importer.entity.list({ systemId: copy, typeKey: 'spell' });
      expect(lists.map((l) => l.name)).toEqual(['L']);
      expect(spells[0]!.listIds).toEqual([lists[0]!.id]);
    }
  });
});

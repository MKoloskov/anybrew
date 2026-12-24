import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { changes, entities } from '../src/db/schema';
import { code, world } from './helpers';

// The bulk actions of the DM summary table (task D4).

const ALL = { all: true, players: [], parties: [] };

/** Three characters: Alice's caster with Spellcasting, and two NPCs of the DM without it. */
async function party() {
  const w = await world(['alice']);
  const alice = w.players.alice!;
  const caster = (await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Caster' })).id;
  const guard = (await w.dm.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Guard' })).id;
  const scout = (await w.dm.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Scout' })).id;
  for (const id of [guard, scout]) await w.dm.entity.setVisibility({ id, audience: ALL });
  await w.dm.entity.setModules({ id: caster, modules: ['spellcasting'] });
  const set = (id: string, fieldId: string, value: unknown) => w.dm.entity.setField({ id, fieldId, value });
  await set(caster, 'hp', 21);
  await set(caster, 'hit_dice', { cur: 2, max: 3 });
  await set(caster, 'slots_1', { cur: 1, max: 4 });
  await set(guard, 'hp', 9);
  await set(guard, 'hit_dice', { cur: 1, max: 1 });
  const values = async (id: string) => (await w.dm.entity.get({ id })).values;
  const bulk = (ids: string[], column: string, action: Parameters<typeof w.dm.dmTable.bulk>[0]['action']) =>
    w.dm.dmTable.bulk({ systemId: w.systemId, ids, column, action });
  const logged = () => w.db.select().from(changes).all().length;
  return { ...w, alice, caster, guard, scout, values, bulk, logged };
}

describe('the bulk actions of the DM table', () => {
  it('a number: set to a value, or changed by a delta', async () => {
    const { caster, guard, values, bulk } = await party();
    expect(await bulk([caster, guard], 'hp', { kind: 'change', by: -8 })).toEqual({ changed: 2, unchanged: 0, skipped: 0 });
    expect((await values(caster)).hp).toBe(13);
    expect((await values(guard)).hp).toBe(1);
    expect(await bulk([caster, guard], 'hp', { kind: 'set', value: 13 })).toEqual({ changed: 1, unchanged: 1, skipped: 0 });
    expect((await values(guard)).hp).toBe(13);
    // An empty field counts from 0.
    await bulk([caster], 'hp_temp', { kind: 'change', by: 5 });
    expect((await values(caster)).hp_temp).toBe(5);
  });

  it('a pool: the current value stays within 0 and the maximum', async () => {
    const { caster, guard, scout, values, bulk } = await party();
    expect(await bulk([caster, guard, scout], 'hit_dice', { kind: 'change', by: 5 })).toEqual({ changed: 1, unchanged: 2, skipped: 0 });
    expect((await values(caster)).hit_dice).toEqual({ cur: 3, max: 3 });
    expect((await values(guard)).hit_dice).toEqual({ cur: 1, max: 1 });
    // A pool never filled in stays empty.
    expect((await values(scout)).hit_dice).toBeUndefined();
    await bulk([caster, guard], 'hit_dice', { kind: 'change', by: -2 });
    expect((await values(caster)).hit_dice).toEqual({ cur: 1, max: 3 });
    expect((await values(guard)).hit_dice).toEqual({ cur: 0, max: 1 });
    await bulk([caster, guard], 'hit_dice', { kind: 'set', value: 2 });
    expect((await values(caster)).hit_dice).toEqual({ cur: 2, max: 3 });
    expect((await values(guard)).hit_dice).toEqual({ cur: 1, max: 1 });
    expect(await code(bulk([caster], 'hit_dice', { kind: 'change', by: 1.5 }))).toBe('BAD_REQUEST');
  });

  it('a character without the field is skipped and counted', async () => {
    const { caster, guard, scout, values, bulk } = await party();
    expect(await bulk([caster, guard, scout], 'slots_1', { kind: 'change', by: -1 })).toEqual({ changed: 1, unchanged: 0, skipped: 2 });
    expect((await values(caster)).slots_1).toEqual({ cur: 0, max: 4 });
    // An id that is no character of the System is skipped too.
    expect(await bulk([caster, 'no-such-character-000'], 'hp', { kind: 'set', value: 4 })).toEqual({ changed: 1, unchanged: 0, skipped: 1 });
  });

  it('tick boxes, counters, choices and short texts', async () => {
    const { caster, guard, values, bulk } = await party();
    await bulk([caster, guard], 'save_dex_prof', { kind: 'set', value: true });
    expect((await values(guard)).save_dex_prof).toBe(true);
    await bulk([caster, guard], 'save_dex_prof', { kind: 'set', value: false });
    expect((await values(guard)).save_dex_prof).toBe(false);
    expect(await code(bulk([guard], 'save_dex_prof', { kind: 'change', by: 1 }))).toBe('BAD_REQUEST');
    // A row of tick marks counts within 0 and its number of marks.
    await bulk([caster, guard], 'exhaustion', { kind: 'change', by: 9 });
    expect((await values(guard)).exhaustion).toBe(6);
    await bulk([caster, guard], 'exhaustion', { kind: 'set', value: 2 });
    expect((await values(caster)).exhaustion).toBe(2);
    await bulk([caster, guard], 'exhaustion', { kind: 'change', by: -5 });
    expect((await values(caster)).exhaustion).toBeUndefined();
    await bulk([caster, guard], 'status', { kind: 'set', value: 'missing' });
    expect((await values(caster)).status).toBe('missing');
    await bulk([caster, guard], 'background', { kind: 'set', value: 'Sailor' });
    expect((await values(guard)).background).toBe('Sailor');
    await bulk([caster, guard], 'background', { kind: 'set', value: null });
    expect((await values(guard)).background).toBeUndefined();
    // A computed field takes no action, and a choice only its own options.
    expect(await code(bulk([guard], 'str_mod', { kind: 'set', value: 3 }))).toBe('BAD_REQUEST');
    expect(await code(bulk([guard], 'status', { kind: 'set', value: 'asleep' }))).toBe('BAD_REQUEST');
    expect(await code(bulk([guard], 'description', { kind: 'set', value: 'x' }))).toBe('BAD_REQUEST');
  });

  it('the Conditions: one added or taken away, from the list of the System', async () => {
    const { dm, systemId, caster, guard, values, bulk } = await party();
    await dm.combat.setConditions({ id: guard, conditions: ['Prone'] });
    expect(await bulk([caster, guard], 'conditions', { kind: 'add', option: 'Poisoned' })).toEqual({ changed: 2, unchanged: 0, skipped: 0 });
    // Kept in the order of the list, like the Combat page keeps them.
    expect((await values(guard)).conditions).toEqual(['Poisoned', 'Prone']);
    expect((await values(caster)).conditions).toEqual(['Poisoned']);
    expect(await bulk([caster, guard], 'conditions', { kind: 'remove', option: 'Prone' })).toEqual({ changed: 1, unchanged: 1, skipped: 0 });
    expect((await values(guard)).conditions).toEqual(['Poisoned']);
    await bulk([caster, guard], 'conditions', { kind: 'remove', option: 'Poisoned' });
    expect((await values(caster)).conditions).toBeUndefined();
    expect(await code(bulk([guard], 'conditions', { kind: 'add', option: 'Sleepy' }))).toBe('BAD_REQUEST');
    await dm.combat.setConditionList({ systemId, extra: ['Sleepy'] });
    await bulk([guard], 'conditions', { kind: 'add', option: 'Sleepy' });
    expect((await values(guard)).conditions).toEqual(['Sleepy']);
    expect(await code(bulk([guard], 'conditions', { kind: 'set', value: ['Prone'] }))).toBe('BAD_REQUEST');
    // The table shows them, read-only.
    expect((await dm.dmTable.get({ systemId, columns: ['conditions'] })).rows.find((r) => r.id === guard)!.cells.conditions).toEqual({ value: ['Sleepy'], editable: false });
  });

  it('one value that does not fit changes nobody', async () => {
    const { db, caster, guard, values, bulk, logged } = await party();
    // The guard's pool was stored by an older version with a maximum the field no longer takes.
    const row = db.select().from(entities).where(eq(entities.id, guard)).get()!;
    db.update(entities).set({ values: { ...row.values, hit_dice: { cur: 1, max: 1000 } } }).where(eq(entities.id, guard)).run();
    const before = logged();
    expect(await code(bulk([caster, guard], 'hit_dice', { kind: 'change', by: -1 }))).toBe('BAD_REQUEST');
    expect((await values(caster)).hit_dice).toEqual({ cur: 2, max: 3 });
    expect(logged()).toBe(before);
    expect(await code(bulk([caster, guard], 'hp', { kind: 'set', value: 'lots' }))).toBe('BAD_REQUEST');
    expect((await values(caster)).hp).toBe(21);
    expect(logged()).toBe(before);
  });

  it('each character gets one change of its own in its History, undone there', async () => {
    const { dm, caster, guard, values, bulk } = await party();
    await bulk([caster, guard], 'hp', { kind: 'change', by: -3 });
    for (const [id, from, to] of [
      [caster, 21, 18],
      [guard, 9, 6],
    ] as const) {
      const hp = (await dm.entity.history({ id })).filter((c) => c.target === 'field' && c.key === 'hp');
      const made = hp.filter((c) => c.oldValue === from && c.newValue === to);
      expect(made).toHaveLength(1);
      expect(made[0]).toMatchObject({ label: 'Current HP', userName: 'The DM', canRevert: true });
    }
    const change = (await dm.entity.history({ id: guard })).find((c) => c.key === 'hp' && c.newValue === 6)!;
    await dm.entity.revert({ changeId: change.id });
    expect((await values(guard)).hp).toBe(9);
    expect((await values(caster)).hp).toBe(18);
  });

  it('a player is refused, on their own character too, and nothing changes', async () => {
    const { alice, systemId, caster, values, logged } = await party();
    const before = logged();
    expect(await code(alice.dmTable.bulk({ systemId, ids: [caster], column: 'hp', action: { kind: 'change', by: -3 } }))).toBe('FORBIDDEN');
    expect((await values(caster)).hp).toBe(21);
    expect(logged()).toBe(before);
  });
});

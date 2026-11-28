import { describe, expect, it } from 'vitest';
import { CLASS_MODULE } from '../src/classes';
import { code, world } from './helpers';

describe('the Class text follows the class list', () => {
  async function setup() {
    const { dm, players, systemId } = await world(['alice']);
    const alice = players.alice!;
    const makeClass = async (name: string) => {
      const c = await dm.entity.create({ systemId, typeKey: 'rule', name });
      await dm.entity.setModules({ id: c.id, modules: [CLASS_MODULE] });
      return c.id;
    };
    const wizard = await makeClass('Wizard');
    const fighter = await makeClass('Fighter');
    const sheet = await alice.entity.create({ systemId, typeKey: 'character', name: 'Mira' });
    return { dm, alice, wizard, fighter, id: sheet.id };
  }

  it('writes and logs the text, with a second class and a subclass', async () => {
    const { dm, alice, wizard, fighter, id } = await setup();
    await alice.entity.setField({ id, fieldId: 'classes', value: [{ classId: wizard, subclass: null, level: 5 }] });
    expect((await alice.entity.get({ id })).values.class).toBe('Wizard 5');
    const logged = (await dm.entity.history({ id })).filter((h) => h.target === 'field' && h.key === 'class');
    expect(logged).toHaveLength(1);
    expect(logged[0]!.newValue).toBe('Wizard 5');

    await alice.entity.setField({
      id,
      fieldId: 'classes',
      value: [{ classId: wizard, subclass: 'Evoker', level: 5 }, { classId: fighter, subclass: null, level: 2 }],
    });
    expect((await alice.entity.get({ id })).values.class).toBe('Wizard 5 (Evoker) / Fighter 2');
  });

  it('refuses a typed text while the list is not empty, and accepts it when the list is empty', async () => {
    const { alice, wizard, id } = await setup();
    await alice.entity.setField({ id, fieldId: 'class', value: 'Monk 5' });
    expect((await alice.entity.get({ id })).values.class).toBe('Monk 5');

    await alice.entity.setField({ id, fieldId: 'classes', value: [{ classId: wizard, subclass: null, level: 1 }] });
    expect((await alice.entity.get({ id })).editableFields).not.toContain('class');
    expect(await code(alice.entity.setField({ id, fieldId: 'class', value: 'Monk 5' }))).toBe('FORBIDDEN');
    expect((await alice.entity.get({ id })).values.class).toBe('Wizard 1');
  });

  it('keeps the last text when the list is cleared, and makes it editable again', async () => {
    const { alice, wizard, id } = await setup();
    await alice.entity.setField({ id, fieldId: 'classes', value: [{ classId: wizard, subclass: null, level: 3 }] });
    await alice.entity.setField({ id, fieldId: 'classes', value: [] });
    const sheet = await alice.entity.get({ id });
    expect(sheet.values.class).toBe('Wizard 3');
    expect(sheet.editableFields).toContain('class');
    await alice.entity.setField({ id, fieldId: 'class', value: 'Wizard, retired' });
    expect((await alice.entity.get({ id })).values.class).toBe('Wizard, retired');
  });
});

import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { changes, translations } from '../src/db/schema';
import { code, world } from './helpers';

// Bulk translation (task S9, PLAN.md 4.10): the file of texts to translate, and bringing it back.

async function scene() {
  const w = await world(['alice', 'bob']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const make = async (typeKey: string, name: string, values: Record<string, unknown> = {}) => {
    const { id } = await dm.entity.create({ systemId, typeKey, name });
    for (const [fieldId, value] of Object.entries(values)) await dm.entity.setField({ id, fieldId, value });
    return id;
  };
  const fireball = await make('spell', 'Fireball', { summary: 'A ball of fire.', description: '<p>Big <strong>boom</strong>.</p>' });
  const shield = await make('spell', 'Shield', { description: '<p>A wall of force.</p>' });
  await dm.entity.setTranslation({ id: shield, fieldId: 'description', text: '<p>Стена силы.</p>' });
  const rope = await make('item', 'Rope', { description: '<p>Fifty feet.</p>' });
  await dm.entity.setTranslation({ id: rope, fieldId: 'description', text: '<p>Пятьдесят футов.</p>' });
  await dm.entity.setField({ id: rope, fieldId: 'description', value: '<p>Fifty feet of hemp.</p>' });
  const blank = await make('item', 'Blank', { description: '<p> </p>' });
  const gone = await make('item', 'Gone', { description: '<p>Deleted text.</p>' });
  await dm.entity.delete({ id: gone });
  const term = await make('glossary', 'Advantage', { definition: 'Roll two d20 and take the higher.', aliases: ['adv'] });
  await dm.entity.setNameRu({ id: term, nameRu: 'Преимущество' });

  // Alice's own character: her backstory is player text; the DM's secrets and module and custom texts on it are not.
  const { id: hero } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Hero' });
  await alice.entity.setField({ id: hero, fieldId: 'description', value: '<p>PLAYER-WRITTEN</p>' });
  await dm.entity.setField({ id: hero, fieldId: 'gm_secrets', value: '<p>Is a spy.</p>' });
  await dm.entity.setModules({ id: hero, modules: ['talent_tree'] });
  await dm.entity.setField({ id: hero, fieldId: 'talents_dm_notes', value: 'Too strong.' });
  await dm.entity.setCustomSchema({
    id: hero,
    groups: [{ id: 'c_lore', label: 'Lore', children: [{ id: 'c_legend', label: 'Legend', type: 'longtext' }] }],
  });
  await dm.entity.setField({ id: hero, fieldId: 'c_legend', value: 'Born in a storm.' });
  return { ...w, alice, ids: { fireball, shield, rope, blank, gone, term, hero } };
}

const keyOf = (t: { entityId: string; fieldId: string }) => `${t.entityId}/${t.fieldId}`;

describe('the translation file', () => {
  it('lists missing and outdated long texts with the glossary, and leaves out the rest', async () => {
    const { dm, systemId, ids } = await scene();
    const file = await dm.translation.exportFile({ systemId });
    expect(file).toMatchObject({ format: 'anybrew-translation', version: 1, systemId, systemName: 'Test System' });
    expect(Date.parse(file.exportedAt)).not.toBeNaN();
    expect(file.glossary).toEqual([{ term: 'Advantage', ru: 'Преимущество', definition: 'Roll two d20 and take the higher.', aliases: ['adv'] }]);

    const keys = file.texts.map(keyOf);
    expect(file.texts.find((t) => keyOf(t) === `${ids.fireball}/description`)).toMatchObject({
      entityName: 'Fireball',
      typeKey: 'spell',
      fieldLabel: 'Description',
      format: 'html',
      status: 'missing',
      source: '<p>Big <strong>boom</strong>.</p>',
      ru: '',
    });
    expect(file.texts.find((t) => keyOf(t) === `${ids.fireball}/summary`)).toMatchObject({ format: 'text', status: 'missing' });
    expect(file.texts.find((t) => keyOf(t) === `${ids.rope}/description`)).toMatchObject({
      status: 'outdated',
      source: '<p>Fifty feet of hemp.</p>',
      oldRu: '<p>Пятьдесят футов.</p>',
    });
    // Module fields and custom sections of one entity count; DM-written text on a player's character too.
    expect(keys).toEqual(expect.arrayContaining([`${ids.hero}/gm_secrets`, `${ids.hero}/talents_dm_notes`, `${ids.hero}/c_legend`, `${ids.term}/definition`]));
    // Translated, empty, deleted and player-written texts are not in it.
    expect(keys).not.toContain(`${ids.shield}/description`);
    expect(keys).not.toContain(`${ids.blank}/description`);
    expect(keys).not.toContain(`${ids.gone}/description`);
    expect(keys).not.toContain(`${ids.hero}/description`);
    expect(JSON.stringify(file)).not.toContain('PLAYER-WRITTEN');
    // One entity's texts stay together.
    const order = file.texts.map((t) => t.entityId).filter((id, i, all) => all[i - 1] !== id);
    expect(new Set(order).size).toBe(order.length);
  });

  it('gives FORBIDDEN to a player and NOT_FOUND to someone outside the System', async () => {
    const { dm, systemId, alice } = await scene();
    expect(await code(alice.translation.exportFile({ systemId }))).toBe('FORBIDDEN');
    expect(await code(alice.translation.importFile({ systemId, data: await dm.translation.exportFile({ systemId }) }))).toBe('FORBIDDEN');
    const other = await world(['carol']);
    expect(await code(other.dm.translation.exportFile({ systemId }))).toBe('NOT_FOUND');
    expect(await code(other.dm.translation.importFile({ systemId, data: {} }))).toBe('NOT_FOUND');
  });
});

describe('importing a translated file', () => {
  it('stores the Russian, logs it, cleans rich text and marks outdated what changed meanwhile', async () => {
    const { dm, db, systemId, alice, ids } = await scene();
    const file = await dm.translation.exportFile({ systemId });
    const fill = (entityId: string, fieldId: string, ru: string) => {
      const t = file.texts.find((x) => x.entityId === entityId && x.fieldId === fieldId)!;
      t.ru = ru;
    };
    fill(ids.fireball, 'description', '<p>Большой <strong>бум</strong>.</p><script>alert(1)</script>');
    fill(ids.fireball, 'summary', 'Огненный шар.');
    fill(ids.rope, 'description', '<p>Пятьдесят футов пеньки.</p>');
    // The English of the summary changes after the export.
    await dm.entity.setField({ id: ids.fireball, fieldId: 'summary', value: 'A big ball of fire.' });

    const answer = await dm.translation.importFile({ systemId, data: JSON.parse(JSON.stringify(file)) });
    expect(answer.stored).toBe(3);
    expect(answer.skipped.empty.count).toBe(file.texts.length - 3);

    const spell = await dm.entity.get({ id: ids.fireball });
    expect(spell.translations.description).toEqual({ text: '<p>Большой <strong>бум</strong>.</p>', outdated: false });
    expect(spell.translations.summary).toEqual({ text: 'Огненный шар.', outdated: true });
    expect((await dm.entity.get({ id: ids.rope })).translations.description).toEqual({ text: '<p>Пятьдесят футов пеньки.</p>', outdated: false });
    const logged = db
      .select()
      .from(changes)
      .where(and(eq(changes.entityId, ids.rope), eq(changes.target, 'translation')))
      .all()
      .at(-1)!;
    expect(logged).toMatchObject({ key: 'description', oldValue: '<p>Пятьдесят футов.</p>', newValue: '<p>Пятьдесят футов пеньки.</p>', userId: dm.userId() });
    // A player reads what the import stored, as with a translation written on the sheet.
    await dm.entity.setVisibility({ id: ids.fireball, audience: { all: true, players: [], parties: [] } });
    expect((await alice.entity.get({ id: ids.fireball })).translations.description?.text).toBe('<p>Большой <strong>бум</strong>.</p>');

    // The next file no longer has the stored ones, but has the outdated summary.
    const next = (await dm.translation.exportFile({ systemId })).texts.map(keyOf);
    expect(next).not.toContain(`${ids.fireball}/description`);
    expect(next).toContain(`${ids.fireball}/summary`);
  });

  it('skips and counts entries it cannot store, with their names', async () => {
    const { dm, db, systemId, ids } = await scene();
    const other = await dm.system.create({ name: 'Other System' });
    const { id: stranger } = await dm.entity.create({ systemId: other.systemId, typeKey: 'note', name: 'Stranger' });
    await dm.entity.setField({ id: stranger, fieldId: 'body', value: 'Elsewhere.' });
    await dm.entity.setTranslation({ id: ids.fireball, fieldId: 'description', text: '<p>Бум.</p>' });

    const entry = (entityId: string, fieldId: string, ru: string, entityName = 'X') => ({ entityId, fieldId, entityName, source: 'English', ru });
    const before = db.select().from(translations).all().length;
    const answer = await dm.translation.importFile({
      systemId,
      data: {
        format: 'anybrew-translation',
        version: 1,
        systemId,
        texts: [
          entry(ids.fireball, 'summary', '   ', 'Fireball'),
          entry(ids.gone, 'description', 'Удалено', 'Gone'),
          entry('no-such-entity', 'description', 'Нет', 'Nobody'),
          entry(ids.fireball, 'no_such_field', 'Нет', 'Fireball'),
          entry(ids.fireball, 'action', 'Действие', 'Fireball'),
          entry(stranger, 'body', 'Чужое', 'Stranger'),
          entry(ids.fireball, 'description', '<p>Бум.</p>', 'Fireball'),
          entry(ids.blank, 'description', '<p> </p>', 'Blank'),
        ],
      },
    });
    expect(answer.stored).toBe(0);
    expect(answer.skipped).toEqual({
      empty: { count: 2, names: ['Fireball: Summary', 'Blank: Description'] },
      // An entry of another System counts as one that does not exist (task F29): one reason, one count.
      gone: { count: 5, names: ['Gone: description', 'Nobody: description', 'Fireball: no_such_field', 'Fireball: Casting (as imported)', 'Stranger: body'] },
      unchanged: { count: 1, names: ['Fireball: Description'] },
    });
    expect(db.select().from(translations).all().length).toBe(before);
    expect((await dm.entity.get({ id: stranger })).translations).toEqual({});
  });

  it('answers about an entry of another System exactly as about a gone one (task F29)', async () => {
    const { dm, db, systemId, ids } = await scene();
    const other = await dm.system.create({ name: 'Other System' });
    const { id: stranger } = await dm.entity.create({ systemId: other.systemId, typeKey: 'item', name: 'Stranger' });
    await dm.entity.setField({ id: stranger, fieldId: 'description', value: '<p>Elsewhere.</p>' });
    // The same line of the file, once with the id of a deleted entry, once with the id of an entry of another System.
    const importOne = (entityId: string) =>
      dm.translation.importFile({
        systemId,
        data: {
          format: 'anybrew-translation',
          version: 1,
          systemId,
          texts: [{ entityId, fieldId: 'description', entityName: 'Some item', source: 'English', ru: '<p>Текст.</p>' }],
          names: [{ entityId, name: 'Some item', ru: 'Предмет' }],
        },
      });
    const before = db.select().from(translations).all().length;
    const gone = await importOne(ids.gone);
    expect(await importOne(stranger)).toEqual(gone);
    expect(gone.skipped.gone).toEqual({ count: 1, names: ['Some item: description'] });
    expect(gone.names.skipped.gone).toEqual({ count: 1, names: ['Some item'] });
    expect(JSON.stringify(gone)).not.toContain('otherSystem');
    expect(db.select().from(translations).all().length).toBe(before);
    expect((await dm.entity.get({ id: stranger })).nameRu).toBeNull();
  });

  it('refuses a file of another System and a malformed one, writing nothing', async () => {
    const { dm, db, systemId } = await scene();
    const other = await dm.system.create({ name: 'Other System' });
    const file = await dm.translation.exportFile({ systemId });
    file.texts[0]!.ru = 'Перевод';
    const count = () => [db.select().from(translations).all().length, db.select().from(changes).all().length];
    const before = count();
    expect(await code(dm.translation.importFile({ systemId: other.systemId, data: file }))).toBe('BAD_REQUEST');
    expect(await code(dm.translation.importFile({ systemId, data: { ...file, format: 'something-else' } }))).toBe('BAD_REQUEST');
    expect(await code(dm.translation.importFile({ systemId, data: { ...file, version: 2 } }))).toBe('BAD_REQUEST');
    expect(await code(dm.translation.importFile({ systemId, data: { ...file, texts: [{ entityId: 'x' }, ...file.texts] } }))).toBe('BAD_REQUEST');
    expect(await code(dm.translation.importFile({ systemId, data: 'not json' }))).toBe('BAD_REQUEST');
    expect(count()).toEqual(before);
  });
});

// Russian names in the translation file (task S12).

const nameOf = (n: { entityId: string }) => n.entityId;

describe('names in the translation file', () => {
  it('lists the entries without a Russian name and leaves out the rest', async () => {
    const { dm, systemId, alice, ids } = await scene();
    const named = await dm.entity.create({ systemId, typeKey: 'item', name: 'Lantern' });
    await dm.entity.setNameRu({ id: named.id, nameRu: 'Фонарь' });
    const { id: mine } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Alice Second' });
    const file = await dm.translation.exportFile({ systemId });
    const listed = file.names.map(nameOf);
    expect(file.names.find((n) => n.entityId === ids.fireball)).toEqual({ entityId: ids.fireball, typeKey: 'spell', typeName: 'Spell', name: 'Fireball', ru: '' });
    expect(listed).toEqual(expect.arrayContaining([ids.fireball, ids.rope]));
    // A name with a Russian form, a deleted entry, a glossary term (it has its own form) and a player's own entries are not in it.
    expect(listed).not.toContain(named.id);
    expect(listed).not.toContain(ids.gone);
    expect(listed).not.toContain(ids.term);
    expect(listed).not.toContain(mine);
    expect(listed).not.toContain(ids.hero); // Alice's own character
    expect(file.instructions).toContain('transliterated');
  });

  it('stores a filled name through the same code, and logs it as a typed name is logged', async () => {
    const { dm, db, systemId, ids } = await scene();
    const file = await dm.translation.exportFile({ systemId });
    file.names.find((n) => n.entityId === ids.fireball)!.ru = '  Огненный шар  ';
    const answer = await dm.translation.importFile({ systemId, data: JSON.parse(JSON.stringify(file)) });
    expect(answer.names.stored).toBe(1);
    expect(answer.names.skipped.empty.count).toBe(file.names.length - 1);
    expect(answer.stored).toBe(0);
    expect((await dm.entity.get({ id: ids.fireball })).nameRu).toBe('Огненный шар');
    const entry = db.select().from(changes).where(and(eq(changes.entityId, ids.fireball), eq(changes.target, 'nameRu'))).all().at(-1)!;
    expect(entry).toMatchObject({ oldValue: null, newValue: 'Огненный шар', userId: dm.userId() });
    // The next file no longer lists it.
    expect((await dm.translation.exportFile({ systemId })).names.map(nameOf)).not.toContain(ids.fireball);

  });

  it('skips and counts each name it cannot store', async () => {
    const { dm, systemId, ids } = await scene();
    const other = await dm.system.create({ name: 'Other System' });
    const { id: stranger } = await dm.entity.create({ systemId: other.systemId, typeKey: 'item', name: 'Stranger' });
    await dm.entity.setNameRu({ id: ids.shield, nameRu: 'Щит' });
    const entry = (entityId: string, name: string, ru: string) => ({ entityId, name, ru });
    const answer = await dm.translation.importFile({
      systemId,
      data: {
        format: 'anybrew-translation',
        version: 1,
        systemId,
        texts: [],
        names: [
          entry(ids.fireball, 'Fireball', '   '),
          entry(ids.gone, 'Gone', 'Удалено'),
          entry('no-such-entity', 'Nobody', 'Нет'),
          entry(stranger, 'Stranger', 'Чужой'),
          entry(ids.shield, 'Shield', 'Другой щит'),
          entry(ids.rope, 'Old Rope', 'Верёвка'),
        ],
      },
    });
    expect(answer.names.stored).toBe(0);
    expect(answer.names.skipped).toEqual({
      empty: { count: 1, names: ['Fireball'] },
      gone: { count: 3, names: ['Gone', 'Nobody', 'Stranger'] },
      hasRussian: { count: 1, names: ['Shield'] },
      changed: { count: 1, names: ['Old Rope'] },
    });
    expect((await dm.entity.get({ id: ids.shield })).nameRu).toBe('Щит');
    expect((await dm.entity.get({ id: ids.rope })).nameRu).toBeNull();
    expect((await dm.entity.get({ id: stranger })).nameRu).toBeNull();
  });

  it('still imports a file made before the names were added, and checks the names before writing anything', async () => {
    const { dm, db, systemId, ids } = await scene();
    const file = await dm.translation.exportFile({ systemId });
    const { names: _names, ...old } = file;
    old.texts.find((t) => t.entityId === ids.fireball && t.fieldId === 'summary')!.ru = 'Огненный шар.';
    const answer = await dm.translation.importFile({ systemId, data: old });
    expect(answer.stored).toBe(1);
    expect(answer.names.stored).toBe(0);

    const before = db.select().from(changes).all().length;
    const bad = { ...file, names: [{ entityId: ids.rope, name: 'Rope', ru: 'Верёвка' }, { entityId: 5 }] };
    expect(await code(dm.translation.importFile({ systemId, data: bad }))).toBe('BAD_REQUEST');
    expect(await code(dm.translation.importFile({ systemId, data: { ...file, names: [{ entityId: ids.rope, name: 'Rope', ru: 'x'.repeat(201) }] } }))).toBe('BAD_REQUEST');
    expect(db.select().from(changes).all().length).toBe(before);
    expect((await dm.entity.get({ id: ids.rope })).nameRu).toBeNull();
  });

  it('refuses a player and someone outside the System', async () => {
    const { dm, systemId, alice, ids } = await scene();
    const data = { format: 'anybrew-translation', version: 1, systemId, texts: [], names: [{ entityId: ids.fireball, name: 'Fireball', ru: 'Шар' }] };
    expect(await code(alice.translation.importFile({ systemId, data }))).toBe('FORBIDDEN');
    expect((await dm.entity.get({ id: ids.fireball })).nameRu).toBeNull();
    const other = await world(['carol']);
    expect(await code(other.dm.translation.importFile({ systemId, data }))).toBe('NOT_FOUND');
  });
});

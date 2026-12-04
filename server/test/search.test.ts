import { describe, expect, it } from 'vitest';
import { SEARCH_LIMIT } from '../src/search';
import { code, world, type Client } from './helpers';

// The global search of a System (task W7): it finds only what the caller may see.

const ALL = { all: true, players: [], parties: [] };
const DM = { all: false, players: [], parties: [] };
const WORD = 'zephyrine';

async function searchWorld() {
  const w = await world(['alice', 'bob', 'carol']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const carol = w.players.carol!;
  const a = (await dm.system.createCampaign({ systemId, name: 'Campaign A' })).id;
  const b = (await dm.system.createCampaign({ systemId, name: 'Campaign B' })).id;
  await dm.system.updateCampaign({ systemId, campaignId: a, memberIds: [alice.userId(), bob.userId()] });
  await dm.system.updateCampaign({ systemId, campaignId: b, memberIds: [carol.userId()] });

  const note = async (name: string, values: Record<string, unknown>, opts: { open?: boolean; campaignIds?: string[] } = {}) => {
    const { id } = await dm.entity.create({ systemId, typeKey: 'note', name, campaignIds: opts.campaignIds ?? [] });
    for (const [fieldId, value] of Object.entries(values)) await dm.entity.setField({ id, fieldId, value });
    if (opts.open !== false) await dm.entity.setVisibility({ id, audience: ALL });
    return id;
  };
  // What everybody may see.
  const openNote = await note('Open note', { summary: `A visible ${WORD} in the summary` });
  const named = await note(`The ${WORD.toUpperCase()} chronicle`, {});
  // What only some may see.
  const dmNote = await note('Secret note', { body: `The ${WORD} plot` }, { open: false });
  const dmField = await note('Note with DM notes', { dm_notes: `Only the DM knows of the ${WORD}` });
  const closedField = await note('Note with a closed text', { body: `Closed ${WORD} text` });
  await dm.entity.setFieldVisibility({ id: closedField, nodeId: 'body', audience: DM });
  const campaignB = await note('Campaign B note', { body: `The ${WORD} of campaign B` }, { campaignIds: [b] });
  // Alice's character, open to everyone: its outside view is open, the rest is for her and the DM.
  const hero = (await alice.entity.create({ systemId, typeKey: 'character', name: 'Alice hero' })).id;
  await alice.entity.setField({ id: hero, fieldId: 'notes', value: `<p>Alice's <b>${WORD}</b> diary</p>` });
  await alice.entity.setField({ id: hero, fieldId: 'personal_secrets', value: `<p>A ${WORD} secret</p>` });
  await dm.entity.setField({ id: hero, fieldId: 'gm_secrets', value: `<p>The DM ${WORD}</p>` });
  await dm.entity.setVisibility({ id: hero, audience: ALL });

  const find = async (c: Client, query = WORD, typeKey?: string) => c.search.system({ systemId, query, typeKey });
  const ids = async (c: Client, query = WORD, typeKey?: string) => (await find(c, query, typeKey)).hits.map((h) => h.id);
  return { ...w, alice, bob, carol, a, b, find, ids, openNote, named, dmNote, dmField, closedField, campaignB, hero };
}

describe('global search', () => {
  it('the DM finds the word everywhere, name matches first, then by type and name', async () => {
    const s = await searchWorld();
    const r = await s.find(s.dm);
    expect(r.hits.map((h) => h.id)).toEqual([s.named, s.hero, s.campaignB, s.closedField, s.dmField, s.openNote, s.dmNote]);
    expect(r.more).toBe(0);
    expect(r.byType).toEqual({ character: 1, note: 6 });
    // Name matches have no piece of text; a field match names the field and marks the word in its text.
    expect(r.hits[0]).toMatchObject({ where: { kind: 'name' }, snippet: null });
    const hero = r.hits[1]!;
    expect(hero.where).toMatchObject({ kind: 'field', fieldId: 'notes', label: 'Notes', translated: false });
    expect(hero.page).toBe('notes');
    expect(hero.snippet).toEqual({ text: `Alice's ${WORD} diary`, start: 8, length: WORD.length });
    const summary = r.hits.find((h) => h.id === s.openNote)!;
    expect(summary.snippet!.text.slice(summary.snippet!.start, summary.snippet!.start + summary.snippet!.length)).toBe(WORD);
    expect(summary.page).toBeNull();
  });

  it('a player finds only what they may see; hidden matches change neither the count nor the order', async () => {
    const s = await searchWorld();
    // Bob: in campaign A, not the owner of the character, so only its outside view.
    const bob = await s.find(s.bob);
    expect(bob.hits.map((h) => h.id)).toEqual([s.named, s.openNote]);
    expect(bob.more).toBe(0);
    expect(bob.byType).toEqual({ note: 2 });
    // Alice, the owner: her character's notes and personal secrets, not the DM secrets.
    expect(await s.ids(s.alice)).toEqual([s.named, s.hero, s.openNote]);
    expect(await s.ids(s.alice, 'The DM')).toEqual([]);
    // Carol, in campaign B: the campaign B note as well.
    expect(await s.ids(s.carol)).toEqual([s.named, s.campaignB, s.openNote]);
    // Nothing of the hidden texts travels in the result.
    for (const c of [s.bob, s.alice, s.carol]) {
      const text = JSON.stringify(await s.find(c));
      for (const hidden of ['plot', 'Only the DM', 'Closed', 'Secret note', 'campaign B']) if (c !== s.carol || hidden !== 'campaign B') expect(text).not.toContain(hidden);
    }
    // Once the DM opens the closed text, it is found; the character's notes stay closed to Bob.
    await s.dm.entity.setFieldVisibility({ id: s.closedField, nodeId: 'body', audience: null });
    expect(await s.ids(s.bob)).toEqual([s.named, s.closedField, s.openNote]);
    expect(await s.ids(s.bob, 'diary')).toEqual([]);
    expect(await s.ids(s.bob, 'secret')).toEqual([]);
  });

  it('finds the types that have no tab of their own, under their own type, and hides them like the rest (W8)', async () => {
    const s = await searchWorld();
    const { dm, systemId } = s;
    const TYPES = ['spelllist', 'session', 'storybeat', 'component', 'quality'];
    const open: Record<string, string> = {};
    const closed: Record<string, string> = {};
    for (const typeKey of TYPES) {
      open[typeKey] = (await dm.entity.create({ systemId, typeKey, name: `Wyrmglass ${typeKey} open`, campaignIds: [] })).id;
      await dm.entity.setVisibility({ id: open[typeKey]!, audience: ALL });
      closed[typeKey] = (await dm.entity.create({ systemId, typeKey, name: `Wyrmglass ${typeKey} closed`, campaignIds: [] })).id;
      await dm.entity.setVisibility({ id: closed[typeKey]!, audience: DM });
    }
    const everyone = TYPES.flatMap((k) => [open[k]!, closed[k]!]);
    const dmFound = await s.find(dm, 'wyrmglass');
    expect(dmFound.hits.map((h) => h.id).sort()).toEqual([...everyone].sort());
    for (const k of TYPES) expect(dmFound.hits.filter((h) => h.typeKey === k)).toHaveLength(2);
    // The counts by type add up to what is listed, and the filter by type gives that type alone.
    expect(Object.values(dmFound.byType).reduce((n, c) => n + c, 0)).toBe(dmFound.hits.length);
    expect((await s.ids(dm, 'wyrmglass', 'spelllist')).sort()).toEqual([open.spelllist!, closed.spelllist!].sort());
    // A player finds the open ones only, and the counts do not show the closed ones.
    for (const c of [s.alice, s.bob, s.carol]) {
      const r = await s.find(c, 'wyrmglass');
      expect(r.hits.map((h) => h.id).sort()).toEqual(TYPES.map((k) => open[k]!).sort());
      expect(r.byType).toEqual(Object.fromEntries(TYPES.map((k) => [k, 1])));
      expect(JSON.stringify(r)).not.toContain('closed');
      expect(await s.ids(c, 'wyrmglass', 'spelllist')).toEqual([open.spelllist]);
    }
  });

  it('finds a Russian name, a Russian translation and a table cell', async () => {
    const s = await searchWorld();
    const { dm, systemId } = s;
    await dm.entity.setNameRu({ id: s.openNote, nameRu: 'Открытая заметка' });
    await dm.entity.setField({ id: s.openNote, fieldId: 'body', value: 'An English text' });
    await dm.entity.setTranslation({ id: s.openNote, fieldId: 'body', text: 'Русский текст про дракона' });
    const rule = (await dm.entity.create({ systemId, typeKey: 'rule', name: 'Table rule' })).id;
    await dm.entity.setField({ id: rule, fieldId: 'table', value: { columns: ['Level', 'Bonus'], rows: [['1', '+2'], ['5', 'Quintessence']] } });

    const ru = await s.find(s.bob, 'ДРАКОН');
    expect(ru.hits.map((h) => h.id)).toEqual([s.openNote]);
    expect(ru.hits[0]!.where).toMatchObject({ kind: 'field', fieldId: 'body', translated: true });
    expect(ru.hits[0]!.snippet!.text).toBe('Русский текст про дракона');
    expect((await s.find(s.bob, 'заметк')).hits[0]).toMatchObject({ id: s.openNote, where: { kind: 'nameRu' } });
    // Rich text is searched as plain text: tags dropped, entities read as their characters.
    const wiki = (await dm.entity.create({ systemId, typeKey: 'wiki', name: 'Wiki page' })).id;
    await dm.entity.setField({ id: wiki, fieldId: 'text', value: '<p>Fire &amp; <em>Ice</em> together</p>' });
    expect((await s.find(dm, 'fire & ice')).hits[0]).toMatchObject({ id: wiki, snippet: { text: 'Fire & Ice together', start: 0, length: 10 } });
    // An incomplete word matches.
    const cell = await s.find(s.bob, 'quint');
    expect(cell.hits[0]).toMatchObject({ id: rule, where: { kind: 'field', fieldId: 'table' } });
    // A translation of a hidden field is not found.
    await dm.entity.setFieldVisibility({ id: s.openNote, nodeId: 'body', audience: DM });
    expect(await s.ids(s.bob, 'дракон')).toEqual([]);
    expect(await s.ids(dm, 'дракон')).toEqual([s.openNote]);
  });

  it('filters by type, keeps to the limit with a count of the rest, and needs two characters', async () => {
    const s = await searchWorld();
    const { dm, systemId } = s;
    for (let i = 0; i < SEARCH_LIMIT + 5; i++) await dm.entity.create({ systemId, typeKey: 'rule', name: `Manyword ${String(i).padStart(2, '0')}` });
    await dm.entity.create({ systemId, typeKey: 'glossary', name: 'Manyword term' });
    const all = await s.find(dm, 'manyword');
    expect(all.hits).toHaveLength(SEARCH_LIMIT);
    expect(all.more).toBe(6);
    expect(all.byType).toEqual({ rule: 55, glossary: 1 });
    expect(all.hits[0]!.name).toBe('Manyword 00');
    const terms = await s.find(dm, 'manyword', 'glossary');
    expect(terms.hits.map((h) => h.name)).toEqual(['Manyword term']);
    expect(terms.more).toBe(0);
    // The type filter on the hidden word: Bob sees no characters.
    expect(await s.ids(s.bob, WORD, 'character')).toEqual([]);
    expect(await s.ids(dm, WORD, 'character')).toEqual([s.hero]);
    // One character, or one with spaces around it, gives nothing.
    expect((await s.find(dm, 'z')).hits).toEqual([]);
    expect((await s.find(dm, ' z ')).hits).toEqual([]);
    expect((await s.find(dm, 'ze')).hits.length).toBeGreaterThan(0);
  });

  it('is closed to someone outside the System and does not search deleted entries', async () => {
    const s = await searchWorld();
    const { db, dm, systemId } = s;
    await dm.entity.delete({ id: s.named });
    expect(await s.ids(dm)).not.toContain(s.named);
    const { systemId: other } = await dm.system.create({ name: 'Other System' });
    const { token } = await dm.system.createInvite({ systemId: other, role: 'player' });
    const { client } = await import('./helpers');
    const eve = client(db);
    await eve.auth.acceptInvite({ token, username: 'eve', displayName: 'Eve', password: 'eve-password' });
    expect(await code(eve.search.system({ systemId, query: WORD }))).toBe('NOT_FOUND');
  });

  it('stays quick with a few thousand entries', async () => {
    const s = await searchWorld();
    const now = Date.now();
    const { entities } = await import('../src/db/schema');
    const rows = Array.from({ length: 3000 }, (_, i) => ({
      id: `bulk${i}`,
      systemId: s.systemId,
      typeKey: i % 2 ? 'note' : 'character',
      name: `Bulk ${i}`,
      values: i % 2 ? { body: 'Lorem ipsum dolor sit amet '.repeat(40) } : { notes: `<p>${'Lorem <b>ipsum</b> dolor sit amet '.repeat(40)}</p>` },
      campaignIds: [],
      visibility: ALL,
      fieldVisibility: {},
      createdAt: now,
      updatedAt: now,
    }));
    for (let i = 0; i < rows.length; i += 500) s.db.insert(entities).values(rows.slice(i, i + 500)).run();
    const start = performance.now();
    const r = await s.find(s.dm, 'nothing-like-this');
    const took = performance.now() - start;
    expect(r.hits).toEqual([]);
    expect(took).toBeLessThan(3000);
  });
});

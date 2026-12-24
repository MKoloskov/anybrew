import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { entities, links, translations } from '../src/db/schema';
import { cleanHtml, cleanHtmlNoMentions } from '../src/richtext';
import { appRouter } from '../src/router';
import { code, world, type Client } from './helpers';

// Secret blocks: visibility per paragraph of a formatted text, removed on the server (task W3).

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

const block = (audience: string, inner: string) => `<div data-secret="${audience}">${inner}</div>`;
const at = (id: string, name: string) => `<a data-mention="${id}">${name}</a>`;

// Words that stand in secret blocks only. No answer to someone outside the audience may hold them.
const RUBY = 'zanzibar';
const RUBY_RU = 'занзибар';
const OPEN = '<p>The harbour is busy.</p>';

/**
 * The DM's open wiki pages "Harbour" and "Lighthouse". The text of Harbour has one ordinary paragraph
 * and one secret block for Carol, which mentions the Lighthouse; so has its Russian.
 * Alice owns the character "Hero", open to everyone; its Description (the one text of the outside
 * view) has a block for Carol that Alice herself may not read. Bob is in no audience.
 */
async function scene() {
  const w = await world(['alice', 'bob', 'carol']);
  const { dm, systemId, db } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const carol = w.players.carol!;
  const forCarol = `player:${carol.userId()}`;
  const make = async (typeKey: string, name: string, audience = ALL) => {
    const { id } = await dm.entity.create({ systemId, typeKey, name });
    await dm.entity.setVisibility({ id, audience });
    return id;
  };
  const harbour = await make('wiki', 'Harbour');
  const lighthouse = await make('wiki', 'Lighthouse');
  const secret = `<p>The vault holds the ${RUBY} ruby, says the ${at(lighthouse, 'Lighthouse')} keeper.</p>`;
  const text = OPEN + block(forCarol, secret);
  await dm.entity.setField({ id: harbour, fieldId: 'text', value: text });
  const secretRu = `<p>В хранилище лежит ${RUBY_RU}.</p>`;
  const textRu = '<p>В гавани людно.</p>' + block(forCarol, secretRu);
  await dm.entity.setTranslation({ id: harbour, fieldId: 'text', text: textRu });

  const { id: hero } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Hero' });
  await dm.entity.setVisibility({ id: hero, audience: ALL });
  const heroSecret = `<p>Hero is the heir of ${RUBY}.</p>`;
  const heroText = '<p>A tall rider.</p>' + block(forCarol, heroSecret) + '<p>Rides a grey mare.</p>';
  await dm.entity.setField({ id: hero, fieldId: 'description', value: heroText });

  const get = async (c: Client, id: string) => await c.entity.get({ id });
  const textOf = async (c: Client, id: string, fieldId = 'text') => (await get(c, id)).values[fieldId] as string | undefined;
  const stored = (id: string) => db.select().from(entities).where(eq(entities.id, id)).get()!.values;
  return { ...w, alice, bob, carol, forCarol, make, harbour, lighthouse, hero, secret, text, secretRu, textRu, heroSecret, heroText, get, textOf, stored };
}

const expectNoSecret = (value: unknown) => {
  const sent = JSON.stringify(value);
  expect(sent).not.toContain(RUBY);
  expect(sent).not.toContain(RUBY_RU);
  expect(sent).not.toContain('data-secret');
};

describe('the cleaner', () => {
  it('keeps a secret block as a top-level wrapper with its audience, and nothing else new', () => {
    const kept = '<p>a</p><div data-secret="player:abc_-1 party:P2"><p>s</p><ul><li>x</li></ul></div><h2>b</h2><div data-secret="dm"><table><tbody><tr><td>c</td></tr></tbody></table></div>';
    expect(cleanHtml(kept)).toBe(kept);
    // Other attributes of the wrapper go; a div that is no secret block is a paragraph, as before.
    expect(cleanHtml('<div data-secret="dm" class="x" id="i" onclick="x()" style="color:red"><p>s</p></div>')).toBe(block('dm', '<p>s</p>'));
    expect(cleanHtml('<div class="x">plain</div>')).toBe('<p>plain</p>');
    // No other element may carry the attribute.
    expect(cleanHtml('<p data-secret="dm">x</p><blockquote data-secret="dm"><p>y</p></blockquote>')).toBe('<p>x</p><blockquote><p>y</p></blockquote>');
    // The same player twice is one; an empty block is nothing.
    expect(cleanHtml(block('player:a player:a', '<p>s</p>'))).toBe(block('player:a', '<p>s</p>'));
    expect(cleanHtml(block('dm', '<p> </p>') + '<p>k</p>')).toBe('<p>k</p>');
    expect(cleanHtml('<DIV DATA-SECRET="dm"><P>caps</P></DIV>')).toBe(block('dm', '<p>caps</p>'));
  });

  it('makes a block DM-only when its audience or its place is not well-formed', () => {
    for (const audience of ['everyone', 'all', '', 'player:', 'player:a,party:b', 'player:a  party:b', 'user:a', 'dm player:a', 'player:a b', `player:${'x'.repeat(65)}`])
      expect(cleanHtml(block(audience, '<p>s</p>')), audience).toBe(block('dm', '<p>s</p>'));
    expect(cleanHtml('<div data-secret><p>s</p></div>')).toBe(block('dm', '<p>s</p>'));
    // A wrapper inside another block closes the whole block; a wrapper inside a wrapper closes the outer one.
    expect(cleanHtml(`<blockquote>${block('player:a', '<p>s</p>')}<p>t</p></blockquote>`)).toBe(block('dm', '<blockquote><p>s</p><p>t</p></blockquote>'));
    expect(cleanHtml(`<table><tr><td>${block('player:a', 'c')}</td></tr></table>`)).toBe(block('dm', '<table><tr><td>c</td></tr></table>'));
    expect(cleanHtml(block('player:a', `<p>x</p>${block('player:b', '<p>y</p>')}`))).toBe(block('dm', '<p>x</p><p>y</p>'));
    // Broken nesting cannot let the content out of a wrapper.
    expect(cleanHtml('<div data-secret="dm"><p>unclosed')).toBe(block('dm', '<p>unclosed</p>'));
    const broken = cleanHtml('<p>a</div><div data-secret="dm">loose</p></p><p>after</p>');
    expect(broken.startsWith('<p>a</p><div data-secret="dm">')).toBe(true);
    expect(broken.endsWith('</div>')).toBe(true);
  });

  it('is stable: cleaning a cleaned text changes nothing', () => {
    const pieces = ['<p>a</p>', '<div data-secret="dm">', '<div data-secret="player:a">', '</div>', '<blockquote>', '</blockquote>', '<p>', '</p>', 'text', '<ul><li>', '</li></ul>', '<div>', '<br>', '<hr>', '<table><tr><td>', '</td></tr></table>', '1 > 2 < 3'];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    for (let i = 0; i < 400; i++) {
      const html = Array.from({ length: 1 + (next() % 9) }, () => pieces[next() % pieces.length]).join('');
      const once = cleanHtml(html);
      expect(cleanHtml(once), html).toBe(once);
    }
  });

  it('takes the wrappers out of texts that take no secret blocks (request messages)', () => {
    expect(cleanHtmlNoMentions(`<p>a</p>${block('dm', '<p>s</p>')}`)).toBe('<p>a</p><p>s</p>');
  });
});

describe('reading', () => {
  it('sends a block to the DM and to its audience, and nothing of it to anyone else', async () => {
    const s = await scene();
    // The DM receives the wrapper; Carol, who only reads, receives ordinary text and no audience.
    expect(await s.textOf(s.dm, s.harbour)).toBe(OPEN + block(s.forCarol, s.secret.replace('<a data-mention="' + s.lighthouse + '">', `<a data-mention="${s.lighthouse}" data-type="wiki">`)));
    const forCarol = await s.textOf(s.carol, s.harbour);
    expect(forCarol).toContain(RUBY);
    expect(forCarol).not.toContain('data-secret');
    expect(forCarol).not.toContain(s.carol.userId());
    // Bob and Alice receive the ordinary paragraph alone: no empty element, no id, no hint.
    for (const c of [s.bob, s.alice]) {
      expect(await s.textOf(c, s.harbour)).toBe(OPEN);
      expectNoSecret(await s.get(c, s.harbour));
    }
    // A read changes nothing that is stored.
    expect(s.stored(s.harbour).text).toBe(s.text);
  });

  it('filters the Russian text by its own blocks', async () => {
    const s = await scene();
    expect((await s.get(s.dm, s.harbour)).translations.text!.text).toBe(s.textRu);
    expect((await s.get(s.carol, s.harbour)).translations.text!.text).toBe('<p>В гавани людно.</p>' + s.secretRu);
    expect((await s.get(s.bob, s.harbour)).translations.text!.text).toBe('<p>В гавани людно.</p>');
    // A translation whose blocks do not match the source's audiences is still filtered by its own wrappers.
    await s.dm.entity.setTranslation({ id: s.harbour, fieldId: 'text', text: block(`player:${s.bob.userId()}`, s.secretRu) });
    expect((await s.get(s.bob, s.harbour)).translations.text!.text).toBe(s.secretRu);
    // Nothing is left of it for Carol: no Russian text at all, not an empty one.
    expect((await s.get(s.carol, s.harbour)).translations.text).toBeUndefined();
    expect(s.db.select().from(translations).where(eq(translations.entityId, s.harbour)).get()!.text).toBe(block(`player:${s.bob.userId()}`, s.secretRu));
  });

  it('does not tell through "outdated" that a block the reader cannot read has changed', async () => {
    const s = await scene();
    await s.dm.entity.setField({ id: s.harbour, fieldId: 'text', value: OPEN + block(s.forCarol, `<p>The ${RUBY} is gone.</p>`) });
    expect((await s.get(s.dm, s.harbour)).translations.text!.outdated).toBe(true);
    expect((await s.get(s.carol, s.harbour)).translations.text!.outdated).toBe(true);
    expect((await s.get(s.bob, s.harbour)).translations.text!.outdated).toBe(false);
    await s.dm.entity.setField({ id: s.harbour, fieldId: 'text', value: '<p>The harbour is empty.</p>' });
    expect((await s.get(s.bob, s.harbour)).translations.text!.outdated).toBe(true);
  });

  it('keeps a block from the owner and from an outside viewer of a character; a text with nothing left is absent', async () => {
    const s = await scene();
    const open = '<p>A tall rider.</p><p>Rides a grey mare.</p>';
    expect(await s.textOf(s.dm, s.hero, 'description')).toBe(s.heroText);
    expect(await s.textOf(s.carol, s.hero, 'description')).toBe('<p>A tall rider.</p>' + s.heroSecret + '<p>Rides a grey mare.</p>');
    // Alice owns the character and still is not in the audience; Bob sees the outside view.
    expect(await s.textOf(s.alice, s.hero, 'description')).toBe(open);
    expect(await s.textOf(s.bob, s.hero, 'description')).toBe(open);
    expectNoSecret(await s.get(s.alice, s.hero));
    expectNoSecret(await s.get(s.bob, s.hero));
    await s.dm.entity.setField({ id: s.hero, fieldId: 'description', value: block('dm', s.heroSecret) });
    for (const c of [s.alice, s.bob, s.carol]) expect('description' in (await s.get(c, s.hero)).values).toBe(false);
  });

  it('reads an audience of parties, and follows the party as its members change', async () => {
    const s = await scene();
    const { id: campaignId } = await s.dm.system.createCampaign({ systemId: s.systemId, name: 'Main' });
    await s.dm.system.updateCampaign({ systemId: s.systemId, campaignId, memberIds: [s.bob.userId(), s.carol.userId()] });
    const { id: partyId } = await s.dm.system.createParty({ systemId: s.systemId, campaignId, name: 'Night watch' });
    await s.dm.system.updateParty({ systemId: s.systemId, partyId, memberIds: [s.bob.userId()] });
    await s.dm.entity.setField({ id: s.harbour, fieldId: 'text', value: OPEN + block(`party:${partyId}`, s.secret) });
    expect(await s.textOf(s.bob, s.harbour)).toContain(RUBY);
    expect(await s.textOf(s.carol, s.harbour)).toBe(OPEN);
    await s.dm.system.updateParty({ systemId: s.systemId, partyId, memberIds: [s.carol.userId()] });
    expect(await s.textOf(s.bob, s.harbour)).toBe(OPEN);
    expect(await s.textOf(s.carol, s.harbour)).toContain(RUBY);
  });

  it('narrows and never widens: a block in a hidden field or a hidden entry stays hidden with it', async () => {
    const s = await scene();
    // The DM secrets of a character are DM only; a block for Carol in them opens nothing.
    await s.dm.entity.setField({ id: s.hero, fieldId: 'gm_secrets', value: `<p>Plain note.</p>${block(s.forCarol, s.secret)}` });
    for (const c of [s.alice, s.bob, s.carol]) expect('gm_secrets' in (await s.get(c, s.hero)).values).toBe(false);
    // A field the DM closed on one entry, and an entry that is DM only.
    await s.dm.entity.setFieldVisibility({ id: s.harbour, nodeId: 'text', audience: DM_ONLY });
    expect('text' in (await s.get(s.carol, s.harbour)).values).toBe(false);
    expect((await s.get(s.carol, s.harbour)).translations.text).toBeUndefined();
    expect((await s.carol.search.system({ systemId: s.systemId, query: RUBY })).hits.map((h) => h.name)).toEqual(['Hero']);
    await s.dm.entity.setVisibility({ id: s.harbour, audience: DM_ONLY });
    expect(await code(s.carol.entity.get({ id: s.harbour }))).toBe('NOT_FOUND');
    // What cannot be an audience is DM only, also when it was stored before the cleaner knew the shape.
    const raw = OPEN + `<div data-secret="everyone"><p>The ${RUBY} again.</p></div>`;
    s.db.update(entities).set({ values: { text: raw }, visibility: ALL, fieldVisibility: {} }).where(eq(entities.id, s.harbour)).run();
    for (const c of [s.alice, s.bob, s.carol]) expect(await s.textOf(c, s.harbour)).toBe(OPEN);
    expect(await s.textOf(s.dm, s.harbour)).toBe(OPEN + block('dm', `<p>The ${RUBY} again.</p>`));
    // Stored by hand in a broken shape: still nothing gets out.
    for (const broken of [
      `<blockquote><div data-secret="player:${s.bob.userId()}"><p>${RUBY}</p></div></blockquote>`,
      `<div data-secret="dm"><p>${RUBY}`,
      `<DIV DATA-SECRET=dm><p>${RUBY}</p></DIV>`,
      `<div data-secret="dm"><div data-secret="player:${s.bob.userId()}"><p>${RUBY}</p></div></div>`,
      `<div data-secret="dm"><p>a</p></div><p>b</div>${RUBY}</p>`.replace('b</div>' + RUBY, 'b') + `<div data-secret='dm'>${RUBY}</div>`,
    ]) {
      s.db.update(entities).set({ values: { text: OPEN + broken } }).where(eq(entities.id, s.harbour)).run();
      expectNoSecret(await s.get(s.bob, s.harbour));
      expectNoSecret(await s.bob.search.system({ systemId: s.systemId, query: RUBY, typeKey: 'wiki' }));
    }
  });
});

describe('the search', () => {
  it('neither matches nor shows a block to someone outside its audience, and counts nothing of it', async () => {
    const s = await scene();
    const search = async (c: Client, query: string) => await c.search.system({ systemId: s.systemId, query });
    for (const c of [s.dm, s.carol]) {
      const found = await search(c, RUBY);
      expect(found.hits.map((h) => h.name).sort()).toEqual(['Harbour', 'Hero']);
      expect(found.hits[0]!.snippet!.text).toContain(RUBY);
      expect(found.byType).toEqual({ wiki: 1, character: 1 });
      expect((await search(c, RUBY_RU)).hits.map((h) => h.name)).toEqual(['Harbour']);
    }
    for (const c of [s.bob, s.alice]) {
      for (const q of [RUBY, RUBY_RU, 'data-secret', 'keeper']) expect(await search(c, q), q).toEqual({ hits: [], more: 0, byType: {} });
      // The ordinary paragraph matches, and its snippet ends where the paragraph ends.
      const open = await search(c, 'busy');
      expect(open.byType).toEqual({ wiki: 1 });
      expectNoSecret(open);
    }
    // The name of the Lighthouse is in a block only: for Bob it matches the page itself, not Harbour.
    expect((await search(s.bob, 'Lighthouse')).hits.map((h) => h.name)).toEqual(['Lighthouse']);
    expect((await search(s.carol, 'Lighthouse')).hits.map((h) => h.name).sort()).toEqual(['Harbour', 'Lighthouse']);
  });
});

describe('mentions', () => {
  it('counts a mention inside a block only for the readers of that block', async () => {
    const s = await scene();
    const mentionedIn = async (c: Client) => (await c.mention.in({ id: s.lighthouse })).map((e) => e.name);
    expect(await mentionedIn(s.dm)).toEqual(['Harbour']);
    expect(await mentionedIn(s.carol)).toEqual(['Harbour']);
    expect(await mentionedIn(s.bob)).toEqual([]);
    expect(await mentionedIn(s.alice)).toEqual([]);
    // The same in the Russian text alone.
    await s.dm.entity.setField({ id: s.harbour, fieldId: 'text', value: OPEN });
    await s.dm.entity.setTranslation({ id: s.harbour, fieldId: 'text', text: block(s.forCarol, `<p>${at(s.lighthouse, 'Маяк')}</p>`) });
    expect(await mentionedIn(s.carol)).toEqual(['Harbour']);
    expect(await mentionedIn(s.bob)).toEqual([]);
    // Outside the block it counts for everyone who sees the field.
    await s.dm.entity.setField({ id: s.harbour, fieldId: 'text', value: `<p>${at(s.lighthouse, 'Lighthouse')}</p>` + block('dm', '<p>x</p>') });
    expect(await mentionedIn(s.bob)).toEqual(['Harbour']);
  });

  it('keeps a mention the writer could not follow and a block they could not read, both in one text', async () => {
    const s = await scene();
    const ring = await s.make('wiki', 'Smuggler Ring', DM_ONLY);
    const open = `<p>Ask about the ${at(ring, 'Smuggler Ring')}.</p>`;
    const hidden = block('dm', `<p>The ${RUBY} is with the ${at(ring, 'Smuggler Ring')}.</p>`);
    await s.dm.entity.setField({ id: s.hero, fieldId: 'notes', value: open + hidden + '<p>End.</p>' });
    const seen = (await s.textOf(s.alice, s.hero, 'notes'))!;
    expect(seen).toBe('<p>Ask about the [unavailable entry].</p><p>End.</p>');
    await s.alice.entity.setField({ id: s.hero, fieldId: 'notes', value: seen.replace('End.', 'The end.') });
    expect(s.stored(s.hero).notes).toBe(open + hidden + '<p>The end.</p>');
  });
});

describe('the own texts of an inventory copy', () => {
  async function inventory() {
    const s = await scene();
    const lantern = await s.make('item', 'Lantern');
    const { id: linkId } = await s.alice.entity.link({ fromId: s.hero, kind: 'owns', toId: lantern, data: { quantity: 1 } });
    const own = (c: Client) => c.entity.links({ id: s.hero }).then((ls) => ((ls.find((l) => l.id === linkId)!.data.overrides as { values?: Record<string, string> } | undefined)?.values ?? {}).description);
    const storedLink = () => (s.db.select().from(links).where(eq(links.id, linkId)).get()!.data.overrides as { values: Record<string, string> } | undefined)?.values.description;
    const set = (c: Client, description: string | null) => c.entity.updateLink({ linkId, data: { overrides: { values: { description } } } });
    return { ...s, lantern, linkId, own, storedLink, set };
  }

  it('are filtered like any text, and an edit by the owner keeps the block they cannot read', async () => {
    const s = await inventory();
    const hidden = block('dm', `<p>Cursed by the ${RUBY}.</p>`);
    await s.set(s.dm, '<p>Dented.</p>' + hidden);
    expect(await s.own(s.dm)).toBe('<p>Dented.</p>' + hidden);
    expect(await s.own(s.alice)).toBe('<p>Dented.</p>');
    expectNoSecret(await s.alice.entity.links({ id: s.hero }));
    // Someone else's character shows no links at all.
    expect(await s.bob.entity.links({ id: s.hero })).toEqual([]);
    expect(await s.carol.entity.links({ id: s.hero })).toEqual([]);

    await s.alice.entity.updateLink({ linkId: s.linkId, data: { quantity: 3 } });
    expect(s.storedLink()).toBe('<p>Dented.</p>' + hidden);
    await s.set(s.alice, '<p>Dented.</p><p>Polished.</p>');
    expect(s.storedLink()).toBe('<p>Dented.</p>' + hidden + '<p>Polished.</p>');
    // Removing her own text leaves the block, of which she is told nothing.
    await s.set(s.alice, null);
    expect(s.storedLink()).toBe(hidden);
    expect(await s.own(s.alice)).toBeUndefined();
    expectNoSecret(await s.alice.entity.links({ id: s.hero }));
    await s.alice.entity.updateLink({ linkId: s.linkId, data: { overrides: { name: 'Old lantern' } } });
    expect(s.storedLink()).toBe(hidden);
  });

  it('take a block from the owner only for an audience with the owner in it', async () => {
    const s = await inventory();
    const me = `player:${s.alice.userId()}`;
    expect(await code(s.set(s.alice, block('dm', '<p>x</p>')))).toBe('FORBIDDEN');
    expect(await code(s.set(s.alice, block(s.forCarol, '<p>x</p>')))).toBe('FORBIDDEN');
    expect(await code(s.alice.entity.link({ fromId: s.hero, kind: 'owns', toId: s.lantern, data: { overrides: { values: { description: block('dm', '<p>x</p>') } } } }))).toBe('FORBIDDEN');
    await s.set(s.alice, block(me, '<p>Mine.</p>'));
    expect(s.storedLink()).toBe(block(me, '<p>Mine.</p>'));
    // The owner writes it, so she receives the wrapper and its audience.
    expect(await s.own(s.alice)).toBe(block(me, '<p>Mine.</p>'));
  });
});

describe('writing', () => {
  it('puts the blocks hidden from the writer back where they stood', async () => {
    const s = await scene();
    const hidden = block(s.forCarol, s.heroSecret);
    const save = (value: string | null) => s.alice.entity.setField({ id: s.hero, fieldId: 'description', value });
    const now = () => s.stored(s.hero).description;
    // An edit after the block, and a new paragraph before everything: the block stays after its neighbour.
    await save('<p>New first.</p><p>A tall rider.</p><p>Rides a black mare.</p>');
    expect(now()).toBe('<p>New first.</p><p>A tall rider.</p>' + hidden + '<p>Rides a black mare.</p>');
    // The neighbour is rewritten: the block goes to the end.
    await save('<p>New first.</p><p>A short rider.</p><p>Rides a black mare.</p>');
    expect(now()).toBe('<p>New first.</p><p>A short rider.</p><p>Rides a black mare.</p>' + hidden);
    // Everything else is removed: the block alone is left, and the owner sees an empty field.
    await save(null);
    expect(now()).toBe(hidden);
    expect('description' in (await s.get(s.alice, s.hero)).values).toBe(false);
    // A block that stood first stays first; two hidden blocks keep their order.
    await save('<p>Back again.</p>');
    expect(now()).toBe(hidden + '<p>Back again.</p>');
    const second = block('dm', '<p>Second secret.</p>');
    await s.dm.entity.setField({ id: s.hero, fieldId: 'description', value: '<p>One.</p><p>One.</p>' + hidden + second + '<p>Two.</p>' });
    expect(await s.textOf(s.alice, s.hero, 'description')).toBe('<p>One.</p><p>One.</p><p>Two.</p>');
    // Of two equal paragraphs the second one was the neighbour.
    await save('<p>One.</p><p>One.</p><p>Three.</p><p>Two.</p>');
    expect(now()).toBe('<p>One.</p><p>One.</p>' + hidden + second + '<p>Three.</p><p>Two.</p>');
    // Sending back exactly what she received changes nothing.
    await save((await s.textOf(s.alice, s.hero, 'description'))!);
    expect(now()).toBe('<p>One.</p><p>One.</p>' + hidden + second + '<p>Three.</p><p>Two.</p>');
    // The DM, who reads everything, removes a block by leaving it out.
    await s.dm.entity.setField({ id: s.hero, fieldId: 'description', value: '<p>One.</p>' });
    expect(now()).toBe('<p>One.</p>');
  });

  it('lets a player write a block only for an audience with themselves in it', async () => {
    const s = await scene();
    const me = `player:${s.alice.userId()}`;
    const save = (c: Client, value: string) => c.entity.setField({ id: s.hero, fieldId: 'notes', value });
    expect(await code(save(s.alice, '<p>a</p>' + block('dm', '<p>x</p>')))).toBe('FORBIDDEN');
    expect(await code(save(s.alice, block(s.forCarol, '<p>x</p>')))).toBe('FORBIDDEN');
    // A forged audience is DM only, so it is refused too.
    expect(await code(save(s.alice, block('everyone', '<p>x</p>')))).toBe('FORBIDDEN');
    expect(s.stored(s.hero).notes).toBeUndefined();
    const mine = '<p>a</p>' + block(`${me} ${s.forCarol}`, '<p>Between us.</p>');
    await save(s.alice, mine);
    expect(s.stored(s.hero).notes).toBe(mine);
    // The owner is the writer: she receives the wrapper with its audience.
    expect(await s.textOf(s.alice, s.hero, 'notes')).toBe(mine);
    // She may change it, as long as she stays in the audience.
    await save(s.alice, '<p>a</p>' + block(me, '<p>Mine alone.</p>'));
    expect(s.stored(s.hero).notes).toBe('<p>a</p>' + block(me, '<p>Mine alone.</p>'));
    expect(await code(save(s.alice, '<p>a</p>' + block(s.forCarol, '<p>Mine alone.</p>')))).toBe('FORBIDDEN');
    // Someone who may not edit the entry writes nothing at all.
    expect(await code(save(s.bob, '<p>b</p>'))).toBe('FORBIDDEN');
    expect(await code(save(s.carol, block(s.forCarol, '<p>b</p>')))).toBe('FORBIDDEN');
    // Through a party she is in.
    const { id: campaignId } = await s.dm.system.createCampaign({ systemId: s.systemId, name: 'Main' });
    await s.dm.system.updateCampaign({ systemId: s.systemId, campaignId, memberIds: [s.alice.userId(), s.bob.userId()] });
    const { id: partyId } = await s.dm.system.createParty({ systemId: s.systemId, campaignId, name: 'Night watch' });
    await s.dm.system.updateParty({ systemId: s.systemId, partyId, memberIds: [s.bob.userId()] });
    expect(await code(save(s.alice, block(`party:${partyId}`, '<p>x</p>')))).toBe('FORBIDDEN');
    await s.dm.system.updateParty({ systemId: s.systemId, partyId, memberIds: [s.alice.userId(), s.bob.userId()] });
    expect(await code(save(s.alice, block(`party:${partyId}`, '<p>x</p>')))).toBe('OK');
  });

  it('shows the DM every block in the history', async () => {
    const s = await scene();
    const history = await s.dm.entity.history({ id: s.harbour });
    expect(JSON.stringify(history.find((c) => c.target === 'field' && c.key === 'text')!.newValue)).toContain(RUBY);
    for (const c of [s.alice, s.bob, s.carol]) expect(await code(c.entity.history({ id: s.harbour }))).toBe('FORBIDDEN');
  });

  it('takes no secret block in a request message', async () => {
    const s = await scene();
    const { id } = await s.alice.request.create({ systemId: s.systemId, subject: 'Q', body: `<p>a</p>${block('dm', '<p>inside</p>')}` });
    expect((await s.dm.request.get({ id })).messages[0]!.body).toBe('<p>a</p><p>inside</p>');
  });
});

describe('files', () => {
  it('carries the wrappers in the translation file, which is the DM\'s, and stores them with the Russian', async () => {
    const s = await scene();
    for (const c of [s.alice, s.bob, s.carol]) expect(await code(c.translation.exportFile({ systemId: s.systemId }))).toBe('FORBIDDEN');
    await s.dm.entity.setField({ id: s.hero, fieldId: 'gm_secrets', value: '<p>Open to the DM.</p>' + block(s.forCarol, s.secret) });
    const file = await s.dm.translation.exportFile({ systemId: s.systemId });
    const entry = file.texts.find((t) => t.entityId === s.hero && t.fieldId === 'gm_secrets')!;
    expect(entry.source).toContain(`<div data-secret="${s.forCarol}">`);
    // Brought back with the wrapper around the same paragraph, the Russian keeps its block.
    entry.ru = '<p>Открыто ведущему.</p>' + block(s.forCarol, s.secretRu);
    // A translator who widened a block of another text: the audience written in the file is what counts for it.
    const wiki = { ...entry, entityId: s.harbour, fieldId: 'text', source: OPEN, ru: '<p>Людно.</p>' + block('player:nobody', s.secretRu) + block('oops', s.secretRu) };
    expect((await s.dm.translation.importFile({ systemId: s.systemId, data: { ...file, texts: [entry, wiki] } })).stored).toBe(2);
    expect((await s.get(s.dm, s.hero)).translations.gm_secrets!.text).toBe(entry.ru);
    expect((await s.get(s.dm, s.harbour)).translations.text!.text).toBe('<p>Людно.</p>' + block('player:nobody', s.secretRu) + block('dm', s.secretRu));
    for (const c of [s.alice, s.bob, s.carol]) expect((await s.get(c, s.harbour)).translations.text!.text).toBe('<p>Людно.</p>');
  });

  it('exports for the DM only, and an imported copy keeps the audiences, parties under their new ids', async () => {
    const s = await scene();
    const { id: campaignId } = await s.dm.system.createCampaign({ systemId: s.systemId, name: 'Main' });
    await s.dm.system.updateCampaign({ systemId: s.systemId, campaignId, memberIds: [s.bob.userId()] });
    const { id: partyId } = await s.dm.system.createParty({ systemId: s.systemId, campaignId, name: 'Night watch' });
    await s.dm.system.updateParty({ systemId: s.systemId, partyId, memberIds: [s.bob.userId()] });
    await s.dm.entity.setField({ id: s.lighthouse, fieldId: 'text', value: OPEN + block(`party:${partyId} ${s.forCarol}`, `<p>The ${RUBY} lamp.</p>`) });
    for (const c of [s.alice, s.bob, s.carol]) expect(await code(c.system.export({ systemId: s.systemId }))).toBe('FORBIDDEN');
    const data = await s.dm.system.export({ systemId: s.systemId });
    expect(JSON.stringify(data)).toContain(RUBY);
    const { systemId: copyId } = await s.dm.system.import({ data });
    const list = async (c: Client) => (await c.entity.list({ systemId: copyId, typeKey: 'wiki' })).find((e) => e.name === 'Lighthouse')!.id;
    const copy = await list(s.dm);
    const newParty = (await s.dm.system.get({ systemId: copyId })).parties[0]!.id;
    expect(newParty).not.toBe(partyId);
    expect(await s.textOf(s.dm, copy)).toBe(OPEN + block(`${s.forCarol} party:${newParty}`, `<p>The ${RUBY} lamp.</p>`));
    expect(await s.textOf(s.bob, await list(s.bob))).toContain(RUBY);
    expect(await s.textOf(s.carol, await list(s.carol))).toContain(RUBY);
    expect(await s.textOf(s.alice, await list(s.alice))).toBe(OPEN);
  });
});

describe('every answer of the server', () => {
  /**
   * The guard against a new place that sends a formatted text without the filter: every query of the
   * router is called as Bob (in no audience) and as Alice (the owner, in no audience) with every input
   * this test knows, and no answer may hold a word of a secret block. A query added later is called
   * too; when none of the inputs fits it, the test fails and asks for one.
   */
  it('holds no word of a secret block for someone outside its audience', async () => {
    const s = await scene();
    const lantern = await s.make('item', 'Lantern');
    const { id: linkId } = await s.alice.entity.link({ fromId: s.hero, kind: 'owns', toId: lantern, data: {} });
    await s.dm.entity.updateLink({ linkId, data: { overrides: { values: { description: '<p>Dented.</p>' + block('dm', `<p>${RUBY}</p>`) } } } });
    // A secret block in every formatted text of every type, and in its Russian.
    const everything: string[] = [s.harbour, s.hero, lantern];
    for (const type of await s.dm.entity.types({ systemId: s.systemId })) {
      const id = await s.make(type.key, `Every ${type.key}`);
      everything.push(id);
      const dto = await s.get(s.dm, id);
      const fields = (nodes: { kind: string; id: string; type?: string; children?: unknown[] }[]): { id: string; type?: string }[] =>
        nodes.flatMap((n) => (n.kind === 'group' ? fields(n.children as never) : [n]));
      for (const f of fields(dto.schema.groups as never).filter((f) => f.type === 'richtext')) {
        await s.dm.entity.setField({ id, fieldId: f.id, value: `<p>Open ${f.id}.</p>${block(s.forCarol, `<p>${RUBY} ${at(s.lighthouse, 'Lighthouse')}</p>`)}` });
        await s.dm.entity.setTranslation({ id, fieldId: f.id, text: `<p>Открыто.</p>${block(s.forCarol, `<p>${RUBY_RU}</p>`)}` });
      }
    }
    const { id: requestId } = await s.bob.request.create({ systemId: s.systemId, subject: 'Q', body: '<p>Hello.</p>' });

    const inputs: unknown[] = [
      undefined,
      { systemId: s.systemId },
      { systemId: s.systemId, typeKey: 'wiki' },
      { systemId: s.systemId, query: RUBY },
      { systemId: s.systemId, query: RUBY_RU },
      { systemId: s.systemId, query: 'Open' },
      { systemId: s.systemId, query: 'data-secret' },
      { token: 'none' },
      { id: requestId },
      // A link of a character, for the queries about one (the choices of an ability, C7).
      { linkId },
      ...everything.map((id) => ({ id })),
    ];
    const procedures = (appRouter as unknown as { _def: { procedures: Record<string, { _def: { type: string } }> } })._def.procedures;
    const queries = Object.entries(procedures).filter(([, p]) => p._def.type === 'query').map(([path]) => path);
    expect(queries.length).toBeGreaterThan(15);
    for (const [who, client] of [['bob', s.bob], ['alice', s.alice]] as const) {
      for (const path of queries) {
        const call = path.split('.').reduce((at: any, key) => at[key], client) as (input: unknown) => Promise<unknown>;
        let fitted = false;
        for (const input of inputs) {
          const answer = await call(input).then(
            (value) => ({ value }),
            (e: { code?: string }) => ({ code: e.code }),
          );
          if ('code' in answer) {
            fitted ||= answer.code !== 'BAD_REQUEST';
            continue;
          }
          fitted = true;
          const sent = JSON.stringify(answer.value) ?? '';
          for (const word of [RUBY, RUBY_RU, 'data-secret']) expect(sent.includes(word), `${path} sent "${word}" to ${who} for ${JSON.stringify(input)}`).toBe(false);
        }
        expect(fitted, `No input of this test fits the query ${path}: add one, so its answer is checked`).toBe(true);
      }
    }
    // The same calls do reach the texts: Carol, who is in the audience, finds the words.
    expect(JSON.stringify(await s.carol.entity.get({ id: everything[3]! }))).toContain(RUBY);
  });
});

// Added at the merge into the wave: the first lines of a session log (task W5) in the lists of the Story tab.
describe('secret blocks in the excerpt of a session log', () => {
  it('a player does not get a secret block in the first lines of a log', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const { id } = await dm.entity.create({ systemId, typeKey: 'session', name: 'Session one', campaignIds: [] });
    await dm.entity.setVisibility({ id, audience: { all: true, players: [], parties: [] } });
    await dm.entity.setField({ id, fieldId: 'summary', value: '<div data-secret="dm"><p>The duke is the traitor.</p></div><p>The party reached the keep.</p>' });
    const excerpt = async (c: Client) => (await c.entity.list({ systemId, typeKey: 'session' })).find((r) => r.id === id)!.log!.excerpt;
    expect(await excerpt(dm)).toContain('traitor');
    expect(await excerpt(players.alice!)).toBe('The party reached the keep.');
  });
});

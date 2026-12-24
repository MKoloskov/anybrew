import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { entities, mentions, translations } from '../src/db/schema';
import { HIDDEN_MENTION, rebuildMentionIndex } from '../src/mentions';
import { cleanHtml, cleanHtmlNoMentions } from '../src/richtext';
import { code, world, type Client } from './helpers';

// @mentions of entries in formatted texts and the "Mentioned in" list (task W2).

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };

const at = (id: string, name: string) => `<a data-mention="${id}">${name}</a>`;
/** A mention as it reaches someone who may follow it. */
const shown = (id: string, name: string, typeKey = 'wiki') => `<a data-mention="${id}" data-type="${typeKey}">${name}</a>`;

/**
 * The DM's wiki: an open page "Harbour", an open page "Lighthouse" and a DM-only page "Smuggler Ring".
 * The text of Harbour mentions the other two. Alice and Bob are players.
 */
async function scene() {
  const w = await world(['alice', 'bob']);
  const { dm, systemId, db } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const make = async (typeKey: string, name: string, open = true) => {
    const { id } = await dm.entity.create({ systemId, typeKey, name });
    await dm.entity.setVisibility({ id, audience: open ? ALL : DM_ONLY });
    return id;
  };
  const harbour = await make('wiki', 'Harbour');
  const lighthouse = await make('wiki', 'Lighthouse');
  const ring = await make('wiki', 'Smuggler Ring', false);
  const text = `<p>Near the ${at(lighthouse, 'Lighthouse')} hides the ${at(ring, 'Smuggler Ring')}.</p>`;
  await dm.entity.setField({ id: harbour, fieldId: 'text', value: text });
  const textOf = async (c: Client, id: string, fieldId = 'text') => (await c.entity.get({ id })).values[fieldId] as string;
  const stored = (id: string) => db.select().from(entities).where(eq(entities.id, id)).get()!.values;
  const mentionedIn = async (c: Client, id: string) => (await c.mention.in({ id })).map((e) => e.name);
  const index = () =>
    db
      .select()
      .from(mentions)
      .all()
      .map((m) => `${m.sourceId}/${m.fieldId}>${m.targetId}`)
      .sort();
  return { ...w, alice, bob, make, harbour, lighthouse, ring, text, textOf, stored, mentionedIn, index };
}

/** Nothing of the hidden page: neither its name nor its id. */
const expectNoSecret = (value: unknown, ring: string) => {
  const sent = JSON.stringify(value);
  expect(sent).not.toContain('Smuggler');
  expect(sent).not.toContain(ring);
};

describe('the cleaner', () => {
  it('keeps a mention as its id and its plain text, and nothing else of it', () => {
    expect(cleanHtml('<p>See <a data-mention="abc_-123">The Inn</a>.</p>')).toBe('<p>See <a data-mention="abc_-123">The Inn</a>.</p>');
    // A forged mention: other attributes, a link target, formatting, a script and a picture inside.
    const forged =
      '<p><a data-mention="abc" href="https://evil.example" onclick="x()" class="c" style="color:red" data-type="wiki" data-id="1" title="t">' +
      '<strong>The</strong> <em>Inn</em><script>alert(1)</script><img src="x"></a> after</p>';
    expect(cleanHtml(forged)).toBe('<p><a data-mention="abc">The Inn</a> after</p>');
    // A link cannot lie inside a mention: it ends the mention and stays an ordinary link.
    expect(cleanHtml('<a data-mention="abc">The <a href="https://example.com" data-mention="x y">Inn</a></a>')).toBe(
      '<a data-mention="abc">The </a><a href="https://example.com" target="_blank" rel="noopener noreferrer">Inn</a>',
    );
    // An id that cannot be one: an ordinary link is left, without the attribute.
    expect(cleanHtml('<a data-mention="not an id" href="https://example.com">x</a>')).toBe('<a href="https://example.com" target="_blank" rel="noopener noreferrer">x</a>');
    expect(cleanHtml('<p>a<a data-mention="abc"> </a>b</p>')).toBe('<p>ab</p>');
    // No other element may carry the attribute.
    expect(cleanHtml('<p data-mention="abc">x <strong data-mention="abc">y</strong></p>')).toBe('<p>x <strong>y</strong></p>');
    expect(cleanHtml('<a data-mention="abc">A &lt;b&gt; &amp; c</a>')).toBe('<a data-mention="abc">A &lt;b&gt; &amp; c</a>');
  });

  it('strips mentions from texts that take none', () => {
    expect(cleanHtmlNoMentions('<p>See <a data-mention="abc">The Inn</a>.</p>')).toBe('<p>See The Inn.</p>');
  });
});

describe('reading a text with mentions', () => {
  it('gives the DM links, and a player plain words for the hidden entry', async () => {
    const { dm, alice, bob, harbour, lighthouse, ring, textOf } = await scene();
    expect(await textOf(dm, harbour)).toBe(`<p>Near the ${shown(lighthouse, 'Lighthouse')} hides the ${shown(ring, 'Smuggler Ring')}.</p>`);
    for (const player of [alice, bob]) {
      const page = await player.entity.get({ id: harbour });
      expect(page.values.text).toBe(`<p>Near the ${shown(lighthouse, 'Lighthouse')} hides the ${HIDDEN_MENTION}.</p>`);
      expectNoSecret(page, ring);
    }
  });

  it('follows a rename, and treats a deleted entry like a hidden one', async () => {
    const { dm, alice, harbour, lighthouse, ring, textOf } = await scene();
    await dm.entity.rename({ id: lighthouse, name: 'Old <Beacon> & Co' });
    const renamed = shown(lighthouse, 'Old &lt;Beacon&gt; &amp; Co');
    expect(await textOf(dm, harbour)).toContain(renamed);
    expect(await textOf(alice, harbour)).toContain(renamed);
    expect(await textOf(alice, harbour)).not.toContain('Lighthouse');
    await dm.entity.delete({ id: lighthouse });
    expect(await textOf(dm, harbour)).toBe(`<p>Near the ${HIDDEN_MENTION} hides the ${shown(ring, 'Smuggler Ring')}.</p>`);
    expect(await textOf(alice, harbour)).toBe(`<p>Near the ${HIDDEN_MENTION} hides the ${HIDDEN_MENTION}.</p>`);
    await dm.entity.restore({ id: lighthouse });
    expect(await textOf(alice, harbour)).toContain(renamed);
  });

  it('opens a mention to a player when the entry is opened to them', async () => {
    const { dm, alice, bob, harbour, ring, textOf } = await scene();
    await dm.entity.setVisibility({ id: ring, audience: { all: false, players: [alice.userId()], parties: [] } });
    expect(await textOf(alice, harbour)).toContain(shown(ring, 'Smuggler Ring'));
    expectNoSecret(await bob.entity.get({ id: harbour }), ring);
  });

  it('resolves the Russian text the same way', async () => {
    const { dm, alice, harbour, lighthouse, ring } = await scene();
    await dm.entity.setTranslation({ id: harbour, fieldId: 'text', text: `<p>У ${at(lighthouse, 'Маяк')} прячется ${at(ring, 'Smuggler Ring')}.</p>` });
    expect((await dm.entity.get({ id: harbour })).translations.text!.text).toBe(
      `<p>У ${shown(lighthouse, 'Lighthouse')} прячется ${shown(ring, 'Smuggler Ring')}.</p>`,
    );
    const page = await alice.entity.get({ id: harbour });
    expect(page.translations.text!.text).toBe(`<p>У ${shown(lighthouse, 'Lighthouse')} прячется ${HIDDEN_MENTION}.</p>`);
    expect(page.translations.text!.outdated).toBe(false);
    expectNoSecret(page, ring);
  });

  it('sends nothing of the hidden entry in list rows, the choices of the editor, or "Mentioned in"', async () => {
    const { dm, systemId, alice, bob, harbour, lighthouse, ring } = await scene();
    await dm.entity.setField({ id: ring, fieldId: 'text', value: `<p>They watch the ${at(lighthouse, 'Lighthouse')}.</p>` });
    for (const player of [alice, bob]) {
      expectNoSecret(await player.entity.list({ systemId }), ring);
      expectNoSecret(await player.entity.list({ systemId, typeKey: 'wiki' }), ring);
      expectNoSecret(await player.mention.choices({ systemId }), ring);
      expectNoSecret(await player.mention.in({ id: lighthouse }), ring);
      expectNoSecret(await player.entity.links({ id: harbour }), ring);
      expect(await code(player.mention.in({ id: ring }))).toBe('NOT_FOUND');
    }
    expect((await dm.mention.choices({ systemId })).map((c) => [c.name, c.typeKey])).toEqual([
      ['Harbour', 'wiki'],
      ['Lighthouse', 'wiki'],
      ['Smuggler Ring', 'wiki'],
    ]);
    expect((await alice.mention.choices({ systemId })).map((c) => c.name)).toEqual(['Harbour', 'Lighthouse']);
  });

  it('resolves the own values of a link, for the owner of the character and the DM', async () => {
    const { dm, systemId, alice, bob, make, lighthouse, ring } = await scene();
    const sheet = await alice.entity.create({ systemId, typeKey: 'character', name: 'Rogue' });
    await dm.entity.setVisibility({ id: sheet.id, audience: ALL });
    const sword = await make('item', 'Longsword');
    const { id: linkId } = await alice.entity.link({ fromId: sheet.id, kind: 'owns', toId: sword });
    const own = `<p>Taken from the ${at(ring, 'Smuggler Ring')} at the ${at(lighthouse, 'Beacon')}.</p>`;
    await dm.entity.updateLink({ linkId, data: { overrides: { values: { description: own } } } });
    const descriptionOf = async (c: Client) =>
      ((await c.entity.links({ id: sheet.id })).find((l) => l.id === linkId)?.data.overrides as { values: Record<string, string> }).values.description;
    expect(await descriptionOf(dm)).toBe(`<p>Taken from the ${shown(ring, 'Smuggler Ring')} at the ${shown(lighthouse, 'Lighthouse')}.</p>`);
    expect(await descriptionOf(alice)).toBe(`<p>Taken from the ${HIDDEN_MENTION} at the ${shown(lighthouse, 'Lighthouse')}.</p>`);
    expectNoSecret(await alice.entity.links({ id: sheet.id }), ring);
    expectNoSecret(await alice.entity.links({ id: sword }), ring);
    // Another player does not receive what a character has at all.
    expect(await bob.entity.links({ id: sheet.id })).toEqual([]);
    expectNoSecret(await bob.entity.links({ id: sword }), ring);

    // The owner changes the text around the words that stand for the hidden mention: the mention stays.
    await alice.entity.updateLink({
      linkId,
      data: { overrides: { values: { description: `<p>Stolen from the ${HIDDEN_MENTION} at the ${shown(lighthouse, 'Lighthouse')}!</p>` } } },
    });
    expect(await descriptionOf(dm)).toBe(`<p>Stolen from the ${shown(ring, 'Smuggler Ring')} at the ${shown(lighthouse, 'Lighthouse')}!</p>`);
    // The history of the character, for the DM: resolved too, so a rename follows there.
    await dm.entity.rename({ id: ring, name: 'The Ring' });
    const history = await dm.entity.history({ id: sheet.id });
    expect(JSON.stringify(history)).toContain(shown(ring, 'The Ring').replace(/"/g, '\\"'));
    expect(JSON.stringify(history)).not.toContain('Smuggler');
  });

  it('resolves the change history, which only the DM receives', async () => {
    const { dm, alice, harbour, lighthouse, ring } = await scene();
    await dm.entity.setTranslation({ id: harbour, fieldId: 'text', text: `<p>${at(lighthouse, 'Маяк')}</p>` });
    await dm.entity.setField({ id: harbour, fieldId: 'text', value: `<p>Only the ${at(lighthouse, 'Lighthouse')}.</p>` });
    await dm.entity.rename({ id: lighthouse, name: 'Beacon' });
    await dm.entity.delete({ id: ring });
    const history = await dm.entity.history({ id: harbour });
    const edit = history.find((c) => c.target === 'field' && c.key === 'text')!;
    expect(edit.newValue).toBe(`<p>Only the ${shown(lighthouse, 'Beacon')}.</p>`);
    expect(edit.oldValue).toBe(`<p>Near the ${shown(lighthouse, 'Beacon')} hides the ${HIDDEN_MENTION}.</p>`);
    expect(history.find((c) => c.target === 'translation')!.newValue).toBe(`<p>${shown(lighthouse, 'Beacon')}</p>`);
    expect(JSON.stringify(history)).not.toContain('Smuggler');
    expect(await code(alice.entity.history({ id: harbour }))).toBe('FORBIDDEN');
  });

  it('resolves the translation file, and takes its English back as the stored one', async () => {
    const { dm, db, systemId, harbour, lighthouse, ring } = await scene();
    await dm.entity.rename({ id: lighthouse, name: 'Beacon' });
    await dm.entity.delete({ id: ring });
    const file = await dm.translation.exportFile({ systemId });
    const entry = file.texts.find((t) => t.entityId === harbour && t.fieldId === 'text')!;
    expect(entry.source).toBe(`<p>Near the ${shown(lighthouse, 'Beacon')} hides the ${HIDDEN_MENTION}.</p>`);
    expect(JSON.stringify(file)).not.toContain('Smuggler');
    entry.ru = `<p>У ${shown(lighthouse, 'Beacon')} прячется ${HIDDEN_MENTION}.</p>`;
    expect((await dm.translation.importFile({ systemId, data: file })).stored).toBe(1);
    const russian = db.select().from(translations).where(eq(translations.entityId, harbour)).get()!;
    expect(russian.text).toBe(`<p>У ${at(lighthouse, 'Beacon')} прячется ${HIDDEN_MENTION}.</p>`);
    expect((await dm.entity.get({ id: harbour })).translations.text!.outdated).toBe(false);
    // Nothing waits for translation any more, and an outdated one comes with its old Russian resolved.
    expect((await dm.translation.exportFile({ systemId })).texts.filter((t) => t.entityId === harbour)).toEqual([]);
    await dm.entity.setField({ id: harbour, fieldId: 'text', value: '<p>New text.</p>' });
    await dm.entity.rename({ id: lighthouse, name: 'Pharos' });
    const again = (await dm.translation.exportFile({ systemId })).texts.find((t) => t.entityId === harbour)!;
    expect(again.oldRu).toBe(`<p>У ${shown(lighthouse, 'Pharos')} прячется ${HIDDEN_MENTION}.</p>`);
  });

  it('keeps the mentions as stored in the full export of the DM', async () => {
    const { dm, systemId, alice, harbour, lighthouse, text } = await scene();
    await dm.entity.rename({ id: lighthouse, name: 'Beacon' });
    const file = await dm.system.export({ systemId });
    expect(file.entities.find((e) => e.id === harbour)!.values.text).toBe(text);
    expect(await code(alice.system.export({ systemId }))).toBe('FORBIDDEN');
  });
});

describe('saving a text with mentions', () => {
  it('turns a mention of another System, or of nothing, into plain text', async () => {
    const { dm, harbour, lighthouse, stored } = await scene();
    const { systemId: other } = await dm.system.create({ name: 'Other System' });
    const { id: foreign } = await dm.entity.create({ systemId: other, typeKey: 'wiki', name: 'Foreign Page' });
    const value = `<p>${at(foreign, 'Foreign Page')}, ${at('no-such-entry', 'Nowhere')} and ${at(lighthouse, 'Lighthouse')}.</p>`;
    await dm.entity.setField({ id: harbour, fieldId: 'text', value });
    expect(stored(harbour).text).toBe(`<p>Foreign Page, Nowhere and ${at(lighthouse, 'Lighthouse')}.</p>`);
    await dm.entity.setTranslation({ id: harbour, fieldId: 'text', text: value });
    expect((await dm.entity.get({ id: harbour })).translations.text!.text).toBe(`<p>Foreign Page, Nowhere and ${shown(lighthouse, 'Lighthouse')}.</p>`);
  });

  it('stores a forged mention as the plain shape', async () => {
    const { dm, harbour, lighthouse, stored } = await scene();
    const forged = `<p><a data-mention="${lighthouse}" href="https://evil.example" data-type="note" data-name="x" onclick="x()"><em>Light</em>house</a></p>`;
    await dm.entity.setField({ id: harbour, fieldId: 'text', value: forged });
    expect(stored(harbour).text).toBe(`<p>${at(lighthouse, 'Lighthouse')}</p>`);
  });

  it('settles and indexes the texts of an imported class file', async () => {
    const { dm, systemId, lighthouse, stored, mentionedIn } = await scene();
    const data = {
      anybrew: 'class',
      name: 'Keeper',
      body: `<p>Trained at the ${at(lighthouse, 'Lighthouse')}, not at ${at('no-such-entry', 'Nowhere')}.</p>`,
      hitDie: 8,
      saves: ['wis'],
      features: [{ name: 'Lamp Oil', level: 1, description: `<p>From the ${at(lighthouse, 'Lighthouse')}.</p>` }],
    };
    const { ruleId } = await dm.entity.importClass({ systemId, data, dryRun: false });
    expect(stored(ruleId!).body).toBe(`<p>Trained at the ${at(lighthouse, 'Lighthouse')}, not at Nowhere.</p>`);
    expect(await mentionedIn(dm, lighthouse)).toEqual(['Harbour', 'Keeper', 'Lamp Oil']);
    // Imported again with other texts: the index follows the update.
    await dm.entity.importClass({ systemId, data: { ...data, body: '<p>No mention.</p>' }, dryRun: false });
    expect(await mentionedIn(dm, lighthouse)).toEqual(['Harbour', 'Lamp Oil']);
  });

  it('leaves a plain long text alone: what looks like a mention there is text', async () => {
    const { dm, alice, harbour, ring, index } = await scene();
    const before = index();
    await dm.entity.setVisibility({ id: harbour, audience: ALL });
    const { id: spell } = await dm.entity.create({ systemId: (await dm.entity.get({ id: harbour })).systemId, typeKey: 'spell', name: 'Spark' });
    await dm.entity.setVisibility({ id: spell, audience: ALL });
    await dm.entity.setField({ id: spell, fieldId: 'summary', value: at(ring, 'typed by hand') });
    expect((await alice.entity.get({ id: spell })).values.summary).toBe(at(ring, 'typed by hand'));
    expect(index()).toEqual(before);
  });

  it('takes no mention in a request message', async () => {
    const { systemId, alice, lighthouse } = await scene();
    const { id } = await alice.request.create({ systemId, subject: 'A question', body: `<p>About ${at(lighthouse, 'Lighthouse')}?</p>` });
    expect((await alice.request.get({ id })).messages[0]!.body).toBe('<p>About Lighthouse?</p>');
  });

  it('keeps a mention its writer could not see when they edit the text around it', async () => {
    const { dm, systemId, alice, ring, lighthouse, textOf, stored, mentionedIn } = await scene();
    const sheet = await alice.entity.create({ systemId, typeKey: 'character', name: 'Rogue' });
    await dm.entity.setField({ id: sheet.id, fieldId: 'notes', value: `<p>Owes the ${at(ring, 'Smuggler Ring')} money.</p>` });
    const received = await textOf(alice, sheet.id, 'notes');
    expect(received).toBe(`<p>Owes the ${HIDDEN_MENTION} money.</p>`);
    await alice.entity.setField({ id: sheet.id, fieldId: 'notes', value: received.replace('money', `a lot, see ${shown(lighthouse, 'Lighthouse')}`) });
    expect(stored(sheet.id).notes).toBe(`<p>Owes the ${at(ring, 'Smuggler Ring')} a lot, see ${at(lighthouse, 'Lighthouse')}.</p>`);
    expect(await mentionedIn(dm, ring)).toEqual(['Harbour', 'Rogue']);
    expectNoSecret(await alice.entity.get({ id: sheet.id }), ring);
    // The words removed: so is the mention. Typed more often than there are hidden mentions: they stay words.
    await alice.entity.setField({ id: sheet.id, fieldId: 'notes', value: '<p>Owes nothing.</p>' });
    expect(await mentionedIn(dm, ring)).toEqual(['Harbour']);
    await dm.entity.setField({ id: sheet.id, fieldId: 'notes', value: `<p>${at(ring, 'Smuggler Ring')}</p>` });
    await alice.entity.setField({ id: sheet.id, fieldId: 'notes', value: `<p>${HIDDEN_MENTION} ${HIDDEN_MENTION}</p>` });
    expect(stored(sheet.id).notes).toBe(`<p>${HIDDEN_MENTION} ${HIDDEN_MENTION}</p>`);
  });
});

describe('"Mentioned in"', () => {
  it('lists the entries that mention this one, only those the viewer may see', async () => {
    const { dm, alice, bob, harbour, lighthouse, ring, mentionedIn } = await scene();
    await dm.entity.setField({ id: ring, fieldId: 'text', value: `<p>They watch the ${at(lighthouse, 'Lighthouse')}.</p>` });
    // A page that mentions itself is not listed under itself.
    await dm.entity.setField({ id: lighthouse, fieldId: 'text', value: `<p>${at(lighthouse, 'Lighthouse')}</p>` });
    expect(await dm.mention.in({ id: lighthouse })).toEqual([
      { id: harbour, name: 'Harbour', nameRu: null, typeKey: 'wiki' },
      { id: ring, name: 'Smuggler Ring', nameRu: null, typeKey: 'wiki' },
    ]);
    expect(await mentionedIn(alice, lighthouse)).toEqual(['Harbour']);
    expect(await mentionedIn(bob, lighthouse)).toEqual(['Harbour']);
    expect(await mentionedIn(dm, ring)).toEqual(['Harbour']);
    expect(await mentionedIn(dm, harbour)).toEqual([]);
  });

  it('does not list an entry through a field the viewer may not see', async () => {
    const { dm, systemId, alice, bob, harbour, lighthouse, mentionedIn } = await scene();
    // The text of Harbour is closed to players on this page.
    await dm.entity.setFieldVisibility({ id: harbour, nodeId: 'text', audience: DM_ONLY });
    expect(await mentionedIn(dm, lighthouse)).toEqual(['Harbour']);
    expect(await mentionedIn(alice, lighthouse)).toEqual([]);
    await dm.entity.setFieldVisibility({ id: harbour, nodeId: 'text', audience: null });
    expect(await mentionedIn(alice, lighthouse)).toEqual(['Harbour']);

    // Alice's character, open to all: the DM's secrets about it, her own secrets, and her description.
    const sheet = await alice.entity.create({ systemId, typeKey: 'character', name: 'Rogue' });
    await dm.entity.setVisibility({ id: sheet.id, audience: ALL });
    const mention = `<p>${at(lighthouse, 'Lighthouse')}</p>`;
    await dm.entity.setField({ id: sheet.id, fieldId: 'gm_secrets', value: mention });
    expect(await mentionedIn(dm, lighthouse)).toEqual(['Harbour', 'Rogue']);
    expect(await mentionedIn(alice, lighthouse)).toEqual(['Harbour']);
    expect(await mentionedIn(bob, lighthouse)).toEqual(['Harbour']);
    await alice.entity.setField({ id: sheet.id, fieldId: 'personal_secrets', value: mention });
    expect(await mentionedIn(alice, lighthouse)).toEqual(['Harbour', 'Rogue']);
    expect(await mentionedIn(bob, lighthouse)).toEqual(['Harbour']);
    await alice.entity.setField({ id: sheet.id, fieldId: 'description', value: mention });
    expect(await mentionedIn(bob, lighthouse)).toEqual(['Harbour', 'Rogue']);
    // The Russian of a text counts as that text.
    await alice.entity.setField({ id: sheet.id, fieldId: 'description', value: '<p>No mention.</p>' });
    expect(await mentionedIn(bob, lighthouse)).toEqual(['Harbour']);
    await dm.entity.setTranslation({ id: sheet.id, fieldId: 'description', text: mention });
    expect(await mentionedIn(bob, lighthouse)).toEqual(['Harbour', 'Rogue']);
    await dm.entity.setTranslation({ id: sheet.id, fieldId: 'description', text: null });
    expect(await mentionedIn(bob, lighthouse)).toEqual(['Harbour']);
  });
});

describe('the index of mentions', () => {
  it('follows edits, undo, delete and restore', async () => {
    const { dm, db, harbour, lighthouse, ring, text, index, mentionedIn } = await scene();
    const full = [`${harbour}/text>${lighthouse}`, `${harbour}/text>${ring}`].sort();
    expect(index()).toEqual(full);
    await dm.entity.setField({ id: harbour, fieldId: 'text', value: `<p>Only the ${at(ring, 'Smuggler Ring')}.</p>` });
    expect(index()).toEqual([`${harbour}/text>${ring}`]);
    // Undo of that edit.
    const edit = (await dm.entity.history({ id: harbour })).find((c) => c.target === 'field' && c.key === 'text')!;
    await dm.entity.revert({ changeId: edit.id });
    expect(index()).toEqual(full);
    expect(db.select().from(entities).where(eq(entities.id, harbour)).get()!.values.text).toBe(text);
    await dm.entity.setField({ id: harbour, fieldId: 'text', value: null });
    expect(index()).toEqual([]);
    await dm.entity.revert({ changeId: (await dm.entity.history({ id: harbour }))[0]!.id });
    expect(index()).toEqual(full);

    // A deleted entry mentions nothing; restored, it does again.
    await dm.entity.delete({ id: harbour });
    expect(index()).toEqual([]);
    expect(await mentionedIn(dm, lighthouse)).toEqual([]);
    await dm.entity.restore({ id: harbour });
    expect(index()).toEqual(full);
    // A deleted target keeps being mentioned, and is back in the list when restored.
    await dm.entity.delete({ id: lighthouse });
    expect(index()).toEqual(full);
    await dm.entity.restore({ id: lighthouse });
    expect(await mentionedIn(dm, lighthouse)).toEqual(['Harbour']);
  });

  it('is built again from the texts when the database is opened', async () => {
    const { dm, db, harbour, lighthouse, index } = await scene();
    await dm.entity.setTranslation({ id: lighthouse, fieldId: 'text', text: `<p>${at(harbour, 'Гавань')}</p>` });
    const before = index();
    expect(before).toHaveLength(3);
    db.delete(mentions).run();
    rebuildMentionIndex(db);
    expect(index()).toEqual(before);
  });

  it('comes with an import as a copy: new ids in the texts and in the index', async () => {
    const { dm, db, systemId, harbour, lighthouse, ring } = await scene();
    await dm.entity.setTranslation({ id: harbour, fieldId: 'text', text: `<p>${at(lighthouse, 'Маяк')}</p>` });
    const file = await dm.system.export({ systemId });
    // A mention of something the file does not hold (edited by hand) comes in as plain text.
    const edited = JSON.parse(JSON.stringify(file)) as typeof file;
    const page = edited.entities.find((e) => e.id === ring)!;
    page.values.text = `<p>${at('not-in-the-file', 'Elsewhere')} and ${at(harbour, 'Harbour')}</p>`;
    const { systemId: copy } = await dm.system.import({ data: edited });

    const rows = await dm.entity.list({ systemId: copy, typeKey: 'wiki' });
    const idOf = (name: string) => rows.find((r) => r.name === name)!.id;
    expect(idOf('Harbour')).not.toBe(harbour);
    const text = (await dm.entity.get({ id: idOf('Harbour') })).values.text as string;
    expect(text).toBe(`<p>Near the ${shown(idOf('Lighthouse'), 'Lighthouse')} hides the ${shown(idOf('Smuggler Ring'), 'Smuggler Ring')}.</p>`);
    expect((await dm.entity.get({ id: idOf('Harbour') })).translations.text!.text).toBe(`<p>${shown(idOf('Lighthouse'), 'Lighthouse')}</p>`);
    expect(db.select().from(entities).where(eq(entities.id, idOf('Smuggler Ring'))).get()!.values.text).toBe(`<p>Elsewhere and ${at(idOf('Harbour'), 'Harbour')}</p>`);
    expect((await dm.mention.in({ id: idOf('Lighthouse') })).map((e) => e.id)).toEqual([idOf('Harbour')]);
    expect((await dm.mention.in({ id: idOf('Harbour') })).map((e) => e.id)).toEqual([idOf('Smuggler Ring')]);
    // The System it was made from is as it was.
    expect((await dm.mention.in({ id: lighthouse })).map((e) => e.id)).toEqual([harbour]);
    expect(db.select().from(mentions).where(eq(mentions.systemId, copy)).all()).toHaveLength(3);
  });

  it('comes with a restore on another server, ids kept', async () => {
    const old = await scene();
    const file = await old.dm.system.export({ systemId: old.systemId });
    const fresh = await world([]);
    const { systemId } = await fresh.dm.system.import({ data: file, mode: 'restore' });
    expect(systemId).toBe(old.systemId);
    expect((await fresh.dm.entity.get({ id: old.harbour })).values.text).toBe(
      `<p>Near the ${shown(old.lighthouse, 'Lighthouse')} hides the ${shown(old.ring, 'Smuggler Ring')}.</p>`,
    );
    expect((await fresh.dm.mention.in({ id: old.ring })).map((e) => e.id)).toEqual([old.harbour]);
    expect(fresh.db.select().from(mentions).all()).toHaveLength(2);
  });
});

// Added at the merge into the wave: the global search (task W7) reads mentions as its caller does.
describe('mentions in the global search', () => {
  it('finds a mention by the current name of a visible entry, and never by the name of a hidden one', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const alice = players.alice!;
    const page = async (name: string, open: boolean) => {
      const { id } = await dm.entity.create({ systemId, typeKey: 'wiki', name, campaignIds: [] });
      if (open) await dm.entity.setVisibility({ id, audience: ALL });
      return id;
    };
    const notes = await page('Harbour notes', true);
    const guild = await page('Brinewardens', true);
    const cabal = await page('Umbravault', false);
    await dm.entity.setField({
      id: notes,
      fieldId: 'text',
      value: `<p>Between the <a data-mention="${guild}">Brinewardens</a> and the <a data-mention="${cabal}">Umbravault</a>.</p>`,
    });
    await dm.entity.rename({ id: guild, name: 'Saltkeepers' });
    const found = async (c: Client, query: string) => (await c.search.system({ systemId, query })).hits.filter((h) => h.id === notes);

    // The DM finds both by their names of today; the old name of the renamed guild is gone.
    expect(await found(dm, 'saltkeepers')).toHaveLength(1);
    expect(await found(dm, 'umbravault')).toHaveLength(1);
    expect(await found(dm, 'brinewardens')).toHaveLength(0);
    // Alice finds the guild she may see. The hidden entry is not found, and its name is in no result.
    expect(await found(alice, 'saltkeepers')).toHaveLength(1);
    expect(await found(alice, 'umbravault')).toHaveLength(0);
    const sent = JSON.stringify(await alice.search.system({ systemId, query: 'between the' }));
    expect(sent).toContain(HIDDEN_MENTION);
    expect(sent).not.toContain('Umbravault');
    expect(sent).not.toContain(cabal);
  });
});

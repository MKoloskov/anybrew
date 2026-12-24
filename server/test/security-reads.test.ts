import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { entities, requests } from '../src/db/schema';
import { answer, isError, PEOPLE, securityWorld, type SecurityWorld, type Who } from './security-world';

// Task F6: every query of the server, called by every kind of person, with every id there is
// (their own, other people's, hidden ones, those of another System). Nothing a person may not see
// may be in any answer: no marker word, no id of a hidden thing.

let w: SecurityWorld;
/** Every answer a person received, with the call that gave it. */
const received = new Map<Who, { call: string; text: string }[]>();

beforeAll(async () => {
  w = await securityWorld();
  const entityIds = w.db.select({ id: entities.id }).from(entities).all().map((e) => e.id);
  const requestIds = w.db.select({ id: requests.id }).from(requests).all().map((r) => r.id);
  const types = ['character', 'wiki', 'note', 'glossary', 'spell', 'spelllist', 'feature', 'item', 'rule', 'storybeat', 'session'];
  for (const p of PEOPLE) {
    const c = w.who[p];
    const out: { call: string; text: string }[] = [];
    const ask = async (call: string, run: () => Promise<unknown>) => out.push({ call, text: await answer(run) });
    await ask('auth.status', () => c.auth.status());
    await ask('auth.inviteInfo(unknown)', () => c.auth.inviteInfo({ token: 'no-such-token' }));
    await ask('system.list', () => c.system.list());
    for (const systemId of [w.S, w.T]) {
      await ask(`system.get(${systemId})`, () => c.system.get({ systemId }));
      await ask(`system.listInvites(${systemId})`, () => c.system.listInvites({ systemId }));
      await ask(`owner.characters(${systemId})`, () => c.owner.characters({ systemId }));
      await ask(`dmTable.get(${systemId})`, () => c.dmTable.get({ systemId }));
      await ask(`system.export(${systemId})`, () => c.system.export({ systemId }));
      await ask(`entity.types(${systemId})`, () => c.entity.types({ systemId }));
      await ask(`entity.list(${systemId})`, () => c.entity.list({ systemId }));
      for (const typeKey of types) await ask(`entity.list(${systemId}, ${typeKey})`, () => c.entity.list({ systemId, typeKey }));
      await ask(`entity.glossary(${systemId})`, () => c.entity.glossary({ systemId }));
      await ask(`entity.listDeleted(${systemId})`, () => c.entity.listDeleted({ systemId }));
      await ask(`mention.choices(${systemId})`, () => c.mention.choices({ systemId }));
      await ask(`request.list(${systemId})`, () => c.request.list({ systemId }));
      await ask(`request.waiting(${systemId})`, () => c.request.waiting({ systemId }));
      await ask(`translation.exportFile(${systemId})`, () => c.translation.exportFile({ systemId }));
      for (const query of ['MARK', 'mark', 'the', 'ar', 'PICTURE', 'Секрет'])
        await ask(`search.system(${systemId}, ${query})`, () => c.search.system({ systemId, query }));
    }
    for (const id of entityIds) {
      await ask(`entity.get(${id})`, () => c.entity.get({ id }));
      await ask(`entity.links(${id})`, () => c.entity.links({ id }));
      await ask(`handbook.page(${id})`, () => c.handbook.page({ id }));
      await ask(`entity.history(${id})`, () => c.entity.history({ id }));
      await ask(`entity.classInfo(${id})`, () => c.entity.classInfo({ id }));
      await ask(`entity.classFillOptions(${id})`, () => c.entity.classFillOptions({ id }));
      await ask(`mention.in(${id})`, () => c.mention.in({ id }));
      await ask(`progression.list(${id})`, () => c.progression.list({ id }));
    }
    for (const id of requestIds) await ask(`request.get(${id})`, () => c.request.get({ id }));
    received.set(p, out);
  }
});
afterAll(() => w.close());

describe('every query, as every kind of person', () => {
  it('the world is a real test: the DM receives every marker of the System', () => {
    const all = received.get('dm')!.map((r) => r.text).join('\n');
    const missing = w.marks.filter((m) => m.seenBy.has('dm') && !all.includes(m.text)).map((m) => m.text);
    expect(missing).toEqual([]);
  });

  for (const p of PEOPLE) {
    it(`${p} receives no marker of something they may not see`, () => {
      const forbidden = w.forbiddenMarks(p);
      const leaks = received.get(p)!.flatMap((r) => forbidden.filter((m) => r.text.toLowerCase().includes(m.toLowerCase())).map((m) => `${r.call}: ${m}`));
      expect(leaks).toEqual([]);
    });

    it(`${p} receives no id of something hidden from them`, () => {
      const forbidden = w.forbiddenIds(p);
      const leaks = received.get(p)!.flatMap((r) => forbidden.filter((i) => r.text.includes(i.id)).map((i) => `${r.call}: the id of ${i.what}`));
      expect(leaks).toEqual([]);
    });
  }

  it('the players do receive what is theirs, so the filter is not simply closed', () => {
    for (const p of ['alice', 'bob', 'carol'] as const) {
      const all = received.get(p)!.map((r) => r.text).join('\n');
      const missing = w.allowedMarks(p).filter((m) => !all.toLowerCase().includes(m.toLowerCase()));
      expect({ who: p, missing }).toEqual({ who: p, missing: [] });
    }
  });

  it('someone without a login gets nothing but the login screen', () => {
    for (const p of ['visitor', 'erin'] as const)
      for (const r of received.get(p)!) {
        if (r.call === 'auth.status') expect(r.text).toBe('{"ok":{"needsSetup":false,"user":null}}');
        else if (r.call === 'auth.inviteInfo(unknown)') expect(r.text).toBe('{"ok":{"valid":false}}');
        else expect({ call: r.call, text: r.text }).toEqual({ call: r.call, text: '{"error":"UNAUTHORIZED","message":"UNAUTHORIZED"}' });
      }
  });

  it('a removed player and the DM of another System get "not found" for everything of this System', () => {
    for (const p of ['dave', 'zed'] as const)
      for (const r of received.get(p)!) {
        const ofS = r.call.includes(w.S) || (/^(entity|mention|progression|request)\.\w+\(/.test(r.call) && !r.call.includes(w.T) && !r.call.includes(w.tPage));
        if (!ofS || r.call.startsWith('auth.') || r.call === 'system.list') continue;
        expect({ call: r.call, text: r.text }).toEqual({ call: r.call, text: '{"error":"NOT_FOUND","message":"NOT_FOUND"}' });
      }
    // And the list of their Systems does not name it.
    expect(received.get('dave')!.find((r) => r.call === 'system.list')!.text).toBe('{"ok":[]}');
  });
});

describe('a hidden entry and one that does not exist give the same answer', () => {
  it('for every query that takes the id of an entry or a request', async () => {
    for (const p of ['alice', 'carol', 'dave', 'zed'] as const) {
      const c = w.who[p];
      const none = 'no-such-id-000000000';
      const hidden = [w.vault, w.gone, w.dmNote, w.hiddenBeat, w.npc, w.hiddenClass, w.tPage].filter((id) => !(p === 'zed' && id === w.tPage));
      for (const id of hidden) {
        expect(await answer(() => c.entity.get({ id }))).toBe(await answer(() => c.entity.get({ id: none })));
        expect(await answer(() => c.entity.links({ id }))).toBe(await answer(() => c.entity.links({ id: none })));
        expect(await answer(() => c.entity.history({ id }))).toBe(await answer(() => c.entity.history({ id: none })));
        expect(await answer(() => c.entity.classInfo({ id }))).toBe(await answer(() => c.entity.classInfo({ id: none })));
        expect(await answer(() => c.entity.classFillOptions({ id }))).toBe(await answer(() => c.entity.classFillOptions({ id: none })));
        expect(await answer(() => c.mention.in({ id }))).toBe(await answer(() => c.mention.in({ id: none })));
        expect(await answer(() => c.progression.list({ id }))).toBe(await answer(() => c.progression.list({ id: none })));
      }
      expect(await answer(() => c.request.get({ id: w.bobRequest }))).toBe(await answer(() => c.request.get({ id: none })));
      expect(isError(await answer(() => c.request.get({ id: w.bobRequest })))).toBe(true);
    }
  });
});

describe('search tells nothing of what is hidden', () => {
  it('a hidden word finds nothing and counts nothing, for every person', async () => {
    for (const p of ['alice', 'bob', 'carol'] as const) {
      for (const query of w.forbiddenMarks(p)) {
        const found = await w.who[p].search.system({ systemId: w.S, query });
        expect({ who: p, query, found }).toEqual({ who: p, query, found: { hits: [], more: 0, byType: {} } });
      }
    }
  });

  it('the stored name of a hidden mention never matches, and its place reads the same as a deleted one', async () => {
    const text = (await w.who.alice.entity.get({ id: w.harbour })).values.text as string;
    expect(text).toContain('Under it lies [unavailable entry], once [unavailable entry], beside [unavailable entry].');
    expect(text).not.toContain('data-mention');
    expect(text).not.toContain('data-secret');
  });
});

describe('what other players receive of a character', () => {
  it('alice gets the outside view of Borin and the one field the DM opened to her, nothing else', async () => {
    const dto = await w.who.alice.entity.get({ id: w.borin });
    expect(Object.keys(dto.values).sort()).toEqual(['c_opened', 'description', 'portrait', 'race']);
    expect(dto.canEdit).toBe(false);
    expect(dto.editableFields).toEqual([]);
    expect(dto.modules).toEqual([]);
    expect(dto.access).toBeNull();
    expect(dto.translations).toEqual({});
    expect(await w.who.alice.entity.links({ id: w.borin })).toEqual([]);
    expect(await w.who.alice.entity.classInfo({ id: w.borin })).toEqual([]);
    // The card of the list: the class and the level are chosen as card fields, and still stay closed.
    const row = (await w.who.alice.entity.list({ systemId: w.S, typeKey: 'character' })).find((r) => r.id === w.borin)!;
    expect(row.card!.values).toEqual({ race: 'Dwarf', class: null, level: null, kind: null, status: null, disposition: null });
    expect(row.card!.tags).toEqual([]);
    expect(row.visibility).toBeUndefined();
    // What Borin has is not told through the library either.
    for (const r of await w.who.alice.entity.list({ systemId: w.S })) expect(r.holderIds).not.toContain(w.borin);
  });

  it('bob, the owner, does not get the DM Secrets, the balance notes, a field the DM closed, or their old values', async () => {
    const dto = await w.who.bob.entity.get({ id: w.borin });
    for (const closed of ['gm_secrets', 'talents_dm_notes', 'c_closed']) {
      expect(dto.values).not.toHaveProperty(closed);
      expect(dto.editableFields).not.toContain(closed);
      expect(JSON.stringify(dto.schema)).not.toContain(`"${closed}"`);
    }
    // Nor who else may see what: a player is told no audience.
    expect(JSON.stringify(dto)).not.toContain('"visibility"');
    expect(dto.access).toBeNull();
    // DM-only fields of the sheet stay read-only for the owner.
    for (const dmEdit of ['tags', 'kind', 'talents']) expect(dto.editableFields).not.toContain(dmEdit);
    // Of his links he gets those whose other end he may see: the hidden item, feature and spell are not there.
    const links = await w.who.bob.entity.links({ id: w.borin });
    expect(links.map((l) => l.other.name).sort()).toEqual(['Fireball', 'MARK-BORIN-ONE-OFF', 'Rope', 'Second Wind']);
    // The copy of the rope: the override of a field closed on the item stays on the server.
    const rope = links.find((l) => l.other.name === 'Rope')!;
    expect(rope.data).toEqual({ quantity: 2, note: 'MARK-BORIN-ITEM-NOTE', overrides: { name: 'MARK-BORIN-COPY-NAME', values: { description: '<p>Frayed.</p>' } } });
    // The progression page names the hidden feature and spell to the DM only.
    const page = await w.who.bob.progression.list({ id: w.borin });
    expect(page.entries.filter((e) => e.name === null).map((e) => [e.kind, e.subjectId])).toEqual([['spell_added', null], ['feature_added', null]]);
  });

  it('the parent of a page, the lists of a spell and the backlinks name no hidden entry', async () => {
    const alice = w.who.alice;
    const list = await alice.entity.list({ systemId: w.S });
    expect(list.find((r) => r.id === w.pier)!.parentId).toBeNull();
    expect(list.find((r) => r.id === w.fireball)!.listIds).toEqual([]);
    expect(await alice.mention.in({ id: w.harbour })).toEqual([]);
    expect(await alice.entity.links({ id: w.harbour })).toEqual([]);
    expect(await alice.entity.links({ id: w.storm })).toEqual([]);
    // The DM gets all of them: the links are there.
    const dm = w.who.dm;
    expect((await dm.mention.in({ id: w.harbour })).map((m) => m.id)).toEqual([w.vault]);
    expect((await dm.entity.links({ id: w.harbour })).map((l) => l.kind)).toEqual(['involves']);
    expect((await dm.entity.list({ systemId: w.S })).find((r) => r.id === w.pier)!.parentId).toBe(w.vault);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appRouter } from '../src/router';
import type { Client } from './helpers';
import { answer, errorCode, securityWorld, type SecurityWorld, type Who } from './security-world';

// Task F6: every procedure of the server is on the list below, with who may call it. The tests call
// each one as the people who may not, with real ids, and check three things: the call is refused,
// the refusal tells nothing (a hidden thing answers exactly like one that does not exist), and
// nothing was written.
//
// A NEW PROCEDURE MUST BE ADDED TO THIS LIST, or the first test fails. Choose its line with care:
//   public  no login needed (the login page)
//   self    any logged-in person, about their own account or their own Systems
//   member  any member of the System named by the input
//   owner   the owner of the entry (or the player of the request) and the DM
//   dm      a DM of the System only
// and say whether its subject is the System (`system`) or one thing found by its id (`id`).

type Ids = {
  systemId: string;
  entityId: string;
  otherId: string;
  beatId: string;
  deletedId: string;
  linkId: string;
  changeId: number;
  entryId: number;
  requestId: string;
  fileId: string;
  campaignId: string;
  partyId: string;
  userId: string;
  viewId: string;
  tableViewId: string;
};
type Access = 'public' | 'self' | 'member' | 'owner' | 'dm';
type Spec = [access: Access, subject: 'none' | 'system' | 'id', input: (i: Ids) => unknown];

const audience = { all: true, players: [], parties: [] };
const view = { name: 'A view', columns: [], filters: {}, sort: [], grouping: null };
const tableView = { name: 'A table view', columns: ['hp'], filters: { tab: 'pc', tags: [], campaign: '', noOwner: false } };

const PROCEDURES: Record<string, Spec> = {
  'auth.status': ['public', 'none', () => undefined],
  'auth.setup': ['public', 'none', () => ({ username: 'second', displayName: 'Second', password: 'long-enough', systemName: 'Mine' })],
  'auth.login': ['public', 'none', () => ({ username: 'nobody', password: 'wrong-password' })],
  'auth.logout': ['public', 'none', () => undefined],
  'auth.inviteInfo': ['public', 'none', () => ({ token: 'no-such-token' })],
  'auth.acceptInvite': ['public', 'none', () => ({ token: 'no-such-token', username: 'newcomer', displayName: 'New', password: 'long-enough' })],
  'auth.setLanguage': ['self', 'none', () => ({ language: 'en' })],
  'auth.changePassword': ['self', 'none', () => ({ current: 'not-my-password', next: 'long-enough' })],
  'auth.joinWithInvite': ['self', 'none', () => ({ token: 'no-such-token' })],
  'system.list': ['self', 'none', () => undefined],
  'system.create': ['self', 'none', () => ({ name: 'Another' })],
  'system.import': ['self', 'none', () => ({ data: {} })],

  'system.get': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'system.setCardFields': ['dm', 'system', (i) => ({ systemId: i.systemId, fields: [] })],
  'system.setPreviewFields': ['dm', 'system', (i) => ({ systemId: i.systemId, fields: [] })],
  'system.setInventoryColumns': ['dm', 'system', (i) => ({ systemId: i.systemId, columns: [] })],
  'system.rename': ['dm', 'system', (i) => ({ systemId: i.systemId, name: 'Renamed' })],
  'system.createInvite': ['dm', 'system', (i) => ({ systemId: i.systemId, role: 'dm' })],
  'system.listInvites': ['dm', 'system', (i) => ({ systemId: i.systemId })],
  'system.revokeInvite': ['dm', 'system', (i) => ({ systemId: i.systemId, token: 'no-such-token' })],
  'system.removeMember': ['dm', 'system', (i) => ({ systemId: i.systemId, userId: i.userId })],
  'system.resetPassword': ['dm', 'system', (i) => ({ systemId: i.systemId, userId: i.userId, newPassword: 'long-enough' })],
  'system.createCampaign': ['dm', 'system', (i) => ({ systemId: i.systemId, name: 'New campaign' })],
  'system.updateCampaign': ['dm', 'system', (i) => ({ systemId: i.systemId, campaignId: i.campaignId, name: 'Changed', memberIds: [] })],
  'system.deleteCampaign': ['dm', 'system', (i) => ({ systemId: i.systemId, campaignId: i.campaignId })],
  'system.createParty': ['dm', 'system', (i) => ({ systemId: i.systemId, campaignId: i.campaignId, name: 'New party' })],
  'system.updateParty': ['dm', 'system', (i) => ({ systemId: i.systemId, partyId: i.partyId, name: 'Changed', memberIds: [] })],
  'system.deleteParty': ['dm', 'system', (i) => ({ systemId: i.systemId, partyId: i.partyId })],
  'system.export': ['dm', 'system', (i) => ({ systemId: i.systemId })],

  'entity.types': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'entity.list': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'entity.glossary': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'entity.create': ['member', 'system', (i) => ({ systemId: i.systemId, typeKey: 'note', name: 'A note' })],
  'entity.listDeleted': ['dm', 'system', (i) => ({ systemId: i.systemId })],
  'entity.importClass': ['dm', 'system', (i) => ({ systemId: i.systemId, data: {}, dryRun: false })],
  'handbook.import': ['dm', 'system', (i) => ({ systemId: i.systemId, data: { format: 'anybrew-handbook', version: 1, name: 'A handbook', rules: [{ name: 'A rule' }] }, dryRun: false })],
  'handbook.page': ['member', 'id', (i) => ({ id: i.entityId })],
  'entity.get': ['member', 'id', (i) => ({ id: i.entityId })],
  'entity.links': ['member', 'id', (i) => ({ id: i.entityId })],
  'entity.classInfo': ['member', 'id', (i) => ({ id: i.entityId })],
  'entity.classFillOptions': ['member', 'id', (i) => ({ id: i.entityId })],
  'entity.rename': ['owner', 'id', (i) => ({ id: i.entityId, name: 'Renamed' })],
  'entity.setField': ['owner', 'id', (i) => ({ id: i.entityId, fieldId: 'notes', value: '<p>Written by someone else</p>' })],
  'entity.removePicture': ['owner', 'id', (i) => ({ id: i.entityId, fieldId: 'gallery', fileId: i.fileId })],
  'entity.setMainPicture': ['owner', 'id', (i) => ({ id: i.entityId, fieldId: 'gallery', fileId: i.fileId })],
  'entity.markPicture': ['owner', 'id', (i) => ({ id: i.entityId, fieldId: 'preview_pictures', fileId: i.fileId, on: true })],
  'entity.setNameRu': ['owner', 'id', (i) => ({ id: i.entityId, nameRu: 'Имя' })],
  'entity.delete': ['owner', 'id', (i) => ({ id: i.entityId })],
  'entity.fillFromClasses': ['owner', 'id', (i) => ({ id: i.entityId })],
  'entity.link': ['owner', 'id', (i) => ({ fromId: i.entityId, kind: 'has', toId: i.otherId })],
  'entity.unlink': ['owner', 'id', (i) => ({ linkId: i.linkId })],
  'entity.updateLink': ['owner', 'id', (i) => ({ linkId: i.linkId, data: { quantity: 99 } })],
  'entity.createOneOff': ['owner', 'id', (i) => ({ characterId: i.entityId, name: 'A thing' })],
  'entity.setOwner': ['dm', 'id', (i) => ({ id: i.entityId, ownerId: null })],
  'entity.setCampaigns': ['dm', 'id', (i) => ({ id: i.entityId, campaignIds: [] })],
  'entity.setModules': ['dm', 'id', (i) => ({ id: i.entityId, modules: [] })],
  'entity.setTranslation': ['dm', 'id', (i) => ({ id: i.entityId, fieldId: 'notes', text: '<p>Русский</p>' })],
  'entity.setCustomSchema': ['dm', 'id', (i) => ({ id: i.entityId, groups: [] })],
  'entity.importTalents': ['dm', 'id', (i) => ({ id: i.entityId, markdown: 'x' })],
  'entity.setVisibility': ['dm', 'id', (i) => ({ id: i.entityId, audience })],
  'entity.setFieldVisibility': ['dm', 'id', (i) => ({ id: i.entityId, nodeId: 'gm_secrets', audience })],
  'entity.makeLibraryItem': ['dm', 'id', (i) => ({ id: i.otherId })],
  'entity.history': ['dm', 'id', (i) => ({ id: i.entityId })],
  'classAbility.offered': ['dm', 'id', (i) => ({ id: i.entityId })],
  'dmTable.get': ['dm', 'system', (i) => ({ systemId: i.systemId })],
  'dmTable.setColumns': ['dm', 'system', (i) => ({ systemId: i.systemId, columns: ['level'] })],
  'dmTable.saveView': ['dm', 'system', (i) => ({ systemId: i.systemId, view: tableView })],
  'dmTable.renameView': ['dm', 'system', (i) => ({ systemId: i.systemId, id: i.tableViewId, name: 'Renamed' })],
  'dmTable.overwriteView': ['dm', 'system', (i) => ({ systemId: i.systemId, id: i.tableViewId, view: { columns: tableView.columns, filters: tableView.filters } })],
  'dmTable.deleteView': ['dm', 'system', (i) => ({ systemId: i.systemId, id: i.tableViewId })],
  'dmTable.bulk': ['dm', 'system', (i) => ({ systemId: i.systemId, ids: [i.entityId], column: 'hp', action: { kind: 'change', by: -3 } })],
  'owner.characters': ['dm', 'system', (i) => ({ systemId: i.systemId })],
  'classAbility.add': ['dm', 'id', (i) => ({ id: i.entityId, classId: 'no-such-class-0000000', part: 'class' })],
  'limitedUses.use': ['owner', 'id', (i) => ({ linkId: i.linkId, used: 1 })],
  'limitedUses.rest': ['owner', 'id', (i) => ({ id: i.entityId, kind: 'long' })],
  'limitedUses.setMax': ['dm', 'id', (i) => ({ linkId: i.linkId, max: 2 })],
  'choice.get': ['dm', 'id', (i) => ({ linkId: i.linkId })],
  'choice.set': ['dm', 'id', (i) => ({ linkId: i.linkId, picks: [i.otherId] })],
  'choice.addOption': ['dm', 'id', (i) => ({ parentId: i.otherId, name: 'An option' })],
  'combat.conditionList': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'combat.setConditionList': ['dm', 'system', (i) => ({ systemId: i.systemId, extra: ['Bleeding'] })],
  'combat.hp': ['owner', 'id', (i) => ({ id: i.entityId, action: 'damage', amount: 3 })],
  'combat.setActive': ['owner', 'id', (i) => ({ id: i.entityId, modifierId: 'm1', active: true })],
  'combat.setConditions': ['owner', 'id', (i) => ({ id: i.entityId, conditions: ['Prone'] })],
  'home.setSkills': ['owner', 'id', (i) => ({ id: i.entityId, skills: ['skill_arcana'] })],
  'entity.restore': ['dm', 'id', (i) => ({ id: i.deletedId })],
  'entity.revert': ['dm', 'id', (i) => ({ changeId: i.changeId })],
  'story.move': ['dm', 'id', (i) => ({ id: i.beatId, afterId: null })],

  'request.list': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'request.waiting': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'request.create': ['member', 'system', (i) => ({ systemId: i.systemId, subject: 'A question', body: '<p>May I?</p>' })],
  'request.get': ['owner', 'id', (i) => ({ id: i.requestId })],
  'request.reply': ['owner', 'id', (i) => ({ id: i.requestId, body: '<p>Me too</p>' })],
  'request.resolve': ['dm', 'id', (i) => ({ id: i.requestId })],
  'request.reopen': ['dm', 'id', (i) => ({ id: i.requestId })],
  'request.remove': ['dm', 'id', (i) => ({ id: i.requestId })],

  'translation.exportFile': ['dm', 'system', (i) => ({ systemId: i.systemId })],
  'translation.importFile': ['dm', 'system', (i) => ({ systemId: i.systemId, data: {} })],
  'search.system': ['member', 'system', (i) => ({ systemId: i.systemId, query: 'harbour' })],
  'mention.choices': ['member', 'system', (i) => ({ systemId: i.systemId })],
  'mention.in': ['member', 'id', (i) => ({ id: i.entityId })],
  'progression.list': ['member', 'id', (i) => ({ id: i.entityId })],
  'progression.setSession': ['owner', 'id', (i) => ({ id: i.entryId, session: 7 })],
  'progression.setNote': ['owner', 'id', (i) => ({ id: i.entryId, note: 'Written by someone else' })],
  'progression.setHidden': ['owner', 'id', (i) => ({ id: i.entryId, hidden: true })],
  'spells.memorization': ['owner', 'id', (i) => ({ id: i.entityId })],
  'spells.cast': ['owner', 'id', (i) => ({ id: i.entityId, linkId: i.linkId, circle: 1 })],
  'spells.regain': ['owner', 'id', (i) => ({ id: i.entityId, circle: 1 })],
  'spells.newDay': ['owner', 'id', (i) => ({ id: i.entityId })],
  'spells.clearMemorized': ['owner', 'id', (i) => ({ id: i.entityId })],
  'spellView.save': ['dm', 'system', (i) => ({ systemId: i.systemId, view })],
  'spellView.rename': ['dm', 'system', (i) => ({ systemId: i.systemId, id: i.viewId, name: 'Renamed' })],
  'spellView.delete': ['dm', 'system', (i) => ({ systemId: i.systemId, id: i.viewId })],
};

let w: SecurityWorld;
/** Ids of things hidden from every player but their owner. */
let hidden: Ids;
/** Ids of bob's things: alice may see the character, and may change nothing of it. */
let bobs: Ids;
/** Ids that do not exist; the System is the real one. */
let none: Ids;
let before: Record<string, string>;

const call = (c: Client, path: string, input: unknown) => {
  const [router, name] = path.split('.') as [string, string];
  const procedure = (c as unknown as Record<string, Record<string, (input: unknown) => Promise<unknown>>>)[router]![name]!;
  return answer(() => procedure(input));
};
const names = (filter: (spec: Spec) => boolean) => Object.entries(PROCEDURES).filter(([, spec]) => filter(spec)).map(([path]) => path);

beforeAll(async () => {
  w = await securityWorld();
  const viewId = (await w.who.dm.system.get({ systemId: w.S })).spellTable.views.find((v) => !v.builtIn)!.id;
  const tableViewId = (await w.who.dm.dmTable.get({ systemId: w.S })).views.find((v) => !v.start)!.id;
  hidden = {
    systemId: w.S, entityId: w.vault, otherId: w.hiddenItem, beatId: w.hiddenBeat, deletedId: w.gone, linkId: w.involvesLink,
    changeId: w.changeOf(w.vault), entryId: w.entryOf(w.npc), requestId: w.bobRequest, fileId: w.waiting,
    campaignId: w.other, partyId: w.otherParty, userId: w.who.carol.userId(), viewId, tableViewId,
  };
  bobs = {
    systemId: w.S, entityId: w.borin, otherId: w.oneOff.id, beatId: w.storm, deletedId: w.gone, linkId: w.ownsRope,
    changeId: w.changeOf(w.borin), entryId: w.entryOf(w.borin), requestId: w.bobRequest, fileId: w.second,
    campaignId: w.coast, partyId: w.watch, userId: w.who.bob.userId(), viewId, tableViewId,
  };
  none = {
    systemId: w.S, entityId: 'no-such-entry-0000000', otherId: 'no-such-other-0000000', beatId: 'no-such-beat-00000000', deletedId: 'no-such-deleted-00000', linkId: 'no-such-link-00000000',
    changeId: 99_999_999, entryId: 99_999_999, requestId: 'no-such-request-00000', fileId: 'no-such-file-00000000',
    campaignId: 'no-such-campaign-0000', partyId: 'no-such-party-0000000', userId: 'no-such-user-00000000', viewId, tableViewId,
  };
  before = w.dump();
});
afterAll(() => w.close());

describe('every procedure of the server', () => {
  it('is on the list of this file, with who may call it', () => {
    const real = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures).sort();
    expect(Object.keys(PROCEDURES).sort()).toEqual(real);
  });

  it('needs a login, all but the six of the login page; an ended session is no login', async () => {
    expect(names(([access]) => access === 'public').sort()).toEqual(['auth.acceptInvite', 'auth.inviteInfo', 'auth.login', 'auth.logout', 'auth.setup', 'auth.status']);
    for (const p of ['visitor', 'erin'] as const)
      for (const path of names(([access]) => access !== 'public'))
        for (const ids of [hidden, bobs])
          expect({ who: p, path, answer: await call(w.who[p], path, PROCEDURES[path]![2](ids)) }).toEqual({ who: p, path, answer: '{"error":"UNAUTHORIZED","message":"UNAUTHORIZED"}' });
    // The login page itself gives nothing away, and the setup cannot be run a second time.
    expect(errorCode(await call(w.who.visitor, 'auth.setup', PROCEDURES['auth.setup']![2](none)))).toBe('FORBIDDEN');
    expect(await call(w.who.visitor, 'auth.login', PROCEDURES['auth.login']![2](none))).toBe('{"error":"UNAUTHORIZED","message":"Wrong name or password"}');
    expect(errorCode(await call(w.who.visitor, 'auth.acceptInvite', PROCEDURES['auth.acceptInvite']![2](none)))).toBe('NOT_FOUND');
  });

  it('answers someone outside the System (a removed player, the DM of another System) as if the System did not exist', async () => {
    for (const p of ['dave', 'zed'] as const)
      for (const path of names(([access]) => access === 'member' || access === 'owner' || access === 'dm')) {
        const input = PROCEDURES[path]![2];
        const expected = await call(w.who[p], path, input({ ...none, systemId: 'no-such-system-000000' }));
        expect({ who: p, path, code: errorCode(expected) }).toEqual({ who: p, path, code: 'NOT_FOUND' });
        for (const ids of [hidden, bobs]) expect({ who: p, path, answer: await call(w.who[p], path, input(ids)) }).toEqual({ who: p, path, answer: expected });
      }
  });

  it('answers a player about a hidden thing exactly as about one that does not exist', async () => {
    for (const p of ['alice', 'carol'] as const)
      for (const path of names(([, subject]) => subject === 'id')) {
        const input = PROCEDURES[path]![2];
        const expected = await call(w.who[p], path, input(none));
        expect({ who: p, path, error: errorCode(expected) !== 'OK' }).toEqual({ who: p, path, error: true });
        expect({ who: p, path, answer: await call(w.who[p], path, input(hidden)) }).toEqual({ who: p, path, answer: expected });
      }
  });

  it('refuses a player what is the DM\'s, on their own character too', async () => {
    for (const p of ['alice', 'bob', 'carol'] as const)
      for (const path of names(([access]) => access === 'dm')) {
        const code = errorCode(await call(w.who[p], path, PROCEDURES[path]![2](bobs)));
        expect({ who: p, path, refused: code === 'FORBIDDEN' || code === 'NOT_FOUND' }).toEqual({ who: p, path, refused: true });
      }
  });

  it('refuses a player what is another player\'s', async () => {
    for (const path of names(([access, subject]) => access === 'owner' && subject === 'id')) {
      const code = errorCode(await call(w.who.alice, path, PROCEDURES[path]![2](bobs)));
      expect({ path, refused: code === 'FORBIDDEN' || code === 'NOT_FOUND' }).toEqual({ path, refused: true });
    }
  });

  it('wrote nothing in any of the refused calls above', () => {
    expect(w.dump()).toEqual(before);
  });
});

describe('what a player may write', () => {
  const as = (p: Who) => w.who[p];

  it('the owner cannot write a field they cannot see or that is the DM\'s: each answers like a field that does not exist', async () => {
    const noField = await answer(() => as('bob').entity.setField({ id: w.borin, fieldId: 'no_such_field', value: 'x' }));
    expect(noField).toBe('{"error":"FORBIDDEN","message":"FORBIDDEN"}');
    for (const [fieldId, value] of [['gm_secrets', '<p>x</p>'], ['talents_dm_notes', 'x'], ['c_closed', 'x'], ['tags', ['hero']], ['kind', 'npc'], ['talents', {}]] as const)
      expect({ fieldId, answer: await answer(() => as('bob').entity.setField({ id: w.borin, fieldId, value })) }).toEqual({ fieldId, answer: noField });
    // A picture is put into its field by an upload only: an id typed in by hand is refused, so nobody points a field at someone else's picture.
    for (const [fieldId, value] of [['portrait', w.replaced], ['gallery', [w.replaced]]] as const)
      expect({ fieldId, code: errorCode(await answer(() => as('bob').entity.setField({ id: w.borin, fieldId, value }))) }).toEqual({ fieldId, code: 'BAD_REQUEST' });
    // The class text follows the class list and is not typed over.
    expect(errorCode(await answer(() => as('bob').entity.setField({ id: w.borin, fieldId: 'class', value: 'Wizard 20' })))).toBe('FORBIDDEN');
    // A field the DM opened to alice is opened for reading only.
    expect(errorCode(await answer(() => as('alice').entity.setField({ id: w.borin, fieldId: 'c_opened', value: 'x' })))).toBe('FORBIDDEN');
    expect(w.dump()).toEqual(before);
  });

  it('a player files an entry only under their own campaigns, and makes only the kinds players make', async () => {
    const create = (campaignIds: string[], typeKey = 'note') => answer(() => as('alice').entity.create({ systemId: w.S, typeKey, name: 'Mine', campaignIds }));
    expect(await create([w.other])).toBe(await create(['no-such-campaign-0000']));
    expect(errorCode(await create([w.other]))).toBe('NOT_FOUND');
    for (const typeKey of ['wiki', 'rule', 'glossary', 'spell', 'spelllist', 'feature', 'item', 'storybeat', 'session']) expect({ typeKey, code: errorCode(await create([], typeKey)) }).toEqual({ typeKey, code: 'FORBIDDEN' });
    expect(w.dump()).toEqual(before);
  });

  it('a link to a hidden entry, a hidden class and a picture of someone else answer like ones that do not exist', async () => {
    const alice = as('alice');
    const link = (toId: string) => answer(() => alice.entity.link({ fromId: w.ayla, kind: 'has', toId }));
    expect(await link(w.hiddenFeature)).toBe(await link('no-such-entry-0000000'));
    expect(await link(w.tPage)).toBe(await link('no-such-entry-0000000'));
    const pick = (classId: string) => answer(() => alice.entity.setField({ id: w.ayla, fieldId: 'classes', value: [{ classId, subclass: null, level: 1 }] }));
    expect(await pick(w.hiddenClass)).toBe(await pick('no-such-entry-0000000'));
    expect(errorCode(await pick(w.hiddenClass))).toBe('BAD_REQUEST');
    const send = (fileId: string) => answer(() => alice.request.create({ systemId: w.S, subject: 'Look', body: '<p>Look</p>', fileIds: [fileId] }));
    expect(await send(w.waiting)).toBe(await send('no-such-file-00000000'));
    expect(await send(w.bobPicture)).toBe(await send('no-such-file-00000000'));
    expect(errorCode(await send(w.waiting))).toBe('BAD_REQUEST');
    // A request is written in one's own name only.
    expect(errorCode(await answer(() => alice.request.create({ systemId: w.S, subject: 'As bob', body: '<p>x</p>', playerId: as('bob').userId() })))).toBe('FORBIDDEN');
    expect(w.dump()).toEqual(before);
  });

  it('the kinds of link that are the DM\'s stay the DM\'s, and a copy takes no value of a field hidden on its item', async () => {
    const bob = as('bob');
    for (const kind of ['parent', 'involves', 'touches', 'lists']) {
      const code = errorCode(await answer(() => bob.entity.link({ fromId: w.borin, kind, toId: w.harbour })));
      expect({ kind, refused: code === 'FORBIDDEN' || code === 'BAD_REQUEST' }).toEqual({ kind, refused: true });
    }
    const override = (fieldId: string) => answer(() => bob.entity.updateLink({ linkId: w.ownsRope, data: { overrides: { values: { [fieldId]: 'x' } } } }));
    expect(await override('itype')).toBe((await override('no_such_field')).replace('no_such_field', 'itype'));
    // A secret block for an audience the writer is not in is refused.
    const secret = '<p>Mine.</p><div data-secret="dm"><p>For the DM only</p></div>';
    expect(errorCode(await answer(() => bob.entity.setField({ id: w.borin, fieldId: 'notes', value: secret })))).toBe('FORBIDDEN');
    expect(w.dump()).toEqual(before);
  });

  it('an edit by the owner keeps the secret block and the override they could not see', async () => {
    const bob = as('bob');
    await bob.entity.setField({ id: w.borin, fieldId: 'description', value: '<p>A broad dwarf with a new scar.</p>' });
    await bob.entity.updateLink({ linkId: w.ownsRope, data: { quantity: 3, overrides: { name: 'My rope', values: { description: '<p>Mended.</p>' } } } });
    const forDm = await as('dm').entity.get({ id: w.borin });
    expect(forDm.values.description).toBe('<p>A broad dwarf with a new scar.</p><div data-secret="dm"><p>MARK-BORIN-DESCRIPTION-BLOCK</p></div>');
    const copy = (await as('dm').entity.links({ id: w.borin })).find((l) => l.id === w.ownsRope)!;
    expect(copy.data).toEqual({
      quantity: 3,
      note: 'MARK-BORIN-ITEM-NOTE',
      overrides: { name: 'My rope', values: { description: '<p>Mended.</p><div data-secret="dm"><p>MARK-BORIN-COPY-BLOCK</p></div>', itype: 'MARK-BORIN-COPY-TYPE' } },
    });
  });
});

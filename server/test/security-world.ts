import cookie from '@fastify/cookie';
import { sql } from 'drizzle-orm';
import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { registerArchiveRoutes } from '../src/archive';
import { changes, links, progression } from '../src/db/schema';
import { registerFileRoutes } from '../src/files';
import { LOGIN_PICTURES_FOLDER, registerLoginPictureRoutes } from '../src/login-pictures';
import { client, world, type Client } from './helpers';
import { testDir } from './tmp';

// The world of the security tests (task F6, `website docs/Security-review.md`).
//
// One System "S" with everything the visibility rules know, and a second System "T" beside it.
// Every piece of data that somebody may not see carries a marker word (MARK-…) and the list of the
// people who may receive it; the same for the ids of hidden things. The tests then call every way out
// of the server as every kind of person and look for a marker or an id that should not be there.
//
// The people:
//   dm      the DM of S (not a member of T)
//   alice   a player of S, campaign "Coast"; owns the character Ayla
//   bob     a player of S, campaign "Coast", party "Night watch"; owns the character Borin
//   carol   a player of S, in the other campaign only
//   dave    was a player of S (campaign "Coast"); the DM removed him, his session is still open
//   erin    a player of S whose password the DM reset; this is her browser from before
//   zed     the DM of T, not a member of S
//   visitor nobody: no login

export const PEOPLE = ['dm', 'alice', 'bob', 'carol', 'dave', 'erin', 'zed', 'visitor'] as const;
export type Who = (typeof PEOPLE)[number];

export const ALL = { all: true, players: [] as string[], parties: [] as string[] };
export const DM_ONLY = { all: false, players: [] as string[], parties: [] as string[] };

const NOTE = `
**Balance comments**
MARK-BORIN-TALENT-NOTES the second seal is too cheap

**Talent Branches**

*Points Total: 60*

---
NINE HELLS

1) Seal of Darkness Tree (Nine Hells)
	1) Name: First Seal of Darkness (+) {4.5 PP}
		1) Type: Milestone Upgrade
		2) Prereq: -
		3) TIer: 1
		4) Description: Grants a spell
`;

export type SecurityWorld = Awaited<ReturnType<typeof securityWorld>>;

export async function securityWorld() {
  const w = await world([]);
  const { db, dm, systemId: S } = w;

  // ---- The registry of what is secret ----
  /** A marker word and who may receive it. */
  const marks: { text: string; seenBy: Set<Who> }[] = [];
  /** An id of something hidden and who may receive it. */
  const ids: { id: string; what: string; seenBy: Set<Who> }[] = [];
  /** A word that only the DM of S and the people named may receive. */
  const mark = (label: string, ...seenBy: Who[]) => {
    const text = `MARK-${label}`;
    marks.push({ text, seenBy: new Set<Who>(['dm', ...seenBy]) });
    return text;
  };
  const hide = (id: string, what: string, ...seenBy: Who[]) => {
    ids.push({ id, what, seenBy: new Set<Who>(['dm', ...seenBy]) });
    return id;
  };

  // ---- Server routes outside tRPC ----
  const uploads = testDir('security-');
  const routes: string[] = [];
  const app = Fastify();
  app.addHook('onRoute', (r) => {
    for (const method of [r.method].flat()) if (method !== 'HEAD') routes.push(`${method} ${r.url}`);
  });
  await app.register(cookie);
  registerFileRoutes(app, db, 'sid', uploads);
  registerArchiveRoutes(app, db, 'sid', uploads);
  registerLoginPictureRoutes(app, db, 'sid', `${uploads}/${LOGIN_PICTURES_FOLDER}`);
  const close = async () => {
    await app.close();
    db.sqlite.close();
    fs.rmSync(uploads, { recursive: true, force: true });
  };
  const cookiesOf = (c: Client): Record<string, string> => {
    try {
      return { sid: c.token() };
    } catch {
      return {};
    }
  };
  const post = async (c: Client, url: string, body: string) => {
    const res = await app.inject({ method: 'POST', url, headers: { 'content-type': 'image/png' }, cookies: cookiesOf(c), payload: Buffer.from(body) });
    if (res.statusCode !== 200) throw new Error(`upload ${url}: ${res.statusCode} ${res.body}`);
    return res.json().id as string;
  };

  // ---- People ----
  const join = async (username: string, displayName: string, campaignId?: string, system = S, by = dm, role: 'player' | 'dm' = 'player') => {
    const { token } = await by.system.createInvite({ systemId: system, role, campaignId });
    const c = client(db);
    await c.auth.acceptInvite({ token, username, displayName, password: `${username}-password` });
    return c;
  };
  const { id: coast } = await dm.system.createCampaign({ systemId: S, name: 'Coast' });
  const { id: other } = await dm.system.createCampaign({ systemId: S, name: mark('C2-NAME', 'carol') });
  hide(other, 'the other campaign', 'carol');
  await dm.system.updateCampaign({ systemId: S, campaignId: other, overview: `<p>${mark('C2-OVERVIEW', 'carol')}</p>` });
  await dm.system.updateCampaign({ systemId: S, campaignId: coast, overview: '<p>The coast campaign.</p>' });

  const alice = await join('alice', 'Alice', coast);
  const bob = await join('mark_login_bob', 'Bob', coast);
  const carol = await join('carol', mark('CAROL-NAME', 'carol'), other);
  const dave = await join('dave', 'Dave', coast);
  const erin = await join('erin', 'Erin', coast);
  const visitor = client(db);
  // The login name of a player is the DM's to know, and the player's own.
  marks.push({ text: 'mark_login_bob', seenBy: new Set<Who>(['dm', 'bob']) });
  hide(carol.userId(), "carol's account", 'carol');

  const { id: watch } = await dm.system.createParty({ systemId: S, campaignId: coast, name: 'Night watch' });
  await dm.system.updateParty({ systemId: S, partyId: watch, memberIds: [bob.userId()] });
  const { id: otherParty } = await dm.system.createParty({ systemId: S, campaignId: other, name: mark('P2-NAME', 'carol') });
  hide(otherParty, 'the party of the other campaign', 'carol');
  await dm.system.updateParty({ systemId: S, partyId: otherParty, memberIds: [carol.userId()] });
  const { token: openInvite } = await dm.system.createInvite({ systemId: S, role: 'player', campaignId: other });
  hide(openInvite, 'an open invite link');

  // ---- The second System ----
  const { systemId: T } = await dm.system.create({ name: 'Second system' });
  const zed = await join('zed', 'Zed', undefined, T, dm, 'dm');
  await zed.system.removeMember({ systemId: T, userId: dm.userId() });
  await zed.system.rename({ systemId: T, name: 'MARK-T-NAME' });
  marks.push({ text: 'MARK-T-NAME', seenBy: new Set<Who>(['zed']) });
  const { id: tPage } = await zed.entity.create({ systemId: T, typeKey: 'wiki', name: 'MARK-T-PAGE' });
  await zed.entity.setVisibility({ id: tPage, audience: ALL });
  marks.push({ text: 'MARK-T-PAGE', seenBy: new Set<Who>(['zed']) });
  ids.push({ id: T, what: 'the other System', seenBy: new Set<Who>(['zed']) }, { id: tPage, what: 'a page of the other System', seenBy: new Set<Who>(['zed']) });

  // ---- Entries of S ----
  const make = async (typeKey: string, name: string, audience = ALL, by = dm) => {
    const { id } = await by.entity.create({ systemId: S, typeKey, name });
    await dm.entity.setVisibility({ id, audience });
    return id;
  };
  const set = (id: string, fieldId: string, value: unknown, by = dm) => by.entity.setField({ id, fieldId, value });
  const block = (audience: string, text: string) => `<div data-secret="${audience}"><p>${text}</p></div>`;
  const at = (id: string, name: string) => `<a data-mention="${id}">${name}</a>`;

  // Wiki: a hidden page, a deleted page, pages for one campaign, one player and one party, and an open
  // page that mentions the hidden ones and holds secret blocks.
  const vault = hide(await make('wiki', mark('VAULT-NAME'), DM_ONLY), 'a DM-only wiki page');
  await dm.entity.setNameRu({ id: vault, nameRu: mark('VAULT-NAMERU') });
  await set(vault, 'summary', mark('VAULT-SUMMARY'));
  await set(vault, 'text', `<p>${mark('VAULT-TEXT')}</p>`);
  const gone = hide(await make('wiki', mark('DELETED-NAME')), 'a deleted wiki page');
  const campaignPage = hide(await make('wiki', mark('C2-PAGE', 'carol')), 'a page of the other campaign', 'carol');
  await dm.entity.setCampaigns({ id: campaignPage, campaignIds: [other] });
  const bobPage = hide(await make('wiki', mark('BOB-PAGE', 'bob'), { all: false, players: [bob.userId()], parties: [] }), 'a page for bob', 'bob');
  const partyPage = hide(await make('wiki', mark('PARTY-PAGE', 'bob'), { all: false, players: [], parties: [watch] }), 'a page for the party', 'bob');

  const harbour = await make('wiki', 'Harbour');
  await set(harbour, 'summary', 'A busy port');
  await set(
    harbour,
    'text',
    '<p>Open words about the harbour.</p>' +
      block('dm', mark('BLOCK-DM')) +
      block(`player:${bob.userId()}`, mark('BLOCK-BOB', 'bob')) +
      block(`party:${watch}`, mark('BLOCK-PARTY', 'bob')) +
      `<p>Under it lies ${at(vault, 'MARK-VAULT-NAME')}, once ${at(gone, 'MARK-DELETED-NAME')}, beside ${at(campaignPage, 'MARK-C2-PAGE')}.</p>`,
  );
  await set(harbour, 'dm_notes', mark('HARBOUR-DM-NOTES'));
  await dm.entity.setTranslation({ id: harbour, fieldId: 'text', text: '<p>Открытые слова.</p>' + block('dm', mark('BLOCK-RU-DM')) });
  await dm.entity.setTranslation({ id: harbour, fieldId: 'dm_notes', text: mark('HARBOUR-DM-NOTES-RU') });
  // A value the open summary once held: only the history knows it.
  await set(harbour, 'categories', [mark('OLD-CATEGORY')]);
  await set(harbour, 'categories', ['Places']);
  await dm.entity.delete({ id: gone });
  // The hidden page mentions the open one: "Mentioned in" of Harbour must not name it.
  await set(vault, 'text', `<p>${mark('VAULT-TEXT-2')} above ${at(harbour, 'Harbour')}</p>`);
  // A child page of the hidden page.
  const pier = await make('wiki', 'Pier');
  await dm.entity.link({ fromId: pier, kind: 'parent', toId: vault });

  const dmNote = hide(await make('note', mark('DM-NOTE'), DM_ONLY), 'a DM-only note');
  await set(dmNote, 'body', mark('DM-NOTE-BODY'));

  // Glossary: an open term whose definition is closed, and a hidden term.
  const term = await make('glossary', 'Perception');
  await set(term, 'definition', mark('TERM-DEFINITION'));
  await dm.entity.setFieldVisibility({ id: term, nodeId: 'definition', audience: DM_ONLY });
  hide(await make('glossary', mark('TERM-HIDDEN'), DM_ONLY), 'a DM-only glossary term');

  // Library: open and hidden spells, features, items; a hidden spell list; a field closed on one entry.
  const fireball = await make('spell', 'Fireball');
  await set(fireball, 'imported_from', mark('SPELL-IMPORTED-FROM'));
  await set(fireball, 'range', mark('SPELL-RANGE'));
  await dm.entity.setFieldVisibility({ id: fireball, nodeId: 'range', audience: DM_ONLY });
  await set(fireball, 'summary', 'A ball of fire');
  const hiddenSpell = hide(await make('spell', mark('SPELL-HIDDEN'), DM_ONLY), 'a DM-only spell');
  const hiddenList = hide(await make('spelllist', mark('LIST-HIDDEN'), DM_ONLY), 'a DM-only spell list');
  await dm.entity.link({ fromId: hiddenList, kind: 'lists', toId: fireball });
  await dm.spellView.save({ systemId: S, view: { name: 'Shared view', columns: ['circle', 'l33tness'], filters: { l33tness: mark('VIEW-FILTER') }, sort: [{ key: 'status', down: false }], grouping: null } });
  // A saved view of the DM table (D3): the DM's alone.
  await dm.dmTable.saveView({ systemId: S, view: { name: mark('TABLE-VIEW'), columns: ['hp'], filters: { tab: 'pc', tags: [mark('TABLE-VIEW-TAG')], campaign: '', noOwner: false } } });

  const wind = await make('feature', 'Second Wind');
  const hiddenFeature = hide(await make('feature', mark('FEATURE-HIDDEN'), DM_ONLY), 'a DM-only feature');
  const rope = await make('item', 'Rope');
  await set(rope, 'weight', 10);
  await set(rope, 'itype', mark('ITEM-TYPE'));
  await dm.entity.setFieldVisibility({ id: rope, nodeId: 'itype', audience: DM_ONLY });
  await set(rope, 'description', '<p>Fifty feet of rope.</p>' + block('dm', mark('ITEM-BLOCK')));
  const hiddenItem = hide(await make('item', mark('ITEM-HIDDEN'), DM_ONLY), 'a DM-only item');
  const fighter = await make('rule', 'Fighter');
  await dm.entity.setModules({ id: fighter, modules: ['class'] });
  await set(fighter, 'hit_die', 10);
  const hiddenClass = hide(await make('rule', mark('CLASS-HIDDEN'), DM_ONLY), 'a DM-only class');
  await dm.entity.setModules({ id: hiddenClass, modules: ['class'] });

  // Story: a hidden beat that involves the open page, an open beat with DM notes, a hidden session
  // log that touches the open beat, and an open log with a secret block.
  const hiddenBeat = hide(await make('storybeat', mark('BEAT-HIDDEN'), DM_ONLY), 'a DM-only story beat');
  const { id: involvesLink } = await dm.entity.link({ fromId: hiddenBeat, kind: 'involves', toId: harbour });
  hide(involvesLink, 'the link of a hidden beat');
  const storm = await make('storybeat', 'The storm');
  await set(storm, 'dm_notes', mark('BEAT-DM-NOTES'));
  const hiddenLog = hide(await make('session', mark('LOG-HIDDEN'), DM_ONLY), 'a DM-only session log');
  await set(hiddenLog, 'summary', `<p>${mark('LOG-HIDDEN-SUMMARY')}</p>`);
  await dm.entity.link({ fromId: hiddenLog, kind: 'touches', toId: storm });
  const log = await make('session', 'Session 2');
  await set(log, 'number', 2);
  await set(log, 'summary', `<p>They reached the harbour and heard of ${at(vault, 'MARK-VAULT-NAME')}.</p>` + block('dm', mark('LOG-BLOCK')));

  // ---- Characters ----
  await dm.system.setCardFields({ systemId: S, fields: ['race', 'class', 'level', 'kind', 'status', 'disposition'] });

  // Borin, bob's: open to everyone, so alice receives its outside view and nothing more.
  const { id: borin } = await bob.entity.create({ systemId: S, typeKey: 'character', name: 'Borin', campaignIds: [coast] });
  await dm.entity.setVisibility({ id: borin, audience: ALL });
  hide(borin, "bob's character", 'alice', 'bob');
  await set(borin, 'race', 'Dwarf', bob);
  await set(borin, 'description', '<p>A broad dwarf.</p>' + block('dm', mark('BORIN-DESCRIPTION-BLOCK')), dm);
  await set(borin, 'notes', `<p>${mark('BORIN-NOTES', 'bob')}</p>`, bob);
  await set(borin, 'personal_secrets', `<p>${mark('BORIN-PERSONAL', 'bob')}</p>`, bob);
  await set(borin, 'gm_secrets', `<p>${mark('BORIN-DM-SECRET-OLD')}</p>`);
  await set(borin, 'gm_secrets', `<p>${mark('BORIN-DM-SECRET')}</p>`);
  await set(borin, 'tags', ['veteran']);
  await dm.entity.setModules({ id: borin, modules: ['talent_tree'] });
  await dm.entity.importTalents({ id: borin, markdown: NOTE });
  marks.push({ text: 'MARK-BORIN-TALENT-NOTES', seenBy: new Set<Who>(['dm']) });
  await dm.entity.setCustomSchema({
    id: borin,
    groups: [{ id: 'c_grp1', label: 'Extra', children: [{ id: 'c_closed', label: 'Closed', type: 'text' }, { id: 'c_opened', label: 'Opened', type: 'text' }] }],
  });
  await set(borin, 'c_closed', mark('BORIN-CUSTOM-CLOSED'));
  await dm.entity.setFieldVisibility({ id: borin, nodeId: 'c_closed', audience: DM_ONLY });
  await set(borin, 'c_opened', mark('BORIN-CUSTOM-OPENED', 'bob', 'alice'));
  await dm.entity.setFieldVisibility({ id: borin, nodeId: 'c_opened', audience: { all: false, players: [alice.userId(), bob.userId()], parties: [] } });
  // What Borin has: an open and a hidden item, feature and spell, and an item of his own.
  const { id: ownsRope } = await bob.entity.link({ fromId: borin, kind: 'owns', toId: rope, data: { quantity: 2, note: mark('BORIN-ITEM-NOTE', 'bob') } });
  hide(ownsRope, "the link of bob's item", 'bob');
  await dm.entity.updateLink({
    linkId: ownsRope,
    data: { overrides: { name: mark('BORIN-COPY-NAME', 'bob'), values: { itype: mark('BORIN-COPY-TYPE'), description: '<p>Frayed.</p>' + block('dm', mark('BORIN-COPY-BLOCK')) } } },
  });
  await dm.entity.link({ fromId: borin, kind: 'owns', toId: hiddenItem, data: { note: mark('BORIN-HIDDEN-ITEM-NOTE') } });
  await dm.entity.link({ fromId: borin, kind: 'has', toId: wind });
  await dm.entity.link({ fromId: borin, kind: 'has', toId: hiddenFeature });
  await bob.entity.link({ fromId: borin, kind: 'knows', toId: fireball, data: { note: mark('BORIN-SPELL-NOTE', 'bob') } });
  await dm.entity.link({ fromId: borin, kind: 'knows', toId: hiddenSpell, data: { note: mark('BORIN-HIDDEN-SPELL-NOTE') } });
  const oneOff = await bob.entity.createOneOff({ characterId: borin, name: mark('BORIN-ONE-OFF', 'bob') });
  hide(oneOff.id, "bob's one-off item", 'bob');
  await set(borin, 'classes', [{ classId: fighter, subclass: null, level: 3 }], bob);

  // Ayla, alice's.
  const { id: ayla } = await alice.entity.create({ systemId: S, typeKey: 'character', name: 'Ayla', campaignIds: [coast] });
  await dm.entity.setVisibility({ id: ayla, audience: ALL });
  await set(ayla, 'personal_secrets', `<p>${mark('AYLA-PERSONAL', 'alice')}</p>`, alice);

  // The DM's characters: a hidden one with a hidden class, and an open one nobody owns.
  const npc = hide(await make('character', mark('NPC-HIDDEN'), DM_ONLY), 'a DM-only character');
  await set(npc, 'classes', [{ classId: hiddenClass, subclass: null, level: 2 }]);
  await dm.entity.link({ fromId: npc, kind: 'has', toId: wind });
  const guard = await make('character', 'Guard');
  await set(guard, 'notes', `<p>${mark('GUARD-NOTES')}</p>`);
  await set(guard, 'gm_secrets', `<p>${mark('GUARD-DM-SECRET')}</p>`);
  await set(guard, 'class', mark('GUARD-CLASS'));

  // Carol's, in the other campaign; Dave's, from before he was removed.
  const { id: carolCharacter } = await carol.entity.create({ systemId: S, typeKey: 'character', name: mark('CAROL-CHARACTER', 'carol'), campaignIds: [other] });
  await dm.entity.setVisibility({ id: carolCharacter, audience: ALL });
  hide(carolCharacter, "carol's character", 'carol');
  const { id: dorn } = await dave.entity.create({ systemId: S, typeKey: 'character', name: 'Dorn', campaignIds: [coast] });
  await dm.entity.setVisibility({ id: dorn, audience: ALL });
  await set(dorn, 'notes', `<p>${mark('DORN-NOTES')}</p>`, dave);

  // ---- Pictures: the bytes of each are its marker ----
  /** A picture, its address and who may load it. */
  const pictures: { id: string; url: string; body: string; seenBy: Set<Who> }[] = [];
  const picture = (id: string, kind: 'file' | 'request-file', body: string, ...seenBy: Who[]) => {
    pictures.push({ id, url: `/api/${kind}/${id}`, body, seenBy: new Set<Who>(['dm', ...seenBy]) });
    return id;
  };
  // The main portrait is part of the outside view; the rest of the gallery is the owner's.
  const portrait = picture(await post(bob, `/api/upload?entityId=${borin}&fieldId=gallery`, 'PICTURE-BORIN-PORTRAIT'), 'file', 'PICTURE-BORIN-PORTRAIT', 'alice', 'bob');
  const second = picture(await post(bob, `/api/upload?entityId=${borin}&fieldId=gallery`, 'PICTURE-BORIN-SECOND'), 'file', 'PICTURE-BORIN-SECOND', 'bob');
  hide(second, "the second picture of bob's gallery", 'bob');
  hide(picture(await post(dm, `/api/upload?entityId=${npc}&fieldId=portrait`, 'PICTURE-NPC'), 'file', 'PICTURE-NPC'), 'the portrait of the hidden character');
  // A portrait that was replaced stays in the gallery, which is not part of the outside view: nobody owns the Guard, so it is the DM's alone.
  hide(picture(await post(dm, `/api/upload?entityId=${guard}&fieldId=portrait`, 'PICTURE-GUARD'), 'file', 'PICTURE-GUARD'), 'a replaced portrait');
  const replaced = picture(await post(dm, `/api/upload?entityId=${guard}&fieldId=portrait`, 'PICTURE-GUARD-NEW'), 'file', 'PICTURE-GUARD-NEW', 'alice', 'bob', 'carol');

  // ---- Requests ----
  const bobPicture = await post(bob, `/api/request-upload?systemId=${S}`, 'PICTURE-REQUEST-BOB');
  const { id: bobRequest } = await bob.request.create({ systemId: S, subject: mark('REQUEST-BOB-SUBJECT', 'bob'), body: `<p>${mark('REQUEST-BOB-BODY', 'bob')}</p>`, fileIds: [bobPicture] });
  await dm.request.reply({ id: bobRequest, body: `<p>${mark('REQUEST-BOB-ANSWER', 'bob')}</p>` });
  hide(bobRequest, "bob's request", 'bob');
  hide(picture(bobPicture, 'request-file', 'PICTURE-REQUEST-BOB', 'bob'), "the picture of bob's request", 'bob');
  const { id: aliceRequest } = await dm.request.create({ systemId: S, subject: mark('REQUEST-ALICE', 'alice'), body: '<p>For you.</p>', playerId: alice.userId() });
  hide(aliceRequest, 'the request for alice', 'alice');
  hide((await carol.request.create({ systemId: S, subject: mark('REQUEST-CAROL', 'carol'), body: '<p>Hello.</p>' })).id, "carol's request", 'carol');
  hide((await dave.request.create({ systemId: S, subject: mark('REQUEST-DAVE'), body: '<p>Hello.</p>' })).id, "dave's request");
  // Uploaded and never sent: served to nobody, its uploader and the DM included.
  const waiting = await post(bob, `/api/request-upload?systemId=${S}`, 'PICTURE-WAITING');
  pictures.push({ id: waiting, url: `/api/request-file/${waiting}`, body: 'PICTURE-WAITING', seenBy: new Set() });
  hide(waiting, 'a picture that was never sent');
  ids.find((i) => i.id === waiting)!.seenBy.clear();

  const loginPicture = await post(dm, `/api/login-pictures/${S}?title=Open%20title`, 'PICTURE-LOGIN');

  // ---- Dave is removed; Erin's password is reset ----
  await dm.system.removeMember({ systemId: S, userId: dave.userId() });
  await dm.system.resetPassword({ systemId: S, userId: erin.userId(), newPassword: 'a-new-password' });

  // Ids that are counted up: those of a hidden entry, and those of bob's character.
  const changeOf = (entityId: string) => db.select({ id: changes.id }).from(changes).where(sql`${changes.entityId} = ${entityId}`).all().at(-1)!.id;
  const entryOf = (entityId: string) => db.select({ id: progression.id }).from(progression).where(sql`${progression.entityId} = ${entityId} and ${progression.kind} <> 'start'`).all().at(-1)!.id;
  const linkOf = (fromId: string) => db.select({ id: links.id }).from(links).where(sql`${links.fromId} = ${fromId}`).all().at(-1)!.id;

  const who: Record<Who, Client> = { dm, alice, bob, carol, dave, erin, zed, visitor };

  /** The markers a person must not receive. */
  const forbiddenMarks = (p: Who) => marks.filter((m) => !m.seenBy.has(p)).map((m) => m.text);
  /** The markers a person may receive. */
  const allowedMarks = (p: Who) => marks.filter((m) => m.seenBy.has(p)).map((m) => m.text);
  const forbiddenIds = (p: Who) => ids.filter((i) => !i.seenBy.has(p));

  /** A print of every table but the sessions: to see that a refused call wrote nothing, and which table if it did. */
  const dump = () => {
    const tables = db.all<{ name: string }>(sql.raw(`select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_\\_%' escape '\\' and name <> 'sessions' order by name`));
    const print = (rows: unknown) => createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16);
    return Object.fromEntries(tables.map((t) => [t.name, print(db.all(sql.raw(`select * from "${t.name}" order by rowid`)))]));
  };

  return {
    db, app, routes, uploads, close, cookiesOf, who, S, T, marks, ids, pictures, forbiddenMarks, allowedMarks, forbiddenIds, dump, changeOf, entryOf, linkOf,
    coast, other, watch, otherParty, openInvite, tPage,
    vault, gone, campaignPage, bobPage, partyPage, harbour, pier, dmNote, term, fireball, hiddenSpell, hiddenList, wind, hiddenFeature, rope, hiddenItem,
    fighter, hiddenClass, hiddenBeat, involvesLink, storm, hiddenLog, log, borin, ayla, npc, guard, carolCharacter, dorn, ownsRope, oneOff,
    portrait, second, replaced, bobRequest, aliceRequest, bobPicture, waiting, loginPicture,
  };
}

/** The answer of a call as text: its result, or its error with code and message. */
export async function answer(call: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify({ ok: await call() }) ?? '{"ok":null}';
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return JSON.stringify({ error: err.code ?? 'ERROR', message: err.message ?? '' });
  }
}

export const isError = (text: string) => text.startsWith('{"error"');
export const errorCode = (text: string) => (isError(text) ? (JSON.parse(text) as { error: string }).error : 'OK');

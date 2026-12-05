import { describe, expect, it } from 'vitest';
import { client, code, world } from './helpers';

// Task U14: giving a character to a player (PLAN.md 15.8). Everything goes through who owns the
// character; nothing else about who may see it changes.

const DM_ONLY = { all: false, players: [], parties: [] };

/** A world with a DM, two players and a character nobody owns, open to nobody but the DM. */
async function setup() {
  const w = await world(['alice', 'bob']);
  const { dm, systemId } = w;
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const { id: hero } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Ilsa Thorn' });
  await dm.entity.setVisibility({ id: hero, audience: DM_ONLY });
  return { ...w, alice, bob, hero };
}

/** What a player opens on a sheet: the sheet itself and what it lists. */
const sheetCodes = async (c: ReturnType<typeof client>, id: string) => [
  await code(c.entity.get({ id })),
  await code(c.entity.links({ id })),
  await code(c.progression.list({ id })),
];

describe('giving and taking back on the sheet', () => {
  it('only the DM gives and takes back, and only to a member of the System', async () => {
    const { db, dm, alice, bob, hero, systemId } = await setup();
    // A player gives nothing, not their own character either.
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });
    expect(await code(alice.entity.setOwner({ id: hero, ownerId: bob.userId() }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.setOwner({ id: hero, ownerId: null }))).toBe('FORBIDDEN');
    expect(await code(bob.entity.setOwner({ id: hero, ownerId: bob.userId() }))).toBe('NOT_FOUND');
    // Nobody outside the System owns its character.
    const { systemId: other } = await dm.system.create({ name: 'Other system' });
    const { token } = await dm.system.createInvite({ systemId: other, role: 'player' });
    const stranger = client(db);
    await stranger.auth.acceptInvite({ token, username: 'stranger', displayName: 'Stranger', password: 'stranger-password' });
    expect(await code(dm.entity.setOwner({ id: hero, ownerId: stranger.userId() }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.setOwner({ id: hero, ownerId: 'no-such-user' }))).toBe('BAD_REQUEST');
    expect((await dm.entity.get({ id: hero })).ownerId).toBe(alice.userId());
    // Taking back: the owner becomes nobody. Each change is in the history.
    await dm.entity.setOwner({ id: hero, ownerId: null });
    expect((await dm.entity.get({ id: hero })).ownerId).toBeNull();
    const owners = (await dm.entity.history({ id: hero })).filter((c) => c.target === 'owner').map((c) => [c.oldValue, c.newValue]);
    expect(owners).toEqual([
      [alice.userId(), null],
      [null, alice.userId()],
    ]);
    expect((await dm.owner.characters({ systemId })).find((c) => c.id === hero)!.ownerId).toBeNull();
  });

  it('a former owner gets "not found" on the closed pages at once, and the new one gets them', async () => {
    const { dm, alice, bob, hero, systemId } = await setup();
    expect(await sheetCodes(alice, hero)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });
    expect(await sheetCodes(alice, hero)).toEqual(['OK', 'OK', 'OK']);
    expect((await alice.entity.get({ id: hero })).canEdit).toBe(true);
    expect(await sheetCodes(bob, hero)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    // Moved to bob: alice loses it in the same moment.
    await dm.entity.setOwner({ id: hero, ownerId: bob.userId() });
    expect(await sheetCodes(alice, hero)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    expect(await sheetCodes(bob, hero)).toEqual(['OK', 'OK', 'OK']);
    expect((await alice.entity.list({ systemId, typeKey: 'character' })).map((r) => r.id)).not.toContain(hero);
    // Taken back: nobody but the DM.
    await dm.entity.setOwner({ id: hero, ownerId: null });
    expect(await sheetCodes(bob, hero)).toEqual(['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND']);
    expect(await sheetCodes(dm, hero)).toEqual(['OK', 'OK', 'OK']);
  });

  it('an owner sees their character whatever its audience and campaigns: giving needs no change of who may see it', async () => {
    const { dm, alice, bob, hero, systemId } = await setup();
    // Filed under a campaign alice does not play in, and open to nobody.
    const { id: campaign } = await dm.system.createCampaign({ systemId, name: 'Far Coast' });
    await dm.system.updateCampaign({ systemId, campaignId: campaign, memberIds: [bob.userId()] });
    await dm.entity.setCampaigns({ id: hero, campaignIds: [campaign] });
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });
    expect(await sheetCodes(alice, hero)).toEqual(['OK', 'OK', 'OK']);
    expect((await alice.entity.list({ systemId, typeKey: 'character' })).map((r) => r.id)).toContain(hero);
    // Who may see it is as the DM left it: bob, in the campaign, still does not.
    const access = (await dm.entity.get({ id: hero })).access!;
    expect(access.visibility).toEqual(DM_ONLY);
    expect(await code(bob.entity.get({ id: hero }))).toBe('NOT_FOUND');
  });
});

describe('the People tab and the Characters page', () => {
  it('the People list holds the characters of this System with their owners, for the DM only', async () => {
    const { dm, alice, bob, hero, systemId } = await setup();
    const { id: other } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Bram Oak' });
    await dm.entity.setField({ id: other, fieldId: 'kind', value: 'npc' });
    const { id: gone } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Gone Away' });
    await dm.entity.delete({ id: gone });
    await dm.entity.create({ systemId, typeKey: 'note', name: 'Not a character' });
    const { systemId: second } = await dm.system.create({ name: 'Second system' });
    await dm.entity.create({ systemId: second, typeKey: 'character', name: 'Elsewhere' });
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });

    expect(await dm.owner.characters({ systemId })).toEqual([
      { id: other, name: 'Bram Oak', nameRu: null, ownerId: null, kind: 'npc' },
      { id: hero, name: 'Ilsa Thorn', nameRu: null, ownerId: alice.userId(), kind: null },
    ]);
    // A player gets none of it, not even about their own character.
    expect(await code(alice.owner.characters({ systemId }))).toBe('FORBIDDEN');
    expect(await code(bob.owner.characters({ systemId }))).toBe('FORBIDDEN');
    expect(await code(alice.owner.characters({ systemId: second }))).toBe('NOT_FOUND');
  });

  it('"No owner" is told by the list the Characters page has: an unowned character has no owner id', async () => {
    const { dm, alice, hero, systemId } = await setup();
    const noOwner = async () => (await dm.entity.list({ systemId, typeKey: 'character' })).filter((r) => r.ownerId === null).map((r) => r.id);
    expect(await noOwner()).toEqual([hero]);
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });
    expect(await noOwner()).toEqual([]);
    await dm.entity.setOwner({ id: hero, ownerId: null });
    expect(await noOwner()).toEqual([hero]);
  });

  it('a new character can be made with its owner, by the DM only', async () => {
    const { dm, alice, bob, systemId } = await setup();
    const { id } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Made for Alice', ownerId: alice.userId() });
    expect((await dm.entity.get({ id })).ownerId).toBe(alice.userId());
    expect((await alice.entity.get({ id })).canEdit).toBe(true);
    expect((await dm.entity.history({ id })).map((c) => c.target)).toEqual(['owner', 'create']);
    // Without an owner it starts as before: the DM's alone.
    const { id: plain } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Plain', ownerId: null });
    expect((await dm.entity.get({ id: plain })).ownerId).toBeNull();
    // Only to a member, only a character, and never by a player.
    expect(await code(dm.entity.create({ systemId, typeKey: 'character', name: 'X', ownerId: 'no-such-user' }))).toBe('BAD_REQUEST');
    expect(await code(dm.entity.create({ systemId, typeKey: 'note', name: 'X', ownerId: alice.userId() }))).toBe('BAD_REQUEST');
    expect(await code(alice.entity.create({ systemId, typeKey: 'character', name: 'X', ownerId: bob.userId() }))).toBe('FORBIDDEN');
    expect(await code(alice.entity.create({ systemId, typeKey: 'character', name: 'X', ownerId: alice.userId() }))).toBe('FORBIDDEN');
    expect((await dm.entity.list({ systemId, typeKey: 'character' })).map((r) => r.name)).not.toContain('X');
  });
});

describe('an invite link with a character', () => {
  it('whoever joins owns the character at once; the visitor is not told its name', async () => {
    const { db, dm, hero, systemId } = await setup();
    const { token } = await dm.system.createInvite({ systemId, role: 'player', characterId: hero });
    const info = await client(db).auth.inviteInfo({ token });
    expect(info).toEqual({ valid: true, systemName: 'Test System', campaignName: null, role: 'player' });
    expect(JSON.stringify(info)).not.toContain('Ilsa');
    expect((await dm.system.listInvites({ systemId })).find((i) => i.token === token)!.character).toEqual({ name: 'Ilsa Thorn', owned: false });

    const newcomer = client(db);
    await newcomer.auth.acceptInvite({ token, username: 'newcomer', displayName: 'Newcomer', password: 'newcomer-password' });
    expect((await dm.entity.get({ id: hero })).ownerId).toBe(newcomer.userId());
    expect((await newcomer.entity.get({ id: hero })).canEdit).toBe(true);
    // In the history, in the name of the DM who made the link.
    const given = (await dm.entity.history({ id: hero })).find((c) => c.target === 'owner')!;
    expect([given.userName, given.newValue]).toEqual(['The DM', newcomer.userId()]);
    expect((await dm.system.listInvites({ systemId })).map((i) => i.token)).not.toContain(token);
  });

  it('someone who already has an account owns it too when they join with the link', async () => {
    const { db, dm, hero, systemId } = await setup();
    const { systemId: other } = await dm.system.create({ name: 'Other system' });
    const { token: first } = await dm.system.createInvite({ systemId: other, role: 'player' });
    const traveller = client(db);
    await traveller.auth.acceptInvite({ token: first, username: 'traveller', displayName: 'Traveller', password: 'traveller-password' });
    const { token } = await dm.system.createInvite({ systemId, role: 'player', characterId: hero });
    await traveller.auth.joinWithInvite({ token });
    expect((await dm.entity.get({ id: hero })).ownerId).toBe(traveller.userId());

    // A member already in the System gets the character of a second link, and the link is used.
    const { id: second } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Second Hero' });
    const { token: again } = await dm.system.createInvite({ systemId, role: 'player', characterId: second });
    await traveller.auth.joinWithInvite({ token: again });
    expect((await dm.entity.get({ id: second })).ownerId).toBe(traveller.userId());
    expect((await dm.system.listInvites({ systemId })).map((i) => i.token)).not.toContain(again);
  });

  it('a character owned or gone by then is given to nobody, and the join still works', async () => {
    const { db, dm, alice, hero, systemId } = await setup();
    const { id: gone } = await dm.entity.create({ systemId, typeKey: 'character', name: 'Soon Gone' });
    const { token: ownedLink } = await dm.system.createInvite({ systemId, role: 'player', characterId: hero });
    const { token: goneLink } = await dm.system.createInvite({ systemId, role: 'player', characterId: gone });
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });
    await dm.entity.delete({ id: gone });
    const rows = await dm.system.listInvites({ systemId });
    expect(rows.find((i) => i.token === ownedLink)!.character).toEqual({ name: 'Ilsa Thorn', owned: true });
    expect(rows.find((i) => i.token === goneLink)!.character).toEqual({ name: null, owned: false });

    const late = client(db);
    await late.auth.acceptInvite({ token: ownedLink, username: 'late', displayName: 'Late', password: 'late-password' });
    expect((await dm.entity.get({ id: hero })).ownerId).toBe(alice.userId());
    expect(await code(late.entity.get({ id: hero }))).toBe('NOT_FOUND');
    expect(await code(late.system.get({ systemId }))).toBe('OK');

    const later = client(db);
    await later.auth.acceptInvite({ token: goneLink, username: 'later', displayName: 'Later', password: 'later-password' });
    expect(await code(later.system.get({ systemId }))).toBe('OK');
    expect((await dm.entity.listDeleted({ systemId })).find((r) => r.id === gone)).toBeTruthy();
    expect(await code(later.entity.get({ id: gone }))).toBe('NOT_FOUND');
  });

  it('carries only a character of this System without an owner, on a player link only', async () => {
    const { dm, alice, hero, systemId } = await setup();
    const { systemId: other } = await dm.system.create({ name: 'Other system' });
    const { id: elsewhere } = await dm.entity.create({ systemId: other, typeKey: 'character', name: 'Elsewhere' });
    const { id: note } = await dm.entity.create({ systemId, typeKey: 'note', name: 'A note' });
    const link = (characterId: string, role: 'player' | 'dm' = 'player') => code(dm.system.createInvite({ systemId, role, characterId }));
    expect(await link(elsewhere)).toBe('NOT_FOUND');
    expect(await link(note)).toBe('NOT_FOUND');
    expect(await link('no-such-entry')).toBe('NOT_FOUND');
    await dm.entity.setOwner({ id: hero, ownerId: alice.userId() });
    expect(await link(hero)).toBe('BAD_REQUEST');
    await dm.entity.setOwner({ id: hero, ownerId: null });
    // A co-DM link carries none.
    const { token } = await dm.system.createInvite({ systemId, role: 'dm', characterId: hero });
    expect((await dm.system.listInvites({ systemId })).find((i) => i.token === token)!.character).toBeNull();
    expect(await code(alice.system.createInvite({ systemId, role: 'player', characterId: hero }))).toBe('FORBIDDEN');
  });
});

import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { sessions, invites, users } from '../src/db/schema';
import { cleanHtml, cleanHtmlNoMentions } from '../src/richtext';
import { client, code, world } from './helpers';

// Task F6: logins, sessions, invite links and whose password a DM may set.

/** A second System beside the first, run by Zed alone, who is no member of the first. */
async function twoSystems() {
  const w = await world(['alice', 'bob']);
  const { db, dm } = w;
  const { systemId: other } = await dm.system.create({ name: 'Second system' });
  const { token } = await dm.system.createInvite({ systemId: other, role: 'dm' });
  const zed = client(db);
  await zed.auth.acceptInvite({ token, username: 'zed', displayName: 'Zed', password: 'zed-password' });
  await zed.system.removeMember({ systemId: other, userId: dm.userId() });
  const login = async (username: string, password: string) => code(client(db).auth.login({ username, password }));
  return { ...w, alice: w.players.alice!, bob: w.players.bob!, zed, other, login };
}

describe('whose password a DM may set', () => {
  it('not that of an account an import file put into a System of theirs', async () => {
    const { dm, alice, zed, other, systemId, login } = await twoSystems();
    // Zed knows nothing of alice but her account id, or only her login name.
    const file = JSON.parse(JSON.stringify(await zed.system.export({ systemId: other })));
    file.members.push({ userId: alice.userId(), username: 'alice', displayName: 'Alice', role: 'player' });
    const { systemId: copy } = await zed.system.import({ data: file });
    expect(await code(zed.system.resetPassword({ systemId: copy, userId: alice.userId(), newPassword: 'zed-knows-this' }))).toBe('FORBIDDEN');

    file.system.id = 'restored-system-id';
    file.members = [{ userId: 'some-old-id', username: 'Alice', displayName: 'Alice', role: 'player' }];
    const { systemId: restored } = await zed.system.import({ data: file, mode: 'restore' });
    expect((await zed.system.get({ systemId: restored })).members.map((m) => m.userId)).toContain(alice.userId());
    expect(await code(zed.system.resetPassword({ systemId: restored, userId: alice.userId(), newPassword: 'zed-knows-this' }))).toBe('FORBIDDEN');

    expect(await login('alice', 'zed-knows-this')).toBe('UNAUTHORIZED');
    expect(await login('alice', 'alice-password')).toBe('OK');
    // Her old session is still hers, and what Zed may see of the first System is still nothing.
    expect(await code(alice.system.get({ systemId }))).toBe('OK');
    expect(await code(zed.system.get({ systemId }))).toBe('NOT_FOUND');
    // Her own DM no longer sets it either, while she is in a System he does not run: she changes it herself.
    expect(await code(dm.system.resetPassword({ systemId, userId: alice.userId(), newPassword: 'a-new-password' }))).toBe('FORBIDDEN');
    await alice.auth.changePassword({ current: 'alice-password', next: 'chosen-by-alice' });
    expect(await login('alice', 'chosen-by-alice')).toBe('OK');
  });

  it('not that of someone who runs a System, though they are a player here', async () => {
    const { dm, zed, systemId, login } = await twoSystems();
    const { token } = await dm.system.createInvite({ systemId, role: 'player' });
    await zed.auth.joinWithInvite({ token });
    expect((await dm.system.get({ systemId })).members.find((m) => m.userId === zed.userId())!.role).toBe('player');
    expect(await code(dm.system.resetPassword({ systemId, userId: zed.userId(), newPassword: 'the-dm-knows-this' }))).toBe('FORBIDDEN');
    expect(await login('zed', 'the-dm-knows-this')).toBe('UNAUTHORIZED');
    expect(await login('zed', 'zed-password')).toBe('OK');
  });

  it('not that of another DM of the same System, nor of someone outside it, nor by a player', async () => {
    const { db, dm, alice, bob, zed, systemId } = await twoSystems();
    const { token } = await dm.system.createInvite({ systemId, role: 'dm' });
    const second = client(db);
    await second.auth.acceptInvite({ token, username: 'second', displayName: 'Second DM', password: 'second-password' });
    expect(await code(dm.system.resetPassword({ systemId, userId: second.userId(), newPassword: 'a-new-password' }))).toBe('FORBIDDEN');
    expect(await code(second.system.resetPassword({ systemId, userId: dm.userId(), newPassword: 'a-new-password' }))).toBe('FORBIDDEN');
    expect(await code(dm.system.resetPassword({ systemId, userId: zed.userId(), newPassword: 'a-new-password' }))).toBe('FORBIDDEN');
    expect(await code(dm.system.resetPassword({ systemId, userId: 'no-such-user', newPassword: 'a-new-password' }))).toBe('FORBIDDEN');
    expect(await code(alice.system.resetPassword({ systemId, userId: bob.userId(), newPassword: 'a-new-password' }))).toBe('FORBIDDEN');
    expect(await code(bob.system.resetPassword({ systemId, userId: bob.userId(), newPassword: 'a-new-password' }))).toBe('FORBIDDEN');
  });

  it('that of a player all of whose Systems they run; every session of the player ends', async () => {
    const { db, dm, alice, systemId, login } = await twoSystems();
    const { systemId: third } = await dm.system.create({ name: 'Third system' });
    const { token } = await dm.system.createInvite({ systemId: third, role: 'player' });
    await alice.auth.joinWithInvite({ token });
    const elsewhere = client(db);
    await elsewhere.auth.login({ username: 'alice', password: 'alice-password' });
    const aliceId = alice.userId();
    await dm.system.resetPassword({ systemId, userId: aliceId, newPassword: 'a-new-password' });
    for (const browser of [alice, elsewhere]) {
      expect((await browser.auth.status()).user).toBeNull();
      expect(await code(browser.system.list())).toBe('UNAUTHORIZED');
      expect(await code(browser.entity.list({ systemId }))).toBe('UNAUTHORIZED');
    }
    expect(db.select().from(sessions).where(eq(sessions.userId, aliceId)).all()).toEqual([]);
    expect(await login('alice', 'alice-password')).toBe('UNAUTHORIZED');
    expect(await login('alice', 'a-new-password')).toBe('OK');
  });
});

describe('logins and sessions', () => {
  it('stores no password and no session token as it is', async () => {
    const { db, dm, players } = await world(['alice']);
    for (const u of db.select().from(users).all()) {
      expect(u.passwordHash.startsWith('$argon2id$')).toBe(true);
      expect(u.passwordHash).not.toContain('password');
    }
    const tokens = [dm.token(), players.alice!.token()];
    const stored = JSON.stringify(db.select().from(sessions).all());
    for (const t of tokens) {
      expect(t.length).toBeGreaterThanOrEqual(43); // 32 random bytes
      expect(stored).not.toContain(t);
    }
    expect(new Set(tokens).size).toBe(2);
  });

  it('tells a wrong name from a wrong password in no way, and takes no empty password', async () => {
    const { db } = await world(['alice']);
    const attempt = async (username: string, password: string) => {
      try {
        await client(db).auth.login({ username, password });
        return 'OK';
      } catch (e) {
        return `${(e as { code: string }).code}: ${(e as Error).message}`;
      }
    };
    expect(await attempt('alice', 'wrong-password')).toBe('UNAUTHORIZED: Wrong name or password');
    expect(await attempt('nobody', 'wrong-password')).toBe('UNAUTHORIZED: Wrong name or password');
    expect(await attempt('alice', '')).toBe('UNAUTHORIZED: Wrong name or password');
    // An account without a password (made again by a restore) cannot be logged in to, with any password.
    db.update(users).set({ passwordHash: '' }).where(eq(users.username, 'alice')).run();
    expect(await attempt('alice', '')).toBe('UNAUTHORIZED: Wrong name or password');
    expect(await attempt('alice', 'alice-password')).toBe('UNAUTHORIZED: Wrong name or password');
  });

  it('ends a session at logout, at its end date and at a change of password; another browser is logged out too', async () => {
    const { db, players, systemId } = await world(['alice']);
    const alice = players.alice!;
    const second = client(db);
    await second.auth.login({ username: 'alice', password: 'alice-password' });
    const third = client(db);
    await third.auth.login({ username: 'alice', password: 'alice-password' });

    const token = third.token();
    await third.auth.logout();
    expect(db.select().from(sessions).all().length).toBe(3); // the DM's and two of alice's
    // The token of a session that was logged out is worth nothing.
    const { userFromToken } = await import('../src/auth');
    expect(userFromToken(db, token)).toBeNull();

    expect(await code(alice.auth.changePassword({ current: 'wrong-password', next: 'chosen-by-alice' }))).toBe('UNAUTHORIZED');
    expect(await code(alice.auth.changePassword({ current: 'alice-password', next: 'short' }))).toBe('BAD_REQUEST');
    await alice.auth.changePassword({ current: 'alice-password', next: 'chosen-by-alice' });
    expect(await code(alice.entity.list({ systemId }))).toBe('OK'); // the browser that changed it stays logged in
    expect(await code(second.entity.list({ systemId }))).toBe('UNAUTHORIZED');

    db.update(sessions).set({ expiresAt: Date.now() - 1 }).where(eq(sessions.userId, alice.userId())).run();
    expect((await alice.auth.status()).user).toBeNull();
    expect(await code(alice.entity.list({ systemId }))).toBe('UNAUTHORIZED');
  });

  it('a removed player keeps the login and loses the System at once, on the session that was open', async () => {
    const { dm, players, systemId } = await world(['alice']);
    const alice = players.alice!;
    const { id } = await alice.entity.create({ systemId, typeKey: 'character', name: 'Mine' });
    await dm.system.removeMember({ systemId, userId: alice.userId() });
    expect((await alice.auth.status()).user).not.toBeNull();
    expect(await alice.system.list()).toEqual([]);
    for (const call of [alice.system.get({ systemId }), alice.entity.get({ id }), alice.entity.list({ systemId }), alice.entity.setField({ id, fieldId: 'race', value: 'Elf' }), alice.entity.create({ systemId, typeKey: 'note', name: 'x' })])
      expect(await code(call)).toBe('NOT_FOUND');
  });
});

describe('invite links', () => {
  it('cannot be guessed, work once, end after their time, and can be taken back', async () => {
    const { db, dm, systemId } = await world([]);
    const make = async () => (await dm.system.createInvite({ systemId, role: 'player' })).token;
    const accept = (token: string, username: string) => code(client(db).auth.acceptInvite({ token, username, displayName: username, password: 'long-enough' }));
    const tokens = [await make(), await make(), await make(), await make()];
    expect(new Set(tokens).size).toBe(4);
    for (const t of tokens) expect(t).toMatch(/^[\w-]{43}$/);

    // Once.
    expect(await accept(tokens[0]!, 'first')).toBe('OK');
    expect(await accept(tokens[0]!, 'second')).toBe('NOT_FOUND');
    expect(await client(db).auth.inviteInfo({ token: tokens[0]! })).toEqual({ valid: false });
    // Not after its time.
    db.update(invites).set({ expiresAt: Date.now() - 1 }).where(eq(invites.token, tokens[1]!)).run();
    expect(await accept(tokens[1]!, 'late')).toBe('NOT_FOUND');
    expect(await client(db).auth.inviteInfo({ token: tokens[1]! })).toEqual({ valid: false });
    // Not when the DM took it back.
    await dm.system.revokeInvite({ systemId, token: tokens[2]! });
    expect(await accept(tokens[2]!, 'revoked')).toBe('NOT_FOUND');
    // Not with a part of it, and a used, a late and an unknown link all answer the same.
    expect(await accept(tokens[3]!.slice(0, 42), 'partial')).toBe('NOT_FOUND');
    expect(await accept('', 'empty')).toBe('NOT_FOUND');
    // A link that failed made no account.
    expect(db.select().from(users).all().map((u) => u.username).sort()).toEqual(['dm', 'first']);
    // Before the account is made, a link tells the name of its System and campaign, and nothing else.
    expect(await client(db).auth.inviteInfo({ token: tokens[3]! })).toEqual({ valid: true, systemName: 'Test System', campaignName: null, role: 'player' });
  });

  it('a DM link does not make a DM of someone who is already a player here, and a player link leaves a DM a DM', async () => {
    const { dm, players, systemId } = await world(['alice']);
    const alice = players.alice!;
    const { token: dmLink } = await dm.system.createInvite({ systemId, role: 'dm' });
    await alice.auth.joinWithInvite({ token: dmLink });
    expect((await alice.system.get({ systemId })).role).toBe('player');
    expect(await code(alice.system.listInvites({ systemId }))).toBe('FORBIDDEN');
    const { token: playerLink } = await dm.system.createInvite({ systemId, role: 'player' });
    await dm.auth.joinWithInvite({ token: playerLink });
    expect((await dm.system.get({ systemId })).role).toBe('dm');
  });

  it('the unused links of a removed DM end with them', async () => {
    const { db, dm, systemId } = await world([]);
    const { token } = await dm.system.createInvite({ systemId, role: 'dm' });
    const second = client(db);
    await second.auth.acceptInvite({ token, username: 'second', displayName: 'Second DM', password: 'second-password' });
    const { token: kept } = await second.system.createInvite({ systemId, role: 'dm' });
    const { token: ofTheDm } = await dm.system.createInvite({ systemId, role: 'player' });
    await dm.system.removeMember({ systemId, userId: second.userId() });
    expect(await code(second.auth.joinWithInvite({ token: kept }))).toBe('NOT_FOUND');
    expect(await client(db).auth.inviteInfo({ token: kept })).toEqual({ valid: false });
    expect(await code(second.system.get({ systemId }))).toBe('NOT_FOUND');
    // The links of the others stay.
    expect((await dm.system.listInvites({ systemId })).map((i) => i.token)).toEqual([ofTheDm]);
  });

  it('a player makes, lists and takes back no invite, and nobody makes one for a campaign of another System', async () => {
    const { dm, zed, alice, systemId, other } = await twoSystems();
    const { token } = await dm.system.createInvite({ systemId, role: 'player' });
    expect(await code(alice.system.createInvite({ systemId, role: 'player' }))).toBe('FORBIDDEN');
    expect(await code(alice.system.createInvite({ systemId, role: 'dm' }))).toBe('FORBIDDEN');
    expect(await code(alice.system.revokeInvite({ systemId, token }))).toBe('FORBIDDEN');
    // Zed cannot take back a link of the first System through his own.
    await zed.system.revokeInvite({ systemId: other, token });
    expect((await dm.system.listInvites({ systemId })).map((i) => i.token)).toEqual([token]);
    const { id: campaignId } = await dm.system.createCampaign({ systemId, name: 'Coast' });
    expect(await code(zed.system.createInvite({ systemId: other, role: 'player', campaignId }))).toBe('NOT_FOUND');
    expect(await code(zed.system.updateCampaign({ systemId: other, campaignId, name: 'Taken' }))).toBe('NOT_FOUND');
    expect(await code(zed.system.deleteCampaign({ systemId: other, campaignId }))).toBe('NOT_FOUND');
    expect(await code(zed.system.createParty({ systemId: other, campaignId, name: 'Mine' }))).toBe('NOT_FOUND');
  });
});

describe('the cleaner of formatted text', () => {
  const RUNS = /<script|<style|<iframe|<object|<embed|<svg|<img|<form|<input|<link|<meta|<base|\son\w+\s*=|javascript:|vbscript:|data:text|srcdoc|style=|class=|id=/i;
  const ATTACKS = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)><circle/></svg>',
    '<svg><script>alert(1)</script></svg>',
    '<math><mtext><script>alert(1)</script></mtext></math>',
    '<p onclick="alert(1)" onmouseover="alert(1)">text</p>',
    '<a href="javascript:alert(1)">link</a>',
    '<a href="JaVaScRiPt:alert(1)">link</a>',
    '<a href=" javascript:alert(1)">link</a>',
    '<a href="jav&#x09;ascript:alert(1)">link</a>',
    '<a href="&#106;avascript:alert(1)">link</a>',
    '<a href="vbscript:msgbox(1)">link</a>',
    '<a href="data:text/html,<script>alert(1)</script>">link</a>',
    '<iframe src="https://example.com"></iframe>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<object data="x"></object><embed src="x">',
    '<form action="https://example.com"><input name="password"></form>',
    '<base href="https://example.com/"><link rel="stylesheet" href="x"><meta http-equiv="refresh" content="0;url=x">',
    '<p style="background:url(javascript:alert(1))">text</p>',
    '<style>*{background:url(x)}</style>',
    '<p class="fixed inset-0" id="root">text</p>',
    '<a data-mention="x&quot; onmouseover=&quot;alert(1)">name</a>',
    '<a data-mention=\'x" onmouseover="alert(1)\'>name</a>',
    '<a data-mention="abc"><img src=x onerror=alert(1)>name</a>',
    '<a data-mention="abc" href="javascript:alert(1)" onclick="alert(1)">name</a>',
    '<div data-secret="dm&quot; onmouseover=&quot;alert(1)"><p>text</p></div>',
    '<div data-secret=\'player:x" onmouseover="alert(1)\'><p>text</p></div>',
    '<div data-secret="dm" onclick="alert(1)" style="x"><p>text</p></div>',
    '<div data-secret="dm"><script>alert(1)</script><p>text</p></div>',
    '<table><tr><td colspan="2" onclick="alert(1)" background="javascript:alert(1)">cell</td></tr></table>',
    '<<script>script>alert(1)<</script>/script>',
    '<scr<script>ipt>alert(1)</scr</script>ipt>',
    '<p>text</p><!--<script>alert(1)</script>-->',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
    '<textarea><img src=x onerror=alert(1)></textarea>',
    '<a href="https://example.com" target="_top" rel="opener">link</a>',
  ];

  it('lets nothing through that runs, loads, tracks or restyles the page', () => {
    for (const attack of ATTACKS)
      for (const clean of [cleanHtml, cleanHtmlNoMentions]) {
        const out = clean(attack);
        expect({ attack, out, runs: RUNS.test(out) }).toEqual({ attack, out, runs: false });
        // Cleaning what is clean changes nothing: text is cleaned again on every way out.
        expect(clean(out)).toBe(out);
      }
  });

  it('keeps a mention and a secret block in their one plain shape, and of every other link its address alone', () => {
    expect(cleanHtml('<a data-mention="abc" href="https://example.com" title="x">Name</a>')).toBe('<a data-mention="abc">Name</a>');
    expect(cleanHtml('<a data-mention="not an id!">Name</a>')).toBe('<a>Name</a>');
    // An ordinary link keeps its address alone and opens in a new tab without a handle on this page:
    // it cannot name the window it opens in or ask for the opener (task F29).
    expect(cleanHtml('<a href="https://example.com" target="_top" rel="opener" download="x" ping="https://example.com">link</a>')).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a>',
    );
    expect(cleanHtmlNoMentions('<p><a href="mailto:dm@example.com">mail</a></p>')).toBe('<p><a href="mailto:dm@example.com" target="_blank" rel="noopener noreferrer">mail</a></p>');
    // A mention is a link inside the app: it opens in the same tab.
    expect(cleanHtml('<a data-mention="abc" target="_blank" rel="noopener">Name</a>')).toBe('<a data-mention="abc">Name</a>');
    // A link whose address is refused keeps nothing, not even the new tab.
    for (const href of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x']) expect(cleanHtml(`<a href="${href}">link</a>`)).toBe('<a>link</a>');
    // A secret block whose audience cannot be read is the DM's alone: a broken value never widens it.
    for (const value of ['everyone', 'all', 'player:', 'player:a b', 'party:x player', '*', 'player:x" data-x="y'])
      expect(cleanHtml(`<div data-secret='${value}'><p>text</p></div>`)).toBe('<div data-secret="dm"><p>text</p></div>');
    // A request message takes neither: both become their plain text.
    expect(cleanHtmlNoMentions('<p>See <a data-mention="abc">Name</a></p><div data-secret="dm"><p>text</p></div>')).toBe('<p>See Name</p><p>text</p>');
  });
});

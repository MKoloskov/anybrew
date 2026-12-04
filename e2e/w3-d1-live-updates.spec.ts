import { expect, test, type Page } from '@playwright/test';

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// D1: live updates. Two people have the same sheet open: a number one of them changes reaches the
// other within three seconds, without a reload (the old refresh took up to ten). A wiki page the DM
// opens to the players appears in Elara's list, and leaves it when it is closed again.

/** Calls the server the way the app does, with the page's own login. */
async function api<T = any>(page: Page, name: string, input: unknown, query = false): Promise<T> {
  const res = query
    ? await page.request.get(`/trpc/${name}?input=${encodeURIComponent(JSON.stringify(input))}`)
    : await page.request.post(`/trpc/${name}`, { data: input });
  expect(res.ok(), `${name}: ${await res.text()}`).toBeTruthy();
  return (await res.json()).result.data as T;
}

async function login(page: Page, name: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Login name').fill(name);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('header.bar')).toBeVisible();
}

/** The page has its live connection: the app marks it on <html>. */
const connected = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-live', 'on');

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };
const HERO = 'W3D1 Tessa Quickwire';
const VALE = 'W3D1 The Hidden Vale';
/** Well under the ten seconds of the refresh that live updates replace. */
const SOON = { timeout: 3000 };

test('live: a number changed on a sheet reaches the other person within three seconds, in both directions, without a reload', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const members = (await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true)).members;
  const elaraId = members.find((m) => m.displayName === 'Elara')!.userId;
  const heroId = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [] })).id;
  await api(dm, 'entity.setOwner', { id: heroId, ownerId: elaraId });
  await api(dm, 'entity.setField', { id: heroId, fieldId: 'level', value: 3 });

  const elaraContext = await browser.newContext();
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');

  // Both open the Stats page of the same sheet: Elara reads, the DM edits.
  const level = (page: Page) => page.locator('[data-editor] [data-field="level"]');
  await elara.goto(`/s/${systemId}/characters/${heroId}/stats`);
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(level(elara)).toContainText('3');
  await connected(elara);
  await dm.goto(`/s/${systemId}/characters/${heroId}/stats`);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(level(dm).locator('input')).toHaveValue('3');
  await connected(dm);

  // Elara is told to load nothing herself from here on: what arrives, arrives by the live connection.
  let reloads = 0;
  elara.on('framenavigated', (frame) => {
    if (frame === elara.mainFrame()) reloads++;
  });

  // ---- The DM changes the level; Elara sees it ----
  await level(dm).locator('input').fill('7');
  await level(dm).locator('input').press('Enter');
  await expect(level(elara)).toContainText('7', SOON);
  expect((await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id: heroId }, true)).values.level).toBe(7);

  // ---- Elara changes it; the DM's open editor takes the new number ----
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await level(elara).locator('input').fill('8');
  await level(elara).locator('input').press('Enter');
  await expect(level(dm).locator('input')).toHaveValue('8', SOON);
  expect(reloads).toBe(0);

  // ---- A change made outside the pages (the API) reaches both ----
  await api(dm, 'entity.setField', { id: heroId, fieldId: 'level', value: 9 });
  await expect(level(elara).locator('input')).toHaveValue('9', SOON);
  await expect(level(dm).locator('input')).toHaveValue('9', SOON);

  await api(dm, 'entity.delete', { id: heroId });
  await dmContext.close();
  await elaraContext.close();
});

test('live: a wiki page the DM opens appears in a player’s list on a phone, and leaves it when closed again', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  // A new page of the DM is DM-only.
  const valeId = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'wiki', name: VALE, campaignIds: [] })).id;
  await api(dm, 'entity.setVisibility', { id: valeId, audience: DM_ONLY });

  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/wiki`);
  const tree = elara.locator('[data-wiki-tree]');
  await expect(tree).toBeVisible();
  await connected(elara);
  const row = tree.locator(`li[data-wiki-row="${VALE}"]`);
  await expect(row).toHaveCount(0);

  await api(dm, 'entity.setVisibility', { id: valeId, audience: ALL });
  await expect(row).toBeVisible(SOON);

  // Renamed and back: the list follows.
  await api(dm, 'entity.rename', { id: valeId, name: `${VALE} (north)` });
  await expect(tree.locator(`li[data-wiki-row="${VALE} (north)"]`)).toBeVisible(SOON);
  await api(dm, 'entity.rename', { id: valeId, name: VALE });
  await expect(row).toBeVisible(SOON);

  await api(dm, 'entity.setVisibility', { id: valeId, audience: DM_ONLY });
  await expect(row).toHaveCount(0, SOON);

  await api(dm, 'entity.delete', { id: valeId });
  await dmContext.close();
  await elaraContext.close();
});

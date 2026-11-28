import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The side panel (task I3): an item of the inventory opens beside the character sheet. Runs after
// phase0.spec.ts in the same database: the DM "dm", Elara and Mira (both Heart of Anauroch) exist.
// Everything this test makes carries "(I3)" in its name, so no other test meets it.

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

const ALL = { all: true, players: [], parties: [] };
const DM_ONLY = { all: false, players: [], parties: [] };
const CHARACTER = 'Brannoc Thistle (I3)';
const AMULET = 'Lanternglass Amulet (I3)';
const OWN_NAME = 'Glowheart (I3)';
const LETTER = 'Sealed Letter (I3)';
const RELIQUARY = 'Hidden Reliquary (I3)';

test('side panel: an item opens beside the sheet, closes with Escape, Back and the button, and keeps nothing hidden', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const create = async (typeKey: string, name: string, campaignIds: string[] = []) =>
    (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name, campaignIds })).id;

  // ---- Elara's character, open to her campaign. The amulet everyone sees, with an own name and weight
  // on her copy; a letter only she sees; a reliquary only the DM sees, owned by nobody here ----
  const brannoc = await create('character', CHARACTER, [heart]);
  await api(dm, 'entity.setOwner', { id: brannoc, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id: brannoc, audience: ALL });
  const amulet = await create('item', AMULET);
  await api(dm, 'entity.setVisibility', { id: amulet, audience: ALL });
  await api(dm, 'entity.setField', { id: amulet, fieldId: 'weight', value: 2 });
  const letter = await create('item', LETTER);
  await api(dm, 'entity.setVisibility', { id: letter, audience: { all: false, players: [elaraId], parties: [] } });
  const reliquary = await create('item', RELIQUARY);
  await api(dm, 'entity.setVisibility', { id: reliquary, audience: DM_ONLY });
  for (const id of [amulet, letter]) await api(dm, 'entity.link', { fromId: brannoc, kind: 'owns', toId: id, data: { quantity: 1 } });
  const links = await api<{ id: string; kind: string; other: { id: string } }[]>(dm, 'entity.links', { id: brannoc }, true);
  const amuletLink = links.find((l) => l.kind === 'owns' && l.other.id === amulet)!.id;
  await api(dm, 'entity.updateLink', { linkId: amuletLink, data: { overrides: { name: OWN_NAME, values: { weight: 1.5 } } } });

  const inventory = `/s/${systemId}/characters/${brannoc}/inventory`;
  const itemPage = `/s/${systemId}/items/${amulet}`;
  const sheet = (page: Page) => page.locator('[data-inventory]');
  const row = (page: Page, name: string) => sheet(page).locator(`li[data-link="${name}"]`);
  const panel = (page: Page) => page.locator('[data-side-panel]');
  const openAmulet = async (page: Page) => {
    await row(page, AMULET).locator(`[data-panel-link="${amulet}"]`).click();
    await expect(panel(page)).toHaveAttribute('data-side-panel', amulet);
    await expect(page).toHaveURL(new RegExp(`/inventory\\?open=${amulet}$`));
    await expect(panel(page).locator('[data-entity-name]')).toHaveText(AMULET);
  };

  // ---- The owner on PC: the item opens in the panel, with the copy's own name and value on top ----
  const elaraContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(inventory);
  const link = row(elara, AMULET).locator(`[data-panel-link="${amulet}"]`);
  await expect(link).toHaveText(OWN_NAME);
  // The link keeps the address of the item's page, for a new tab.
  await expect(link).toHaveAttribute('href', itemPage);
  await openAmulet(elara);
  await expect(panel(elara).locator('[data-panel-copy-name]')).toHaveText(OWN_NAME);
  await expect(panel(elara).locator('[data-panel-copy-value="weight"]')).toContainText('1.5');
  await expect(panel(elara).locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(panel(elara).getByRole('link', { name: 'Open the full page', exact: true })).toHaveAttribute('href', itemPage);
  // The sheet stays: the panel stands beside the inventory table, not over it, and the counters still work.
  const table = (await sheet(elara).locator('ul').first().boundingBox())!;
  const side = (await panel(elara).boundingBox())!;
  expect(table.x + table.width).toBeLessThanOrEqual(side.x + 1);
  expect(side.x + side.width).toBeGreaterThan(1270);
  await row(elara, AMULET).getByRole('button', { name: `More ${AMULET}` }).click();
  await expect(row(elara, AMULET)).toHaveAttribute('data-quantity', '2');
  await expect(panel(elara)).toBeVisible();
  await elara.screenshot({ path: path.join(shots, 'i3-side-panel-pc.png') });

  // Escape closes it, and the address goes back to the sheet.
  await elara.keyboard.press('Escape');
  await expect(panel(elara)).toHaveCount(0);
  await expect(elara).toHaveURL(new RegExp(`${inventory}$`));
  await expect(sheet(elara)).toBeVisible();

  // Back closes it.
  await openAmulet(elara);
  await elara.goBack();
  await expect(panel(elara)).toHaveCount(0);
  await expect(elara).toHaveURL(new RegExp(`${inventory}$`));
  await expect(sheet(elara)).toBeVisible();

  // A reload keeps it; the close button closes it.
  await openAmulet(elara);
  await elara.reload();
  await expect(panel(elara)).toHaveAttribute('data-side-panel', amulet);
  await expect(panel(elara).locator('[data-entity-name]')).toHaveText(AMULET);
  await expect(panel(elara).locator('[data-panel-copy-name]')).toHaveText(OWN_NAME);
  await panel(elara).getByRole('button', { name: 'Close the side panel', exact: true }).click();
  await expect(panel(elara)).toHaveCount(0);
  await expect(elara).toHaveURL(new RegExp(`${inventory}$`));

  // An item she may not see: the usual text in the panel and nothing more.
  await elara.goto(`${inventory}?open=${reliquary}`);
  await expect(panel(elara)).toContainText('does not exist or is hidden from you');
  await expect(panel(elara).locator('[data-entity-name]')).toHaveCount(0);
  await expect(panel(elara).locator('[data-panel-full]')).toHaveCount(0);
  expect(await elara.content()).not.toContain(RELIQUARY);

  // ---- The owner on a phone: the panel covers the screen and closes ----
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const phone = await phoneContext.newPage();
  await login(phone, 'elara', 'elara-password');
  await phone.goto(inventory);
  await openAmulet(phone);
  const cover = (await panel(phone).boundingBox())!;
  expect(cover.x).toBeLessThanOrEqual(0);
  expect(cover.width).toBeGreaterThanOrEqual(389);
  expect(cover.height).toBeGreaterThanOrEqual(799);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.screenshot({ path: path.join(shots, 'i3-side-panel-phone.png') });
  await panel(phone).getByRole('button', { name: 'Close the side panel', exact: true }).click();
  await expect(panel(phone)).toHaveCount(0);
  await expect(row(phone, AMULET)).toBeVisible();

  // ---- The DM may edit the item: Edit inside the panel changes the library item there ----
  await dm.goto(inventory);
  await openAmulet(dm);
  await panel(dm).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(panel(dm).locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const weight = panel(dm).locator('div.match-target', { hasText: 'Weight (lb)' }).locator('input').first();
  await weight.fill('3');
  await weight.press('Enter');
  await expect.poll(async () => (await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id: amulet }, true)).values.weight).toBe(3);
  await panel(dm).getByRole('button', { name: 'Done', exact: true }).click();
  await expect(panel(dm).locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  // The sheet behind is still on the inventory, in Read mode.
  await expect(dm).toHaveURL(new RegExp(`/inventory\\?open=${amulet}$`));
  await expect(dm.locator('[data-editor]').first()).toHaveAttribute('data-editor', 'read');

  // ---- Another player opens the address of an item hidden from her: nothing of it arrives ----
  const miraContext = await browser.newContext();
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  await mira.goto(`${inventory}?open=${letter}`);
  await expect(mira.locator('[data-editor]').first()).toBeVisible();
  await expect(mira.getByText('Loading…')).toHaveCount(0);
  await expect(mira.locator('[data-side-panel] [data-entity-name]')).toHaveCount(0);
  await expect(mira.locator('[data-panel-copy]')).toHaveCount(0);
  expect(await mira.content()).not.toContain(LETTER);
  expect((await mira.request.get(`/trpc/entity.get?input=${encodeURIComponent(JSON.stringify({ id: letter }))}`)).ok()).toBe(false);

  await dmContext.close();
  await elaraContext.close();
  await phoneContext.close();
  await miraContext.close();
});

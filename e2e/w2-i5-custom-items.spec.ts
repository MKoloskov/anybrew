import { expect, test, type Page } from '@playwright/test';

// One-off items of a character (task I5). Runs after phase0.spec.ts in the same database: the DM "dm",
// Elara and Mira (both Heart of Anauroch) exist. Everything this test makes carries "(I5)" in its name.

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
const CHARACTER = 'Wren Halloway (I5)';
const LETTER = 'Sealed Letter (I5)';
const LIBRARY = 'Brass Lantern (I5)';

test('one-off items: the owner adds one on a phone, the DM sees it apart, another player sees nothing', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const create = async (typeKey: string, name: string, campaignIds: string[] = []) =>
    (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name, campaignIds })).id;

  // Elara's character, open to her campaign; one library item that everyone sees.
  const wren = await create('character', CHARACTER, [heart]);
  await api(dm, 'entity.setOwner', { id: wren, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id: wren, audience: ALL });
  const lantern = await create('item', LIBRARY);
  await api(dm, 'entity.setVisibility', { id: lantern, audience: ALL });
  const inventory = `/s/${systemId}/characters/${wren}/inventory`;
  const row = (page: Page, name: string) => page.locator(`li[data-link="${name}"]`);

  // ---- The owner on a phone: add a one-off item in Edit mode, then change its quantity ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  elara.on('dialog', (d) => d.accept());
  await login(elara, 'elara', 'elara-password');
  await elara.goto(inventory);
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const items = elara.locator('[data-links="Items"]');
  await items.getByRole('button', { name: '+ One-off item' }).click();
  await items.getByLabel('One-off item name').fill(LETTER);
  await items.getByLabel('One-off item quantity').fill('2');
  await items.getByRole('button', { name: 'Add one-off item', exact: true }).click();
  await expect(row(elara, LETTER)).toHaveAttribute('data-quantity', '2');
  await expect(row(elara, LETTER)).toHaveAttribute('data-one-off', 'yes');
  await expect(row(elara, LETTER).locator('[data-one-off-mark]')).toHaveText('one-off');
  await row(elara, LETTER).getByRole('button', { name: `More ${LETTER}` }).click();
  await expect(row(elara, LETTER)).toHaveAttribute('data-quantity', '3');
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // It is not offered for any character: the "+ Add item" choice lists the library item only.
  await items.getByRole('button', { name: '+ Add item' }).click();
  const choice = items.getByLabel('Items to add');
  await expect(choice.locator('option', { hasText: LIBRARY })).toHaveCount(1);
  await expect(choice.locator('option', { hasText: LETTER })).toHaveCount(0);

  // ---- The DM: the Items tab lists it under "One-off items", not among the library items ----
  await dm.goto(`/s/${systemId}/items`);
  const oneOff = dm.locator('[data-one-off-items]');
  await expect(oneOff.getByRole('heading', { name: 'One-off items' })).toBeVisible();
  await expect(oneOff.locator(`li[data-entity="${LETTER}"]`)).toHaveCount(1);
  await expect(dm.locator(`li[data-entity="${LIBRARY}"]`)).toHaveCount(1);
  await expect(dm.locator('[data-one-off-items] li[data-entity]', { hasText: LIBRARY })).toHaveCount(0);
  await oneOff.getByRole('link', { name: LETTER }).click();
  await expect(dm.locator('[data-one-off-note]')).toBeVisible();
  await expect(dm.getByRole('button', { name: 'Make a library item' })).toBeVisible();

  // ---- Another player of the campaign sees nothing of it ----
  const miraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  await mira.goto(`/s/${systemId}/items`);
  await expect(mira.locator(`li[data-entity="${LIBRARY}"]`)).toHaveCount(1);
  await expect(mira.locator('[data-one-off-items]')).toHaveCount(0);
  expect(await mira.content()).not.toContain(LETTER);
  const listed = await api<{ name: string }[]>(mira, 'entity.list', { systemId, typeKey: 'item' }, true);
  expect(listed.map((e) => e.name)).not.toContain(LETTER);
  await mira.goto(inventory);
  await expect(mira.locator('[data-editor]')).toBeVisible();
  await expect(mira.locator('li[data-link]')).toHaveCount(0);
  expect(await mira.content()).not.toContain(LETTER);

  // ---- The owner removes it: the item is deleted, and the DM finds it under the deleted ones ----
  await row(elara, LETTER).getByRole('button', { name: `Remove ${LETTER}` }).click();
  await expect(row(elara, LETTER)).toHaveCount(0);
  const deleted = await api<{ name: string }[]>(dm, 'entity.listDeleted', { systemId }, true);
  expect(deleted.map((e) => e.name)).toContain(LETTER);

  await dmContext.close();
  await elaraContext.close();
  await miraContext.close();
});

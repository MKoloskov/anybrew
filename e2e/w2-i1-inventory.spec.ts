import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The inventory on the character sheet (task I1). Runs after phase0.spec.ts and u2-character-list.spec.ts
// in the same database: the DM "dm", Elara and Mira (both Heart of Anauroch) exist. Everything this
// test makes carries "(I1)" in its name, so no other test meets it.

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
const CHARACTER = 'Corin Ashvale (I1)';
const STAFF = 'Ashwood Staff (I1)';
const DAGGER = 'Moonsilver Dagger (I1)';

/** Adds an item from the library in Edit mode, as "+ Add item" always did. */
async function addItem(page: Page, name: string, quantity: string) {
  const items = page.locator('[data-links="Items"]');
  await items.getByRole('button', { name: '+ Add item' }).click();
  await items.getByLabel('Items to add').selectOption({ label: name });
  await items.getByLabel('Quantity', { exact: true }).fill(quantity);
  await items.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(items.locator(`li[data-link="${name}"]`)).toHaveAttribute('data-quantity', quantity);
  await items.getByRole('button', { name: 'Done', exact: true }).click();
}

/** Sets container, note and an own name of one item in Edit mode. */
async function describeCopy(page: Page, name: string, container: string, note: string, ownName: string) {
  const row = page.locator(`li[data-link="${name}"]`);
  await row.getByLabel(`Container of ${name}`).fill(container);
  await row.getByLabel(`Container of ${name}`).press('Enter');
  await expect(page.locator(`li[data-link="${name}"]`)).toHaveAttribute('data-container', container);
  await expect(page.locator(`div[data-container="${container}"]`)).toContainText(container);
  await page.locator(`li[data-link="${name}"]`).getByLabel(`Notes on ${name}`).fill(note);
  await page.locator(`li[data-link="${name}"]`).getByLabel(`Notes on ${name}`).press('Enter');
  await page.locator(`li[data-link="${name}"]`).getByRole('button', { name: 'This copy…' }).click();
  const form = page.locator(`li[data-link="${name}"] [data-own-copy-form]`);
  await form.getByLabel('Own name', { exact: true }).fill(ownName);
  await form.getByRole('button', { name: 'Save this copy' }).click();
  await expect(page.locator(`li[data-link="${name}"]`)).toHaveAttribute('data-own-name', ownName);
  await expect(page.locator(`li[data-link="${name}"]`).getByRole('link', { name: ownName })).toBeVisible();
  await expect(page.locator(`li[data-link="${name}"] [data-own-copy]`)).toHaveText('this copy');
}

test('inventory: quantity, marks, container, notes and an own name; other players see none of it', async ({ browser }) => {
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

  // ---- Elara's character, open to her campaign; two items of the library that everyone sees ----
  const corin = await create('character', CHARACTER, [heart]);
  await api(dm, 'entity.setOwner', { id: corin, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id: corin, audience: ALL });
  for (const name of [STAFF, DAGGER]) {
    const id = await create('item', name);
    await api(dm, 'entity.setVisibility', { id, audience: ALL });
    await api(dm, 'entity.setField', { id, fieldId: 'weight', value: 4 });
  }
  const inventory = `/s/${systemId}/characters/${corin}/inventory`;
  const row = (page: Page, name: string) => page.locator(`li[data-link="${name}"]`);

  // ---- The DM: add the staff, count it up, equip it, put it in a bag, a note and its own name ----
  await dm.goto(inventory);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await addItem(dm, STAFF, '1');
  await row(dm, STAFF).getByRole('button', { name: `More ${STAFF}` }).click();
  await expect(row(dm, STAFF)).toHaveAttribute('data-quantity', '2');
  await row(dm, STAFF).getByLabel(`Equipped: ${STAFF}`).click();
  await expect(row(dm, STAFF)).toHaveAttribute('data-equipped', 'yes');
  await describeCopy(dm, STAFF, 'Backpack (I1)', 'Carved with runes', 'Emberwood (I1)');
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  // Read mode shows the note; the library item keeps its own name.
  await expect(row(dm, STAFF).locator('[data-note]')).toHaveText('Carved with runes');
  await dm.screenshot({ path: path.join(shots, 'i1-inventory-dm.png'), fullPage: true });

  const owned = async (page: Page, name: string) =>
    (await api<{ kind: string; data: Record<string, unknown>; other: { name: string } }[]>(page, 'entity.links', { id: corin }, true)).find(
      (l) => l.kind === 'owns' && l.other.name === name,
    )?.data;
  await expect.poll(() => owned(dm, STAFF)).toEqual({
    quantity: 2,
    equipped: true,
    container: 'Backpack (I1)',
    note: 'Carved with runes',
    overrides: { name: 'Emberwood (I1)' },
  });

  // ---- The owner on a phone: add the dagger, then counters while reading, the rest in Edit ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  elara.on('dialog', (d) => d.accept());
  await login(elara, 'elara', 'elara-password');
  await elara.goto(inventory);
  await expect(row(elara, STAFF)).toHaveAttribute('data-own-name', 'Emberwood (I1)');
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await addItem(elara, DAGGER, '1');
  await elara.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await row(elara, DAGGER).getByRole('button', { name: `More ${DAGGER}` }).click();
  await row(elara, DAGGER).getByRole('button', { name: `More ${DAGGER}` }).click();
  await expect(row(elara, DAGGER)).toHaveAttribute('data-quantity', '3');
  await row(elara, DAGGER).getByLabel(`Equipped: ${DAGGER}`).click();
  await expect(row(elara, DAGGER)).toHaveAttribute('data-equipped', 'yes');
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await describeCopy(elara, DAGGER, 'Belt (I1)', 'A gift from the elders', 'Starfang (I1)');
  // Nothing on the page is wider than the phone.
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'i1-inventory-owner-phone.png'), fullPage: true });
  await expect.poll(() => owned(elara, DAGGER)).toEqual({
    quantity: 3,
    equipped: true,
    container: 'Belt (I1)',
    note: 'A gift from the elders',
    overrides: { name: 'Starfang (I1)' },
  });

  // ---- The DM sees her change in the History, in words, and can undo it ----
  await dm.goto(`/s/${systemId}/characters/${corin}/basic`);
  await dm.getByRole('button', { name: 'History', exact: true }).click();
  const change = dm.locator('[data-history] > div', { hasText: `changed “${DAGGER}”: own name (none) → Starfang (I1)` });
  await expect(change).toHaveCount(1);
  await expect(dm.locator('[data-history] > div', { hasText: `changed “${STAFF}”: quantity 1 → 2` })).toHaveCount(1);
  await change.getByRole('button', { name: 'Undo this' }).click();
  await expect.poll(async () => (await owned(dm, DAGGER))?.overrides).toBeUndefined();
  await expect(dm.locator('[data-history] > div', { hasText: `changed “${DAGGER}”: own name Starfang (I1) → (none)` })).toHaveCount(1);

  // ---- Another player of the campaign sees the character, but nothing of its inventory ----
  const miraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  await mira.goto(inventory);
  await expect(mira.locator('[data-editor]')).toBeVisible();
  await expect(mira.locator('[data-inventory]')).toHaveCount(0);
  await expect(mira.locator('li[data-link]')).toHaveCount(0);
  expect(await mira.content()).not.toContain('Starfang');
  expect(await api(mira, 'entity.links', { id: corin }, true)).toEqual([]);

  await dmContext.close();
  await elaraContext.close();
  await miraContext.close();
});

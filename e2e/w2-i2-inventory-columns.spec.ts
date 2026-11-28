import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Columns of item fields in the inventory, the carried weight and encumbrance (tasks I2 and I4).
// Runs after phase0.spec.ts in the same database: the DM "dm", Elara and Mira (Heart of Anauroch)
// exist. Everything this test makes carries "(I2)" in its name, so no other test meets it. The
// column choice is one for the whole System, so the test sets it back to none at the end.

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
const CHARACTER = 'Brannoc Ironvale (I2)';
const ANVIL = 'Iron Anvil (I2)';
const LANTERN = 'Traveller Lantern (I2)';
const TOKEN = 'Feather Token (I2)';
const PACK = 'Pack (I2)';

test('inventory columns, carried weight and encumbrance, for the DM on a PC and the owner on a phone', async ({ browser }) => {
  const dmContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const create = async (typeKey: string, name: string, campaignIds: string[] = []) =>
    (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name, campaignIds })).id;
  const set = (id: string, fieldId: string, value: unknown) => api(dm, 'entity.setField', { id, fieldId, value });

  // ---- Elara's character with Strength 10: encumbered over 50 lb, heavily over 100, at most 150 ----
  const brannoc = await create('character', CHARACTER, [heart]);
  await api(dm, 'entity.setOwner', { id: brannoc, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id: brannoc, audience: ALL });
  await set(brannoc, 'str', 10);

  // ---- Three library items: an anvil (30 lb), a lantern (2 lb) and a token without a weight ----
  const items: Record<string, string> = {};
  for (const [name, values] of [
    [ANVIL, { weight: 30, value: 50, scarcity: 'common', itype: 'Tool' }],
    [LANTERN, { weight: 2, scarcity: 'uncommon', itype: 'Gear' }],
    [TOKEN, { scarcity: 'rare', itype: 'Wondrous' }],
  ] as const) {
    const id = await create('item', name);
    items[name] = id;
    await api(dm, 'entity.setVisibility', { id, audience: ALL });
    for (const [fieldId, value] of Object.entries(values)) await set(id, fieldId, value);
  }
  await api(dm, 'entity.link', { fromId: brannoc, kind: 'owns', toId: items[ANVIL], data: { quantity: 1 } });
  await api(dm, 'entity.link', { fromId: brannoc, kind: 'owns', toId: items[LANTERN], data: { quantity: 2, container: PACK } });
  await api(dm, 'entity.link', { fromId: brannoc, kind: 'owns', toId: items[TOKEN], data: { quantity: 1, container: PACK } });

  const inventory = `/s/${systemId}/characters/${brannoc}/inventory`;
  const row = (page: Page, name: string) => page.locator(`li[data-link="${name}"]`);
  const carried = (page: Page) => page.locator('[data-carried]');
  const subtotal = (page: Page) => page.locator(`div[data-container="${PACK}"] [data-subtotal]`);

  // ---- The DM chooses Weight, Scarcity and Type as columns ----
  await dm.goto(inventory);
  await expect(row(dm, ANVIL)).toBeVisible();
  await dm.getByRole('button', { name: 'Columns…', exact: true }).click();
  const chooser = dm.locator('[data-inventory-columns]');
  for (const label of ['Weight', 'Scarcity', 'Type']) {
    await chooser.getByLabel(label, { exact: true }).check();
    await expect(chooser.getByLabel(label, { exact: true })).toBeChecked();
  }
  await expect.poll(async () => (await api<{ inventoryColumns: string[] }>(dm, 'system.get', { systemId }, true)).inventoryColumns).toEqual([
    'weight',
    'scarcity',
    'itype',
  ]);
  for (const key of ['weight', 'scarcity', 'itype']) await expect(dm.locator(`[data-column="${key}"]`)).toBeVisible();
  await expect(dm.locator('[data-column="value"]')).toHaveCount(0);
  await expect(row(dm, ANVIL).locator('[data-cell="weight"]')).toHaveText('30');
  await expect(row(dm, ANVIL).locator('[data-cell="scarcity"]')).toHaveText('Common');
  await expect(row(dm, ANVIL).locator('[data-cell="itype"]')).toHaveText('Tool');
  await expect(row(dm, LANTERN).locator('[data-cell="scarcity"]')).toHaveText('Uncommon');
  await expect(row(dm, TOKEN).locator('[data-cell="weight"]')).toHaveText('–');
  // On a wide screen the values are columns, not the line under the name.
  await expect(row(dm, ANVIL).locator('[data-phone-columns]')).toBeHidden();

  // ---- The total and the subtotal of the pack: 30 + 2 × 2 = 34 lb; the token has no weight ----
  await expect(carried(dm)).toHaveAttribute('data-carried', '34');
  await expect(carried(dm)).toHaveAttribute('data-missing', '1');
  await expect(carried(dm).locator('[data-no-weight]')).toHaveText('1 item has no weight');
  await expect(subtotal(dm)).toHaveAttribute('data-subtotal', '4');
  await expect(carried(dm)).toHaveAttribute('data-encumbrance', 'light');
  await expect(carried(dm).locator('[data-encumbrance-state]')).toHaveText('Not encumbered');

  // ---- A third lantern: the subtotal and the total follow the quantity ----
  await row(dm, LANTERN).getByRole('button', { name: `More ${LANTERN}` }).click();
  await expect(row(dm, LANTERN)).toHaveAttribute('data-quantity', '3');
  await expect(subtotal(dm)).toHaveAttribute('data-subtotal', '6');
  await expect(carried(dm)).toHaveAttribute('data-carried', '36');

  // ---- This anvil weighs 60 lb: its own weight shows and counts, and Brannoc is encumbered ----
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await row(dm, ANVIL).getByRole('button', { name: 'This copy…' }).click();
  const form = row(dm, ANVIL).locator('[data-own-copy-form]');
  await form.getByLabel('Own Weight (lb)', { exact: true }).fill('60');
  await form.getByRole('button', { name: 'Save this copy' }).click();
  await expect(row(dm, ANVIL).locator('[data-cell="weight"]')).toHaveText('60');
  await expect(carried(dm)).toHaveAttribute('data-carried', '66');
  await expect(carried(dm)).toHaveAttribute('data-encumbrance', 'encumbered');
  await expect(carried(dm).locator('[data-encumbrance-state]')).toHaveText('Encumbered');
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');

  // ---- A second anvil: 126 lb is over 100, heavily encumbered ----
  await row(dm, ANVIL).getByRole('button', { name: `More ${ANVIL}` }).click();
  await expect(row(dm, ANVIL)).toHaveAttribute('data-quantity', '2');
  await expect(carried(dm)).toHaveAttribute('data-carried', '126');
  await expect(carried(dm)).toHaveAttribute('data-encumbrance', 'heavy');
  await expect(carried(dm).locator('[data-encumbrance-state]')).toHaveText('Heavily encumbered');
  await dm.screenshot({ path: path.join(shots, 'i2-inventory-columns-dm.png'), fullPage: true });

  // ---- The DM hides the lantern's scarcity from players ----
  await api(dm, 'entity.setFieldVisibility', { id: items[LANTERN], nodeId: 'scarcity', audience: DM_ONLY });

  // ---- The owner on a phone: the values are a line under the name; no column panel for her ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(inventory);
  await expect(row(elara, ANVIL)).toBeVisible();
  await expect(elara.getByRole('button', { name: 'Columns…', exact: true })).toHaveCount(0);
  await expect(elara.locator('[data-column="weight"]')).toBeHidden();
  await expect(row(elara, ANVIL).locator('[data-cell="weight"]')).toBeHidden();
  await expect(row(elara, ANVIL).locator('[data-phone-cell="weight"]')).toHaveText('Weight 60');
  await expect(row(elara, ANVIL).locator('[data-phone-cell="scarcity"]')).toContainText('Scarcity Common');
  await expect(row(elara, ANVIL).locator('[data-phone-cell="itype"]')).toContainText('Type Tool');
  // A field hidden from her gives her no value, on the page or from the server.
  await expect(row(elara, LANTERN).locator('[data-phone-cell="itype"]')).toContainText('Type Gear');
  await expect(row(elara, LANTERN).locator('[data-phone-cell="scarcity"]')).toHaveCount(0);
  const lanternLink = (await api<{ other: { name: string; item?: Record<string, unknown> } }[]>(elara, 'entity.links', { id: brannoc }, true)).find(
    (l) => l.other.name === LANTERN,
  )!;
  expect(lanternLink.other.item).toEqual({ weight: 2, itype: 'Gear' });
  await expect(carried(elara)).toHaveAttribute('data-carried', '126');
  await expect(carried(elara).locator('[data-encumbrance-state]')).toHaveText('Heavily encumbered');
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'i2-inventory-columns-owner-phone.png'), fullPage: true });

  // ---- She puts one anvil down: back under 100 lb, encumbered ----
  await row(elara, ANVIL).getByRole('button', { name: `Fewer ${ANVIL}` }).click();
  await expect(row(elara, ANVIL)).toHaveAttribute('data-quantity', '1');
  await expect(carried(elara)).toHaveAttribute('data-carried', '66');
  await expect(carried(elara)).toHaveAttribute('data-encumbrance', 'encumbered');
  await expect(carried(elara).locator('[data-encumbrance-state]')).toHaveText('Encumbered');

  // ---- Back to no columns, as the System was before ----
  await api(dm, 'system.setInventoryColumns', { systemId, columns: [] });

  await dmContext.close();
  await elaraContext.close();
});

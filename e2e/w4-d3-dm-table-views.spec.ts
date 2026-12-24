import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Saved views (D3) and bulk actions (D4) of the DM summary table.
// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// Everything this test makes carries "(D3)" in its name, and the list is narrowed to it by the name
// search (which is no part of a view), so the characters of other tests do not matter. The saved view
// is one for the whole System, so the test deletes it at the end and the start views come back.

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
const FIGHTER = 'Brannoc Hale (D3)';
const ARCHER = 'Wren Ashdown (D3)';

type View = { id: string; name: string; start: boolean; columns: string[] };

test('DM table: a saved view "Combat" survives a reload; 3 hit points taken from two ticked characters reach the sheet', async ({ browser }) => {
  test.setTimeout(120_000);
  const dmContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  // ---- Two characters with hit points ----
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const create = async (name: string, values: Record<string, unknown>) => {
    const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name, campaignIds: [] });
    await api(dm, 'entity.setVisibility', { id, audience: ALL });
    for (const [fieldId, value] of Object.entries(values)) await api(dm, 'entity.setField', { id, fieldId, value });
    return id;
  };
  const fighter = await create(FIGHTER, { hp: 20, hp_max: 20, ac: 16 });
  const archer = await create(ARCHER, { hp: 15, hp_max: 15, ac: 14 });
  const valuesOf = async (id: string) => (await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id }, true)).values;
  const views = async () => (await api<{ views: View[] }>(dm, 'dmTable.get', { systemId }, true)).views;

  // ---- The table of the two, without a view at first ----
  await dm.goto(`/s/${systemId}/characters`);
  await dm.getByLabel('Search characters').fill('(D3)');
  await expect(dm.locator('li[data-entity]')).toHaveCount(2);
  await dm.locator('[data-view="table"]').click();
  const table = dm.locator('[data-dm-table]');
  await expect(table.locator('tr[data-row-id]')).toHaveCount(2);
  const choice = dm.getByLabel('Table view', { exact: true });
  await expect(choice).toHaveValue('');

  // ---- Save the table as the view "Combat" ----
  await dm.getByRole('button', { name: 'Save as new view…', exact: true }).click();
  await dm.getByLabel('View name', { exact: true }).fill('Combat');
  await dm.getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(dm.locator('[data-view-form]')).toHaveCount(0);
  let combat: View | undefined;
  await expect.poll(async () => (combat = (await views()).find((v) => v.name === 'Combat' && !v.start))).toBeTruthy();
  expect(combat!.columns).toContain('hp');
  await expect(choice).toHaveValue(combat!.id);
  await expect(dm.locator('[data-view-changed]')).toHaveCount(0);

  // ---- After a reload the view is still chosen, and the two rows are there ----
  await dm.reload();
  await expect(choice).toHaveValue(combat!.id);
  await expect(choice.locator('option:checked')).toHaveText('View: Combat');
  await expect(table.locator('tr[data-row-id]')).toHaveCount(2);
  const row = (name: string) => table.locator(`tr[data-entity="${name}"]`);
  const cell = (name: string, key: string) => row(name).locator(`[data-cell="${key}"]`);
  await expect(cell(FIGHTER, 'hp').locator('input')).toHaveValue('20');

  // ---- The fighter's sheet is open in a second tab ----
  const sheet = await dmContext.newPage();
  await sheet.goto(`/s/${systemId}/characters/${fighter}/stats`);
  await expect(sheet.locator('label', { hasText: 'Current HP' }).first()).toContainText('20');

  // ---- Tick both, take 3 hit points from each ----
  await expect(dm.locator('[data-bulk-bar]')).toHaveCount(0);
  await row(FIGHTER).locator('[data-tick]').check();
  await row(ARCHER).locator('[data-tick]').check();
  const bar = dm.locator('[data-bulk-bar]');
  await expect(bar.locator('[data-bulk-count]')).toHaveText('2 ticked');
  await expect(dm.locator('[data-tick-all]')).toBeChecked();
  await bar.getByLabel('Bulk column', { exact: true }).selectOption('hp');
  await bar.getByLabel('Bulk action', { exact: true }).selectOption('change');
  await bar.getByLabel('Bulk value', { exact: true }).fill('-3');
  await bar.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(bar.locator('[data-bulk-result]')).toHaveText('2 changed');
  await expect.poll(async () => (await valuesOf(fighter)).hp).toBe(17);
  await expect.poll(async () => (await valuesOf(archer)).hp).toBe(12);
  await expect(cell(FIGHTER, 'hp').locator('input')).toHaveValue('17');
  await expect(cell(ARCHER, 'hp').locator('input')).toHaveValue('12');
  await dm.screenshot({ path: path.join(shots, 'd3-dm-table-views.png'), fullPage: true });

  // ---- The open sheet follows, and its History has the change, to be undone ----
  await expect(sheet.locator('label', { hasText: 'Current HP' }).first()).toContainText('17', { timeout: 20_000 });
  await sheet.goto(`/s/${systemId}/characters/${fighter}/basic`);
  await sheet.getByRole('button', { name: 'History', exact: true }).click();
  await expect(sheet.locator('[data-history] > div', { hasText: 'changed Current HP: 20 → 17' })).toHaveCount(1);

  // ---- On a phone the bulk bar wraps inside the page ----
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const phone = await phoneContext.newPage();
  await login(phone, 'dm', 'dm-password');
  await phone.goto(`/s/${systemId}/characters/table`);
  await phone.getByLabel('Search characters').fill('(D3)');
  await phone.locator(`[data-dm-table] tr[data-entity="${FIGHTER}"] [data-tick]`).check();
  await expect(phone.locator('[data-bulk-bar]')).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.screenshot({ path: path.join(shots, 'd3-dm-table-bulk-phone.png'), fullPage: true });

  // ---- A player has none of it: the server refuses the views and the bulk action ----
  const elaraContext = await browser.newContext();
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  const refused = await elara.request.post('/trpc/dmTable.bulk', { data: { systemId, ids: [fighter], column: 'hp', action: { kind: 'change', by: -3 } } });
  expect(refused.status()).toBe(403);
  const noSave = await elara.request.post('/trpc/dmTable.saveView', { data: { systemId, view: { name: 'Mine', columns: ['hp'], filters: { tab: 'all', tags: [], campaign: '', noOwner: false } } } });
  expect(noSave.status()).toBe(403);
  expect((await valuesOf(fighter)).hp).toBe(17);

  // ---- The System as it was: the view is deleted (with no other saved view, the start views come back) ----
  await api(dm, 'dmTable.deleteView', { systemId, id: combat!.id });
  expect((await views()).some((v) => v.id === combat!.id)).toBe(false);

  for (const c of [dmContext, phoneContext, elaraContext]) await c.close();
});

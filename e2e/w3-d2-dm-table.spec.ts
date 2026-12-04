import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The DM summary table of the Characters page (task D2).
// Runs after phase0.spec.ts in the same database: the DM "dm" and Elara (Heart of Anauroch) exist.
// Everything this test makes carries "(D2)" in its name, and the list is narrowed to it by the name
// search, so the characters of other tests do not matter. The column choice is one for the whole
// System, so the test sets it back to the default at the end.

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
const CASTER = 'Kestrel Vane (D2)';
const GUARD = 'Old Mott (D2)';
const DEFAULT = ['level', 'hp', 'hp_max', 'ac', 'str', 'dex', 'con', 'int', 'wis', 'cha'];

test('DM summary table: columns, cells that edit the sheet, empty cells, no table for a player', async ({ browser }) => {
  test.setTimeout(90_000);
  const dmContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  // ---- Two characters: a caster with the Spellcasting module, and a guard without it ----
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const create = async (name: string, values: Record<string, unknown>) => {
    const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name, campaignIds: [] });
    await api(dm, 'entity.setVisibility', { id, audience: ALL });
    for (const [fieldId, value] of Object.entries(values)) await api(dm, 'entity.setField', { id, fieldId, value });
    return id;
  };
  const caster = await create(CASTER, { level: 4, hp: 30, hp_max: 30, ac: 15, str: 12, hit_dice: { cur: 3, max: 4 } });
  await api(dm, 'entity.setModules', { id: caster, modules: ['spellcasting'] });
  await api(dm, 'entity.setField', { id: caster, fieldId: 'slots_1', value: { cur: 2, max: 3 } });
  const guard = await create(GUARD, { hp: 8, ac: 12 });
  const valuesOf = async (id: string) => (await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id }, true)).values;

  // ---- The DM switches the Characters page to the table; the address says so ----
  await dm.goto(`/s/${systemId}/characters`);
  await dm.getByLabel('Search characters').fill('(D2)');
  await expect(dm.locator('li[data-entity]')).toHaveCount(2);
  await dm.locator('[data-view="table"]').click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/characters/table$`));
  const table = dm.locator('[data-dm-table]');
  await expect(table).toBeVisible();
  await expect(dm.locator('[data-view="table"]')).toHaveAttribute('aria-pressed', 'true');
  // The same characters as the cards, in the same order: both are NPCs, alphabetical.
  await expect(table.locator('tr[data-row-id]')).toHaveCount(2);
  expect(await table.locator('tr[data-row-id]').evaluateAll((els) => els.map((el) => el.getAttribute('data-entity')))).toEqual([CASTER, GUARD]);
  // The default columns: level, hit points, armor class and the six abilities.
  expect(await table.locator('thead th[data-column]').evaluateAll((els) => els.map((el) => el.getAttribute('data-column')))).toEqual(DEFAULT);
  const row = (name: string) => table.locator(`tr[data-entity="${name}"]`);
  const cell = (name: string, key: string) => row(name).locator(`[data-cell="${key}"]`);
  await expect(cell(CASTER, 'hp').locator('input')).toHaveValue('30');
  await expect(cell(GUARD, 'ac').locator('input')).toHaveValue('12');

  // ---- Columns…: hit dice, spell slots of the 1st circle and the Strength modifier ----
  await dm.getByRole('button', { name: 'Columns…', exact: true }).click();
  const chooser = dm.locator('[data-dm-table-columns]');
  for (const key of ['hit_dice', 'slots_1', 'str_mod']) {
    await chooser.locator(`[data-column-option="${key}"]`).check();
    await expect(chooser.locator(`[data-chosen-column="${key}"]`)).toBeVisible();
  }
  await expect.poll(async () => (await api<{ columns: string[] }>(dm, 'dmTable.get', { systemId }, true)).columns).toEqual([
    ...DEFAULT,
    'hit_dice',
    'slots_1',
    'str_mod',
  ]);
  await dm.getByRole('button', { name: 'Columns…', exact: true }).click();
  await expect(chooser).toHaveCount(0);
  for (const key of ['hit_dice', 'slots_1', 'str_mod']) await expect(table.locator(`thead th[data-column="${key}"]`)).toBeVisible();

  // ---- A computed field is read-only; a field of a module the guard lacks is an empty cell ----
  await expect(cell(CASTER, 'str_mod')).toHaveText('+1');
  await expect(cell(CASTER, 'str_mod').locator('input')).toHaveCount(0);
  await expect(cell(CASTER, 'slots_1').locator('input')).toHaveCount(2);
  await expect(cell(GUARD, 'slots_1')).toHaveAttribute('data-missing', 'true');
  await expect(cell(GUARD, 'slots_1').locator('input, select, button')).toHaveCount(0);
  await expect(cell(GUARD, 'hit_dice').locator('input')).toHaveCount(2); // a base field: there, though empty

  // ---- A number: typed, Enter saves; the sheet's value follows ----
  const hp = cell(CASTER, 'hp').locator('input');
  await hp.click();
  await hp.fill('22');
  await hp.press('Enter');
  await expect.poll(async () => (await valuesOf(caster)).hp).toBe(22);
  await expect(cell(CASTER, 'hp')).toHaveAttribute('data-state', 'idle');

  // ---- A pool: the current hit dice, then the maximum, typed one after the other with Tab ----
  const current = cell(CASTER, 'hit_dice').locator('input').nth(0);
  const maximum = cell(CASTER, 'hit_dice').locator('input').nth(1);
  await current.click();
  await current.fill('1');
  await current.press('Tab'); // leaving the cell saves it, and Tab goes on to the maximum
  await expect(maximum).toBeFocused();
  await maximum.fill('5');
  await maximum.press('Tab');
  // Both changes arrive: the second is built on the first, not on the value the server sent before.
  await expect.poll(async () => (await valuesOf(caster)).hit_dice).toEqual({ cur: 1, max: 5 });
  await expect(cell(CASTER, 'hit_dice')).toHaveAttribute('data-state', 'idle');

  // ---- Escape gives the old value back, and nothing is saved ----
  const guardHp = cell(GUARD, 'hp').locator('input');
  await guardHp.click();
  await guardHp.fill('99');
  await guardHp.press('Escape');
  await expect(guardHp).toHaveValue('8');
  await dm.locator('h1', { hasText: 'Characters' }).click();
  await expect(cell(GUARD, 'hp')).toHaveAttribute('data-state', 'idle');
  expect((await valuesOf(guard)).hp).toBe(8);

  // ---- Ctrl and an arrow key move between cells ----
  await hp.click();
  await hp.press('Control+ArrowDown');
  await expect(guardHp).toBeFocused();
  await guardHp.press('Control+ArrowUp');
  await expect(hp).toBeFocused();
  await dm.screenshot({ path: path.join(shots, 'd2-dm-table.png'), fullPage: true });

  // ---- The sheet shows the same values, and its History the table's edits, to be undone ----
  await row(CASTER).getByRole('link', { name: CASTER }).click();
  await expect(dm.locator('[data-entity-name]')).toHaveText(CASTER);
  await dm.goto(`/s/${systemId}/characters/${caster}/stats`);
  // Current HP sits in the Hit Points row, as a labelled field of its own.
  await expect(dm.locator('label', { hasText: 'Current HP' }).first()).toContainText('22');
  await expect(dm.locator('[data-field="hit_dice"]').first()).toContainText('1 of 5');
  // The History is under the Sheet settings of Basic Info.
  await dm.goto(`/s/${systemId}/characters/${caster}/basic`);
  await dm.getByRole('button', { name: 'History', exact: true }).click();
  const hpChange = dm.locator('[data-history] > div', { hasText: 'changed Current HP: 30 → 22' });
  await expect(hpChange).toHaveCount(1);
  // The two edits of the pool, each one change of its own, the second built on the first.
  await expect(dm.locator('[data-history] > div', { hasText: 'changed Hit Dice: {"cur":3,"max":4} → {"cur":1,"max":4}' })).toHaveCount(1);
  await expect(dm.locator('[data-history] > div', { hasText: 'changed Hit Dice: {"cur":1,"max":4} → {"cur":1,"max":5}' })).toHaveCount(1);
  await hpChange.getByRole('button', { name: 'Undo this' }).click();
  await expect.poll(async () => (await valuesOf(caster)).hp).toBe(30);

  // ---- Back to the list: the table is remembered in this browser, and shows the undone value ----
  await dm.goto(`/s/${systemId}/characters`);
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/characters/table$`));
  await expect(cell(CASTER, 'hp').locator('input')).toHaveValue('30');
  // The cards are one click away, and the switch is remembered too.
  await dm.locator('[data-view="cards"]').click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/characters$`));
  await expect(dm.locator('li[data-entity]')).toHaveCount(2);
  await expect(table).toHaveCount(0);

  // ---- On a phone the table scrolls sideways inside its frame; the page itself does not ----
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const phone = await phoneContext.newPage();
  await login(phone, 'dm', 'dm-password');
  await phone.goto(`/s/${systemId}/characters/table`);
  await expect(phone.locator('[data-dm-table] tr[data-row-id]').first()).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await phone.screenshot({ path: path.join(shots, 'd2-dm-table-phone.png'), fullPage: true });

  // ---- A player: no switch, and the table address shows the cards; the server refuses the table ----
  const elaraContext = await browser.newContext();
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/characters/table`);
  await expect(elara.locator('[data-character-list]')).toBeVisible();
  await expect(elara.locator('li[data-entity]').first()).toBeVisible();
  await expect(elara.locator('[data-view]')).toHaveCount(0);
  await expect(elara.locator('[data-dm-table]')).toHaveCount(0);
  const refused = await elara.request.get(`/trpc/dmTable.get?input=${encodeURIComponent(JSON.stringify({ systemId }))}`);
  expect(refused.status()).toBe(403);

  // ---- Back to the default columns, as the System was before ----
  await api(dm, 'dmTable.setColumns', { systemId, columns: DEFAULT });

  for (const c of [dmContext, phoneContext, elaraContext]) await c.close();
});

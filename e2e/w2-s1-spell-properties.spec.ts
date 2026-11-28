import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// S1: the owner's spell properties. The DM sets a school, several classes and a casting time on a
// spell, reads them back, filters the Spells table by school and files its folders by school; a
// player on a phone does not get the DM's three working notes.
// Other files add spells too, so every check looks only at the spells this file makes (their names start with "S1 ").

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

const PRISM = 'S1 Prism Lance';
const GRAVE = 'S1 Grave Murmur';
const QUIET = 'S1 Quiet Ward';
const SECRET_PATH = 'S1-vault/Spells/Prism-Lance.md';

/** The names of this file's spells in the table, in the order shown. */
const ours = (table: Locator) =>
  table
    .locator('tbody tr')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-spell')).filter((n): n is string => !!n && n.startsWith('S1 ')));

test('spell properties: the DM sets school, classes and casting time, filters and files by school; a player does not get the DM-only notes', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const create = async (name: string) => (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'spell', name })).id;
  const set = (id: string, fieldId: string, value: unknown) => api(dm, 'entity.setField', { id, fieldId, value });
  const valuesOf = async (id: string) => (await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id }, true)).values;

  const prism = await create(PRISM);
  await set(prism, 'circle', 2);
  await set(prism, 'imported_from', SECRET_PATH);
  const grave = await create(GRAVE);
  await set(grave, 'school', 'Necromancy');
  await set(grave, 'available_to', ['Warlock']);
  await create(QUIET);

  // ---- DM: the spell page, in Edit ----
  await dm.goto(`/s/${systemId}/spells/${prism}`);
  const editor = dm.locator('[data-editor]');
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await editor.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor).toHaveAttribute('data-editor', 'edit');

  await editor.locator('[data-field="school"] select').selectOption('Evocation');
  await expect.poll(async () => (await valuesOf(prism)).school).toBe('Evocation');
  // Each tick is saved at once; the next waits until the server has it.
  const classes = editor.getByRole('group', { name: 'Available to', exact: true });
  await classes.getByRole('checkbox', { name: 'Wizard', exact: true }).click();
  await expect.poll(async () => (await valuesOf(prism)).available_to).toEqual(['Wizard']);
  await classes.getByRole('checkbox', { name: 'Sorcerer', exact: true }).click();
  await expect.poll(async () => (await valuesOf(prism)).available_to).toEqual(['Sorcerer', 'Wizard']);
  await editor.getByRole('group', { name: 'Casting time', exact: true }).getByRole('checkbox', { name: 'Standard', exact: true }).click();
  await expect.poll(async () => (await valuesOf(prism)).casting_time).toEqual(['Standard']);
  await expect(classes.getByRole('checkbox', { name: 'Sorcerer', exact: true })).toBeChecked();
  await expect(classes.getByRole('checkbox', { name: 'Wizard', exact: true })).toBeChecked();
  await expect(classes.getByRole('checkbox', { name: 'Bard', exact: true })).not.toBeChecked();
  await editor.locator('[data-field="l33tness"] select').selectOption('A');
  await expect.poll(async () => (await valuesOf(prism)).l33tness).toBe('A');
  // The DM's working notes carry the DM-only style.
  await expect(editor.locator('[data-field="l33tness"]')).toHaveClass(/secret/);
  await expect(editor.locator('[data-field="school"]')).not.toHaveClass(/secret/);
  await dm.screenshot({ path: path.join(shots, 'w2-s1-spell-edit.png'), fullPage: true });

  // ---- DM: Read mode shows them as text ----
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await expect(editor.locator('[data-field="school"]')).toContainText('Evocation');
  await expect(editor.locator('[data-several="available_to"]')).toHaveText('Sorcerer, Wizard');
  await expect(editor.locator('[data-several="casting_time"]')).toHaveText('Standard');
  await expect(editor.locator('[data-field="l33tness"]')).toContainText('A');
  await expect(editor.locator('[data-field="imported_from"]')).toContainText(SECRET_PATH);
  await expect(editor.locator('[data-field="available_to"] input')).toHaveCount(0);
  await dm.screenshot({ path: path.join(shots, 'w2-s1-spell-read.png'), fullPage: true });

  // ---- DM: the table shows the school and the classes, and filters by them ----
  await dm.goto(`/s/${systemId}/spells`);
  const table = dm.locator('[data-spells="table"]');
  await expect(table.locator(`[data-spell="${PRISM}"]`)).toBeVisible();
  expect(await ours(table)).toEqual([GRAVE, PRISM, QUIET]);
  await expect(table.locator(`[data-spell="${PRISM}"]`)).toContainText('Evocation');
  await expect(table.locator(`[data-spell="${PRISM}"]`)).toContainText('Sorcerer, Wizard');
  await table.getByLabel('School', { exact: true }).selectOption({ label: 'Evocation' });
  expect(await ours(table)).toEqual([PRISM]);
  await table.getByLabel('School', { exact: true }).selectOption({ label: 'Necromancy' });
  expect(await ours(table)).toEqual([GRAVE]);
  await table.getByRole('button', { name: 'Reset filters' }).click();
  await table.getByLabel('Available to', { exact: true }).selectOption({ label: 'Wizard' });
  expect(await ours(table)).toEqual([PRISM]);
  await table.getByRole('button', { name: 'Reset filters' }).click();
  // The search reads the school and the classes.
  await table.getByLabel('Search spells').fill('necromancy');
  expect(await ours(table)).toEqual([GRAVE]);
  await table.getByLabel('Search spells').fill('sorcerer');
  expect(await ours(table)).toEqual([PRISM]);
  await table.getByLabel('Search spells').fill('');
  await dm.screenshot({ path: path.join(shots, 'w2-s1-spells-table.png'), fullPage: true });

  // ---- DM: folders by school ----
  await table.getByRole('button', { name: 'Folders', exact: true }).click();
  const folders = dm.locator('[data-spells="folders"]');
  await expect(folders).toBeVisible();
  await folders.getByLabel('Folders by', { exact: true }).selectOption({ label: 'Folders by school' });
  const inFolder = (title: string, name: string) => folders.locator(`[data-folder="${title}"]`).getByRole('link', { name: new RegExp(name) });
  await expect(inFolder('Evocation', PRISM)).toBeVisible();
  await expect(inFolder('Necromancy', GRAVE)).toBeVisible();
  await expect(inFolder('No school', QUIET)).toBeVisible();
  await expect(inFolder('Evocation', GRAVE)).toHaveCount(0);
  expect(await folders.locator(':scope > div > [data-folder]').last().getAttribute('data-folder')).toBe('No school');
  await dm.screenshot({ path: path.join(shots, 'w2-s1-spells-school-folders.png'), fullPage: true });
  // Back to circles: the circle folders are there again.
  await folders.getByLabel('Folders by', { exact: true }).selectOption({ label: 'Folders by circle' });
  await expect(inFolder('2nd circle', PRISM)).toBeVisible();
  await folders.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(table).toBeVisible();

  // ---- Elara on a phone: the properties, without the DM's working notes ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/spells/${prism}`);
  const hers = elara.locator('[data-editor]');
  await expect(hers).toHaveAttribute('data-editor', 'read');
  await expect(hers.locator('[data-field="school"]')).toContainText('Evocation');
  await expect(hers.locator('[data-several="available_to"]')).toHaveText('Sorcerer, Wizard');
  await expect(hers.locator('[data-several="casting_time"]')).toHaveText('Standard');
  for (const id of ['l33tness', 'imported_from', 'status']) await expect(elara.locator(`[data-field="${id}"]`)).toHaveCount(0);
  expect(await elara.content()).not.toContain(SECRET_PATH);
  await expect(elara.locator('[data-vis]')).toHaveCount(0);
  await elara.screenshot({ path: path.join(shots, 'w2-s1-spell-player-phone.png'), fullPage: true });
  // The server never sends them to her.
  const values = (await api<{ values: Record<string, unknown> }>(elara, 'entity.get', { id: prism }, true)).values;
  expect(values.school).toBe('Evocation');
  for (const id of ['l33tness', 'imported_from', 'status']) expect(Object.keys(values)).not.toContain(id);
  // Her spells table filters by school too.
  await elara.goto(`/s/${systemId}/spells`);
  const herTable = elara.locator('[data-spells="table"]');
  await expect(herTable.locator(`[data-spell="${PRISM}"]`)).toBeVisible();
  // On a phone the filters are one panel behind a button (S2).
  await herTable.locator('[data-filters-toggle]').click();
  await herTable.getByLabel('School', { exact: true }).selectOption({ label: 'Evocation' });
  expect(await ours(herTable)).toEqual([PRISM]);
});

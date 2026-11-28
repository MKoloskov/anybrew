import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// S2: the spell table. The DM chooses "Drafts to assess" and sees only drafts with its columns,
// sets two filters and a sort, saves them as a view and finds it again after a reload. Elara on a
// phone has no L33tness column in the built-in views, no DM-only view, and filters from one panel.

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

const ALPHA = 'S2T Alpha Glyph';
const BEACON = 'S2T Beacon Ray';
const CINDER = 'S2T Cinder Mote';
const DUSK = 'S2T Dusk Pall';
const VIEW = 'S2T Rare steady';
const RENAMED = 'S2T Rare and calm';

/** The names of this file's spells in the table, in the order shown. */
const ours = (table: Locator) =>
  table
    .locator('tbody tr')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-spell')).filter((n): n is string => !!n && n.startsWith('S2T ')));
/** The columns of a row, by key, in the order shown. */
const columnsOf = (table: Locator, name: string) =>
  table.locator(`[data-spell="${name}"] td[data-column]`).evaluateAll((cells) => cells.map((c) => c.getAttribute('data-column')));
const chosenView = (table: Locator) => table.getByRole('combobox', { name: 'View', exact: true }).locator('option:checked');

test('spell table: views with chosen columns, filters on the properties, a saved view; a player on a phone without the DM-only columns', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const set = (id: string, fieldId: string, value: unknown) => api(dm, 'entity.setField', { id, fieldId, value });

  // ---- Four open spells: two drafts, each with a ranking, a scarcity and concentration ----
  const spell = async (name: string, circle: number, school: string, status: string, l33tness: string, scarcity: string, concentration: string) => {
    const id = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'spell', name, campaignIds: [] })).id;
    await set(id, 'circle', circle);
    await set(id, 'school', school);
    await set(id, 'status', status);
    await set(id, 'l33tness', l33tness);
    await set(id, 'scarcity', scarcity);
    await set(id, 'concentration', concentration);
    return id;
  };
  await spell(ALPHA, 1, 'Evocation', 'draft', 'B', 'Rare', 'Yes');
  await spell(BEACON, 3, 'Evocation', 'placed', 'S', 'Rare', 'No');
  await spell(CINDER, 0, 'Evocation', 'draft', 'A', 'Rare', 'No');
  await spell(DUSK, 2, 'Necromancy', 'placed', 'C', 'Common', 'No');

  // ---- DM: Drafts to assess shows only the drafts, by circle, with its columns ----
  await dm.goto(`/s/${systemId}/spells`);
  const table = dm.locator('[data-spells="table"]');
  await expect(table.locator(`[data-spell="${ALPHA}"]`)).toBeVisible();
  await expect(chosenView(table)).toHaveText('View: standard');
  await table.getByRole('combobox', { name: 'View', exact: true }).selectOption({ label: 'View: Drafts to assess' });
  await expect.poll(() => ours(table)).toEqual([CINDER, ALPHA]);
  expect(await columnsOf(table, ALPHA)).toEqual([
    'circle',
    'school',
    'available_to',
    'legality',
    'access_tier',
    'casting_time',
    'concentration',
    'drop_effect',
    'result_template',
    'incapacitation',
    'caster_check',
    'dodge_parry',
  ]);
  // Its Status filter is in use, so it shows without "More filters".
  await expect(table.getByLabel('Status', { exact: true })).toHaveValue('draft');
  await expect(table.locator('[data-table-scroll]')).toBeVisible();
  await dm.screenshot({ path: path.join(shots, 'w2-s2-drafts-view.png'), fullPage: true });

  // ---- All spells: L33tness first (S first), then circle; By level: groups by circle ----
  await table.getByRole('combobox', { name: 'View', exact: true }).selectOption({ label: 'View: All spells' });
  await expect.poll(() => ours(table)).toEqual([BEACON, CINDER, ALPHA, DUSK]);
  expect(await columnsOf(table, BEACON)).toContain('l33tness');
  await expect(table.locator(`[data-spell="${BEACON}"] td[data-column="l33tness"]`)).toHaveText('S');
  await table.getByRole('combobox', { name: 'View', exact: true }).selectOption({ label: 'View: By level' });
  await expect(table.locator(`tbody[data-group="1st circle"] [data-spell="${ALPHA}"]`)).toBeVisible();
  await expect(table.locator(`tbody[data-group="Cantrips"] [data-spell="${CINDER}"]`)).toBeVisible();
  await expect(table.locator(`tbody[data-group="1st circle"] [data-spell="${CINDER}"]`)).toHaveCount(0);

  // ---- Two filters and a sort, saved as a view ----
  await table.getByRole('combobox', { name: 'View', exact: true }).selectOption({ label: 'View: standard' });
  await expect(table.locator('tbody[data-group]')).toHaveCount(0);
  await expect(table.getByLabel('Scarcity', { exact: true })).toHaveCount(0);
  await table.locator('[data-filters-toggle]').click();
  await table.getByLabel('Scarcity', { exact: true }).selectOption({ label: 'Scarcity: Rare' });
  await table.getByLabel('Concentration', { exact: true }).selectOption({ label: 'Concentration: No' });
  await expect.poll(() => ours(table)).toEqual([BEACON, CINDER]);
  const header = table.locator('thead');
  await header.getByRole('button', { name: /^Circle/ }).click();
  await expect(header.getByRole('button', { name: 'Circle ▲', exact: true })).toBeVisible();
  await expect.poll(() => ours(table)).toEqual([CINDER, BEACON]);
  await table.getByRole('button', { name: 'Save as view', exact: true }).click();
  await table.getByRole('textbox', { name: 'View name', exact: true }).fill(VIEW);
  await table.locator('[data-view-form="save"]').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(chosenView(table)).toHaveText(`View: ${VIEW}`);
  await expect(table.locator('[data-view-form]')).toHaveCount(0);

  // After a reload the view is the one last used, with its filters and sort.
  await dm.reload();
  await expect(table.locator(`[data-spell="${BEACON}"]`)).toBeVisible();
  await expect(chosenView(table)).toHaveText(`View: ${VIEW}`);
  await expect(table.getByLabel('Scarcity', { exact: true })).toHaveValue('Rare');
  await expect(table.getByLabel('Concentration', { exact: true })).toHaveValue('No');
  await expect(header.getByRole('button', { name: 'Circle ▲', exact: true })).toBeVisible();
  await expect.poll(() => ours(table)).toEqual([CINDER, BEACON]);

  // The DM renames it; the built-in views cannot be renamed.
  await table.getByRole('button', { name: 'Rename view', exact: true }).click();
  await table.getByRole('textbox', { name: 'View name', exact: true }).fill(RENAMED);
  await table.locator('[data-view-form="rename"]').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(chosenView(table)).toHaveText(`View: ${RENAMED}`);
  await table.getByRole('combobox', { name: 'View', exact: true }).selectOption({ label: 'View: All spells' });
  await expect(table.getByRole('button', { name: 'Rename view', exact: true })).toHaveCount(0);
  await expect(table.getByRole('button', { name: 'Delete view', exact: true })).toHaveCount(0);
  await dm.screenshot({ path: path.join(shots, 'w2-s2-all-spells.png'), fullPage: true });

  // ---- Elara on a phone ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/spells`);
  const hers = elara.locator('[data-spells="table"]');
  await expect(hers.locator(`[data-spell="${ALPHA}"]`)).toBeVisible();
  const herViews = hers.getByRole('combobox', { name: 'View', exact: true });
  // She uses the views, but the DM's drafts view is not offered, and she cannot change them.
  await expect(herViews.locator('option', { hasText: 'Drafts to assess' })).toHaveCount(0);
  await expect(herViews.locator('option', { hasText: RENAMED })).toHaveCount(1);
  await expect(hers.getByRole('button', { name: 'Save as view', exact: true })).toHaveCount(0);
  await herViews.selectOption({ label: 'View: All spells' });
  // Without L33tness the view sorts by circle; it has neither L33tness nor Status as a column.
  await expect.poll(() => ours(hers)).toEqual([CINDER, ALPHA, DUSK, BEACON]);
  const herColumns = await columnsOf(hers, ALPHA);
  expect(herColumns).toContain('scarcity');
  expect(herColumns).not.toContain('l33tness');
  expect(herColumns).not.toContain('status');
  await expect(hers.locator('thead').getByRole('button', { name: /^L33tness/ })).toHaveCount(0);
  await herViews.selectOption({ label: 'View: By level' });
  await expect(hers.locator(`tbody[data-group="1st circle"] [data-spell="${ALPHA}"]`)).toBeVisible();
  expect(await columnsOf(hers, ALPHA)).toEqual(['school', 'casting_time', 'duration', 'range']);

  // The filters are one panel behind a button; it opens and filters.
  await expect(hers.getByLabel('Circle', { exact: true })).toBeHidden();
  await hers.locator('[data-filters-toggle]').click();
  await expect(hers.getByLabel('Circle', { exact: true })).toBeVisible();
  await expect(hers.getByLabel('L33tness', { exact: true })).toHaveCount(0);
  await expect(hers.getByLabel('Status', { exact: true })).toHaveCount(0);
  await hers.getByLabel('Concentration', { exact: true }).selectOption({ label: 'Concentration: Yes' });
  await expect.poll(() => ours(hers)).toEqual([ALPHA]);
  await elara.screenshot({ path: path.join(shots, 'w2-s2-player-phone.png'), fullPage: true });

  // The server never sends her the DM-only values.
  const rows = await api<{ name: string; info: { spell: Record<string, unknown> } }[]>(elara, 'entity.list', { systemId, typeKey: 'spell' }, true);
  const alpha = rows.find((r) => r.name === ALPHA)!;
  expect(alpha.info.spell.scarcity).toBe('Rare');
  expect(Object.keys(alpha.info.spell)).not.toContain('l33tness');
  expect(Object.keys(alpha.info.spell)).not.toContain('status');

  await dmContext.close();
  await elaraContext.close();
});

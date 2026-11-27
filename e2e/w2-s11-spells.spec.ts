import { expect, test, type Locator, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The Spells section in the shared library browser (task S11).
// Runs after phase0.spec.ts in the same database: the DM "dm", Elara (Heart of Anauroch) and Brann (Second Table) exist.
// Other files may add spells too, so every check looks only at the spells this file makes (their names start with "S11 ").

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

const DM_ONLY = { all: false, players: [], parties: [] };

/** The names of this file's spells in the table, in the order shown. */
const ours = (table: Locator) =>
  table
    .locator('tbody tr')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-spell')).filter((n): n is string => !!n && n.startsWith('S11 ')));

test('spells: table, sorting, filters, tag search, folders, and a DM-only spell no player sees', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const create = async (typeKey: string, name: string, campaignIds: string[] = []) =>
    (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name, campaignIds })).id;
  const set = (id: string, fieldId: string, value: unknown) => api(dm, 'entity.setField', { id, fieldId, value });

  // ---- Five spells: a cantrip, a 1st, a DM-only 2nd, a 3rd and one without a circle ----
  const spell = async (name: string, circle: number | null, action: string | null, tags: string[] = []) => {
    const id = await create('spell', name);
    if (circle !== null) await set(id, 'circle', circle);
    if (action) await set(id, 'action', action);
    if (tags.length) await set(id, 'tags', tags);
    return id;
  };
  await spell('S11 Frost Whisper', 0, 'Bonus action');
  const ember = await spell('S11 Ember Lance', 1, '1 action', ['s11-pyromancy']);
  const sigil = await spell('S11 Veiled Sigil', 2, 'Reaction');
  await api(dm, 'entity.setVisibility', { id: sigil, audience: DM_ONLY });
  await spell('S11 Storm Crown', 3, '1 action');
  await spell('S11 Loose Thread', null, null);
  await set(ember, 'summary', 'A lance of embers');

  // ---- Elara's character knows two of them ----
  const quill = await create('character', 'Quillan Ashwick', [heart]);
  await api(dm, 'entity.setOwner', { id: quill, ownerId: elaraId });
  for (const toId of [ember, sigil]) await api(dm, 'entity.link', { fromId: quill, kind: 'knows', toId, data: {} });

  // ---- DM: the table ----
  await dm.goto(`/s/${systemId}/spells`);
  const table = dm.locator('[data-spells="table"]');
  await expect(table).toBeVisible();
  await expect(table.locator('[data-spell="S11 Loose Thread"]')).toBeVisible();
  expect(await ours(table)).toEqual(['S11 Ember Lance', 'S11 Frost Whisper', 'S11 Loose Thread', 'S11 Storm Crown', 'S11 Veiled Sigil']);
  await expect(table.locator('[data-spell="S11 Frost Whisper"] td').nth(1)).toHaveText('Cantrip');
  await expect(table.locator('[data-spell="S11 Ember Lance"] td').nth(2)).toHaveText('1 action');
  await expect(table.locator('[data-spell="S11 Ember Lance"]')).toContainText('Quillan');
  // The DM-only spell is tinted and carries the chip; an open one does not.
  await expect(table.locator('[data-spell="S11 Veiled Sigil"]')).toHaveClass(/secret-row/);
  await expect(table.locator('[data-spell="S11 Veiled Sigil"] [data-vis="secret"]')).toHaveCount(1);
  await expect(table.locator('[data-spell="S11 Storm Crown"]')).not.toHaveClass(/secret-row/);

  // Sort by Circle, then the other way; the spell without a circle stays last.
  const header = table.locator('thead');
  await header.getByRole('button', { name: /^Circle/ }).click();
  expect(await ours(table)).toEqual(['S11 Frost Whisper', 'S11 Ember Lance', 'S11 Veiled Sigil', 'S11 Storm Crown', 'S11 Loose Thread']);
  await header.getByRole('button', { name: /^Circle/ }).click();
  expect(await ours(table)).toEqual(['S11 Storm Crown', 'S11 Veiled Sigil', 'S11 Ember Lance', 'S11 Frost Whisper', 'S11 Loose Thread']);
  await header.getByRole('button', { name: /^Name/ }).click();
  expect(await ours(table)).toEqual(['S11 Ember Lance', 'S11 Frost Whisper', 'S11 Loose Thread', 'S11 Storm Crown', 'S11 Veiled Sigil']);

  // Filter by Circle, by Casting, by Character.
  await table.getByLabel('Circle', { exact: true }).selectOption({ label: 'Cantrip' });
  expect(await ours(table)).toEqual(['S11 Frost Whisper']);
  await table.getByLabel('Circle', { exact: true }).selectOption({ label: '3rd circle' });
  expect(await ours(table)).toEqual(['S11 Storm Crown']);
  await table.getByLabel('Circle', { exact: true }).selectOption({ label: 'Circle: none' });
  expect(await ours(table)).toEqual(['S11 Loose Thread']);
  await table.getByRole('button', { name: 'Reset filters' }).click();
  await table.getByLabel('Casting', { exact: true }).selectOption({ label: '1 action' });
  expect(await ours(table)).toEqual(['S11 Ember Lance', 'S11 Storm Crown']);
  await table.getByRole('button', { name: 'Reset filters' }).click();
  await table.getByLabel('Character', { exact: true }).selectOption({ label: 'Quillan Ashwick' });
  expect(await ours(table)).toEqual(['S11 Ember Lance', 'S11 Veiled Sigil']);
  await table.getByRole('button', { name: 'Reset filters' }).click();

  // Search by a tag, and by the summary.
  await table.getByLabel('Search spells').fill('s11-pyromancy');
  expect(await ours(table)).toEqual(['S11 Ember Lance']);
  await table.getByLabel('Search spells').fill('lance of embers');
  expect(await ours(table)).toEqual(['S11 Ember Lance']);
  await table.getByLabel('Search spells').fill('');
  await dm.screenshot({ path: path.join(shots, 's11-spells-table.png'), fullPage: true });

  // ---- DM: folders by circle, sorted by name inside; the choice survives a reload ----
  await table.getByRole('button', { name: 'Folders', exact: true }).click();
  const folders = dm.locator('[data-spells="folders"]');
  await expect(folders).toBeVisible();
  const inFolder = (title: string, name: string) => folders.locator(`[data-folder="${title}"]`).getByRole('link', { name: new RegExp(name) });
  await expect(inFolder('Cantrips', 'S11 Frost Whisper')).toBeVisible();
  await expect(inFolder('1st circle', 'S11 Ember Lance')).toBeVisible();
  await expect(inFolder('2nd circle', 'S11 Veiled Sigil')).toHaveClass(/secret-row/);
  await expect(inFolder('3rd circle', 'S11 Storm Crown')).toBeVisible();
  await expect(inFolder('No circle', 'S11 Loose Thread')).toBeVisible();
  await expect(inFolder('Cantrips', 'S11 Ember Lance')).toHaveCount(0);
  // The folder of spells without a circle is the last one.
  expect(await folders.locator(':scope > div > [data-folder]').last().getAttribute('data-folder')).toBe('No circle');
  await dm.screenshot({ path: path.join(shots, 's11-spells-folders.png'), fullPage: true });
  await dm.reload();
  await expect(dm.locator('[data-spells="folders"]')).toBeVisible();
  // The Features section keeps its own choice.
  await dm.goto(`/s/${systemId}/features`);
  await expect(dm.locator('[data-features="table"]')).toBeVisible();
  await dm.goto(`/s/${systemId}/spells`);
  await dm.locator('[data-spells="folders"]').getByRole('button', { name: 'Table', exact: true }).click();
  await expect(table).toBeVisible();
  await dm.reload();
  await expect(table).toBeVisible();

  // ---- DM: a spell opens on the right, in Read mode ----
  await table.locator('[data-spell="S11 Ember Lance"]').click();
  await expect(dm).toHaveURL(new RegExp(`/spells/${ember}$`));
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(dm.getByRole('heading', { name: 'S11 Ember Lance', exact: true })).toBeVisible();
  await expect(table.locator('[data-spell="S11 Ember Lance"]')).toBeVisible();

  // ---- Elara on a phone: the DM-only spell is in neither view, and nothing is marked ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/spells`);
  const hers = elara.locator('[data-spells="table"]');
  await expect(hers.locator('[data-spell="S11 Ember Lance"]')).toBeVisible();
  expect(await ours(hers)).toEqual(['S11 Ember Lance', 'S11 Frost Whisper', 'S11 Loose Thread', 'S11 Storm Crown']);
  await expect(hers.locator('[data-spell="S11 Ember Lance"]')).toContainText('Quillan');
  await expect(elara.locator('[data-vis]')).toHaveCount(0);
  await expect(elara.locator('.secret-row')).toHaveCount(0);
  await elara.screenshot({ path: path.join(shots, 's11-spells-player-phone.png'), fullPage: true });
  await hers.getByRole('button', { name: 'Folders', exact: true }).click();
  const herFolders = elara.locator('[data-spells="folders"]');
  await expect(herFolders.locator('[data-folder="1st circle"]').getByRole('link', { name: /S11 Ember Lance/ })).toBeVisible();
  await expect(herFolders.locator('[data-folder="2nd circle"]').getByRole('link', { name: /S11 Veiled Sigil/ })).toHaveCount(0);
  await expect(herFolders.getByRole('link', { name: /S11 Veiled Sigil/ })).toHaveCount(0);
  await expect(elara.locator('[data-vis]')).toHaveCount(0);
  expect(await elara.content()).not.toContain('S11 Veiled Sigil');
  // The server never sends it to her.
  const rows = await api<{ name: string }[]>(elara, 'entity.list', { systemId, typeKey: 'spell' }, true);
  expect(rows.some((r) => r.name === 'S11 Veiled Sigil')).toBe(false);
  expect(rows.some((r) => r.name === 'S11 Ember Lance')).toBe(true);
});

import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// S3: spell lists. The DM makes a list, puts two spells into it from their pages, filters the Spells
// tab and files folders by it; a player sees the list and only its visible spells.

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
const LIST = 'S3 Spellplague-touched';
const SCRATCH = 'S3 Scratch list';
const SCRATCH_RENAMED = 'S3 Scratch list renamed';
const BOLT = 'S3 Ash Bolt';
const VEIL = 'S3 Gale Veil';
const SPARK = 'S3 Plain Spark';
const WHISPER = 'S3 Hidden Whisper';

test('spell lists: the DM makes a list, adds spells from their pages, filters and files folders by it; a player sees only the visible spells', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);

  // ---- Four spells: two circles, one in no list, one only the DM sees ----
  const make = async (name: string, circle: number) => {
    const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'spell', name, campaignIds: [] });
    await api(dm, 'entity.setField', { id, fieldId: 'circle', value: circle });
    return id;
  };
  const bolt = await make(BOLT, 1);
  const veil = await make(VEIL, 2);
  const spark = await make(SPARK, 1);
  const whisper = await make(WHISPER, 3);
  await api(dm, 'entity.setVisibility', { id: whisper, audience: DM_ONLY });
  expect(spark).toBeTruthy();

  // ---- The panel: make a list, then a second one that is renamed and deleted ----
  await dm.goto(`/s/${systemId}/spells`);
  await expect(dm.locator('[data-spells="table"]')).toBeVisible();
  await dm.getByRole('button', { name: 'Spell lists...', exact: true }).click();
  const panel = dm.locator('[data-spell-lists-panel]');
  await panel.getByRole('textbox', { name: 'New spell list', exact: true }).fill(LIST);
  await panel.getByRole('button', { name: 'Add list', exact: true }).click();
  await expect(panel.locator(`[data-spell-list="${LIST}"]`)).toBeVisible();
  await panel.getByRole('textbox', { name: 'New spell list', exact: true }).fill(SCRATCH);
  await panel.getByRole('button', { name: 'Add list', exact: true }).click();
  await expect(panel.locator(`[data-spell-list="${SCRATCH}"]`)).toBeVisible();
  await panel.getByRole('button', { name: `Rename ${SCRATCH}`, exact: true }).click();
  await panel.getByRole('textbox', { name: 'List name', exact: true }).fill(SCRATCH_RENAMED);
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel.locator(`[data-spell-list="${SCRATCH_RENAMED}"]`)).toBeVisible();
  await expect(panel.locator(`[data-spell-list="${SCRATCH}"]`)).toHaveCount(0);
  dm.once('dialog', (d) => void d.accept());
  await panel.getByRole('button', { name: `Delete ${SCRATCH_RENAMED}`, exact: true }).click();
  await expect(panel.locator(`[data-spell-list="${SCRATCH_RENAMED}"]`)).toHaveCount(0);
  await expect(panel.locator(`[data-spell-list="${LIST}"]`)).toBeVisible();

  // ---- From a spell's page: add it to the list in Edit ----
  const addFromSpell = async (id: string, name: string) => {
    await dm.goto(`/s/${systemId}/spells/${id}`);
    await dm.getByRole('button', { name: 'Edit', exact: true }).click();
    const section = dm.locator('[data-links="In lists"]');
    await section.getByRole('button', { name: '+ Add list', exact: true }).click();
    await section.getByRole('combobox', { name: 'list to add', exact: true }).selectOption({ label: LIST });
    await section.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(section.locator(`[data-link="${LIST}"]`)).toBeVisible();
    await dm.getByRole('button', { name: 'Done', exact: true }).click();
    // In Read the section stays, without the controls.
    await expect(dm.locator('[data-links="In lists"]').locator(`[data-link="${LIST}"]`)).toBeVisible();
    await expect(dm.locator('[data-links="In lists"]').getByRole('button')).toHaveCount(0);
    expect(name).toBeTruthy();
  };
  await addFromSpell(bolt, BOLT);
  await addFromSpell(veil, VEIL);

  // The second spell cannot be added twice: the list is no longer offered.
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await dm.locator('[data-links="In lists"]').getByRole('button', { name: '+ Add list', exact: true }).click();
  await expect(dm.getByRole('combobox', { name: 'list to add', exact: true }).locator('option', { hasText: LIST })).toHaveCount(0);
  await dm.getByRole('button', { name: 'Done', exact: true }).click();

  // ---- The Whisper goes in through the server: the DM sees it in the list, the player will not ----
  await api(dm, 'entity.link', { fromId: (await listId(dm, systemId, LIST)), kind: 'lists', toId: whisper, data: {} });

  // ---- The list's page: description and spells by circle ----
  await api(dm, 'entity.setField', { id: await listId(dm, systemId, LIST), fieldId: 'description', value: 'Spells touched by the plague' });
  await dm.goto(`/s/${systemId}/spells/${await listId(dm, systemId, LIST)}`);
  await expect(dm.getByText('Spells touched by the plague', { exact: true })).toBeVisible();
  const ofList = dm.locator('[data-links="Spells of the list"]');
  await expect(ofList.locator('[data-circle="Circle 1"]').locator(`[data-link="${BOLT}"]`)).toBeVisible();
  await expect(ofList.locator('[data-circle="Circle 2"]').locator(`[data-link="${VEIL}"]`)).toBeVisible();
  await expect(ofList.locator('[data-circle="Circle 3"]').locator(`[data-link="${WHISPER}"]`)).toBeVisible();
  await expect(ofList.locator(`[data-link="${SPARK}"]`)).toHaveCount(0);
  await dm.screenshot({ path: path.join(shots, 's3-spell-list-page.png'), fullPage: true });
  // A spell opens from the list.
  await ofList.getByRole('link', { name: BOLT, exact: true }).click();
  await expect(dm).toHaveURL(new RegExp(`${bolt}$`));

  // ---- The Spells tab: the List filter ----
  await dm.goto(`/s/${systemId}/spells`);
  const table = dm.locator('[data-spells="table"]');
  await expect(table.locator(`[data-spell="${SPARK}"]`)).toBeVisible();
  await table.getByLabel('List', { exact: true }).selectOption({ label: LIST });
  await expect(table.locator(`[data-spell="${BOLT}"]`)).toBeVisible();
  await expect(table.locator(`[data-spell="${VEIL}"]`)).toBeVisible();
  await expect(table.locator(`[data-spell="${WHISPER}"]`)).toBeVisible();
  await expect(table.locator(`[data-spell="${SPARK}"]`)).toHaveCount(0);
  await table.getByLabel('List', { exact: true }).selectOption({ label: 'List: none' });
  await expect(table.locator(`[data-spell="${SPARK}"]`)).toBeVisible();
  await expect(table.locator(`[data-spell="${BOLT}"]`)).toHaveCount(0);
  await table.getByRole('button', { name: 'Reset filters' }).click();

  // ---- Folders by list: a folder per list, the spells in no list in the last one ----
  await table.getByRole('button', { name: 'Folders', exact: true }).click();
  const folders = dm.locator('[data-spells="folders"]');
  await folders.getByRole('combobox', { name: 'Folders by', exact: true }).selectOption({ value: 'list' });
  const inFolder = (title: string, name: string) => folders.locator(`[data-folder="${title}"]`).getByRole('link', { name: new RegExp(name) });
  await expect(inFolder(LIST, BOLT)).toBeVisible();
  await expect(inFolder(LIST, VEIL)).toBeVisible();
  await expect(inFolder(LIST, SPARK)).toHaveCount(0);
  await expect(inFolder('In no list', SPARK)).toBeVisible();
  await expect(inFolder('In no list', BOLT)).toHaveCount(0);
  expect(await folders.locator(':scope > div > [data-folder]').last().getAttribute('data-folder')).toBe('In no list');
  await dm.screenshot({ path: path.join(shots, 's3-spells-by-list.png'), fullPage: true });

  // ---- Elara on a phone: the list and its visible spells only ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/spells`);
  const hers = elara.locator('[data-spells="table"]');
  await expect(hers.locator(`[data-spell="${SPARK}"]`)).toBeVisible();
  await expect(elara.getByRole('button', { name: 'Spell lists...', exact: true })).toHaveCount(0);
  // On a phone the filters are one panel behind a button (S2).
  await hers.locator('[data-filters-toggle]').click();
  await hers.getByLabel('List', { exact: true }).selectOption({ label: LIST });
  await expect(hers.locator(`[data-spell="${BOLT}"]`)).toBeVisible();
  await expect(hers.locator(`[data-spell="${VEIL}"]`)).toBeVisible();
  await expect(hers.locator(`[data-spell="${SPARK}"]`)).toHaveCount(0);
  await expect(hers.locator(`[data-spell="${WHISPER}"]`)).toHaveCount(0);

  await elara.goto(`/s/${systemId}/spells/${await listId(elara, systemId, LIST)}`);
  const herList = elara.locator('[data-links="Spells of the list"]');
  await expect(herList.locator(`[data-link="${BOLT}"]`)).toBeVisible();
  await expect(herList.locator(`[data-link="${VEIL}"]`)).toBeVisible();
  await expect(herList.locator(`[data-link="${WHISPER}"]`)).toHaveCount(0);
  await expect(herList.locator('[data-circle="Circle 3"]')).toHaveCount(0);
  await expect(herList.getByRole('button')).toHaveCount(0);
  await expect(elara.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  expect(await elara.content()).not.toContain(WHISPER);

  // Her spell page names the list and has no controls.
  await herList.getByRole('link', { name: BOLT, exact: true }).click();
  await expect(elara.locator('[data-links="In lists"]').locator(`[data-link="${LIST}"]`)).toBeVisible();
  await expect(elara.locator('[data-links="In lists"]').getByRole('button')).toHaveCount(0);
  await elara.screenshot({ path: path.join(shots, 's3-spell-list-player.png'), fullPage: true });

  await dmContext.close();
  await elaraContext.close();
});

/** The id of a spell list by its name, from the list the page's own login may read. */
async function listId(page: Page, systemId: string, name: string): Promise<string> {
  const rows = await api<{ id: string; name: string }[]>(page, 'entity.list', { systemId, typeKey: 'spelllist' }, true);
  return rows.find((r) => r.name === name)!.id;
}

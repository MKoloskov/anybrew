import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { openPage } from './sheet-pages';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// U8: Progression History recorded by the app. The DM takes a class on Elara's character, raises its
// level and adds a feature; the page shows the entries with their levels. Elara on a phone reads
// them and adds a note.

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

const HERO = 'U8P Brannoch';
const WARDEN = 'U8P Warden';
const FEAT = 'U8P Iron Will';
const wardenFile = { anybrew: 'class', name: WARDEN, hitDie: 10 };

// Since U13 the entries are grouped by session; the level stays on each entry.
const entry = (page: Page, level: number, kind: string, name: string) =>
  page.locator(`[data-progression] li[data-progression-entry="${kind}"][data-entry-name="${name}"][data-level="${level}"]`);

test('progression: a level-up and a feature are recorded under their level; the owner on a phone adds a note', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  await api(dm, 'entity.importClass', { systemId, data: wardenFile, dryRun: false });
  await api(dm, 'entity.create', { systemId, typeKey: 'feature', name: FEAT, campaignIds: [] });
  const hero = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [] })).id;
  await api(dm, 'entity.setOwner', { id: hero, ownerId: elaraId });
  const sheet = `/s/${systemId}/characters/${hero}`;
  const levelOf = async (page: Page) => (await api<{ values: { level?: number } }>(page, 'entity.get', { id: hero }, true)).values.level ?? null;

  // ---- DM: nothing recorded yet; the page says since when it records ----
  await dm.goto(sheet);
  await openPage(dm, 'Progression History');
  const recorded = dm.locator('[data-progression]');
  await expect(recorded.locator('[data-progression-since]')).toContainText('Recorded automatically since');
  await expect(recorded.locator('li[data-progression-entry]')).toHaveCount(0);

  // ---- DM: takes the class at level 1, then raises it to 2 ----
  await openPage(dm, 'Basic Info', true);
  const classes = dm.locator('[data-classes]');
  await classes.getByLabel('Add a class').selectOption({ label: WARDEN });
  const warden = classes.locator(`[data-class="${WARDEN}"]`);
  await expect(warden).toBeVisible();
  await expect.poll(() => levelOf(dm)).toBe(1);
  const level = warden.getByLabel(`Level in ${WARDEN}`);
  await level.fill('2');
  await level.blur();
  await expect.poll(() => levelOf(dm)).toBe(2);

  // ---- DM: adds a feature on Hero Abilities ----
  await openPage(dm, 'Hero Abilities', true);
  const features = dm.locator('[data-links="Hero features"]');
  await features.getByRole('button', { name: '+ Add feature', exact: true }).click();
  await features.getByLabel('Hero features to add').selectOption({ label: FEAT });
  await features.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(features.locator(`li[data-link="${FEAT}"]`)).toBeVisible();

  // ---- DM: both entries under level 2, the class taken under level 1; the hand-filled table is still there ----
  await openPage(dm, 'Progression History');
  await expect(entry(dm, 2, 'level_up', WARDEN)).toContainText(`Level up in ${WARDEN}`);
  await expect(entry(dm, 2, 'level_up', WARDEN)).toContainText('level 1 → 2');
  await expect(entry(dm, 2, 'feature_added', FEAT)).toContainText(`Gained the feature ${FEAT}`);
  await expect(entry(dm, 1, 'class_taken', WARDEN)).toContainText(`Took the class ${WARDEN}`);
  await expect(recorded.locator('li[data-progression-entry]')).toHaveCount(3);
  // The character is in no campaign: everything is under "No session". Grouped by level, the higher level is listed first.
  expect(await recorded.locator('[data-progression-session]').evaluateAll((els) => els.map((el) => el.getAttribute('data-progression-session')))).toEqual(['none']);
  await recorded.getByRole('checkbox', { name: 'Group by session', exact: true }).uncheck();
  expect(await recorded.locator('[data-progression-level]').evaluateAll((els) => els.map((el) => el.getAttribute('data-progression-level')))).toEqual(['2', '1']);
  await recorded.getByRole('checkbox', { name: 'Group by session', exact: true }).check();
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(dm.getByRole('button', { name: /Written by hand$/ })).toBeVisible();
  await expect(dm.locator('[data-field="progression"]')).toContainText('Progression written by hand');
  await dm.screenshot({ path: path.join(shots, 'u8-progression-dm.png'), fullPage: true });

  // ---- The owner on a phone reads them and adds a note ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(sheet);
  await elara.getByLabel('Page of the sheet').selectOption({ label: 'Progression History' });
  await expect(entry(elara, 2, 'feature_added', FEAT)).toContainText(`Gained the feature ${FEAT}`);
  await expect(entry(elara, 2, 'level_up', WARDEN)).toBeVisible();
  await expect(entry(elara, 1, 'class_taken', WARDEN)).toBeVisible();
  // Reading: nothing to type into.
  await expect(elara.locator('[data-progression] input[type="text"], [data-progression] select')).toHaveCount(0);

  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  // Without a campaign there is no session log to choose (the session itself is U13's test).
  await expect(elara.getByRole('combobox', { name: `Session of: Gained the feature ${FEAT}`, exact: true })).toHaveValue('');
  const note = elara.getByRole('textbox', { name: `Note to: Gained the feature ${FEAT}`, exact: true });
  await note.fill('Earned at the siege');
  await note.blur();
  await expect(entry(elara, 2, 'feature_added', FEAT)).toHaveAttribute('data-note', 'Earned at the siege');
  await elara.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(entry(elara, 2, 'feature_added', FEAT).locator('[data-entry-note]')).toHaveText('Earned at the siege');
  // Nothing on the page is wider than the phone.
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'u8-progression-owner-phone.png'), fullPage: true });

  // The DM receives what the owner wrote.
  await dm.reload();
  await expect(entry(dm, 2, 'feature_added', FEAT)).toHaveAttribute('data-note', 'Earned at the siege');

  await dmContext.close();
  await elaraContext.close();
});

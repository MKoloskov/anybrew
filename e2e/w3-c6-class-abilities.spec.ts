import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { openPage } from './sheet-pages';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// C6: class abilities taken by hand. The DM gives Elara's character a class and a level: the sheet
// shows no abilities. In Edit the Add panel offers what the class gives up to that level, an ability
// given at two levels as two lines; the DM adds one, then all. Elara on a phone sees the abilities,
// and no Add panel and no way to add or remove one.

/** Calls the server the way the app does, with the page's own login. */
async function api<T = any>(page: Page, name: string, input: unknown, query = false): Promise<T> {
  const res = query
    ? await page.request.get(`/trpc/${name}?input=${encodeURIComponent(JSON.stringify(input))}`)
    : await page.request.post(`/trpc/${name}`, { data: input });
  expect(res.ok(), `${name}: ${await res.text()}`).toBeTruthy();
  return (await res.json()).result.data as T;
}

/** The HTTP status of a call, for one that must be refused. */
async function status(page: Page, name: string, input: unknown, query = false): Promise<number> {
  const res = query
    ? await page.request.get(`/trpc/${name}?input=${encodeURIComponent(JSON.stringify(input))}`)
    : await page.request.post(`/trpc/${name}`, { data: input });
  return res.status();
}

async function login(page: Page, name: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Login name').fill(name);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('header.bar')).toBeVisible();
}

const HERO = 'W3C6 Ysolde';
const SAGE = 'W3C6 Battle Sage';
const LORE = 'W3C6 Rune Lore';
const FOCUS = 'W3C6 Sage Focus';
const SURGE = 'W3C6 Ability Surge';
const HIGH = 'W3C6 High Lore';
const WARD = 'W3C6 Rune Ward';
const SIGHT = 'W3C6 Far Sight';
const sageFile = {
  anybrew: 'class',
  name: SAGE,
  hitDie: 8,
  subclassTitle: 'Sage Path',
  subclasses: ['Runecaster', 'Seer'],
  features: [
    { name: LORE, level: 1 },
    { name: FOCUS, level: 2 },
    { name: SURGE, levels: [4, 8, 12] },
    { name: HIGH, level: 10 },
    { name: WARD, level: 3, subclass: 'Runecaster' },
    { name: SIGHT, level: 3, subclass: 'Seer' },
  ],
};

type Pick = { classId: string; subclass: string | null; level: number };

/** The lines of a block of the Add panel, as "Name · level", in the order shown. */
const offeredLines = (page: Page, part: 'Class' | 'Subclass') =>
  page
    .locator(`[data-links="${part} features"] [data-ability-block="${SAGE}"] li[data-ability]`)
    .evaluateAll((els) => els.map((el) => `${el.getAttribute('data-ability')} · ${el.getAttribute('data-ability-level')}`));
/** The abilities on the sheet, as "Name · level gained", sorted. */
const sheetRows = async (page: Page, part: 'Class' | 'Subclass') =>
  (
    await page
      .locator(`[data-links="${part} features"] li[data-link]`)
      .evaluateAll((els) => els.map((el) => `${el.getAttribute('data-link')} · ${el.getAttribute('data-link-level')}`))
  ).sort();

test('class abilities: the DM adds one and all from the Add panel; the player on a phone sees them and cannot add or remove', async ({ browser }) => {
  const dmContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  await api(dm, 'entity.importClass', { systemId, data: sageFile, dryRun: false });
  const hero = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [] })).id;
  await api(dm, 'entity.setOwner', { id: hero, ownerId: elaraId });
  const sheet = `/s/${systemId}/characters/${hero}`;
  const picks = async () => (await api<{ values: { classes?: Pick[] } }>(dm, 'entity.get', { id: hero }, true)).values.classes ?? [];

  // ---- DM: the class, its subclass and level 8 on Basic Info ----
  await dm.goto(sheet);
  await openPage(dm, 'Basic Info', true);
  const classes = dm.locator('[data-classes]');
  await classes.getByLabel('Add a class').selectOption({ label: SAGE });
  const sage = classes.locator(`[data-class="${SAGE}"]`);
  await expect(sage).toBeVisible();
  await expect.poll(async () => (await picks()).length).toBe(1);
  await sage.getByLabel(`Sage Path of ${SAGE}`).selectOption('Runecaster');
  await expect.poll(async () => (await picks())[0]?.subclass).toBe('Runecaster');
  const level = sage.getByLabel(`Level in ${SAGE}`);
  await level.fill('8');
  await level.blur();
  await expect.poll(async () => (await picks())[0]?.level).toBe(8);

  // ---- DM, reading: the class gave no abilities by itself ----
  await openPage(dm, 'Class Abilities');
  await expect(dm.locator('[data-links="Class features"] li[data-link]')).toHaveCount(0);
  await expect(dm.locator('[data-ability-add]')).toHaveCount(0);
  await openPage(dm, 'Subclass Abilities');
  await expect(dm.locator('[data-links="Subclass features"] li[data-link]')).toHaveCount(0);

  // ---- DM, in Edit: the Add panel offers the class up to level 8, the repeated ability once per level ----
  await openPage(dm, 'Class Abilities', true);
  const features = dm.locator('[data-links="Class features"]');
  const block = features.locator(`[data-ability-add="class"] [data-ability-block="${SAGE}"]`);
  await expect(block).toHaveAttribute('data-ability-count', '4');
  expect(await offeredLines(dm, 'Class')).toEqual([`${LORE} · 1`, `${FOCUS} · 2`, `${SURGE} · 4`, `${SURGE} · 8`]);
  // Nothing above the level, nothing of a subclass.
  await expect(block.locator(`li[data-ability="${HIGH}"]`)).toHaveCount(0);
  await expect(block.locator(`li[data-ability="${WARD}"]`)).toHaveCount(0);
  await expect(block.getByRole('button', { name: 'Add all up to level 8', exact: true })).toBeVisible();
  await dm.screenshot({ path: path.join(shots, 'c6-add-panel.png'), fullPage: true });

  // One ability: it is a row of the sheet with its level, and leaves the panel.
  await block.getByRole('button', { name: `Add ${SURGE}, level 4`, exact: true }).click();
  await expect(features.locator(`li[data-link="${SURGE}"][data-link-level="4"]`)).toBeVisible();
  await expect(block).toHaveAttribute('data-ability-count', '3');
  expect(await sheetRows(dm, 'Class')).toEqual([`${SURGE} · 4`]);

  // All of the block: the second level of the same ability is a row of its own.
  await block.getByRole('button', { name: 'Add all up to level 8', exact: true }).click();
  await expect(block).toHaveAttribute('data-ability-count', '0');
  await expect(block).toContainText('Nothing left to add up to level 8.');
  await expect(features.locator(`li[data-link="${SURGE}"]`)).toHaveCount(2);
  expect(await sheetRows(dm, 'Class')).toEqual([`${SURGE} · 4`, `${SURGE} · 8`, `${FOCUS} · 2`, `${LORE} · 1`].sort());
  await expect(features.getByText(`${SAGE} features`, { exact: true })).toBeVisible();
  // The general "+ Add feature" stays, for the exceptions.
  await expect(features.getByRole('button', { name: '+ Add feature', exact: true })).toBeVisible();

  // ---- DM: the chosen subclass on Subclass Abilities, without the other subclass ----
  await openPage(dm, 'Subclass Abilities', true);
  const subFeatures = dm.locator('[data-links="Subclass features"]');
  const subBlock = subFeatures.locator(`[data-ability-add="subclass"] [data-ability-block="${SAGE}"]`);
  await expect(subBlock).toHaveAttribute('data-ability-count', '1');
  await expect(subBlock).toContainText('Runecaster');
  expect(await offeredLines(dm, 'Subclass')).toEqual([`${WARD} · 3`]);
  await subBlock.getByRole('button', { name: `Add ${WARD}, level 3`, exact: true }).click();
  await expect(subFeatures.locator(`li[data-link="${WARD}"][data-link-level="3"]`)).toBeVisible();
  await expect(subBlock).toHaveAttribute('data-ability-count', '0');
  await expect(subFeatures.locator(`li[data-link="${SIGHT}"]`)).toHaveCount(0);

  // ---- DM: Progression History names the class and the level gained ----
  await openPage(dm, 'Progression History');
  const gained = dm.locator(`[data-progression] li[data-progression-entry="feature_added"][data-entry-name="${SURGE}"]`);
  await expect(gained).toHaveCount(2);
  await expect(gained.filter({ hasText: `${SAGE}, level 4)` })).toHaveCount(1);
  await expect(gained.filter({ hasText: `${SAGE}, level 8)` })).toHaveCount(1);

  // ---- The player on a phone: the abilities, and nothing to add or remove with ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(sheet);
  await elara.getByLabel('Page of the sheet').selectOption({ label: 'Class Abilities' });
  const hers = elara.locator('[data-links="Class features"]');
  await expect(hers.locator('li[data-link]')).toHaveCount(4);
  expect(await sheetRows(elara, 'Class')).toEqual([`${SURGE} · 4`, `${SURGE} · 8`, `${FOCUS} · 2`, `${LORE} · 1`].sort());
  await expect(hers.locator(`li[data-link="${HIGH}"]`)).toHaveCount(0);
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  // Still her four abilities, and in Edit no Add panel, no "+ Add feature" and no "×".
  await expect(hers.locator('li[data-link]')).toHaveCount(4);
  await expect(elara.locator('[data-ability-add]')).toHaveCount(0);
  await expect(hers.getByRole('button')).toHaveCount(0);
  await elara.screenshot({ path: path.join(shots, 'c6-player-phone.png'), fullPage: true });
  await elara.getByLabel('Page of the sheet').selectOption({ label: 'Subclass Abilities' });
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(elara.locator(`[data-links="Subclass features"] li[data-link="${WARD}"]`)).toBeVisible();
  await expect(elara.locator('[data-links="Subclass features"]').getByRole('button')).toHaveCount(0);
  // The server refuses her: the list of the panel, adding, and removing an ability of her own character.
  expect(await status(elara, 'classAbility.offered', { id: hero }, true)).toBe(403);
  const links = await api<{ id: string; kind: string; other: { id: string; name: string } }[]>(elara, 'entity.links', { id: hero }, true);
  const lore = links.find((l) => l.kind === 'has' && l.other.name === LORE)!;
  expect(await status(elara, 'entity.unlink', { linkId: lore.id })).toBe(403);
  expect(await status(elara, 'entity.link', { fromId: hero, kind: 'has', toId: lore.other.id, data: {} })).toBe(403);
  expect((await api<unknown[]>(elara, 'entity.links', { id: hero }, true)).length).toBe(links.length);

  // ---- DM: the "×" removes one of the two; that level is offered again ----
  await openPage(dm, 'Class Abilities', true);
  await features.locator(`li[data-link="${SURGE}"][data-link-level="8"]`).getByRole('button', { name: `Remove ${SURGE}`, exact: true }).click();
  await expect(features.locator(`li[data-link="${SURGE}"]`)).toHaveCount(1);
  await expect(features.locator(`li[data-link="${SURGE}"][data-link-level="4"]`)).toBeVisible();
  await expect(block).toHaveAttribute('data-ability-count', '1');
  expect(await offeredLines(dm, 'Class')).toEqual([`${SURGE} · 8`]);
  await dm.screenshot({ path: path.join(shots, 'c6-class-abilities-dm.png'), fullPage: true });

  await dmContext.close();
  await elaraContext.close();
});

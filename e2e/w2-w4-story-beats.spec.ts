import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// W4: story beats. The DM makes three beats in the Story tab, reorders them, changes a status from
// the list and adds an involved character; Elara on a phone sees the opened beat only, and all the
// tab icons on one line.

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
const PREFIX = 'W4S';
const FORD = 'W4S Ambush at the Ford';
const ENVOY = 'W4S The Masked Envoy';
const BEACON = 'W4S Fall of the Beacon';
const CAPTAIN = 'W4S Captain Mirela';

const row = (page: Page, name: string) => page.locator(`li[data-beat-row="${name}"]`);
const rowLink = (page: Page, name: string) => row(page, name).locator(':scope > a');
/** The names of this test's beats, in the order the list shows them. */
const order = (page: Page) =>
  page.locator('li[data-beat-row]').evaluateAll((els, prefix) => els.map((el) => el.getAttribute('data-beat-row')!).filter((n) => n.startsWith(prefix)), PREFIX);

test('story: the DM makes, reorders and sets the status of beats and involves a character; a player on a phone sees the opened beat only', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const captain = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: CAPTAIN, campaignIds: [] })).id;

  // ---- DM: three beats from the tab, each opening in Edit; they line up in the order made ----
  await dm.locator('header.bar nav').getByRole('link', { name: 'Story', exact: true }).click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/story$`));
  const list = dm.locator('[data-story-list]');
  for (const name of [FORD, ENVOY, BEACON]) {
    await list.getByRole('textbox', { name: 'New story beat', exact: true }).fill(name);
    await list.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(rowLink(dm, name)).toBeVisible();
    await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  }
  await list.getByRole('searchbox', { name: 'Search the story', exact: true }).fill(PREFIX);
  await expect.poll(() => order(dm)).toEqual([FORD, ENVOY, BEACON]);
  // A new beat is DM-only: tinted, with its chip.
  await expect(rowLink(dm, FORD)).toBeVisible();
  await expect(row(dm, FORD)).toHaveClass(/secret-row/);
  await expect(row(dm, FORD).locator('[data-vis="secret"]')).toHaveText('DM only');

  // ---- Reorder: the beacon up, then the ford down ----
  await list.getByRole('button', { name: `Move ${BEACON} up`, exact: true }).click();
  await expect.poll(() => order(dm)).toEqual([FORD, BEACON, ENVOY]);
  await list.getByRole('button', { name: `Move ${FORD} down`, exact: true }).click();
  await expect.poll(() => order(dm)).toEqual([BEACON, FORD, ENVOY]);
  // The first beat cannot go further up.
  await expect(list.getByRole('button', { name: `Move ${BEACON} up`, exact: true })).toBeDisabled();

  // ---- The status from the list, without opening Edit ----
  await list.getByRole('combobox', { name: `Status of ${FORD}`, exact: true }).selectOption('in_play');
  await expect(row(dm, FORD).locator('[data-status="in_play"]')).toHaveText('In play');
  await expect(row(dm, ENVOY).locator('[data-status="planned"]')).toHaveText('Planned');
  const ford = (await api<{ id: string; name: string }[]>(dm, 'entity.list', { systemId, typeKey: 'storybeat' }, true)).find((r) => r.name === FORD)!.id;
  expect((await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id: ford }, true)).values.status).toBe('in_play');
  await api(dm, 'entity.setField', { id: ford, fieldId: 'session', value: 3 });
  // The list asks again every ten seconds; a reload shows the session number at once.
  await dm.reload();

  // ---- The ford in Read; in Edit the DM involves the captain ----
  await rowLink(dm, FORD).click();
  await expect(dm).toHaveURL(new RegExp(`${ford}$`));
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(row(dm, FORD).locator('[data-beat-session]')).toHaveText('Session 3');
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  const involved = dm.locator('[data-involved]');
  await involved.getByRole('combobox', { name: 'Entry to involve', exact: true }).selectOption({ label: CAPTAIN });
  await involved.getByRole('button', { name: 'Involve', exact: true }).click();
  await expect(involved.locator(`[data-involved-entry="${CAPTAIN}"]`)).toBeVisible();
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(involved.locator(`[data-involved-entry="${CAPTAIN}"]`).getByRole('link', { name: CAPTAIN, exact: true })).toBeVisible();
  await dm.screenshot({ path: path.join(shots, 'w4-story-dm.png'), fullPage: true });

  // ---- The captain's sheet lists the beat it is involved in ----
  await dm.goto(`/s/${systemId}/characters/${captain}`);
  const beatsOfCaptain = dm.locator('[data-story-beats]');
  await expect(beatsOfCaptain.locator(`[data-story-beat="${FORD}"]`)).toBeVisible();
  await expect(beatsOfCaptain.locator(`[data-story-beat="${FORD}"] [data-status="in_play"]`)).toBeVisible();

  // ---- Only the ford is opened to players ----
  await api(dm, 'entity.setVisibility', { id: ford, audience: ALL });

  // ---- Elara on a phone: the opened beat only, its status as a word; eleven icons on one line ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await expect(elara.locator('header.bar nav a')).toHaveCount(11);
  const tops = await elara.locator('header.bar nav a').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await elara.locator('header.bar nav').getByRole('link', { name: 'Story', exact: true }).click();
  await expect(rowLink(elara, FORD)).toBeVisible();
  await expect(row(elara, FORD).locator('[data-status="in_play"]')).toHaveText('In play');
  await expect(row(elara, ENVOY)).toHaveCount(0);
  await expect(row(elara, BEACON)).toHaveCount(0);
  // No moves, no status choice and no DM-only marks for a player.
  await expect(elara.getByRole('button', { name: `Move ${FORD} up`, exact: true })).toHaveCount(0);
  await expect(elara.getByRole('combobox', { name: `Status of ${FORD}`, exact: true })).toHaveCount(0);
  await expect(elara.locator('[data-vis]')).toHaveCount(0);
  await expect(elara.locator('.secret, .secret-row')).toHaveCount(0);
  await rowLink(elara, FORD).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(elara.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  expect(await elara.content()).not.toContain(ENVOY);
  expect(await elara.content()).not.toContain(BEACON);
  // The hidden beats are not sent to her at all.
  const rows = await api<{ name: string }[]>(elara, 'entity.list', { systemId, typeKey: 'storybeat' }, true);
  expect(rows.map((r) => r.name)).toContain(FORD);
  expect(rows.map((r) => r.name)).not.toContain(ENVOY);
  expect(rows.map((r) => r.name)).not.toContain(BEACON);
  await elara.screenshot({ path: path.join(shots, 'w4-story-player-phone.png'), fullPage: true });

  await dmContext.close();
  await elaraContext.close();
});

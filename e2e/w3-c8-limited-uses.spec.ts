import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { openPage } from './sheet-pages';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// C8: limited uses. The DM gives a feature three uses per short rest on the feature's page and links
// it to Elara's character. Elara on a phone, in Read mode on Hero Abilities, spends two uses, takes a
// short rest and has three again. The rest is one change in the DM's History.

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

const HERO = 'W3C8 Brannoc';
const FEAT = 'W3C8 Second Breath';

type LinkRow = { id: string; kind: string; other: { name: string }; uses: { used: number; max: number | null; recharge: string } | null };

test('limited uses: the DM gives a feature three uses per short rest; the owner on a phone spends two, rests and has three again', async ({ browser }) => {
  const dmContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const feat = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'feature', name: FEAT })).id;
  await api(dm, 'entity.setField', { id: feat, fieldId: 'ftype', value: 'Feat' });
  const hero = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [] })).id;
  await api(dm, 'entity.setOwner', { id: hero, ownerId: elaraId });
  await api(dm, 'entity.link', { fromId: hero, kind: 'has', toId: feat, data: {} });
  const sheet = `/s/${systemId}/characters/${hero}`;
  const featValues = async () => (await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id: feat }, true)).values;
  const counter = async (page: Page) => (await api<LinkRow[]>(page, 'entity.links', { id: hero }, true)).find((l) => l.kind === 'has' && l.other.name === FEAT)!.uses;

  // ---- DM: Uses 3 and Recharge "Short rest" on the feature's page ----
  await dm.goto(`/s/${systemId}/features/${feat}`);
  const editor = dm.locator('[data-editor]');
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await editor.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor).toHaveAttribute('data-editor', 'edit');
  const uses = editor.locator('[data-field="uses"] input');
  await uses.fill('3');
  await uses.blur();
  await expect.poll(async () => (await featValues()).uses).toBe('3');
  await editor.locator('[data-field="recharge"] select').selectOption('short');
  await expect.poll(async () => (await featValues()).recharge).toBe('short');

  // ---- DM, reading the sheet: the ability has a counter of three ----
  await dm.goto(sheet);
  await openPage(dm, 'Hero Abilities');
  const dmCounter = dm.locator(`[data-links="Hero features"] li[data-link="${FEAT}"] [data-uses="${FEAT}"]`);
  await expect(dmCounter).toHaveAttribute('data-max', '3');
  await expect(dmCounter).toHaveAttribute('data-used', '0');
  await expect(dm.locator('[data-rest-buttons]')).toBeVisible();

  // ---- Elara on a phone, in Read mode: two uses, a short rest, three again ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(sheet);
  await elara.getByLabel('Page of the sheet').selectOption({ label: 'Hero Abilities' });
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const row = elara.locator(`[data-links="Hero features"] li[data-link="${FEAT}"]`);
  const hers = row.locator(`[data-uses="${FEAT}"]`);
  await expect(hers).toHaveAttribute('data-max', '3');
  await expect(hers).toHaveAttribute('data-used', '0');

  await hers.getByRole('button', { name: `${FEAT}: use 1 of 3`, exact: true }).click();
  await expect(hers).toHaveAttribute('data-used', '1');
  await hers.getByRole('button', { name: `${FEAT}: use 2 of 3`, exact: true }).click();
  await expect(hers).toHaveAttribute('data-used', '2');
  await expect(hers.locator('[data-uses-text]')).toHaveText('2 of 3 used');
  await expect(hers.getByRole('button', { name: `${FEAT}: use 2 of 3`, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(hers.getByRole('button', { name: `${FEAT}: use 3 of 3`, exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(await counter(elara)).toMatchObject({ used: 2, max: 3, recharge: 'short' });
  await elara.screenshot({ path: path.join(shots, 'c8-uses-phone.png'), fullPage: true });

  const rests = elara.locator('[data-rest-buttons]');
  await rests.getByRole('button', { name: 'Short rest', exact: true }).click();
  await expect(rests.locator('[data-rest-said]')).toHaveText('Short rest: 1 counter reset.');
  await expect(hers).toHaveAttribute('data-used', '0');
  await expect(hers.locator('[data-uses-text]')).toHaveText('0 of 3 used');
  expect(await counter(elara)).toMatchObject({ used: 0, max: 3 });
  // Still in Read mode: nothing of it needed Edit.
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');

  // ---- DM: the rest is one change in History, which can be undone ----
  const history = await api<{ target: string; key: string | null; canRevert: boolean }[]>(dm, 'entity.history', { id: hero }, true);
  expect(history[0]).toMatchObject({ target: 'rest', key: 'short', canRevert: true });

  await dmContext.close();
  await elaraContext.close();
});

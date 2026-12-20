import { expect, test, type Page } from '@playwright/test';

// U15: the sticky bar "Search this character / Edit" is one line of at most 44 px on a phone.
// Runs after phase0.spec.ts in the same database: the DM "dm" exists. Everything this test makes
// carries "(U15)" in its name, so no other test meets it.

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

const CHARACTER = 'Ysolde Marsh (U15)';
const ITEM = 'Lantern of Ash (U15)';
const RULE = 'Rule of Ash (U15)';

async function barBox(page: Page) {
  const box = await page.locator('[data-search-bar]').boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

test('phone bar: one line of at most 44 px, Edit and Done reachable, a match below the bar; wide screen as before', async ({ browser }) => {
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const phone = await phoneContext.newPage();
  await login(phone, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(phone, 'system.list', undefined, true);
  const hero = (await api<{ id: string }>(phone, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER, campaignIds: [] })).id;
  const item = (await api<{ id: string }>(phone, 'entity.create', { systemId, typeKey: 'item', name: ITEM })).id;
  const rule = (await api<{ id: string }>(phone, 'entity.create', { systemId, typeKey: 'rule', name: RULE })).id;

  // ---- A character sheet: scroll down, the bar sticks, one line, 44 px at most ----
  await phone.goto(`/s/${systemId}/characters/${hero}`);
  const editor = phone.locator('[data-editor]');
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await phone.getByLabel('Page of the sheet').selectOption({ label: 'Skills' });
  await expect(editor).toHaveAttribute('data-sheet-page', 'skills');
  await phone.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const box = await barBox(phone);
  expect(box.height).toBeLessThanOrEqual(44);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  expect(box.width).toBeLessThanOrEqual(390);

  // Edit can be pressed from there, and Done likewise.
  await phone.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(editor).toHaveAttribute('data-editor', 'edit');
  await phone.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect((await barBox(phone)).height).toBeLessThanOrEqual(44);
  await phone.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(editor).toHaveAttribute('data-editor', 'read');

  // ---- A search with a match further down: the match ends below the bar, not under it ----
  await phone.evaluate(() => window.scrollTo(0, 0));
  await phone.getByLabel('Search this character').fill('persu');
  await expect(phone.getByText('3 found', { exact: true })).toBeVisible();
  await expect(phone.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
  expect((await barBox(phone)).height).toBeLessThanOrEqual(44);
  const current = phone.locator('[data-match][data-current]').first();
  await expect(current).toBeVisible();
  await expect
    .poll(async () => {
      const bar = await barBox(phone);
      const m = await current.boundingBox();
      return m !== null && m.y >= bar.y + bar.height - 1 && m.y + m.height <= 800;
    })
    .toBe(true);
  await phone.getByRole('button', { name: 'Next', exact: true }).click();
  await expect
    .poll(async () => {
      const bar = await barBox(phone);
      const m = await phone.locator('[data-match][data-current]').first().boundingBox();
      return m !== null && m.y >= bar.y + bar.height - 1;
    })
    .toBe(true);
  await phone.getByLabel('Search this character').fill('');

  // ---- Entity pages that are not a character: the same height ----
  for (const [path, noun] of [
    [`items/${item}`, 'item'],
    [`rules/${rule}`, 'rule'],
  ] as const) {
    await phone.goto(`/s/${systemId}/${path}`);
    await expect(phone.getByLabel(`Search this ${noun}`)).toBeVisible();
    await phone.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect((await barBox(phone)).height).toBeLessThanOrEqual(44);
    await expect(phone.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  }
  await phoneContext.close();

  // ---- A wide screen: the bar keeps its content and wraps as before ----
  const wideContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const wide = await wideContext.newPage();
  await login(wide, 'dm', 'dm-password');
  await wide.goto(`/s/${systemId}/characters/${hero}/skills`);
  await expect(wide.locator('[data-editor]')).toHaveAttribute('data-sheet-page', 'skills');
  await expect(wide.getByLabel('Search this character')).toBeVisible();
  await expect(wide.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  expect((await barBox(wide)).height).toBeGreaterThan(44 - 1); // py-2 plus a 34 px button: 50 px
  await wide.getByLabel('Search this character').fill('persu');
  await expect(wide.getByText(/^3 found/)).toBeVisible();
  await expect(wide.getByRole('button', { name: 'Previous', exact: true })).toBeVisible();
  await expect(wide.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
  await wideContext.close();
});

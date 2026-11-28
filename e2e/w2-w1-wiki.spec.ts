import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// W1: the world wiki. Pages in a tree, search and category filter, the trail and the child list;
// a player on a phone sees the opened pages only.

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
const REALM = 'W1 Realm of Velor';
const PORT = 'W1 Port Saltreach';
const CRYPT = 'W1 Sealed Crypt';
const CATEGORY = 'W1 Harbours';

/** A row of the wiki tree, and the link of that row itself (not of the pages under it). */
const row = (page: Page, name: string) => page.locator(`li[data-wiki-row="${name}"]`);
const rowLink = (page: Page, name: string) => row(page, name).locator(':scope > div > a');
const idInUrl = (page: Page) => new URL(page.url()).pathname.split('/').pop()!;

test('wiki: the DM makes a page and a child page, finds them, sees the trail and the child list; a player sees only opened pages', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);

  // ---- DM: a new page from the tab; it opens in Edit ----
  await dm.goto(`/s/${systemId}/wiki`);
  const tree = dm.locator('[data-wiki-tree]');
  await tree.getByRole('textbox', { name: 'New wiki page', exact: true }).fill(REALM);
  await tree.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dm.locator('[data-entity-name], [data-name-line] input').first()).toBeVisible();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(rowLink(dm, REALM)).toBeVisible();
  const realm = idInUrl(dm);

  // ---- "+ Child page" makes a page under it, and opens that one ----
  await dm.getByRole('textbox', { name: 'Name of the child page', exact: true }).fill(PORT);
  await dm.getByRole('button', { name: '+ Child page', exact: true }).click();
  await expect(dm).not.toHaveURL(new RegExp(`${realm}$`));
  const port = idInUrl(dm);
  await expect(dm.locator('[data-wiki-trail]').getByRole('link', { name: REALM, exact: true })).toBeVisible();
  await expect(dm.getByRole('combobox', { name: 'Parent page', exact: true })).toHaveValue(realm);
  // A page of its own branch is not offered as its parent.
  await dm.locator('[data-wiki-trail]').getByRole('link', { name: REALM, exact: true }).click();
  await expect(dm).toHaveURL(new RegExp(`${realm}$`));
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.getByRole('combobox', { name: 'Parent page', exact: true }).locator(`option[value="${port}"]`)).toHaveCount(0);
  await dm.getByRole('button', { name: 'Done', exact: true }).click();

  // ---- A category and a summary on the child; a DM-only page under the realm; the two open to players ----
  await api(dm, 'entity.setField', { id: port, fieldId: 'categories', value: [CATEGORY] });
  await api(dm, 'entity.setField', { id: port, fieldId: 'summary', value: 'Salt, gulls and smugglers' });
  const crypt = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'wiki', name: CRYPT, campaignIds: [] })).id;
  await api(dm, 'entity.link', { fromId: crypt, kind: 'parent', toId: realm, data: {} });
  await api(dm, 'entity.setVisibility', { id: realm, audience: ALL });
  await api(dm, 'entity.setVisibility', { id: port, audience: ALL });

  // ---- The tree: both pages under the realm; the DM-only one tinted, with its chip ----
  await dm.goto(`/s/${systemId}/wiki`);
  await expect(row(dm, REALM).locator(`li[data-wiki-row="${PORT}"]`)).toBeVisible();
  await expect(row(dm, REALM).locator(`li[data-wiki-row="${CRYPT}"]`)).toBeVisible();
  await expect(rowLink(dm, CRYPT)).toHaveClass(/secret-row/);
  await expect(rowLink(dm, CRYPT).locator('[data-vis="secret"]')).toHaveText('DM only');
  await expect(rowLink(dm, PORT)).not.toHaveClass(/secret-row/);

  // A branch closes and opens again.
  const toggle = row(dm, REALM).getByRole('button', { name: `Close ${REALM}`, exact: true });
  await toggle.click();
  await expect(row(dm, PORT)).toHaveCount(0);
  await row(dm, REALM).getByRole('button', { name: `Open ${REALM}`, exact: true }).click();
  await expect(row(dm, PORT)).toBeVisible();

  // ---- Search finds the child by its category, and the filter by category ----
  const search = tree.getByRole('searchbox', { name: 'Search the wiki', exact: true });
  await search.fill('w1 harb');
  await expect(rowLink(dm, PORT)).toBeVisible();
  await expect(row(dm, CRYPT)).toHaveCount(0);
  await expect(row(dm, REALM)).toHaveCount(0);
  await search.fill('smugglers');
  await expect(rowLink(dm, PORT)).toBeVisible();
  await expect(row(dm, CRYPT)).toHaveCount(0);
  await search.fill('');
  const categoryFilter = tree.getByRole('combobox', { name: 'Category filter', exact: true });
  await categoryFilter.selectOption({ label: CATEGORY });
  await expect(rowLink(dm, PORT)).toBeVisible();
  await expect(row(dm, CRYPT)).toHaveCount(0);
  await categoryFilter.selectOption({ value: '' });
  await expect(rowLink(dm, CRYPT)).toBeVisible();

  // ---- The realm in Read: its child pages under the text ----
  await rowLink(dm, REALM).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const children = dm.locator('[data-wiki-children]');
  await expect(children.locator(`[data-wiki-child="${PORT}"]`)).toContainText('Salt, gulls and smugglers');
  await expect(children.locator(`[data-wiki-child="${CRYPT}"]`)).toBeVisible();
  await dm.screenshot({ path: path.join(shots, 'w1-wiki-dm.png'), fullPage: true });

  // ---- The child: the trail above its name leads back ----
  await children.getByRole('link', { name: PORT, exact: true }).click();
  await expect(dm).toHaveURL(new RegExp(`${port}$`));
  const trail = dm.locator('[data-wiki-trail]');
  await expect(trail.getByRole('link', { name: REALM, exact: true })).toBeVisible();

  // ---- Elara on a phone: the opened pages are there, the DM-only one is not; eleven icons on one line ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await expect(elara.locator('header.bar nav a')).toHaveCount(11);
  const tops = await elara.locator('header.bar nav a').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await elara.locator('header.bar nav').getByRole('link', { name: 'Wiki', exact: true }).click();
  await expect(row(elara, REALM).locator(`li[data-wiki-row="${PORT}"]`)).toBeVisible();
  await expect(row(elara, CRYPT)).toHaveCount(0);
  await expect(elara.locator('[data-vis]')).toHaveCount(0);
  await expect(elara.locator('.secret, .secret-row')).toHaveCount(0);
  await rowLink(elara, REALM).click();
  await expect(elara.locator(`[data-wiki-child="${PORT}"]`)).toBeVisible();
  await expect(elara.locator(`[data-wiki-child="${CRYPT}"]`)).toHaveCount(0);
  expect(await elara.content()).not.toContain(CRYPT);
  await elara.locator(`[data-wiki-child="${PORT}"]`).getByRole('link', { name: PORT, exact: true }).click();
  await expect(elara.locator('[data-wiki-trail]').getByRole('link', { name: REALM, exact: true })).toBeVisible();
  // The DM-only page is not sent to her at all.
  const rows = await api<{ name: string }[]>(elara, 'entity.list', { systemId, typeKey: 'wiki' }, true);
  expect(rows.map((r) => r.name)).toContain(PORT);
  expect(rows.map((r) => r.name)).not.toContain(CRYPT);
  await elara.screenshot({ path: path.join(shots, 'w1-wiki-player-phone.png'), fullPage: true });

  await dmContext.close();
  await elaraContext.close();
});

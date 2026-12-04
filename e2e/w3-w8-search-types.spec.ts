import { expect, test, type Page } from '@playwright/test';

// The global search finds types that have no tab of their own (task W8). Runs after phase0.spec.ts in the
// same database: the DM "dm" exists. Everything this test makes carries "(W8)" and a made-up word.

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
const WORD = 'quillmarrow';
const LIST = `Quillmarrow Circle Spells (W8)`;
const COMPONENT = `Quillmarrow Dust (W8)`;

const hit = (page: Page, name: string) => page.locator(`[data-search-panel] li[data-search-hit="${name}"]`);

test('global search: a spell list is listed under Spells and opens a page that shows it; a type with no screen is listed under Other', async ({ browser }) => {
  const context = await browser.newContext();
  const dm = await context.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);

  const create = async (typeKey: string, name: string) => (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name, campaignIds: [] })).id;
  const list = await create('spelllist', LIST);
  await api(dm, 'entity.setVisibility', { id: list, audience: ALL });
  const component = await create('component', COMPONENT);

  await dm.goto(`/s/${systemId}/characters`);
  const field = dm.locator('header.bar').getByRole('searchbox', { name: 'Search the System', exact: true });
  await field.fill(WORD);
  const panel = dm.locator('[data-search-panel]');
  // The list sits in the Spells group, the component in the last group "Other".
  await expect(panel.locator(`[data-search-group="spell"] li[data-search-hit="${LIST}"]`)).toBeVisible();
  await expect(panel.locator(`[data-search-group="other"] li[data-search-hit="${COMPONENT}"]`)).toBeVisible();
  await expect(panel.locator('[data-search-group="other"] h3')).toHaveText('Other');
  // Every result is listed: the count of "All" is the sum of the groups.
  const count = async (loc: ReturnType<Page['locator']>) => Number(((await loc.textContent()) ?? '').match(/(\d+)\s*$/)?.[1]);
  const typed = await panel.locator('[data-search-type]:not([data-search-type=""])').evaluateAll((els) => els.map((el) => Number(el.textContent?.match(/(\d+)\s*$/)?.[1])));
  expect(await count(panel.locator('[data-search-type=""]'))).toBe(typed.reduce((a, b) => a + b, 0));
  await expect(panel.locator('li[data-search-hit]')).toHaveCount(typed.reduce((a, b) => a + b, 0));

  // The filter by type: spell lists alone.
  await panel.locator('[data-search-type="spelllist"]').click();
  await expect(panel.locator('[data-search-type="spelllist"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(hit(dm, LIST)).toBeVisible();
  await expect(hit(dm, COMPONENT)).toHaveCount(0);
  await panel.locator('[data-search-type=""]').click();

  // The list opens in the Spells tab, on a page that shows it.
  await hit(dm, LIST).getByRole('link').click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/spells/${list}$`));
  await expect(dm.locator('[data-entity-name]')).toHaveText(LIST);

  // A type with no screen opens the plain entry page.
  await field.fill(WORD);
  await hit(dm, COMPONENT).getByRole('link').click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/notes/${component}$`));
  await expect(dm.locator('[data-entity-name]')).toHaveText(COMPONENT);

  await context.close();
});

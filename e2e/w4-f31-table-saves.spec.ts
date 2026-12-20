import { expect, test, type Page } from '@playwright/test';
import { openPage } from './sheet-pages';

// F31: a table saves one request at a time, so no cell is lost. Runs after phase0.spec.ts in the same
// database: the DM "dm" exists. Everything this test makes carries "(F31)" in its name, so no other
// test meets it.
// The saves of the Attacks table pass through `page.route`, which can hold one back. Three cells typed
// quickly while the first save is held leave as ONE next save when it is answered, so the older table
// cannot arrive last. A cell typed just before another page of the sheet is opened, and one typed
// just before the tab is reloaded, are saved as well.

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

const CHARACTER = 'Corvin Ashby (F31)';
const COLUMNS = ['Attack', 'Bonus', 'Damage', 'Range', 'Notes'];
const ATTACKS = ['Longsword (F31)', 'Shortbow (F31)', 'Handaxe (F31)'];
type Table = { columns: string[]; rows: string[][] };

test('a table saves one request at a time: three quick cells, a cell just before another page, a cell just before a reload', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dm = await context.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER, campaignIds: [] });
  await api(dm, 'entity.setField', { id, fieldId: 'attacks', value: { columns: COLUMNS, rows: ATTACKS.map(() => COLUMNS.map(() => '')) } });
  const attacks = async () => (await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id }, true)).values.attacks as Table;
  const url = (page: string) => `/s/${systemId}/characters/${id}/${page}`;

  // Every save of the Attacks table is counted here; while `gate` is set, each one waits for it.
  const saves: string[] = [];
  let gate: Promise<void> | null = null;
  const isSave = (u: URL) => u.pathname.startsWith('/trpc/') && u.pathname.includes('entity.setField');
  await dm.route(isSave, async (route) => {
    const body = route.request().postData() ?? '';
    if (body.includes('"attacks"')) {
      saves.push(body);
      if (gate) await gate;
    }
    await route.continue();
  });
  const hold = () => {
    let release = () => {};
    gate = new Promise<void>((r) => (release = r));
    return () => {
      release();
      gate = null;
    };
  };

  const editor = dm.locator('[data-editor]');
  const table = dm.locator('[data-field="attacks"]');
  const cell = (row: number, column: number) => table.getByLabel(`Row ${row}, column ${column}`, { exact: true });
  const edit = async () => {
    await dm.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor).toHaveAttribute('data-editor', 'edit');
  };

  await dm.goto(url('combat'));
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await edit();
  await expect(cell(3, 1)).toBeVisible();

  // ---- Three cells typed quickly while the first save is held back ----
  const release = hold();
  for (const [i, text] of ATTACKS.entries()) {
    await cell(i + 1, 1).fill(text);
    await cell(i + 1, 1).press('Enter');
  }
  await expect.poll(() => saves.length).toBe(1);
  // The table here does not go back while saves wait, and nothing else leaves while the first is on its way.
  for (const [i, text] of ATTACKS.entries()) await expect(cell(i + 1, 1)).toHaveValue(text);
  await dm.waitForTimeout(1000);
  expect(saves).toHaveLength(1);
  release();
  // The two later changes left together, as one save of the newest table, after the first was answered.
  await expect.poll(async () => (await attacks()).rows.map((r) => r[0])).toEqual(ATTACKS);
  await expect.poll(() => saves.length).toBe(2);
  expect(saves[1]).toContain(ATTACKS[2]);

  await dm.reload();
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await edit();
  for (const [i, text] of ATTACKS.entries()) await expect(cell(i + 1, 1)).toHaveValue(text);

  // ---- A cell typed and at once another page of the sheet opened, while its save is held ----
  const before = saves.length;
  const releaseAgain = hold();
  await cell(1, 2).fill('+7');
  await dm.getByRole('navigation', { name: 'Pages of the sheet' }).getByRole('link', { name: /^Skills(\s*\d+)?$/ }).click();
  await expect(dm).toHaveURL(/\/skills$/);
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await expect.poll(() => saves.length).toBe(before + 1);
  releaseAgain();
  await expect.poll(async () => (await attacks()).rows[0]?.[1]).toBe('+7');
  await openPage(dm, 'Combat', true);
  await expect(cell(1, 2)).toHaveValue('+7');
  await expect(cell(3, 1)).toHaveValue(ATTACKS[2]!);

  // ---- A cell typed and at once the tab reloaded: the browser sends it as the page goes ----
  await dm.unroute(isSave);
  await cell(2, 2).fill('+5');
  await dm.reload();
  await expect.poll(async () => (await attacks()).rows[1]?.[1]).toBe('+5');
  await expect(editor).toHaveAttribute('data-editor', 'read');
  await edit();
  await expect(cell(2, 2)).toHaveValue('+5');
  await expect(cell(1, 2)).toHaveValue('+7');
  for (const [i, text] of ATTACKS.entries()) await expect(cell(i + 1, 1)).toHaveValue(text);

  await context.close();
});

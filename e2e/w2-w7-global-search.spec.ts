import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The global search in the header (task W7). Runs after phase0.spec.ts in the same database: the DM
// "dm" and the player Elara exist. Everything this test makes carries "(W7)" in its name and the
// made-up words below, so no other test meets it.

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
const WORD = 'glimmerfen';
// Only in the DM notes of an open note.
const SECRET_WORD = 'vortacleum';
const LEDGER = 'Harbour Ledger (W7)';
const TIDES = 'Tide Table (W7)';
const PLOT = 'Hidden Plot (W7)';

const hit = (page: Page, name: string) => page.locator(`[data-search-panel] li[data-search-hit="${name}"]`);

test('global search: the DM finds a word, filters by type and opens a result; a player on a phone does not find a DM-only note', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);

  // ---- An open note, an open rule with a table, and a DM-only note, all with the word ----
  const create = async (typeKey: string, name: string) => (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name, campaignIds: [] })).id;
  const ledger = await create('note', LEDGER);
  await api(dm, 'entity.setField', { id: ledger, fieldId: 'summary', value: `Debts of the ${WORD} traders` });
  await api(dm, 'entity.setField', { id: ledger, fieldId: 'dm_notes', value: `The ${SECRET_WORD} is forged` });
  await api(dm, 'entity.setVisibility', { id: ledger, audience: ALL });
  const tides = await create('rule', TIDES);
  await api(dm, 'entity.setField', { id: tides, fieldId: 'table', value: { columns: ['Month', 'Tide'], rows: [['Hammer', `High ${WORD} tide`]] } });
  await api(dm, 'entity.setVisibility', { id: tides, audience: ALL });
  const plot = await create('note', PLOT);
  await api(dm, 'entity.setField', { id: plot, fieldId: 'body', value: `The ${WORD} smugglers serve the duke` });

  // ---- DM: Ctrl+K opens the search; the three are found, grouped by type, the word marked ----
  await dm.goto(`/s/${systemId}/characters`);
  const field = dm.locator('header.bar').getByRole('searchbox', { name: 'Search the System', exact: true });
  await expect(field).toBeVisible();
  await dm.keyboard.press('Control+k');
  await expect(field).toBeFocused();
  await field.fill(WORD);
  const panel = dm.locator('[data-search-panel]');
  await expect(hit(dm, LEDGER)).toBeVisible();
  await expect(hit(dm, TIDES)).toBeVisible();
  await expect(hit(dm, PLOT)).toBeVisible();
  await expect(panel.locator(`[data-search-group="rule"] li[data-search-hit="${TIDES}"]`)).toBeVisible();
  await expect(panel.locator(`[data-search-group="note"] li[data-search-hit="${PLOT}"]`)).toBeVisible();
  await expect(hit(dm, TIDES).locator('[data-search-mark]')).toHaveText(WORD);
  await expect(hit(dm, LEDGER)).toContainText('in Summary');
  await expect(hit(dm, TIDES)).toContainText('in Table');
  await dm.screenshot({ path: path.join(shots, 'w7-global-search-dm.png') });

  // ---- The type filter: Rules only, then everything again ----
  await panel.locator('[data-search-type="rule"]').click();
  await expect(panel.locator('[data-search-type="rule"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(hit(dm, TIDES)).toBeVisible();
  await expect(hit(dm, LEDGER)).toHaveCount(0);
  await expect(hit(dm, PLOT)).toHaveCount(0);
  await panel.locator('[data-search-type=""]').click();
  await expect(hit(dm, PLOT)).toBeVisible();

  // ---- Escape closes the panel; a result opens the entry's page ----
  await dm.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await field.click();
  await expect(hit(dm, PLOT)).toBeVisible();
  await hit(dm, PLOT).getByRole('link').click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/notes/${plot}$`));
  await expect(dm.locator('[data-entity-name]')).toHaveText(PLOT);
  await expect(panel).toHaveCount(0);
  // A click elsewhere closes it too.
  await field.click();
  await expect(hit(dm, PLOT)).toBeVisible();
  await dm.mouse.click(1200, 700);
  await expect(panel).toHaveCount(0);
  // The word in the DM notes is found by the DM.
  await field.fill(SECRET_WORD);
  await expect(hit(dm, LEDGER)).toBeVisible();
  await expect(hit(dm, LEDGER)).toContainText('in Secrets');

  // ---- Elara on a phone: an icon opens the field; the DM-only note and the DM notes are not found ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  // The tab icons still sit on one line.
  const tops = await elara.locator('header.bar nav a').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  const phoneField = elara.locator('header.bar').getByRole('searchbox', { name: 'Search the System', exact: true });
  await expect(phoneField).toBeHidden();
  await elara.locator('header.bar').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(phoneField).toBeFocused();
  await phoneField.fill(WORD);
  await expect(hit(elara, LEDGER)).toBeVisible();
  await expect(hit(elara, TIDES)).toBeVisible();
  await expect(hit(elara, PLOT)).toHaveCount(0);
  await elara.screenshot({ path: path.join(shots, 'w7-global-search-player-phone.png') });
  await phoneField.fill(SECRET_WORD);
  await expect(elara.locator('[data-search-empty]')).toBeVisible();
  await expect(hit(elara, LEDGER)).toHaveCount(0);
  // Nothing of the DM-only note reaches her.
  const found = await api<{ hits: { name: string }[] }>(elara, 'search.system', { systemId, query: WORD }, true);
  expect(found.hits.map((h) => h.name)).toEqual(expect.arrayContaining([LEDGER, TIDES]));
  expect(JSON.stringify(found)).not.toContain(PLOT);
  expect(JSON.stringify(await api(elara, 'search.system', { systemId, query: SECRET_WORD }, true))).not.toContain('forged');
  // A result opens the page on the phone.
  await phoneField.fill(WORD);
  await hit(elara, TIDES).getByRole('link').click();
  await expect(elara).toHaveURL(new RegExp(`/s/${systemId}/rules/${tides}$`));
  await expect(elara.locator('[data-entity-name]')).toHaveText(TIDES);

  await dmContext.close();
  await elaraContext.close();
});

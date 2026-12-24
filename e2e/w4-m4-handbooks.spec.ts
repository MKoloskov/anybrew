import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// M4: handbooks. The DM imports a small handbook file with one class, one feat, one spell and one rule
// on the Rules tab, sees the review, imports, opens the handbook's page and the spell's page, which
// names its handbook. Elara on a phone sees the handbook's page without the entry the DM hid.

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

const BOOK = 'W4M4 Tome of Tests';
const CLASS = 'W4M4 Lamplighter';
const ABILITY = 'W4M4 Kindle';
const FEAT = 'W4M4 Steady Hands';
const SPELL = 'W4M4 Glimmer';
const RULE = 'W4M4 Darkness';
const handbookFile = {
  format: 'anybrew-handbook',
  version: 1,
  name: BOOK,
  description: '<p>A small handbook of the browser tests.</p>',
  source: 'The browser tests',
  edition: 'v1',
  classes: [{ anybrew: 'class', name: CLASS, hitDie: 8, features: [{ name: ABILITY, level: 1, description: '<p>Lights a lamp.</p>' }] }],
  features: [{ name: FEAT, type: 'Feat', description: '<p>Never drops a torch.</p>' }],
  spells: [{ name: SPELL, circle: 0, range: '10 feet', description: '<p>A faint light.</p>' }],
  rules: [{ name: RULE, text: '<p>Darkness and light.</p>' }],
};

test('handbooks: the DM reviews and imports a handbook file, opens its page and an entry; a player on a phone sees the handbook page', async ({ browser }) => {
  const dmContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);

  // ---- Rules: the review lists every part before anything is saved ----
  await dm.goto(`/s/${systemId}/rules`);
  await dm.locator('[data-handbook-file]').setInputFiles({ name: 'tome.handbook.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(handbookFile)) });
  const review = dm.getByRole('dialog', { name: 'Review the handbook file', exact: true });
  await expect(review).toBeVisible();
  await expect(review.getByRole('heading', { name: BOOK, exact: true })).toBeVisible();
  for (const part of ['classes', 'features', 'spells', 'rules']) await expect(review.locator(`[data-review-part="${part}"]`)).toBeVisible();
  await expect(review.locator('[data-review-entry]')).toHaveCount(5);
  await expect(review.locator('[data-review-entry][data-review-status="new"]')).toHaveCount(5);
  await expect(review.locator('[data-review-count]')).toHaveAttribute('data-review-count', '5');
  // Leaving an entry out and taking it back counts.
  await review.getByRole('checkbox', { name: `Import ${RULE}`, exact: true }).uncheck();
  await expect(review.locator('[data-review-count]')).toHaveAttribute('data-review-count', '4');
  await review.getByRole('checkbox', { name: `Import ${RULE}`, exact: true }).check();
  await expect(review.locator('[data-review-count]')).toHaveAttribute('data-review-count', '5');
  await dm.screenshot({ path: path.join(shots, 'm4-handbook-review.png'), fullPage: true });
  await review.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(review).toHaveCount(0);

  // ---- The handbook's page lists what it brought, by type ----
  await expect(dm.getByRole('heading', { name: BOOK, exact: true })).toBeVisible();
  const contents = dm.locator('[data-handbook-entries]');
  await expect(contents).toHaveAttribute('data-handbook-entries', '5');
  await expect(contents.locator(`[data-handbook-group="Classes"] [data-handbook-entry="${CLASS}"]`)).toBeVisible();
  await expect(contents.locator(`[data-handbook-group="Features"] [data-handbook-entry="${ABILITY}"]`)).toBeVisible();
  await expect(contents.locator(`[data-handbook-group="Features"] [data-handbook-entry="${FEAT}"]`)).toBeVisible();
  await expect(contents.locator(`[data-handbook-group="Spells"] [data-handbook-entry="${SPELL}"]`)).toBeVisible();
  await expect(contents.locator(`[data-handbook-group="Rules"] [data-handbook-entry="${RULE}"]`)).toBeVisible();
  const handbookUrl = dm.url();
  await dm.screenshot({ path: path.join(shots, 'm4-handbook-page.png'), fullPage: true });

  // ---- An entry's page names its handbook, which opens the handbook again ----
  await contents.getByRole('link', { name: SPELL, exact: true }).click();
  await expect(dm.getByRole('heading', { name: SPELL, exact: true })).toBeVisible();
  const from = dm.locator(`[data-handbooks-of] [data-handbook-of="${BOOK}"]`);
  await expect(from).toBeVisible();
  await from.getByRole('link', { name: BOOK, exact: true }).click();
  await expect(dm.locator('[data-handbook-entries]')).toHaveAttribute('data-handbook-entries', '5');

  // The DM hides the rule from the players.
  const ruleId = (await api<{ id: string; name: string }[]>(dm, 'entity.list', { systemId, typeKey: 'rule' }, true)).find((r) => r.name === RULE)!.id;
  await api(dm, 'entity.setVisibility', { id: ruleId, audience: { all: false, players: [], parties: [] } });

  // ---- Elara on a phone: the handbook's page without the hidden rule ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(handbookUrl);
  await expect(elara.getByRole('heading', { name: BOOK, exact: true })).toBeVisible();
  const hers = elara.locator('[data-handbook-entries]');
  await expect(hers).toHaveAttribute('data-handbook-entries', '4');
  await expect(hers.locator(`[data-handbook-entry="${RULE}"]`)).toHaveCount(0);
  await expect(hers.locator(`[data-handbook-entry="${SPELL}"]`)).toBeVisible();
  await expect(elara.getByRole('button', { name: 'Import a handbook file…', exact: true })).toHaveCount(0);
  await elara.screenshot({ path: path.join(shots, 'm4-handbook-phone.png'), fullPage: true });
  await hers.getByRole('link', { name: FEAT, exact: true }).click();
  await expect(elara.getByRole('heading', { name: FEAT, exact: true })).toBeVisible();
  await expect(elara.locator(`[data-handbook-of="${BOOK}"]`)).toBeVisible();

  await dmContext.close();
  await elaraContext.close();
});

import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// S12: Russian names in the translation file. The DM downloads the file, fills one name, brings
// it back, and a Russian reader sees the name next to the English one.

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

const SPELL = 'S12 Ember Veil';
const SPELL_RU = 'Вуаль углей';
const CHARACTER = 'S12 Elara Own Hero';

test('translation names: the DM downloads the names, imports a filled one, and a Russian reader sees it', async ({ browser }, testInfo) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const { id: spell } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'spell', name: SPELL });

  // Elara makes her own character: its name is player-written and stays out of the file.
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  const { id: hero } = await api<{ id: string }>(elara, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER });

  // ---- Data tab: the card says how many names wait ----
  await dm.goto(`/s/${systemId}`);
  await dm.getByRole('link', { name: 'Data' }).click();
  const card = dm.locator('[data-translation-card]');
  await expect(card.locator('[data-translation-names-waiting]')).toContainText(/\d+ names? waits? for a Russian name\./);
  const [download] = await Promise.all([dm.waitForEvent('download'), card.getByRole('button', { name: 'Download texts to translate', exact: true }).click()]);
  const filePath = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(filePath);
  const file = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  expect(file.instructions).toContain('transliterated');
  const entry = file.names.find((n: any) => n.entityId === spell);
  expect(entry).toMatchObject({ typeKey: 'spell', name: SPELL, ru: '' });
  expect(file.names.some((n: any) => n.entityId === hero)).toBeFalsy();

  // ---- Translated "in a session": one name filled in ----
  entry.ru = SPELL_RU;
  await card.locator('input[data-translation-file]').setInputFiles({ name: 'names.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const summary = card.locator('[data-translation-summary]');
  await expect(summary.locator('[data-translation-names-stored]')).toHaveAttribute('data-translation-names-stored', '1');
  await expect(summary).toContainText('1 name stored.');
  expect((await api<{ nameRu: string }>(dm, 'entity.get', { id: spell }, true)).nameRu).toBe(SPELL_RU);

  // ---- The same file again: the name has its Russian by now and is not overwritten ----
  await card.locator('input[data-translation-file]').setInputFiles({ name: 'names.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(summary.locator('[data-translation-names-stored]')).toHaveAttribute('data-translation-names-stored', '0');
  await expect(summary.locator('[data-translation-names-skipped="hasRussian"]')).toHaveAttribute('data-count', '1');
  await expect(summary.locator('[data-translation-names-skipped="hasRussian"]')).toContainText(SPELL);

  // ---- The Russian name is on the entry: the player in Russian reads it next to the English one ----
  await api(elara, 'auth.setLanguage', { language: 'ru' });
  await elara.goto(`/s/${systemId}/spells/${spell}`);
  await expect(elara.getByText(SPELL_RU).filter({ visible: true }).first()).toBeVisible();
  // Later tests expect her to read in English.
  await api(elara, 'auth.setLanguage', { language: 'en' });

  // The player cannot ask for the file.
  const res = await elara.request.get(`/trpc/translation.exportFile?input=${encodeURIComponent(JSON.stringify({ systemId }))}`);
  expect(res.status()).toBe(403);
});

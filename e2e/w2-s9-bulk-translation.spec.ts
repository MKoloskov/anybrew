import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// Bulk translation (task S9): download the texts to translate, fill one, bring the file back.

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

test('bulk translation: the DM downloads the texts, imports the translated file, and a Russian reader reads it', async ({ browser }, testInfo) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  // A spell: open to every player, with an English description and no Russian yet.
  const { id: spell } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'spell', name: 'S9 Starfall Lance' });
  await api(dm, 'entity.setField', { id: spell, fieldId: 'description', value: '<p>A lance of falling starlight.</p>' });

  // ---- Data tab: the card says how many texts wait, and the download is a JSON file ----
  await dm.goto(`/s/${systemId}`);
  await dm.getByRole('link', { name: 'Data' }).click();
  const card = dm.locator('[data-translation-card]');
  await expect(card.getByRole('heading', { name: 'Translation', exact: true })).toBeVisible();
  await expect(card.locator('[data-translation-waiting]')).toContainText(/\d+ texts? waits? for translation\./);
  const [download] = await Promise.all([dm.waitForEvent('download'), card.getByRole('button', { name: 'Download texts to translate', exact: true }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  const filePath = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(filePath);
  const file = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  expect(file).toMatchObject({ format: 'anybrew-translation', version: 1, systemId });
  expect(Array.isArray(file.glossary)).toBeTruthy();
  const entry = file.texts.find((t: any) => t.entityId === spell && t.fieldId === 'description');
  expect(entry).toMatchObject({ entityName: 'S9 Starfall Lance', format: 'html', status: 'missing', source: '<p>A lance of falling starlight.</p>', ru: '' });
  await dm.screenshot({ path: path.join(shots, 'w2-s9-data-translation.png'), fullPage: true });

  // ---- Translated "in a session": one Russian text filled in, the rest left empty ----
  entry.ru = '<p>Копьё падающего звёздного света.</p>';
  await card.locator('input[data-translation-file]').setInputFiles({ name: 'translated.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const summary = card.locator('[data-translation-summary]');
  await expect(summary.locator('[data-translation-stored]')).toHaveAttribute('data-translation-stored', '1');
  await expect(summary).toContainText('1 translation stored.');
  // This spell no longer waits.
  const again = await api<{ texts: { entityId: string }[] }>(dm, 'translation.exportFile', { systemId }, true);
  expect(again.texts.some((t) => t.entityId === spell)).toBeFalsy();

  // ---- The same file again: nothing new is stored, the text is counted as already there ----
  await card.locator('input[data-translation-file]').setInputFiles({ name: 'translated.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(summary.locator('[data-translation-stored]')).toHaveAttribute('data-translation-stored', '0');
  await expect(summary.locator('[data-translation-skipped="unchanged"]')).toHaveAttribute('data-count', '1');
  await expect(summary.locator('[data-translation-skipped="unchanged"]')).toContainText('S9 Starfall Lance: Description');

  // ---- A file of another kind is refused with a message ----
  await card.locator('input[data-translation-file]').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"something"}') });
  await expect(card.getByRole('alert')).toContainText('This is not a translation file');

  // ---- Elara reads in Russian on her phone ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await api(elara, 'auth.setLanguage', { language: 'ru' });
  await elara.goto(`/s/${systemId}/spells/${spell}`);
  await expect(elara.getByText('Копьё падающего звёздного света.')).toBeVisible();
  await elara.getByRole('button', { name: 'Show original', exact: true }).click();
  await expect(elara.getByText('A lance of falling starlight.')).toBeVisible();
  await elara.screenshot({ path: path.join(shots, 'w2-s9-russian-phone.png'), fullPage: true });
  // Later tests expect her to read in English.
  await api(elara, 'auth.setLanguage', { language: 'en' });

  // The player cannot ask for the file.
  const res = await elara.request.get(`/trpc/translation.exportFile?input=${encodeURIComponent(JSON.stringify({ systemId }))}`);
  expect(res.status()).toBe(403);
});

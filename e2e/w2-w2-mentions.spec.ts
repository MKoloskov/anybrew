import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// W2: @mentions of entries in formatted texts, and the "Mentioned in" list of a page.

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
const NOTES = 'W2M Riverside Notes';
// Each name starts with a word no other test uses: the choice is asked for by the start of that word.
const GUILD = 'Quillantern Guild W2M';
const GUILD_RENAMED = 'Lampwrights W2M';
const COURT = 'Hollowmere Court W2M';
const HIDDEN = '[unavailable entry]';

test('mentions: the DM writes them with the @ choice and follows one; "Mentioned in" lists the page; a player on a phone gets plain words for a DM-only entry', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  await api(dm, 'auth.setLanguage', { language: 'en' });
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const create = async (name: string) => (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'wiki', name, campaignIds: [] })).id;

  // ---- Three wiki pages: the notes and the guild are open to players, the court is DM-only ----
  const notes = await create(NOTES);
  const guild = await create(GUILD);
  const court = await create(COURT);
  await api(dm, 'entity.setVisibility', { id: notes, audience: ALL });
  await api(dm, 'entity.setVisibility', { id: guild, audience: ALL });

  // ---- The DM writes the text of the notes: `@` and a part of a name opens the choice ----
  await dm.goto(`/s/${systemId}/wiki/${notes}`);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const editor = dm.locator('[data-editor]').getByRole('textbox', { name: 'Text', exact: true });
  await editor.click();
  await dm.keyboard.type('Visit the @Quillant');
  const choices = dm.locator('[data-mention-choices]');
  await expect(choices.locator(`[data-mention-choice="${GUILD}"]`)).toBeVisible();
  // The type stands beside the name, and other pages are not offered for this part of a name.
  await expect(choices.locator(`[data-mention-choice="${GUILD}"]`)).toContainText('wiki page');
  await expect(choices.locator(`[data-mention-choice="${COURT}"]`)).toHaveCount(0);
  await expect(choices.locator('[aria-selected="true"]')).toHaveAttribute('data-mention-choice', GUILD);
  await dm.keyboard.press('Enter');
  await expect(choices).toHaveCount(0);
  await expect(editor.locator(`a[data-mention="${guild}"]`)).toHaveText(GUILD);

  // The second one is chosen with a click.
  await dm.keyboard.type('and the @Hollowme');
  await choices.locator(`[data-mention-choice="${COURT}"]`).click();
  await expect(editor.locator(`a[data-mention="${court}"]`)).toHaveText(COURT);
  await dm.keyboard.type('today.');
  await dm.getByRole('button', { name: 'Done', exact: true }).click();

  // ---- Read: both mentions are links; the text is stored with them ----
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const text = dm.locator('[data-editor] div.rich').first();
  await expect(text.locator(`a[data-mention="${guild}"]`)).toHaveText(GUILD);
  await expect(text.locator(`a[data-mention="${court}"]`)).toHaveText(COURT);
  await expect(text).toContainText('today.');
  await expect
    .poll(async () => String((await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id: notes }, true)).values.text ?? ''))
    .toContain(`data-mention="${court}"`);
  await dm.screenshot({ path: path.join(shots, 'w2-mentions-dm.png'), fullPage: true });

  // ---- A click on a mention opens the page of the entry, in its tab; "Mentioned in" lists the notes there ----
  await text.locator(`a[data-mention="${guild}"]`).click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/wiki/${guild}$`));
  const mentionedIn = dm.locator('[data-mentioned-in]');
  await expect(mentionedIn.getByRole('heading', { name: 'Mentioned in', exact: true })).toBeVisible();
  await expect(mentionedIn.locator(`[data-mentioned-in-row="${NOTES}"]`)).toBeVisible();
  await mentionedIn.getByRole('link', { name: NOTES, exact: true }).click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/wiki/${notes}$`));

  // ---- The DM-only court mentions the guild too; a rename of the guild shows in the notes ----
  await api(dm, 'entity.setField', { id: court, fieldId: 'text', value: `<p>Watches the <a data-mention="${guild}">${GUILD}</a>.</p>` });
  await api(dm, 'entity.rename', { id: guild, name: GUILD_RENAMED });
  await dm.goto(`/s/${systemId}/wiki/${notes}`);
  await expect(dm.locator('[data-editor] div.rich').first().locator(`a[data-mention="${guild}"]`)).toHaveText(GUILD_RENAMED);
  await dm.goto(`/s/${systemId}/wiki/${guild}`);
  await expect(dm.locator(`[data-mentioned-in] [data-mentioned-in-row="${NOTES}"]`)).toBeVisible();
  await expect(dm.locator(`[data-mentioned-in] [data-mentioned-in-row="${COURT}"]`)).toBeVisible();

  // ---- Elara on a phone: the guild is a link, the DM-only court is plain words; nothing of it is sent ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/wiki/${notes}`);
  const elaraText = elara.locator('[data-editor] div.rich').first();
  await expect(elaraText.locator(`a[data-mention="${guild}"]`)).toHaveText(GUILD_RENAMED);
  await expect(elaraText).toContainText(HIDDEN);
  await expect(elaraText.locator('a[data-mention]')).toHaveCount(1);
  const content = await elara.content();
  expect(content).not.toContain(COURT);
  expect(content).not.toContain(court);
  const sent = JSON.stringify(await api(elara, 'entity.get', { id: notes }, true));
  expect(sent).toContain(HIDDEN);
  expect(sent).not.toContain(COURT);
  expect(sent).not.toContain(court);
  // The page does not get wider than the phone.
  expect(await elara.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await elara.screenshot({ path: path.join(shots, 'w2-mentions-player-phone.png'), fullPage: true });

  // She follows the mention; "Mentioned in" shows her the notes, and not the court.
  await elaraText.locator(`a[data-mention="${guild}"]`).click();
  await expect(elara).toHaveURL(new RegExp(`/s/${systemId}/wiki/${guild}$`));
  await expect(elara.locator(`[data-mentioned-in] [data-mentioned-in-row="${NOTES}"]`)).toBeVisible();
  await expect(elara.locator('[data-mentioned-in] [data-mentioned-in-row]')).toHaveCount(1);
  expect(await elara.content()).not.toContain(COURT);
  const rows = await api<{ name: string }[]>(elara, 'mention.in', { id: guild }, true);
  expect(rows.map((r) => r.name)).toEqual([NOTES]);
  const offered = await api<{ name: string }[]>(elara, 'mention.choices', { systemId }, true);
  expect(offered.map((c) => c.name)).toContain(GUILD_RENAMED);
  expect(offered.map((c) => c.name)).not.toContain(COURT);

  await dmContext.close();
  await elaraContext.close();
});

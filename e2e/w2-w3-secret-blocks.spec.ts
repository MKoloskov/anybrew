import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts and u2-character-list.spec.ts in the same database: the DM "dm" and the
// players Elara and Mira exist.
// W3: secret blocks. The DM writes a wiki text with one ordinary paragraph and one secret block for
// Elara and sees its chip; Elara reads both paragraphs as ordinary text; Mira on a phone reads the
// first paragraph only, and nothing of the secret is sent to her.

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
const LEDGER = 'W3S Vault Ledger';
const OPEN = 'The ledger lies on the counter.';
// A word no other test uses: it stands in the secret block only.
const WORD = 'quorvexil';
const SECRET = `The vault opens to the word ${WORD}.`;

test('secret blocks: the DM marks a paragraph for one player and sees its chip; that player reads both paragraphs; another player on a phone gets the first one only', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  await api(dm, 'auth.setLanguage', { language: 'en' });
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const ledger = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'wiki', name: LEDGER, campaignIds: [] })).id;
  await api(dm, 'entity.setVisibility', { id: ledger, audience: ALL });
  const storedText = async (page: Page) => String((await api<{ values: Record<string, unknown> }>(page, 'entity.get', { id: ledger }, true)).values.text ?? '');

  // ---- The DM writes two paragraphs and makes the second one a secret block: DM only at first ----
  await dm.goto(`/s/${systemId}/wiki/${ledger}`);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const editor = dm.locator('[data-editor]').getByRole('textbox', { name: 'Text', exact: true });
  await editor.click();
  await dm.keyboard.type(OPEN);
  await dm.keyboard.press('Enter');
  await dm.keyboard.type(SECRET);
  const toggle = dm.locator('[data-editor] [data-secret-toggle]');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const block = editor.locator('div[data-secret]');
  await expect(block).toHaveCount(1);
  await expect(block).toHaveAttribute('data-secret', 'dm');
  await expect(block).toHaveAttribute('data-secret-label', 'DM only');
  await expect(block).toHaveText(SECRET);
  // The first paragraph stays outside the block. (The editor keeps an empty paragraph after a block that ends a text.)
  await expect(editor.locator(':scope > p').first()).toHaveText(OPEN);

  // ---- The audience: Elara, chosen in the picker of the toolbar ----
  const audience = dm.locator('[data-editor] [data-secret-audience]');
  await expect(audience.locator('[data-vis="secret"]')).toHaveText('DM only');
  await audience.getByTitle('Who can see this', { exact: true }).click();
  // A block only narrows: "Everyone" is not offered.
  await expect(audience.getByLabel('Everyone', { exact: true })).toHaveCount(0);
  await audience.getByLabel('Chosen parties and players', { exact: true }).check();
  await audience.getByLabel('Elara', { exact: true }).check();
  await expect(block).toHaveAttribute('data-secret', `player:${elaraId}`);
  await expect(block).toHaveAttribute('data-secret-label', 'Elara');
  await expect(audience.locator('[data-vis="secret"]')).toHaveText('Elara');
  await dm.getByRole('button', { name: 'Done', exact: true }).click();

  // ---- Read: the block in the DM-only style with the chip that names Elara; the text is stored with its wrapper ----
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect.poll(() => storedText(dm)).toBe(`<p>${OPEN}</p><div data-secret="player:${elaraId}"><p>${SECRET}</p></div>`);
  const text = dm.locator('[data-editor] div.rich').first();
  const shown = text.locator('[data-secret-block]');
  await expect(shown).toHaveCount(1);
  await expect(shown).toHaveAttribute('data-secret-block', 'Elara');
  await expect(shown.locator('[data-vis="secret"]')).toHaveText('Elara');
  await expect(shown.locator('p')).toHaveText(SECRET);
  await expect(text.locator(':scope > p')).toHaveText(OPEN);
  await dm.screenshot({ path: path.join(shots, 'w3-secret-blocks-dm.png'), fullPage: true });

  // ---- Back in Edit the block is still one block with its chip; leaving without a change stores the same text ----
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(block).toHaveAttribute('data-secret-label', 'Elara');
  await expect(block).toHaveText(SECRET);
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  expect(await storedText(dm)).toBe(`<p>${OPEN}</p><div data-secret="player:${elaraId}"><p>${SECRET}</p></div>`);

  // ---- Elara is in the audience: she reads both paragraphs as ordinary text, without style or chip ----
  const elaraContext = await browser.newContext();
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/wiki/${ledger}`);
  const elaraText = elara.locator('[data-editor] div.rich').first();
  await expect(elaraText.locator(':scope > p')).toHaveText([OPEN, SECRET]);
  await expect(elara.locator('[data-secret-block]')).toHaveCount(0);
  await expect(elara.locator('[data-editor] [data-vis="secret"]')).toHaveCount(0);
  expect(await storedText(elara)).toBe(`<p>${OPEN}</p><p>${SECRET}</p>`);

  // ---- Mira on a phone is not: the first paragraph only, and no word of the secret anywhere ----
  const miraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  await mira.goto(`/s/${systemId}/wiki/${ledger}`);
  const miraText = mira.locator('[data-editor] div.rich').first();
  await expect(miraText.locator(':scope > p')).toHaveText([OPEN]);
  await expect(miraText.locator(':scope > *')).toHaveCount(1);
  await expect(mira.locator('[data-secret-block]')).toHaveCount(0);
  const content = await mira.content();
  expect(content).toContain(OPEN);
  expect(content).not.toContain(WORD);
  expect(content).not.toContain('data-secret');
  expect(await storedText(mira)).toBe(`<p>${OPEN}</p>`);
  const sent = JSON.stringify(await api(mira, 'entity.get', { id: ledger }, true));
  expect(sent).not.toContain(WORD);
  expect(sent).not.toContain('data-secret');
  // The search finds the page by its open words, and nothing by the secret one.
  const found = await api<{ hits: { name: string }[]; byType: Record<string, number> }>(mira, 'search.system', { systemId, query: WORD }, true);
  expect(found.hits).toEqual([]);
  expect(found.byType).toEqual({});
  const open = await api<{ hits: { name: string }[] }>(mira, 'search.system', { systemId, query: 'ledger lies on the counter' }, true);
  expect(open.hits.map((h) => h.name)).toEqual([LEDGER]);
  // The page does not get wider than the phone.
  expect(await mira.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await mira.screenshot({ path: path.join(shots, 'w3-secret-blocks-player-phone.png'), fullPage: true });

  await dmContext.close();
  await elaraContext.close();
  await miraContext.close();
});

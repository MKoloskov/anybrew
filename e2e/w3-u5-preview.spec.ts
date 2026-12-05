import { expect, test, type Page } from '@playwright/test';
import { openPage } from './sheet-pages';

// Runs after phase0.spec.ts in the same database: the DM "dm", the player Elara and the campaign
// "Heart of Anauroch" exist.
// U5: the Preview page by the owner's design. The DM ticks "Preview fields", the owner of a
// character writes a Public title and marks a picture "Show on Preview", and Elara, another player
// of the campaign on a phone, sees exactly those and nothing else.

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

// 2×2 red and 1×1 blue PNG pictures.
const RED = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7pnmkAAAAASUVORK5CYII=', 'base64');
const BLUE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC', 'base64');

const NAME = 'U5P Calissa Vale';
const TITLE = 'U5P Court wizard of Suzail';
const ALLEGIANCE = 'U5P Cormyr';
const RACE = 'U5P Human';
const GENDER = 'U5P Female';
const HIDDEN = 'U5P-HIDDEN background';
const HISTORY = 'U5P history of the court.';
const OWNER = 'Wynn U5';

type Sheet = { values: Record<string, unknown>; preview: { fields: string[]; playerName?: string | null; classLevel?: string | null } };
/** The keys of the rows and parts of the Preview page, in the order they are drawn. */
const shownFields = (page: Page) => page.locator('[data-preview] [data-preview-field]').evaluateAll((els) => els.map((el) => el.getAttribute('data-preview-field')));
const fileId = (src: string | null) => src!.replace('/api/file/', '');

test('preview: the DM ticks fields, the owner writes a title and marks a picture, another player on a phone sees exactly those', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; previewFields: string[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  // The choice a System starts with: today's Preview and the extra pictures.
  const atStart = system.previewFields;
  expect(atStart).toEqual(['allegiance', 'race', 'history', 'pictures']);

  // ---- A player of the same campaign who owns the character ----
  const { token } = await api<{ token: string }>(dm, 'system.createInvite', { systemId, role: 'player', campaignId: heart });
  const joinContext = await browser.newContext();
  await api(await joinContext.newPage(), 'auth.acceptInvite', { token, username: 'u5wynn', displayName: OWNER, password: 'u5wynn-password' });
  await joinContext.close();
  const members = (await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true)).members;
  const wynnId = members.find((m) => m.displayName === OWNER)!.userId;

  const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: NAME, campaignIds: [heart] });
  const values = { kind: 'pc', faction: ALLEGIANCE, race: RACE, gender: GENDER, status: 'alive', class: 'U5P Wizard', level: 7, background: HIDDEN, description: `<p>${HISTORY}</p>` };
  for (const [fieldId, value] of Object.entries(values)) await api(dm, 'entity.setField', { id, fieldId, value });
  await api(dm, 'entity.setOwner', { id, ownerId: wynnId });
  await api(dm, 'entity.setVisibility', { id, audience: { all: true, players: [], parties: [] } });
  const sheetUrl = `/s/${systemId}/characters/${id}`;

  // ---- The DM on the Preview page: the quiet line, then "Preview fields…" ----
  await dm.goto(`${sheetUrl}/preview`);
  const dmPreview = dm.locator('[data-preview]');
  await expect(dmPreview).toBeVisible();
  await expect(dmPreview.locator('[data-preview-note]')).toHaveText(`This page is everything other players receive about ${NAME}. Nothing else on the sheet reaches them.`);
  await expect.poll(() => shownFields(dm)).toEqual(['kind', 'allegiance', 'race', 'history']);

  await dm.getByRole('button', { name: 'Preview fields…', exact: true }).click();
  const panel = dm.locator('[data-preview-fields]');
  await expect(panel).toHaveAttribute('data-saved', 'allegiance,race,history,pictures');
  const tick = (key: string) => panel.locator(`[data-preview-tick="${key}"]`);
  for (const key of ['allegiance', 'race', 'history', 'pictures']) await expect(tick(key)).toBeChecked();
  for (const key of ['title', 'gender', 'status', 'player', 'class']) await expect(tick(key)).not.toBeChecked();

  await tick('title').check();
  await expect(panel).toHaveAttribute('data-saved', 'allegiance,race,history,title,pictures');
  await tick('player').check();
  await expect(panel).toHaveAttribute('data-saved', 'allegiance,race,history,title,player,pictures');
  await tick('class').check();
  await expect(panel).toHaveAttribute('data-saved', 'allegiance,race,history,title,player,pictures,class');
  await tick('race').uncheck();
  await expect(panel).toHaveAttribute('data-saved', 'allegiance,history,title,player,pictures,class');
  // The DM's own Preview page follows the choice: it shows what others receive.
  await expect.poll(() => shownFields(dm)).toEqual(['kind', 'allegiance', 'player', 'class', 'history']);
  await expect(dmPreview.locator('[data-preview-field="player"] dd')).toHaveText(OWNER);
  await expect(dmPreview.locator('[data-preview-field="class"] dd')).toHaveText('U5P Wizard 7');

  // ---- The owner: a Public title on Basic Info, three pictures, one of them marked ----
  const wynnContext = await browser.newContext();
  const wynn = await wynnContext.newPage();
  await login(wynn, 'u5wynn', 'u5wynn-password');
  await wynn.goto(`${sheetUrl}/home`);
  await expect(wynn.locator('[data-editor]')).toBeVisible();
  // A player has no "Preview fields…".
  await openPage(wynn, 'Preview');
  await expect(wynn.locator('[data-preview]')).toBeVisible();
  await expect(wynn.getByRole('button', { name: 'Preview fields…', exact: true })).toHaveCount(0);

  await openPage(wynn, 'Basic Info', true);
  const titleInput = wynn.locator('[data-field="public_title"] input');
  await titleInput.fill(TITLE);
  await titleInput.blur();
  await expect.poll(async () => (await api<Sheet>(wynn, 'entity.get', { id }, true)).values.public_title).toBe(TITLE);

  const gallery = wynn.locator('[data-gallery]');
  await gallery.locator('input[type=file]').setInputFiles([
    { name: 'red.png', mimeType: 'image/png', buffer: RED },
    { name: 'blue.png', mimeType: 'image/png', buffer: BLUE },
    { name: 'red-again.png', mimeType: 'image/png', buffer: RED },
  ]);
  await expect(gallery.locator('[data-picture]')).toHaveCount(3);
  await expect(gallery.locator('[data-picture="1"]')).toHaveAttribute('data-main', '');
  const main = fileId(await gallery.locator('[data-picture="1"] img').getAttribute('src'));
  const marked = fileId(await gallery.locator('[data-picture="2"] img').getAttribute('src'));
  const unmarked = fileId(await gallery.locator('[data-picture="3"] img').getAttribute('src'));

  await gallery.getByRole('button', { name: 'Open picture 2', exact: true }).click();
  const viewer = wynn.getByRole('dialog');
  await expect(viewer).toHaveAccessibleName('Picture 2 of 3');
  await expect(viewer.locator('[data-preview-marks]')).toHaveText('0 of 3');
  // The tick shows when the server has stored the mark, so it is clicked and then waited for.
  await viewer.locator('[data-show-on-preview]').click();
  await expect(viewer.locator('[data-show-on-preview]')).toBeChecked();
  await expect(viewer.locator('[data-preview-marks]')).toHaveText('1 of 3');
  await viewer.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(gallery.locator('[data-picture="2"]')).toHaveAttribute('data-on-preview', '');
  await expect(gallery.locator('[data-on-preview]')).toHaveCount(1);
  await expect.poll(async () => (await api<Sheet>(wynn, 'entity.get', { id }, true)).values.preview_pictures).toEqual([marked]);

  // The owner's Preview page shows what others see: the title under the name and the marked picture.
  await wynn.getByRole('button', { name: 'Done', exact: true }).click();
  await openPage(wynn, 'Preview');
  const wynnPreview = wynn.locator('[data-preview]');
  await expect(wynnPreview.locator('[data-preview-field="title"]')).toHaveText(TITLE);
  await expect(wynnPreview.locator('[data-preview-picture]')).toHaveCount(1);
  await expect(wynnPreview.locator('[data-preview-note]')).toContainText('everything other players receive');

  // ---- Elara, another player of the campaign, on a phone ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`${sheetUrl}/home`);
  // The Preview is her only page, whatever the address asked for.
  await expect(elara).toHaveURL(new RegExp(`${sheetUrl}/preview$`));
  await expect(elara.getByRole('combobox', { name: 'Page of the sheet', exact: true }).locator('option')).toHaveText(['Preview']);
  const preview = elara.locator('[data-preview]');
  await expect(preview.locator('[data-preview-name]')).toHaveText(NAME);
  await expect.poll(() => shownFields(elara)).toEqual(['title', 'kind', 'allegiance', 'player', 'class', 'history']);
  await expect(preview.locator('[data-preview-field="title"]')).toHaveText(TITLE);
  await expect(preview.locator('[data-preview-field="kind"] dd')).toHaveText('PC');
  await expect(preview.locator('[data-preview-field="allegiance"] dd')).toHaveText(ALLEGIANCE);
  await expect(preview.locator('[data-preview-field="player"] dd')).toHaveText(OWNER);
  await expect(preview.locator('[data-preview-field="class"] dd')).toHaveText('U5P Wizard 7');
  await expect(preview.locator('[data-preview-field="history"]')).toContainText(HISTORY);
  // The main portrait large, and the one marked picture beside it; not the unmarked one.
  await expect(preview.locator('[data-shows="preview"] [data-portrait] img')).toHaveAttribute('src', `/api/file/${main}`);
  await expect(preview.locator('[data-preview-picture]')).toHaveCount(1);
  await expect(preview.locator('[data-preview-picture="1"] img')).toHaveAttribute('src', `/api/file/${marked}`);
  // The marked picture opens large, after the main one.
  await preview.getByRole('button', { name: 'Open picture 1', exact: true }).click();
  await expect(elara.getByRole('dialog')).toHaveAccessibleName('Picture 2 of 2');
  await elara.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(elara.getByRole('dialog')).toHaveCount(0);
  // Nothing that is not ticked is on the page or in the answer of the server.
  const content = await elara.content();
  for (const closed of [RACE, GENDER, HIDDEN]) expect(content).not.toContain(closed);
  const received = await api<Sheet>(elara, 'entity.get', { id }, true);
  expect(Object.keys(received.values).sort()).toEqual(['description', 'faction', 'kind', 'portrait', 'preview_pictures', 'public_title']);
  expect(received.preview).toEqual({ fields: ['allegiance', 'history', 'title', 'player', 'pictures', 'class'], playerName: OWNER, classLevel: 'U5P Wizard 7' });
  expect(JSON.stringify(received)).not.toContain('U5P-HIDDEN');
  expect((await elara.request.get(`/api/file/${main}`)).status()).toBe(200);
  expect((await elara.request.get(`/api/file/${marked}`)).status()).toBe(200);
  expect((await elara.request.get(`/api/file/${unmarked}`)).status()).toBe(404);
  // The page fits the phone: nothing makes it scroll sideways.
  expect(await elara.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

  // ---- The DM unticks the title and the extra pictures: they are gone for Elara ----
  await tick('title').uncheck();
  await expect(panel).toHaveAttribute('data-saved', 'allegiance,history,player,pictures,class');
  await tick('pictures').uncheck();
  await expect(panel).toHaveAttribute('data-saved', 'allegiance,history,player,class');
  await elara.reload();
  await expect(elara.locator('[data-preview] [data-preview-name]')).toHaveText(NAME);
  await expect.poll(() => shownFields(elara)).toEqual(['kind', 'allegiance', 'player', 'class', 'history']);
  await expect(elara.locator('[data-preview-picture]')).toHaveCount(0);
  expect(await elara.content()).not.toContain(TITLE);
  expect((await elara.request.get(`/api/file/${marked}`)).status()).toBe(404);
  expect((await elara.request.get(`/api/file/${main}`)).status()).toBe(200);
  const narrowed = await api<Sheet>(elara, 'entity.get', { id }, true);
  expect(Object.keys(narrowed.values).sort()).toEqual(['description', 'faction', 'kind', 'portrait']);

  // The choice is one for the whole System: it is put back as it was for the tests that follow.
  await api(dm, 'system.setPreviewFields', { systemId, fields: atStart });
  expect((await api<{ previewFields: string[] }>(dm, 'system.get', { systemId }, true)).previewFields).toEqual(atStart);

  await dmContext.close();
  await wynnContext.close();
  await elaraContext.close();
});

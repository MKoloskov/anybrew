import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Player Requests (task U4a, PLAN.md 10.4).
// Runs after phase0.spec.ts in the same database: the DM "dm" and the players Elara and Brann exist.

async function login(page: Page, name: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Login name').fill(name);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('header.bar')).toBeVisible();
}

const count = (page: Page) => page.locator('[data-requests-count]');
const row = (page: Page, subject: string) => page.locator(`li[data-request="${subject}"]`);

test('requests: a player writes, the DM answers and resolves; folders, the count, and nobody else reads it', async ({ browser }) => {
  // ---- Elara, on a phone, writes a request ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.getByRole('link', { name: 'Requests' }).click();
  await expect(elara.locator('[data-requests] [data-empty]')).toContainText('No open requests.');
  await expect(count(elara)).toHaveCount(0);
  await elara.getByRole('link', { name: 'New request' }).click();
  await expect(elara.getByLabel('To player')).toHaveCount(0); // a player writes to the DM only
  await elara.getByLabel('Subject').fill('A new spell');
  await expect(elara.getByRole('button', { name: 'Send', exact: true })).toBeDisabled(); // no message yet
  await elara.getByRole('textbox', { name: 'Message' }).click();
  await elara.keyboard.type('May I learn Fireball at the next level?');
  await elara.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(elara.locator('[data-request-subject]')).toHaveText('A new spell');
  await expect(elara.locator('[data-message]')).toHaveCount(1);
  await expect(elara.locator('[data-message]')).toContainText('May I learn Fireball at the next level?');
  await expect(elara.getByRole('button', { name: 'Mark resolved' })).toHaveCount(0);
  await expect(elara.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(count(elara)).toHaveCount(0); // her own message waits for the DM, not for her

  // ---- The DM sees the count, opens the request and answers with formatted text ----
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');
  await expect(count(dm)).toHaveText('1');
  await dm.getByRole('link', { name: 'Requests' }).click();
  await expect(dm.locator('[data-folder="open"]')).toHaveText(/Open\s*1/);
  await expect(row(dm, 'A new spell')).toContainText('Elara');
  await expect(row(dm, 'A new spell').locator('[data-request-state]')).toHaveText('Waiting for you');
  await row(dm, 'A new spell').getByRole('link').click();
  await expect(dm.locator('[data-message]')).toHaveCount(1);
  await dm.getByRole('textbox', { name: 'Reply' }).click();
  await dm.getByRole('button', { name: 'B', exact: true }).click();
  await dm.keyboard.type('Yes');
  await dm.getByRole('button', { name: 'B', exact: true }).click();
  await dm.keyboard.type(', if you find a teacher.');
  await dm.getByRole('button', { name: 'Send reply' }).click();
  await expect(dm.locator('[data-message]')).toHaveCount(2);
  await expect(dm.locator('[data-message][data-from="dm"] strong')).toHaveText('Yes');
  await expect(dm.getByRole('textbox', { name: 'Reply' })).toHaveText(''); // the box is empty again
  await expect(count(dm)).toHaveCount(0);
  await expect(row(dm, 'A new spell').locator('[data-request-state]')).toHaveText('Waiting for the player');
  await dm.screenshot({ path: path.join(shots, 'u4-thread-dm.png'), fullPage: true });

  // ---- Elara sees the answer waiting, and writes back ----
  await elara.reload();
  await expect(count(elara)).toHaveText('1');
  await expect(elara.locator('[data-message]')).toHaveCount(2);
  await expect(elara.locator('[data-message][data-from="dm"]')).toContainText('Yes, if you find a teacher.');
  await elara.screenshot({ path: path.join(shots, 'u4-thread-player-phone.png'), fullPage: true });
  await elara.getByRole('textbox', { name: 'Reply' }).click();
  await elara.keyboard.type('Thank you!');
  await elara.getByRole('button', { name: 'Send reply' }).click();
  await expect(elara.locator('[data-message]')).toHaveCount(3);
  await expect(count(elara)).toHaveCount(0);
  // The icons of the navigation still fit on one line of the phone.
  const tops = await elara.locator('header.bar nav a').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);

  // ---- The DM resolves it: it moves to the Archive on both sides, and nobody writes in it ----
  await dm.reload();
  await expect(count(dm)).toHaveText('1');
  await expect(dm.locator('[data-message]')).toHaveCount(3);
  await dm.getByRole('button', { name: 'Mark resolved' }).click();
  await expect(dm.locator('[data-request-status]')).toContainText('Resolved');
  await expect(dm.locator('[data-folder="open"]')).toHaveText(/Open\s*0/);
  await expect(dm.locator('[data-folder="archive"]')).toHaveText(/Archive\s*1/);
  await expect(dm.locator('[data-folder="archive"]')).toHaveAttribute('aria-selected', 'true');
  await expect(row(dm, 'A new spell')).toBeVisible();
  await expect(count(dm)).toHaveCount(0);
  await expect(dm.getByRole('textbox', { name: 'Reply' })).toHaveCount(0);

  await elara.reload();
  await expect(elara.locator('[data-request-closed]')).toContainText('Only the DM can reopen it');
  await expect(elara.getByRole('textbox', { name: 'Reply' })).toHaveCount(0);
  await elara.getByRole('link', { name: '← Requests' }).click();
  // The list opens on the folder the request lies in.
  await expect(elara.locator('[data-folder="archive"]')).toHaveAttribute('aria-selected', 'true');
  await expect(row(elara, 'A new spell').locator('[data-request-state]')).toHaveText('Resolved');
  await elara.locator('[data-folder="open"]').click();
  await expect(elara.locator('[data-requests] [data-empty]')).toContainText('No open requests.');
  const requestUrl = dm.url();

  // ---- Brann, another player, has no requests and cannot open Elara's by its address ----
  const brannContext = await browser.newContext();
  const brann = await brannContext.newPage();
  await login(brann, 'brann', 'brann-password');
  await brann.getByRole('link', { name: 'Requests' }).click();
  await expect(brann.locator('[data-folder="open"]')).toHaveText(/Open\s*0/);
  await expect(brann.locator('[data-folder="archive"]')).toHaveText(/Archive\s*0/);
  await brann.goto(requestUrl);
  await expect(brann.getByText('This request does not exist, or it was deleted.')).toBeVisible();
  expect(await brann.content()).not.toContain('Fireball');

  // ---- The DM writes to Brann first; it waits for Brann ----
  await dm.getByRole('link', { name: 'New request' }).click();
  await dm.getByLabel('To player').selectOption({ label: 'Brann' });
  await dm.getByLabel('Subject').fill('Your backstory');
  await dm.getByRole('textbox', { name: 'Message' }).click();
  await dm.keyboard.type('Who was your mentor?');
  await dm.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dm.locator('[data-request-subject]')).toHaveText('Your backstory');
  await expect(row(dm, 'Your backstory')).toContainText('Brann');
  await expect(count(dm)).toHaveCount(0);

  await brann.getByRole('link', { name: 'Requests' }).click();
  await brann.reload();
  await expect(count(brann)).toHaveText('1');
  await expect(row(brann, 'Your backstory').locator('[data-request-state]')).toHaveText('Waiting for you');
  await elara.reload();
  await elara.locator('[data-folder="open"]').click();
  await expect(row(elara, 'Your backstory')).toHaveCount(0); // not hers

  // ---- The DM reopens Elara's request, then deletes it: gone for both ----
  await dm.locator('[data-folder="archive"]').click();
  await row(dm, 'A new spell').getByRole('link').click();
  await dm.getByRole('button', { name: 'Reopen' }).click();
  await expect(dm.locator('[data-request-status]')).toContainText('Open');
  await expect(dm.getByRole('textbox', { name: 'Reply' })).toBeVisible();
  await expect(dm.locator('[data-folder="open"]')).toHaveText(/Open\s*2/);
  await dm.screenshot({ path: path.join(shots, 'u4-list-dm.png'), fullPage: true });
  await dm.getByRole('button', { name: 'Delete' }).click();
  await expect(row(dm, 'A new spell')).toHaveCount(0);
  await expect(dm.locator('[data-folder="open"]')).toHaveText(/Open\s*1/);
  await elara.reload();
  await expect(elara.locator('[data-folder="open"]')).toHaveText(/Open\s*0/);
  await expect(elara.locator('[data-folder="archive"]')).toHaveText(/Archive\s*0/);

  for (const c of [elaraContext, dmContext, brannContext]) await c.close();
});

// Two tiny different pictures: RED is 2 pixels wide, BLUE is 1.
const RED = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7pnmkAAAAASUVORK5CYII=', 'base64');
const BLUE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC', 'base64');
const widthOf = (img: import('@playwright/test').Locator) => img.evaluate((el: HTMLImageElement) => el.naturalWidth);

// Pictures in messages (task U4b). Runs after the test above: the DM has one open request, to Brann.
test('request pictures: sent with a message, opened large, pasted by the DM, and closed to another player', async ({ browser }) => {
  // ---- Elara, on a phone, sends two pictures without any text ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.getByRole('link', { name: 'Requests' }).click();
  await elara.getByRole('link', { name: 'New request' }).click();
  await elara.getByLabel('Subject').fill('My map');
  const send = elara.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeDisabled(); // neither text nor a picture yet
  const chooser = elara.locator('[data-composer] input[type=file]');
  await chooser.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a picture') });
  await expect(elara.locator('[data-composer-message]')).toContainText('Use PNG, JPEG, WebP or GIF pictures');
  await expect(send).toBeDisabled();
  await chooser.setInputFiles([
    { name: 'blue.png', mimeType: 'image/png', buffer: BLUE },
    { name: 'red.png', mimeType: 'image/png', buffer: RED },
    { name: 'blue-again.png', mimeType: 'image/png', buffer: BLUE },
  ]);
  const chosen = elara.locator('[data-chosen-pictures] li');
  await expect(chosen).toHaveCount(3);
  await expect(elara.locator('[data-composer]')).toContainText('3 of 10');
  await elara.getByRole('button', { name: 'Remove picture 1' }).click();
  await expect(chosen).toHaveCount(2);
  await send.click(); // a picture alone is a message
  await expect(elara.locator('[data-request-subject]')).toHaveText('My map');
  const elaraPictures = elara.locator('[data-message] [data-message-pictures] img');
  await expect(elaraPictures).toHaveCount(2);
  // In the order they were chosen: the red one first.
  await expect.poll(() => widthOf(elaraPictures.nth(0))).toBe(2);
  await expect.poll(() => widthOf(elaraPictures.nth(1))).toBe(1);
  await elara.screenshot({ path: path.join(shots, 'u4b-pictures-player-phone.png'), fullPage: true });
  const pictureUrl = (await elaraPictures.nth(0).getAttribute('src'))!;
  expect(pictureUrl).toMatch(/^\/api\/request-file\//);

  // ---- The DM sees them, opens one large and steps to the next ----
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');
  await expect(count(dm)).toHaveText('1');
  await dm.getByRole('link', { name: 'Requests' }).click();
  await row(dm, 'My map').getByRole('link').click();
  const dmPictures = dm.locator('[data-message] [data-message-pictures] img');
  await expect(dmPictures).toHaveCount(2);
  await expect.poll(() => widthOf(dmPictures.nth(0))).toBe(2);
  await dm.getByRole('button', { name: 'Open picture 1 of 2' }).click();
  await expect(dm.getByRole('dialog', { name: 'Picture 1 of 2' })).toBeVisible();
  await expect.poll(() => widthOf(dm.getByRole('dialog').getByRole('img'))).toBe(2);
  await dm.keyboard.press('ArrowRight');
  await expect(dm.getByRole('dialog', { name: 'Picture 2 of 2' })).toBeVisible();
  await expect.poll(() => widthOf(dm.getByRole('dialog').getByRole('img'))).toBe(1);
  // Nothing is changed after sending: the large view offers no "Remove".
  await expect(dm.getByRole('dialog').getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await dm.screenshot({ path: path.join(shots, 'u4b-picture-large-dm.png') });
  await dm.keyboard.press('Escape');
  await expect(dm.getByRole('dialog')).toHaveCount(0);

  // ---- The DM answers with text and a pasted picture ----
  const reply = dm.getByRole('textbox', { name: 'Reply' });
  await reply.click();
  await dm.keyboard.type('Here is the other half.');
  await reply.evaluate((el, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'screenshot.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...BLUE]);
  await expect(dm.locator('[data-chosen-pictures] li')).toHaveCount(1);
  await expect(reply).toHaveText('Here is the other half.'); // the paste put nothing into the text
  await dm.getByRole('button', { name: 'Send reply' }).click();
  await expect(dm.locator('[data-message]')).toHaveCount(2);
  await expect(dm.locator('[data-chosen-pictures]')).toHaveCount(0); // the box is empty again
  const answer = dm.locator('[data-message][data-from="dm"]');
  await expect(answer).toContainText('Here is the other half.');
  await expect(answer.locator('[data-message-pictures] img')).toHaveCount(1);
  await expect.poll(() => widthOf(answer.locator('[data-message-pictures] img'))).toBe(1);
  await dm.screenshot({ path: path.join(shots, 'u4b-pictures-dm.png'), fullPage: true });
  const answerUrl = (await answer.locator('[data-message-pictures] img').getAttribute('src'))!;

  // ---- Elara receives the DM's picture; Brann, another player, receives neither by its address ----
  await elara.reload();
  await expect(elara.locator('[data-message][data-from="dm"] [data-message-pictures] img')).toHaveCount(1);
  expect((await elara.request.get(answerUrl)).status()).toBe(200);
  const brannContext = await browser.newContext();
  const brann = await brannContext.newPage();
  await login(brann, 'brann', 'brann-password');
  for (const url of [pictureUrl, answerUrl]) {
    const res = await brann.request.get(url);
    expect(res.status()).toBe(404);
    expect(await res.text()).toBe(await (await brann.request.get('/api/request-file/no-such-picture')).text());
  }
  const anonymous = await browser.newContext();
  expect((await anonymous.request.get(`http://127.0.0.1:3199${pictureUrl}`)).status()).toBe(404);
  // The address of entity pictures does not serve it either.
  expect((await elara.request.get(pictureUrl.replace('/api/request-file/', '/api/file/'))).status()).toBe(404);

  // ---- The DM deletes the request: its pictures are gone for both ----
  await dm.getByRole('button', { name: 'Delete' }).click();
  await expect(row(dm, 'My map')).toHaveCount(0);
  expect((await dm.request.get(pictureUrl)).status()).toBe(404);
  expect((await elara.request.get(pictureUrl)).status()).toBe(404);

  for (const c of [elaraContext, dmContext, brannContext, anonymous]) await c.close();
});

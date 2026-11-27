import { expect, test, type Page } from '@playwright/test';

// The artwork of the login page (task V7, PLAN.md section 11.5).
// Runs after phase0.spec.ts in the same database: the DM "dm" exists. It removes its login pictures
// at the end, so the files that run after it see the stone texture again.

// A 2×2 red PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7pnmkAAAAASUVORK5CYII=', 'base64');
const HARBOUR = 'V7 Harbour at Dusk';
const GATE = 'V7 The Brass Gate';
const GATE_RENAMED = 'V7 The Brass Gate at Dawn';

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

test('login pictures: the DM chooses them on the Data tab, the login page shows them to anyone, and nothing else becomes public', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const mine = async () => (await (await dm.request.get(`/api/login-pictures/${systemId}`)).json()) as { id: string; title: string }[];

  try {
    // ---- A portrait, to prove later that an ordinary upload stays behind the login ----
    const { id: sitter } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: 'V7 Carousel Sitter' });
    const portraitUpload = await dm.request.post(`/api/upload?entityId=${sitter}&fieldId=portrait`, { headers: { 'content-type': 'image/png' }, data: PNG });
    expect(portraitUpload.ok()).toBeTruthy();
    const portraitId = (await portraitUpload.json()).id as string;
    expect((await dm.request.get(`/api/file/${portraitId}`)).status()).toBe(200);

    // ---- The DM adds two pictures with titles on the Data tab ----
    await dm.goto(`/s/${systemId}/data`);
    const card = dm.locator('[data-login-pictures]');
    await expect(card.getByRole('heading', { name: 'Login page pictures', exact: true })).toBeVisible();
    await expect(card.locator('[data-login-pictures-public]')).toContainText('Anyone who has the address of this site can see these pictures');
    const rows = card.locator('li[data-login-picture]');
    await expect(rows).toHaveCount(0);
    const newTitle = card.getByLabel('Title of the new picture', { exact: true });
    const titles = card.getByLabel('Title', { exact: true });
    /** Picks a file through the "Add picture…" button, as a person does. */
    const choose = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
      const [chooser] = await Promise.all([dm.waitForEvent('filechooser'), card.getByRole('button', { name: 'Add picture…', exact: true }).click()]);
      await chooser.setFiles(file);
    };
    // The Import card keeps the only file field of the tab (x-export-pictures and y-restore look for it).
    await expect(dm.locator('input[type=file]')).toHaveCount(1);

    await newTitle.fill(HARBOUR);
    await choose({ name: 'harbour.png', mimeType: 'image/png', buffer: PNG });
    await expect(rows).toHaveCount(1);
    await expect(titles.nth(0)).toHaveValue(HARBOUR);
    await expect(newTitle).toHaveValue('');
    await newTitle.fill(GATE);
    await choose({ name: 'gate.png', mimeType: 'image/png', buffer: PNG });
    await expect(rows).toHaveCount(2);
    await expect(titles.nth(1)).toHaveValue(GATE);
    // The small previews are drawn.
    await expect.poll(() => rows.nth(0).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2);

    // A file that is no picture is refused with a message.
    await choose({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no picture') });
    await expect(card.getByRole('alert')).toContainText('PNG, JPEG, WebP or GIF');
    await expect(rows).toHaveCount(2);

    // ---- Order and title ----
    const [harbourId, gateId] = (await mine()).map((p) => p.id);
    await expect(rows.nth(0).getByRole('button', { name: 'Move up', exact: true })).toBeDisabled();
    await rows.nth(0).getByRole('button', { name: 'Move down', exact: true }).click();
    await expect(rows.nth(0)).toHaveAttribute('data-login-picture', gateId!);
    await expect(rows.nth(1)).toHaveAttribute('data-login-picture', harbourId!);
    await titles.nth(0).fill(GATE_RENAMED);
    await titles.nth(0).press('Enter');
    await expect.poll(mine).toEqual([
      { id: gateId, title: GATE_RENAMED },
      { id: harbourId, title: HARBOUR },
    ]);
    await dm.reload();
    await expect(titles.nth(0)).toHaveValue(GATE_RENAMED);
    await expect(titles.nth(1)).toHaveValue(HARBOUR);

    // ---- Logged out: the login page shows a picture and its title ----
    await dm.getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(dm.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible();
    const art = dm.locator('[data-login-art]');
    await expect(art).toBeVisible();
    const picture = art.locator('img[data-login-art-picture]');
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2);
    // Read in one step, because the picture changes every few seconds.
    const shown = await art.evaluate((el) => ({
      id: el.getAttribute('data-login-art'),
      src: el.querySelector('img[data-login-art-picture]')?.getAttribute('src'),
      title: el.querySelector('[data-login-art-title]')?.textContent,
    }));
    expect([gateId, harbourId]).toContain(shown.id);
    expect(shown.src).toBe(`/api/login-picture/${shown.id}`);
    expect(shown.title).toBe(shown.id === gateId ? GATE_RENAMED : HARBOUR);
    // The card stays on top and can be used.
    await expect(dm.locator('.login-card').getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
    // The picture covers the page.
    const box = (await picture.boundingBox())!;
    const viewport = dm.viewportSize()!;
    expect(box.width).toBeGreaterThanOrEqual(viewport.width - 1);
    expect(box.height).toBeGreaterThanOrEqual(viewport.height - 1);

    // ---- A fresh browser without a login, phone width, reduced motion ----
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 800 }, reducedMotion: 'reduce' });
    const guest = await guestContext.newPage();
    const list = await guest.request.get('/api/login-pictures');
    expect(list.status()).toBe(200);
    const listed = (await list.json()) as Record<string, unknown>[];
    for (const p of listed) expect(Object.keys(p).sort()).toEqual(['id', 'title']);
    expect(listed).toEqual(expect.arrayContaining([{ id: gateId, title: GATE_RENAMED }, { id: harbourId, title: HARBOUR }]));
    const served = await guest.request.get(`/api/login-picture/${gateId}`);
    expect(served.status()).toBe(200);
    expect(served.headers()['content-type']).toBe('image/png');
    expect(served.headers()['x-content-type-options']).toBe('nosniff');
    expect((await served.body()).equals(PNG)).toBe(true);
    // The portrait is not public: not at its own address, and not at the login picture address.
    expect((await guest.request.get(`/api/file/${portraitId}`)).status()).toBe(404);
    expect((await guest.request.get(`/api/login-picture/${portraitId}`)).status()).toBe(404);
    // Managing needs a login.
    expect((await guest.request.get(`/api/login-pictures/${systemId}`)).status()).toBe(401);
    expect((await guest.request.delete(`/api/login-picture/${gateId}`)).status()).toBe(401);

    await guest.goto('/');
    await expect(guest.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible();
    const guestArt = guest.locator('[data-login-art]');
    await expect(guestArt).toBeVisible();
    await expect(guestArt.locator('[data-login-art-title]')).toHaveText(new RegExp(`^(${GATE_RENAMED}|${HARBOUR})$`));
    // With reduced motion there is no fade.
    expect(await guestArt.locator('img[data-login-art-picture]').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    expect(await picture.evaluate((el) => getComputedStyle(el).animationName)).toBe('login-art-fade');
    // On a phone the card is whole on the screen, over the picture.
    const cardBox = (await guest.locator('.login-card').boundingBox())!;
    expect(cardBox.x).toBeGreaterThanOrEqual(0);
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(390);
    await guestContext.close();

    // ---- The DM removes both; the login page is the stone texture again ----
    await login(dm, 'dm', 'dm-password');
    await dm.goto(`/s/${systemId}/data`);
    await expect(rows).toHaveCount(2);
    await rows.nth(0).getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(rows).toHaveCount(1);
    await rows.nth(0).getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(rows).toHaveCount(0);
    expect((await dm.request.get(`/api/login-picture/${gateId}`)).status()).toBe(404);
    expect((await dm.request.get(`/api/login-picture/${harbourId}`)).status()).toBe(404);

    const afterContext = await browser.newContext();
    const after = await afterContext.newPage();
    const answered = after.waitForResponse((r) => new URL(r.url()).pathname === '/api/login-pictures');
    await after.goto('/');
    expect(await (await answered).json()).toEqual([]);
    await expect(after.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible();
    await expect(after.locator('[data-login-art]')).toHaveCount(0);
    expect(await after.locator('[data-login-page]').evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('radial-gradient');
    await afterContext.close();
  } finally {
    // Whatever happened above, no login picture of this test is left for the files that run later.
    await dm.request.post('/trpc/auth.login', { data: { username: 'dm', password: 'dm-password' } });
    const left = await mine().catch(() => []);
    for (const p of Array.isArray(left) ? left : []) await dm.request.delete(`/api/login-picture/${p.id}`);
    await dmContext.close();
  }
});

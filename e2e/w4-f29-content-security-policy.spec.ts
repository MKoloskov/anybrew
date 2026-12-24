import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// Task F29: the content security policy of the server (server/src/security-headers.ts), tried on the
// built web app as the server serves it. Every page this test opens must work without one message
// about the policy: the sheet, the Home page, a page with formatted text and a picture, the editor of
// formatted text, the request page with a picture preview before its upload, the login page with
// its carousel, and the live connection. And an outside link in a text opens in a new tab.
// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// Everything this test makes carries "F29" in its name; the login picture and the request it makes
// are removed again at the end.

// A 2×2 red PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7pnmkAAAAASUVORK5CYII=', 'base64');
const HERO = 'F29 Ilsa Brightlink';
const HARBOUR = 'F29 Brightlink Harbour';
const MAP = 'https://example.com/f29-map';
const ALL = { all: true, players: [], parties: [] };
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };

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

/** The page has its live connection, the WebSocket /api/live: the app marks it on <html>. */
const connected = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-live', 'on');

const ABOUT_POLICY = /content.security.policy|refused to|securitypolicyviolation|csp violation/i;

/**
 * Collects every message about the policy in the pages of a context. The browser's own report of a
 * refusal is not always a console message Playwright sees, so the page also reports each
 * `securitypolicyviolation` event to its console (an init script runs outside the policy).
 */
async function watch(context: BrowserContext, found: string[]) {
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      console.error(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI || '(inline)'} in ${e.sourceFile}:${e.lineNumber}`),
    );
  });
  const listen = (page: Page) => {
    page.on('console', (m) => {
      if (ABOUT_POLICY.test(m.text())) found.push(`${page.url()} console ${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => {
      if (ABOUT_POLICY.test(`${e.name} ${e.message}`) || e.name === 'EvalError') found.push(`${page.url()} page error: ${e.message}`);
    });
  };
  for (const p of context.pages()) listen(p);
  context.on('page', listen);
}

test('content security policy: the sheet, Home, formatted text with a picture, the editor, a request, the login carousel and live updates load without one refusal', async ({ browser }) => {
  test.setTimeout(120_000);
  const found: string[] = [];
  const dmContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await watch(dmContext, found);
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  let loginPictureId: string | undefined;
  let requestId: string | undefined;

  try {
    // ---- The page itself carries the policy ----
    const page = await dm.goto(`/s/${systemId}`);
    const policy = page!.headers()['content-security-policy'];
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('unsafe');
    // The theme script, a file of the site and no inline script any more, has run.
    await expect(dm.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/);

    // ---- A character of Elara's with a portrait and a description with an outside link and a mention ----
    const members = (await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true)).members;
    const elaraId = members.find((m) => m.displayName === 'Elara')!.userId;
    const { id: harbour } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'wiki', name: HARBOUR });
    await api(dm, 'entity.setVisibility', { id: harbour, audience: ALL });
    const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [] });
    await api(dm, 'entity.setOwner', { id, ownerId: elaraId });
    await api(dm, 'entity.setVisibility', { id, audience: ALL });
    // A field read on the sheet: an empty one is not shown in Read mode.
    await api(dm, 'entity.setField', { id, fieldId: 'level', value: 3 });
    await api(dm, 'entity.setField', {
      id,
      fieldId: 'description',
      value: `<p>Born in <a data-mention="${harbour}">${HARBOUR}</a>. See <a href="${MAP}">the F29 map</a>.</p>`,
    });
    const upload = await dm.request.post(`/api/upload?entityId=${id}&fieldId=portrait`, { headers: { 'content-type': 'image/png' }, data: PNG });
    expect(upload.ok()).toBeTruthy();
    // The server stores and sends the outside link with the new tab, the mention without it.
    const description = String((await api<{ values: Record<string, unknown> }>(dm, 'entity.get', { id }, true)).values.description);
    expect(description).toContain(`<a href="${MAP}" target="_blank" rel="noopener noreferrer">the F29 map</a>`);
    expect(description).toMatch(new RegExp(`<a data-mention="${harbour}"[^>]*>${HARBOUR}</a>`));
    expect(description).not.toMatch(/data-mention="[^"]*"[^>]*target=/);
    const sheetUrl = `/s/${systemId}/characters/${id}`;

    // ---- The DM: the Preview page, formatted text and a picture ----
    await dm.goto(`${sheetUrl}/preview`);
    const preview = dm.locator('[data-preview]');
    await expect(preview).toBeVisible();
    const portrait = preview.locator('[data-shows="preview"] img').first();
    await expect.poll(() => portrait.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2);
    const history = preview.locator('[data-preview-field="history"]');
    const outside = history.locator(`a[href="${MAP}"]`);
    await expect(outside).toHaveText('the F29 map');
    for (const [name, value] of Object.entries(NEW_TAB)) await expect(outside).toHaveAttribute(name, value);
    // A mention is a link inside the app: same tab.
    const mention = history.locator(`a[data-mention="${harbour}"]`);
    await expect(mention).toHaveText(HARBOUR);
    await expect(mention).not.toHaveAttribute('target');
    await connected(dm);

    // ---- The DM: the editor of formatted text, with its styles from a file ----
    await dm.goto(`${sheetUrl}/history`);
    await dm.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
    const editor = dm.locator('[data-field="description"] .ProseMirror');
    await expect(editor).toBeVisible();
    await expect(editor.locator(`a[href="${MAP}"]`)).toHaveAttribute('target', '_blank');
    // editor.css took the place of the style element Tiptap would add.
    expect(await editor.evaluate((el) => getComputedStyle(el).whiteSpace)).toMatch(/break-spaces|pre-wrap/);
    await dm.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');

    // ---- Elara on a phone: Home and the sheet, live ----
    const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
    await watch(elaraContext, found);
    const elara = await elaraContext.newPage();
    await login(elara, 'elara', 'elara-password');
    await elara.goto(`${sheetUrl}/home`);
    await expect(elara.locator('[data-home]')).toBeVisible();
    await connected(elara);
    await elara.goto(`${sheetUrl}/stats`);
    await expect(elara.locator('[data-editor]')).toBeVisible();
    await expect(elara.locator('[data-editor] [data-field="level"]')).toContainText('3');
    await connected(elara);

    // ---- Elara: a request with an outside link, and a picture previewed before its upload ----
    ({ id: requestId } = await api<{ id: string }>(elara, 'request.create', {
      systemId,
      subject: 'F29 Where is the map?',
      body: `<p>It is <a href="${MAP}">here</a>.</p>`,
    }));
    await elara.goto(`/s/${systemId}/requests/${requestId}`);
    await expect(elara.locator('[data-request-subject]')).toHaveText('F29 Where is the map?');
    const inMessage = elara.locator('[data-message]').first().locator(`a[href="${MAP}"]`);
    await expect(inMessage).toHaveText('here');
    for (const [name, value] of Object.entries(NEW_TAB)) await expect(inMessage).toHaveAttribute(name, value);
    await elara.locator('[data-composer] input[type=file]').setInputFiles({ name: 'f29.png', mimeType: 'image/png', buffer: PNG });
    const chosen = elara.locator('[data-chosen-pictures] img');
    await expect(chosen).toHaveCount(1);
    expect(await chosen.getAttribute('src')).toMatch(/^blob:/);
    await expect.poll(() => chosen.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2);
    await elara.getByRole('button', { name: 'Remove picture 1', exact: true }).click();
    await expect(chosen).toHaveCount(0);
    await elaraContext.close();

    // ---- The login page with its carousel, for a visitor without a login ----
    const added = await dm.request.post(`/api/login-pictures/${systemId}?title=${encodeURIComponent('F29 Carousel')}`, {
      headers: { 'content-type': 'image/png' },
      data: PNG,
    });
    expect(added.ok(), await added.text()).toBeTruthy();
    loginPictureId = ((await added.json()) as { id: string }).id;
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
    await watch(guestContext, found);
    const guest = await guestContext.newPage();
    const loginPage = await guest.goto('/');
    expect(loginPage!.headers()['content-security-policy']).toBe(policy);
    await expect(guest.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible();
    const art = guest.locator('[data-login-art] img[data-login-art-picture]');
    await expect(art).toBeVisible();
    await expect.poll(() => art.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await guestContext.close();
  } finally {
    // Whatever happened above, nothing of this test is left for the files that run later.
    if (loginPictureId) await dm.request.delete(`/api/login-picture/${loginPictureId}`);
    if (requestId) await api(dm, 'request.remove', { id: requestId });
  }

  // ---- Not one message about the policy on any of these pages ----
  expect(found).toEqual([]);
  await dmContext.close();
});

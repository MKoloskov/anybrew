import { expect, test, type Page } from '@playwright/test';

// Runs after phase0.spec.ts in the same database: the DM "dm" and the players Elara and Brann exist.
// U14: giving a character to a player. The DM gives one from the People tab, moves it to another
// player from the Owner field on top of Home in Read mode, and takes it back; both players, on
// phones, see the sheet come and go without a reload. Then an invite link that carries a character.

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

const HERO = 'W3U14 Corwin Vale';
const LINKED = 'W3U14 Mira Ashdown';
const HIDDEN = 'This character does not exist or is hidden from you.';
/** The live notice arrives at once; without the connection the ten-second refresh brings it. */
const ARRIVES = { timeout: 15_000 };
const phone = { viewport: { width: 390, height: 800 } };

test('the DM gives a character from the People tab, moves it on top of Home in Read mode and takes it back; the players see it come and go', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const members = (await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true)).members;
  const elaraId = members.find((m) => m.displayName === 'Elara')!.userId;
  const brannId = members.find((m) => m.displayName === 'Brann')!.userId;
  // Made by the DM: nobody owns it, and only the DM sees it.
  const heroId = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [] })).id;
  const sheet = `/s/${systemId}/characters/${heroId}`;
  const ownerOf = async () => (await api<{ ownerId: string | null }>(dm, 'entity.get', { id: heroId }, true)).ownerId;

  // Both players have the sheet's address open on their phones: hidden from both.
  const elaraContext = await browser.newContext(phone);
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(sheet);
  await expect(elara.getByText(HIDDEN)).toBeVisible();
  const brannContext = await browser.newContext(phone);
  const brann = await brannContext.newPage();
  await login(brann, 'brann', 'brann-password');
  await brann.goto(sheet);
  await expect(brann.getByText(HIDDEN)).toBeVisible();

  // ---- People tab: the DM gives it to Elara ----
  await dm.goto(`/s/${systemId}/people`);
  const elaraRow = dm.locator('[data-owned-by="Elara"]');
  await expect(elaraRow.locator(`[data-owned="${HERO}"]`)).toHaveCount(0);
  await elaraRow.getByRole('button', { name: 'Give a character…' }).click();
  await elaraRow.getByLabel('Search characters to give to Elara').fill(HERO);
  const choice = elaraRow.locator(`[data-give="${HERO}"]`);
  await expect(choice).toContainText('no owner');
  await choice.click();
  await expect(elaraRow.locator(`[data-owned="${HERO}"]`)).toBeVisible();
  await expect.poll(ownerOf).toBe(elaraId);

  // Elara's open page gets the sheet; she reads herself as its owner. Brann still gets nothing.
  await expect(elara.locator('[data-entity-name]')).toHaveText(HERO, ARRIVES);
  await expect(elara.locator('[data-sheet-page="home"] [data-owner-name]')).toHaveText('Elara');
  await expect(brann.getByText(HIDDEN)).toBeVisible();

  // ---- The sheet: Owner is on top of Home, Basic Info and Stats, and works in Read mode ----
  await dm.goto(`${sheet}/home`);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const owner = dm.getByLabel('Owner of the character');
  await expect(owner).toHaveValue(elaraId);
  // Moving a character someone owns asks once.
  dm.once('dialog', (d) => void d.accept());
  await owner.selectOption({ label: 'Brann' });
  await expect(owner).toHaveValue(brannId);
  await expect.poll(ownerOf).toBe(brannId);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  for (const page of ['basic', 'stats']) {
    await dm.goto(`${sheet}/${page}`);
    await expect(dm.locator(`[data-sheet-page="${page}"] [data-owner-field]`)).toBeVisible();
    await expect(dm.getByLabel('Owner of the character')).toHaveValue(brannId);
  }
  // It is no longer under "Sheet settings".
  await dm.goto(`${sheet}/basic`);
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(dm.locator('[data-sheet-settings]').getByText('Owner:')).toHaveCount(0);

  // Elara loses it at once, Brann gets it.
  await expect(elara.getByText(HIDDEN)).toBeVisible(ARRIVES);
  await expect(brann.locator('[data-entity-name]')).toHaveText(HERO, ARRIVES);
  await expect(brann.locator('[data-owner-name]')).toHaveText('Brann');

  // ---- People tab: the DM takes it back ----
  await dm.goto(`/s/${systemId}/people`);
  const brannRow = dm.locator('[data-owned-by="Brann"]');
  await brannRow.locator(`[data-owned="${HERO}"]`).getByRole('button', { name: 'Take back' }).click();
  await expect(brannRow.locator(`[data-owned="${HERO}"]`)).toHaveCount(0);
  await expect.poll(ownerOf).toBeNull();
  await expect(brann.getByText(HIDDEN)).toBeVisible(ARRIVES);
  await expect(elara.getByText(HIDDEN)).toBeVisible();

  // ---- Characters page: "No owner" shows it; "Give to…" on its card gives it without opening the sheet ----
  await dm.goto(`/s/${systemId}/characters`);
  await dm.locator('[data-filter="no-owner"]').click();
  await expect(dm.locator('[data-filter="no-owner"]')).toHaveAttribute('aria-pressed', 'true');
  const card = dm.locator(`li[data-entity="${HERO}"]`);
  await expect(card).toBeVisible();
  await card.getByLabel(`Give ${HERO} to`).selectOption({ label: 'Elara' });
  await expect.poll(ownerOf).toBe(elaraId);
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/characters$`));
  // Owned now, so the filter leaves it out.
  await expect(card).toHaveCount(0);
  await dm.locator('[data-filter="no-owner"]').click();
  await expect(card.getByLabel(`Give ${HERO} to`)).toHaveValue(elaraId);
  await expect(elara.locator('[data-entity-name]')).toHaveText(HERO, ARRIVES);

  await api(dm, 'entity.delete', { id: heroId });
  await dmContext.close();
  await elaraContext.close();
  await brannContext.close();
});

test('an invite link with a character: whoever joins owns it; the visitor is not told its name', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const linkedId = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: LINKED, campaignIds: [] })).id;

  // ---- The DM makes a player link that gives the character ----
  await dm.goto(`/s/${systemId}/people`);
  await dm.getByLabel('Character for the new player').selectOption({ label: `Gives: ${LINKED}` });
  await dm.getByRole('button', { name: 'New player link' }).click();
  const row = dm.locator('li[data-invite="player"]', { hasText: `Gives: ${LINKED}` });
  await expect(row.locator('[data-invite-character]')).toHaveText(`Gives: ${LINKED}`);
  const url = await row.locator('input[readonly]').inputValue();
  expect(url).toContain('/invite/');

  // ---- A newcomer opens it on a phone: the page does not name the character ----
  const newcomerContext = await browser.newContext(phone);
  const newcomer = await newcomerContext.newPage();
  await newcomer.goto(url);
  await expect(newcomer.getByRole('button', { name: 'Create account' })).toBeVisible();
  expect(await newcomer.content()).not.toContain('Mira Ashdown');
  await newcomer.getByLabel('Login name').fill('w3u14newcomer');
  await newcomer.getByLabel('Name shown to others').fill('W3U14 Newcomer');
  await newcomer.getByLabel('Password').fill('w3u14-password');
  await newcomer.getByRole('button', { name: 'Create account' }).click();
  await expect(newcomer.locator('header.bar')).toBeVisible();

  // The character is theirs at once.
  await newcomer.goto(`/s/${systemId}/characters/${linkedId}`);
  await expect(newcomer.locator('[data-entity-name]')).toHaveText(LINKED);
  await expect(newcomer.locator('[data-owner-name]')).toHaveText('W3U14 Newcomer');
  const members = (await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true)).members;
  const newcomerId = members.find((m) => m.displayName === 'W3U14 Newcomer')!.userId;
  expect((await api<{ ownerId: string | null }>(dm, 'entity.get', { id: linkedId }, true)).ownerId).toBe(newcomerId);

  // ---- The link is used; the People tab lists the character under the newcomer ----
  await dm.goto(`/s/${systemId}/people`);
  await expect(dm.locator('li[data-invite="player"]', { hasText: `Gives: ${LINKED}` })).toHaveCount(0);
  await expect(dm.locator('[data-owned-by="W3U14 Newcomer"]').locator(`[data-owned="${LINKED}"]`)).toBeVisible();

  await api(dm, 'entity.delete', { id: linkedId });
  await dmContext.close();
  await newcomerContext.close();
});

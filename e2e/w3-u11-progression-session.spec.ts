import { expect, test, type Page } from '@playwright/test';
import { openPage } from './sheet-pages';

// Runs after phase0.spec.ts in the same database: the DM "dm" exists.
// U11: the Session of a progression entry comes from the session logs. The DM makes a campaign with a
// session log numbered 17, adds a feature to a character of that campaign, and the new entry of its
// Progression History carries the number, marked as filled from the log.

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

const HERO = 'U11S Tamsin';
const FEAT = 'U11S Keen Eye';
const FEAT_NO_LOG = 'U11S Quiet Step';
const CAMPAIGN = 'U11S Campaign';

test('progression session: a feature added in a campaign with a session log takes the number of the log', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const campaignId = (await api<{ id: string }>(dm, 'system.createCampaign', { systemId, name: CAMPAIGN })).id;
  await api(dm, 'entity.create', { systemId, typeKey: 'feature', name: FEAT, campaignIds: [] });
  await api(dm, 'entity.create', { systemId, typeKey: 'feature', name: FEAT_NO_LOG, campaignIds: [] });
  const log = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'session', name: 'U11S Log', campaignIds: [campaignId] })).id;
  await api(dm, 'entity.setField', { id: log, fieldId: 'number', value: 17 });
  const hero = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [campaignId] })).id;

  await dm.goto(`/s/${systemId}/characters/${hero}`);
  await openPage(dm, 'Hero Abilities', true);
  const features = dm.locator('[data-links="Hero features"]');
  await features.getByRole('button', { name: '+ Add feature', exact: true }).click();
  await features.getByLabel('Hero features to add').selectOption({ label: FEAT });
  await features.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(features.locator(`li[data-link="${FEAT}"]`)).toBeVisible();

  await openPage(dm, 'Progression History');
  const added = dm.locator(`li[data-progression-entry="feature_added"][data-entry-name="${FEAT}"]`);
  await expect(added).toHaveAttribute('data-session', '17');
  await expect(added).toHaveAttribute('data-session-from-log', 'true');
  await expect(added).toContainText('Session 17');
  await expect(added).toContainText('from the session log');

  // The DM types another number by hand: it stays and is no longer marked as filled by the app.
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  const session = dm.getByRole('spinbutton', { name: `Session of: Gained the feature ${FEAT}`, exact: true });
  await session.fill('18');
  await session.blur();
  await expect(added).toHaveAttribute('data-session', '18');
  await expect(added).not.toHaveAttribute('data-session-from-log', 'true');
});

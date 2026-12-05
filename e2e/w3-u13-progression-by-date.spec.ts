import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { openPage } from './sheet-pages';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// U13: the session of a progression entry is worked out by the date of the session logs. The DM writes
// dated logs in a campaign of Elara's character and adds a feature: the entry shows under the log with the
// latest date on or before today. A corrected log date moves it; a session set by hand wins and goes back
// to auto. Elara on a phone gets only the number and the date of a log she may not see.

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
const TABLE = 'U13D Table';
const HERO = 'U13D Odalys';
const FEAT = 'U13D Stone Skin';
const OLD_LOG = 'U13D The Old Mill'; // Session 131, opened to players
const MID_LOG = 'U13D The Sealed Vault'; // Session 132, DM-only
const LATE_LOG = 'U13D The Long Night'; // Session 133, DM-only, first dated in the far future
const SAID = `Gained the feature ${FEAT}`;

/** A day as the reader's browser shows it, the way the page writes it. */
const shown = (page: Page, day: string) =>
  page.evaluate((d) => {
    const [y, m, dd] = d.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, dd).toLocaleDateString(undefined, { dateStyle: 'medium' });
  }, day);

test('progression by date: an entry shows under the latest log on or before its day; a corrected date moves it; by hand and back to auto; the player on a phone', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;

  // ---- Data of this test: a campaign with Elara, her character in it, a feature and three logs ----
  const { id: campaignId } = await api<{ id: string }>(dm, 'system.createCampaign', { systemId, name: TABLE });
  await api(dm, 'system.updateCampaign', { systemId, campaignId, memberIds: [elaraId] });
  const hero = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [campaignId] })).id;
  await api(dm, 'entity.setOwner', { id: hero, ownerId: elaraId });
  const feat = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'feature', name: FEAT, campaignIds: [] })).id;
  await api(dm, 'entity.setVisibility', { id: feat, audience: ALL });
  const log = async (name: string, number: number, date: string) => {
    const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'session', name, campaignIds: [campaignId] });
    await api(dm, 'entity.setField', { id, fieldId: 'number', value: number });
    await api(dm, 'entity.setField', { id, fieldId: 'date', value: date });
    return id;
  };
  const oldLog = await log(OLD_LOG, 131, '2001-03-10');
  await api(dm, 'entity.setVisibility', { id: oldLog, audience: ALL });
  await log(MID_LOG, 132, '2002-04-20');
  const lateLog = await log(LATE_LOG, 133, '2999-01-01');

  // ---- DM: the feature is added today; its entry goes under the vault, the latest log on or before today ----
  await api(dm, 'entity.link', { fromId: hero, kind: 'has', toId: feat });
  const sheet = `/s/${systemId}/characters/${hero}`;
  await dm.goto(sheet);
  await openPage(dm, 'Progression History');
  const recorded = dm.locator('[data-progression]');
  await expect(recorded.locator('[data-progression-rule]')).toContainText('How the session is filled');
  const entry = (page: Page) => page.locator(`[data-progression] li[data-progression-entry="feature_added"][data-entry-name="${FEAT}"]`);
  const group = (page: Page, number: number) => page.locator(`[data-progression] section[data-progression-session="${number}"]`);
  await expect(group(dm, 132).locator(`li[data-entry-name="${FEAT}"]`)).toBeVisible();
  await expect(group(dm, 132)).toHaveAttribute('data-session-title', MID_LOG);
  await expect(group(dm, 132).getByRole('heading', { name: 'Session 132', exact: true })).toBeVisible();
  await expect(group(dm, 132).locator('[data-session-about]')).toHaveText(`${MID_LOG} · ${await shown(dm, '2002-04-20')}`);
  await expect(group(dm, 132).getByRole('link', { name: 'Open the session log →', exact: true })).toBeVisible();
  await expect(entry(dm).locator('.chip').first()).toHaveText(/^(Level \d+|No level)$/);
  await expect(entry(dm)).not.toHaveAttribute('data-session-by-hand', 'true');

  // ---- DM: corrects the date of the late log with the date input; the entry moves to it by itself ----
  await dm.goto(`/s/${systemId}/story/sessions/${lateLog}`);
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const dateInput = dm.locator('[data-field="date"] input[type="date"]');
  await expect(dateInput).toHaveValue('2999-01-01');
  await dateInput.fill('2003-05-06');
  await dateInput.blur();
  await expect.poll(async () => (await api<{ values: { date?: string } }>(dm, 'entity.get', { id: lateLog }, true)).values.date).toBe('2003-05-06');
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dm.locator('[data-field="date"] [data-day]')).toHaveText(await shown(dm, '2003-05-06'));

  await dm.goto(sheet);
  await openPage(dm, 'Progression History', true);
  await expect(group(dm, 133).locator(`li[data-entry-name="${FEAT}"]`)).toBeVisible();
  await expect(group(dm, 132)).toHaveCount(0);
  await expect(entry(dm).locator('[data-session-mark]')).toHaveText('auto');

  // ---- DM: sets the session by hand, then back to auto ----
  const choice = dm.getByRole('combobox', { name: `Session of: ${SAID}`, exact: true });
  await expect(choice.locator('option').first()).toHaveText('Auto: Session 133');
  await choice.selectOption('131');
  await expect(entry(dm)).toHaveAttribute('data-session-by-hand', 'true');
  await expect(group(dm, 131).locator(`li[data-entry-name="${FEAT}"]`)).toBeVisible();
  await expect(entry(dm).locator('[data-session-mark]')).toHaveText('by hand');
  await dm.getByRole('button', { name: `Back to auto: ${SAID}`, exact: true }).click();
  await expect(entry(dm)).not.toHaveAttribute('data-session-by-hand', 'true');
  await expect(group(dm, 133).locator(`li[data-entry-name="${FEAT}"]`)).toBeVisible();
  await dm.screenshot({ path: path.join(shots, 'u13-progression-dm.png'), fullPage: true });

  // ---- Elara on a phone: the late log is DM-only, so she gets its number and date, never its title or link ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(sheet);
  await elara.getByLabel('Page of the sheet').selectOption({ label: 'Progression History' });
  await expect(group(elara, 133).locator(`li[data-entry-name="${FEAT}"]`)).toBeVisible();
  await expect(group(elara, 133)).toHaveAttribute('data-session-title', '');
  await expect(group(elara, 133).locator('[data-session-about]')).toHaveText(await shown(elara, '2003-05-06'));
  await expect(group(elara, 133).locator('[data-session-link]')).toHaveCount(0);
  expect(await elara.content()).not.toContain(LATE_LOG);
  expect(await elara.content()).not.toContain(lateLog);
  expect(JSON.stringify(await api(elara, 'progression.list', { id: hero }, true))).not.toContain(lateLog);

  // She sets the opened log by hand: its title and link show; back to auto.
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const hers = elara.getByRole('combobox', { name: `Session of: ${SAID}`, exact: true });
  // Only the log she may open is offered by hand; the DM-only ones are not.
  await expect(hers.locator('option')).toHaveCount(2);
  await hers.selectOption('131');
  await expect(entry(elara)).toHaveAttribute('data-session-by-hand', 'true');
  await expect(group(elara, 131)).toHaveAttribute('data-session-title', OLD_LOG);
  await expect(group(elara, 131).getByRole('link', { name: 'Open the session log →', exact: true })).toBeVisible();
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'u13-progression-owner-phone.png'), fullPage: true });
  await elara.getByRole('button', { name: `Back to auto: ${SAID}`, exact: true }).click();
  await expect(entry(elara)).not.toHaveAttribute('data-session-by-hand', 'true');
  await expect(group(elara, 133).locator(`li[data-entry-name="${FEAT}"]`)).toBeVisible();
  await elara.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(elara.locator('[data-progression] select')).toHaveCount(0);
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await elara.content()).not.toContain(MID_LOG);
  expect(await elara.content()).not.toContain(LATE_LOG);

  await dmContext.close();
  await elaraContext.close();
});

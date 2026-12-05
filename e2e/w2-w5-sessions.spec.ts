import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// W5: session logs and the campaign summary. The DM writes a log from the Sessions view, links a beat
// to it, writes the campaign overview and sees the summary; Elara on a phone sees the opened log, the
// opened beat and the summary, and nothing of the hidden beat or the DM notes.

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

/** A day as the reader's browser shows it, the way the app writes a date field. */
const shown = (page: Page, day: string) =>
  page.evaluate((d) => {
    const [y, m, dd] = d.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, dd).toLocaleDateString(undefined, { dateStyle: 'medium' });
  }, day);

const ALL = { all: true, players: [], parties: [] };
const TABLE = 'W5S Table';
const OPEN_BEAT = 'W5S Open beat';
const HIDDEN_BEAT = 'W5S Hidden beat';
const LOG = 'W5S Crossing the Ford';
const SECRET = 'W5S secret twist';
const OVERVIEW = 'W5S The party hunts the masked envoy';

type Row = { id: string; name: string };

test('sessions: the DM writes a log, links a beat and writes the overview; a player on a phone sees the opened log and the summary without the hidden beat', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);

  // ---- Data of this test: a campaign with Elara in it, an opened beat and a hidden one, both in play ----
  const sys = await api<{ members: { userId: string; username?: string }[] }>(dm, 'system.get', { systemId }, true);
  const elaraId = sys.members.find((m) => m.username === 'elara')!.userId;
  const { id: campaignId } = await api<{ id: string }>(dm, 'system.createCampaign', { systemId, name: TABLE });
  await api(dm, 'system.updateCampaign', { systemId, campaignId, memberIds: [elaraId] });
  const makeBeat = async (name: string, open: boolean) => {
    const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'storybeat', name, campaignIds: [campaignId] });
    await api(dm, 'entity.setField', { id, fieldId: 'status', value: 'in_play' });
    if (open) await api(dm, 'entity.setVisibility', { id, audience: ALL });
    return id;
  };
  const openBeat = await makeBeat(OPEN_BEAT, true);
  await makeBeat(HIDDEN_BEAT, false);

  // ---- DM: a log from the Sessions view, filed under the campaign ----
  await dm.goto(`/s/${systemId}/story`);
  const views = dm.locator('[data-story-views]');
  await views.getByRole('link', { name: 'Sessions', exact: true }).click();
  await expect(dm).toHaveURL(new RegExp(`/s/${systemId}/story/sessions$`));
  const list = dm.locator('[data-story-list]');
  await list.getByRole('combobox', { name: 'Campaign filter', exact: true }).selectOption({ label: `Campaign: ${TABLE}` });
  await list.getByRole('textbox', { name: 'New session log', exact: true }).fill(LOG);
  await list.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dm.locator(`li[data-session-row="${LOG}"]`)).toBeVisible();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(dm).toHaveURL(new RegExp(`/story/sessions/[^/]+$`));
  // A new log is DM-only: tinted, with its chip.
  await expect(dm.locator(`li[data-session-row="${LOG}"]`)).toHaveClass(/secret-row/);
  const logId = (await api<Row[]>(dm, 'entity.list', { systemId, typeKey: 'session' }, true)).find((r) => r.name === LOG)!.id;
  await api(dm, 'entity.setField', { id: logId, fieldId: 'number', value: 7 });
  await api(dm, 'entity.setField', { id: logId, fieldId: 'date', value: '2026-03-12' });
  await api(dm, 'entity.setField', { id: logId, fieldId: 'summary', value: '<p>The party crossed the ford at dawn.</p>' });
  await api(dm, 'entity.setField', { id: logId, fieldId: 'dm_notes', value: SECRET });

  // ---- DM: link both beats in Edit ----
  await dm.reload();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  const touched = dm.locator('[data-touched]');
  for (const beat of [OPEN_BEAT, HIDDEN_BEAT]) {
    await touched.getByRole('combobox', { name: 'Story beat to add', exact: true }).selectOption({ label: beat });
    await touched.getByRole('button', { name: 'Add beat', exact: true }).click();
    await expect(touched.locator(`[data-touched-beat="${beat}"]`)).toBeVisible();
  }
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(touched.locator(`[data-touched-beat="${OPEN_BEAT}"] [data-status="in_play"]`)).toBeVisible();

  // ---- The beat's page lists the log ----
  await dm.goto(`/s/${systemId}/story/${openBeat}`);
  await expect(dm.locator(`[data-sessions-of] [data-session-of="${LOG}"]`)).toBeVisible();

  // ---- DM: the campaign overview on the Summary page ----
  await dm.goto(`/s/${systemId}/story/summary`);
  await dm.locator('[data-story-list]').getByRole('combobox', { name: 'Campaign filter', exact: true }).selectOption({ label: `Campaign: ${TABLE}` });
  const summary = dm.locator('[data-summary]');
  await expect(summary).toHaveAttribute('data-summary-campaign', TABLE);
  await summary.getByRole('textbox', { name: 'Campaign overview', exact: true }).click();
  await dm.keyboard.type(OVERVIEW);
  await summary.getByRole('heading', { name: 'Overview', exact: true }).click(); // leaves the editor: it saves
  await expect
    .poll(async () => (await api<{ campaigns: { id: string; overview: string }[] }>(dm, 'system.get', { systemId }, true)).campaigns.find((c) => c.id === campaignId)?.overview)
    .toContain(OVERVIEW);
  // The DM counts both beats in play, and sees the log with its date and first lines.
  await expect(summary.locator('[data-summary-status="in_play"] [data-count]')).toHaveText('2');
  await expect(summary.locator(`[data-summary-beat="${HIDDEN_BEAT}"]`)).toBeVisible();
  const lastLog = summary.locator(`[data-summary-session="${LOG}"]`);
  // The Date is a day (U13), shown as the reader's browser writes dates.
  await expect(lastLog).toContainText(`Session 7 · ${await shown(dm, '2026-03-12')}`);
  await expect(lastLog).toContainText('The party crossed the ford at dawn.');
  await dm.screenshot({ path: path.join(shots, 'w5-summary-dm.png'), fullPage: true });

  // ---- Only the log and one beat are opened to players ----
  await api(dm, 'entity.setVisibility', { id: logId, audience: ALL });

  // ---- Elara on a phone: the opened log, the opened beat only, the summary ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.locator('header.bar nav').getByRole('link', { name: 'Story', exact: true }).click();
  const eViews = elara.locator('[data-story-views]');
  await expect(eViews).toBeVisible();
  await eViews.getByRole('link', { name: 'Sessions', exact: true }).click();
  await expect(elara).toHaveURL(new RegExp(`/story/sessions$`));
  await expect(elara.getByRole('textbox', { name: 'New session log', exact: true })).toHaveCount(0);
  const row = elara.locator(`li[data-session-row="${LOG}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-session-title]')).toHaveText(`Session 7 · ${await shown(elara, '2026-03-12')}`);
  await expect(elara.locator('[data-vis]')).toHaveCount(0);
  await row.getByRole('link').click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(elara.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  const eTouched = elara.locator('[data-touched]');
  await expect(eTouched.locator(`[data-touched-beat="${OPEN_BEAT}"]`)).toBeVisible();
  await expect(eTouched.locator(`[data-touched-beat="${HIDDEN_BEAT}"]`)).toHaveCount(0);
  expect(await elara.content()).not.toContain(HIDDEN_BEAT);
  expect(await elara.content()).not.toContain(SECRET);
  expect(await elara.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await elara.screenshot({ path: path.join(shots, 'w5-session-player-phone.png'), fullPage: true });

  // The Summary page of her campaign: the overview, one beat in play, the log.
  await elara.goto(`/s/${systemId}/story/summary`);
  await elara.locator('[data-story-list]').getByRole('combobox', { name: 'Campaign filter', exact: true }).selectOption({ label: `Campaign: ${TABLE}` });
  const eSummary = elara.locator('[data-summary]');
  await expect(eSummary.locator('[data-overview]')).toContainText(OVERVIEW);
  await expect(eSummary.getByRole('textbox', { name: 'Campaign overview', exact: true })).toHaveCount(0);
  await expect(eSummary.locator('[data-summary-status="in_play"] [data-count]')).toHaveText('1');
  await expect(eSummary.locator(`[data-summary-beat="${OPEN_BEAT}"]`)).toBeVisible();
  await expect(eSummary.locator(`[data-summary-beat="${HIDDEN_BEAT}"]`)).toHaveCount(0);
  await expect(eSummary.locator(`[data-summary-session="${LOG}"]`)).toContainText(`Session 7 · ${await shown(elara, '2026-03-12')}`);
  expect(await elara.content()).not.toContain(HIDDEN_BEAT);
  expect(await elara.content()).not.toContain(SECRET);
  expect(await elara.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await elara.screenshot({ path: path.join(shots, 'w5-summary-player-phone.png'), fullPage: true });
  // The hidden beat and the DM notes are not sent to her at all.
  const sent = JSON.stringify([
    await api(elara, 'entity.list', { systemId }, true),
    await api(elara, 'entity.get', { id: logId }, true),
    await api(elara, 'entity.links', { id: logId }, true),
  ]);
  expect(sent).not.toContain(HIDDEN_BEAT);
  expect(sent).not.toContain(SECRET);

  await dmContext.close();
  await elaraContext.close();
});

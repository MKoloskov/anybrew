import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// U12: Spells Known and the Memorization page. Runs after phase0.spec.ts in the same database: the
// DM "dm", Elara and Mira (both Heart of Anauroch) exist. Everything this test makes carries "(U12)"
// in its name. The DM sets the "Spells prepared" formula on a class; Elara on a phone ticks spells
// up to the limit and is refused one more, casts one spell twice (once into a higher circle), sees
// the names in the slots, regains one and starts a new day. Mira receives nothing of it.

/** Calls the server the way the app does, with the page's own login. */
async function api<T = any>(page: Page, name: string, input: unknown, query = false): Promise<T> {
  const res = query
    ? await page.request.get(`/trpc/${name}?input=${encodeURIComponent(JSON.stringify(input))}`)
    : await page.request.post(`/trpc/${name}`, { data: input });
  expect(res.ok(), `${name}: ${await res.text()}`).toBeTruthy();
  return (await res.json()).result.data as T;
}

/** The HTTP status of a call, for one that must be refused. */
async function status(page: Page, name: string, input: unknown, query = false): Promise<number> {
  const res = query
    ? await page.request.get(`/trpc/${name}?input=${encodeURIComponent(JSON.stringify(input))}`)
    : await page.request.post(`/trpc/${name}`, { data: input });
  return res.status();
}

async function login(page: Page, name: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Login name').fill(name);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('header.bar')).toBeVisible();
}

const ALL = { all: true, players: [], parties: [] };
const CHARACTER = 'Maelis Thorn (U12)';
const CLASS = 'Stormcaller (U12)';
const GUST = 'Gustlash (U12)';
const LANCE = 'Sparklance (U12)';
const VEIL = 'Fogveil (U12)';
const STEP = 'Thunderstride (U12)';
const BREEZE = 'Breezehand (U12)';
const FORMULA = 'mod(int) + class_level';

test('memorization: the DM sets the formula; the owner on a phone ticks to the limit, casts, upcasts, regains and starts a new day', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const set = (id: string, fieldId: string, value: unknown) => api(dm, 'entity.setField', { id, fieldId, value });

  // ---- A class of a name that says nothing, Elara's caster of that class, and five spells she knows ----
  const classId = (await api<{ ruleId: string }>(dm, 'entity.importClass', { systemId, data: { anybrew: 'class', name: CLASS, hitDie: 6 }, dryRun: false })).ruleId;
  const maelis = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER, campaignIds: [heart] })).id;
  await api(dm, 'entity.setOwner', { id: maelis, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id: maelis, audience: ALL });
  await api(dm, 'entity.setModules', { id: maelis, modules: ['spellcasting'] });
  await set(maelis, 'int', 14); // modifier +2
  await set(maelis, 'classes', [{ classId, subclass: null, level: 1 }]);
  await set(maelis, 'slots_1', { cur: 2, max: 2 });
  await set(maelis, 'slots_2', { cur: 1, max: 1 });
  const links: Record<string, string> = {};
  for (const [name, circle] of [[GUST, 1], [LANCE, 1], [VEIL, 1], [STEP, 2], [BREEZE, 0]] as const) {
    const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'spell', name });
    await api(dm, 'entity.setVisibility', { id, audience: ALL });
    await set(id, 'circle', circle);
    links[name] = (await api<{ id: string }>(dm, 'entity.link', { fromId: maelis, kind: 'knows', toId: id, data: {} })).id;
  }
  const limits = (p: Page) => api<{ limits: { name: string; mode: string; limit: number | null; count: number }[] }>(p, 'spells.memorization', { id: maelis }, true);
  // A class of another name starts without a limit.
  expect((await limits(dm)).limits).toMatchObject([{ name: CLASS, mode: 'unlimited', limit: null }]);

  // ---- The DM sets "Spells prepared" on the class document ----
  await dm.goto(`/s/${systemId}/rules/${classId}`);
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const prepared = dm.locator('[data-spells-prepared]');
  await expect(prepared).toHaveAttribute('data-prepared-mode', 'unlimited');
  await expect(prepared).toHaveAttribute('data-prepared-start', 'yes');
  await prepared.getByLabel('Spells prepared', { exact: true }).selectOption('formula');
  const formula = prepared.getByLabel('Spells prepared formula', { exact: true });
  await formula.fill(FORMULA);
  await formula.press('Enter');
  await expect(prepared).toHaveAttribute('data-prepared-formula', FORMULA);
  await expect(prepared).toHaveAttribute('data-prepared-mode', 'formula');
  await expect(prepared).toHaveAttribute('data-prepared-start', 'no');
  await dm.screenshot({ path: path.join(shots, 'w3-u12-class-formula.png'), fullPage: true });
  // INT modifier 2 + class level 1.
  await expect.poll(async () => (await limits(dm)).limits).toMatchObject([{ name: CLASS, mode: 'formula', limit: 3, count: 0 }]);

  // ---- Elara on a phone: Spells Known, ticks up to the limit, one more is refused ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  elara.on('dialog', (d) => d.accept());
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/characters/${maelis}/spells`);
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const known = elara.locator('[data-spells-known]');
  const row = (name: string) => known.locator(`li[data-spell-row="${name}"]`);
  const today = known.locator('[data-today-list]');
  const tick = (name: string) => row(name).getByLabel(`${name} on today’s list`, { exact: true });
  await expect(today).toHaveAttribute('data-today-limit', '3');
  await expect(today).toHaveAttribute('data-today-count', '0');
  await expect(today).toContainText(FORMULA);
  // A cantrip needs no tick; nothing is cast and no slot is shown on this page.
  await expect(row(BREEZE)).toHaveAttribute('data-today', 'always');
  await expect(row(BREEZE).getByRole('checkbox')).toHaveCount(0);
  await expect(elara.locator('[data-slot-circle]')).toHaveCount(0);
  for (const [i, name] of [GUST, LANCE, STEP].entries()) {
    await tick(name).click();
    await expect(row(name)).toHaveAttribute('data-today', 'yes');
    await expect(today).toHaveAttribute('data-today-count', String(i + 1));
  }
  await expect.poll(async () => (await limits(elara)).limits[0]!.count).toBe(3);
  await expect(today).toContainText('On today’s list: 3 of 3');
  // At the limit the page takes no further tick and says the limit; the server refuses it as well.
  await tick(VEIL).click();
  await expect(known.locator('[data-tick-refused]')).toContainText(`can memorize 3 spells as ${CLASS} for a day`);
  await expect(row(VEIL)).toHaveAttribute('data-today', 'no');
  await expect(tick(VEIL)).not.toBeChecked();
  expect(await status(elara, 'entity.updateLink', { linkId: links[VEIL], data: { memorized: true } })).toBe(400);
  await expect(today).toHaveAttribute('data-today-count', '3');
  // The class formula is the DM's.
  expect(await status(elara, 'entity.setField', { id: classId, fieldId: 'spells_prepared', value: '99' })).toBe(403);
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'w3-u12-spells-known-phone.png'), fullPage: true });

  // ---- Memorization, still in Read mode: the tiles, today's list, the slots ----
  await known.locator('[data-to-memorization]').click();
  await expect(elara).toHaveURL(new RegExp(`/characters/${maelis}/memorization$`));
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const day = elara.locator('[data-memorization]');
  const tile = (id: string) => day.locator(`[data-tile="${id}"]`);
  const castRow = (name: string) => day.locator(`li[data-cast-row="${name}"]`);
  const circle = (n: number) => day.locator(`[data-slot-circle="${n}"]`);
  const usedBy = (n: number, name: string) => circle(n).locator(`[data-slot="used"][data-slot-spell="${name}"]`);
  await expect(tile('today')).toHaveAttribute('data-tile-value', '3');
  await expect(tile('today')).toHaveAttribute('data-tile-of', '3');
  await expect(tile('slots')).toHaveAttribute('data-tile-value', '0');
  await expect(tile('slots')).toHaveAttribute('data-tile-of', '3');
  await expect(tile('spell_dc')).toBeVisible();
  await expect(tile('spell_attack')).toBeVisible();
  // Each spell of the list once; the unticked one is not there; the cantrip is always ready.
  await expect(day.locator('li[data-cast-row]')).toHaveCount(3);
  await expect(castRow(VEIL)).toHaveCount(0);
  await expect(day.locator('[data-cantrips]')).toContainText(BREEZE);
  await expect(circle(1)).toHaveAttribute('data-slots-free', '2');
  await expect(circle(2)).toHaveAttribute('data-slots-free', '1');
  await expect(circle(1).locator('[data-slot="free"]')).toHaveCount(2);

  // ---- Cast: into its own circle, then the same spell again into a higher one ----
  const slotOf = (name: string) => castRow(name).getByLabel(`Slot for ${name}`, { exact: true });
  const cast = (name: string) => castRow(name).getByRole('button', { name: `Cast ${name}`, exact: true });
  // Its own circle and higher are offered, each with its free count; a spell of the 2nd circle is not offered the 1st.
  await expect(slotOf(GUST).locator('option')).toHaveText(['1st-circle slot · 2 free', '2nd-circle slot · 1 free']);
  await expect(slotOf(STEP).locator('option')).toHaveText(['2nd-circle slot · 1 free']);
  await expect(slotOf(GUST)).toHaveValue('1');
  await cast(GUST).click();
  await expect(castRow(GUST)).toHaveAttribute('data-cast-count', '1');
  await expect(circle(1)).toHaveAttribute('data-slots-free', '1');
  await expect(usedBy(1, GUST)).toHaveCount(1);
  await slotOf(GUST).selectOption('2');
  await cast(GUST).click();
  await expect(castRow(GUST)).toHaveAttribute('data-cast-count', '2');
  await expect(castRow(GUST).locator('[data-cast-times]')).toHaveText('Cast twice');
  await expect(circle(2)).toHaveAttribute('data-slots-free', '0');
  // The slots show what they were used on.
  await expect(usedBy(1, GUST)).toHaveCount(1);
  await expect(usedBy(2, GUST)).toHaveCount(1);
  await expect(circle(1).locator('[data-slot="free"]')).toHaveCount(1);
  await expect(tile('slots')).toHaveAttribute('data-tile-value', '2');
  // No free slot of the 2nd circle is left for the spell of the 2nd circle.
  await expect(slotOf(STEP).locator('option')).toHaveText(['2nd-circle slot · 0 free']);
  await expect(cast(STEP)).toBeDisabled();
  expect(await status(elara, 'spells.cast', { id: maelis, linkId: links[STEP], circle: 2 })).toBe(400);
  expect(await status(elara, 'spells.cast', { id: maelis, linkId: links[STEP], circle: 1 })).toBe(400);
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'w3-u12-memorization-phone.png'), fullPage: true });

  // ---- Regain frees one slot ----
  await usedBy(1, GUST).getByRole('button', { name: `Regain the 1st-circle slot of ${GUST}`, exact: true }).click();
  await expect(circle(1)).toHaveAttribute('data-slots-free', '2');
  await expect(usedBy(1, GUST)).toHaveCount(0);
  await expect(castRow(GUST)).toHaveAttribute('data-cast-count', '1');
  await expect(usedBy(2, GUST)).toHaveCount(1);

  // ---- The DM sees the same slots on a wide screen, and the cast in the History ----
  await dm.goto(`/s/${systemId}/characters/${maelis}/memorization`);
  await expect(dm.locator(`[data-slot-circle="2"] [data-slot="used"][data-slot-spell="${GUST}"]`)).toHaveCount(1);
  await expect(dm.locator('[data-slot-circle="1"]')).toHaveAttribute('data-slots-free', '2');
  await dm.screenshot({ path: path.join(shots, 'w3-u12-memorization-dm.png'), fullPage: true });
  const history = await api<{ target: string; key: string | null; label: string | null; newValue: any }[]>(dm, 'entity.history', { id: maelis }, true);
  expect(history.some((c) => c.target === 'link' && c.label === GUST && JSON.stringify(c.newValue?.data?.cast) === '[1,2]')).toBe(true);
  expect(history.some((c) => c.target === 'field' && c.key === 'slots_2' && JSON.stringify(c.newValue) === '{"cur":0,"max":1}')).toBe(true);

  // ---- "New day" frees every slot and keeps the list; "Clear the list" unticks every spell ----
  await day.getByRole('button', { name: 'New day', exact: true }).click();
  await expect(circle(2)).toHaveAttribute('data-slots-free', '1');
  await expect(circle(1)).toHaveAttribute('data-slots-free', '2');
  await expect(day.locator('[data-slot="used"]')).toHaveCount(0);
  await expect(castRow(GUST)).toHaveAttribute('data-cast-count', '0');
  await expect(day.locator('li[data-cast-row]')).toHaveCount(3);
  await expect(tile('today')).toHaveAttribute('data-tile-value', '3');
  await expect(tile('slots')).toHaveAttribute('data-tile-value', '0');
  await day.getByRole('button', { name: 'Clear the list', exact: true }).click();
  await expect(day.locator('li[data-cast-row]')).toHaveCount(0);
  await expect(day.locator('[data-empty-list]')).toBeVisible();
  await expect(tile('today')).toHaveAttribute('data-tile-value', '0');

  // ---- Another player of the campaign sees the character, and nothing of either page ----
  const miraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  expect(await status(mira, 'spells.memorization', { id: maelis }, true)).toBe(403);
  expect(await status(mira, 'spells.cast', { id: maelis, linkId: links[GUST], circle: 1 })).toBe(403);
  expect(await status(mira, 'spells.newDay', { id: maelis })).toBe(403);
  expect(await api(mira, 'entity.links', { id: maelis }, true)).toEqual([]);
  await mira.goto(`/s/${systemId}/characters/${maelis}/memorization`);
  await expect(mira).toHaveURL(new RegExp(`/characters/${maelis}/preview$`));
  await expect(mira.locator('[data-memorization], [data-spells-known]')).toHaveCount(0);
  await expect(mira.getByRole('option', { name: 'Memorization' })).toHaveCount(0);
  expect(await mira.content()).not.toContain(GUST);

  await dmContext.close();
  await elaraContext.close();
  await miraContext.close();
});

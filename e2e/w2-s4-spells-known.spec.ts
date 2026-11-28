import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The Spells Known page (tasks S4 and U7): known and memorized spells with their source, spell slots
// and the day buttons. Runs after phase0.spec.ts in the same database: the DM "dm", Elara and Mira
// (both Heart of Anauroch) exist. Everything this test makes carries "(S4)" in its name.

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
const CHARACTER = 'Ilsabet Varn (S4)';
const EMBER = 'Emberwake (S4)';
const WARD = 'Glimmerward (S4)';
const SPARK = 'Sparkcall (S4)';

test('spells known: add, source, memorized, slots and a new day; the owner on a phone; nothing for other players', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const create = async (typeKey: string, name: string, campaignIds: string[] = []) =>
    (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name, campaignIds })).id;
  const set = (id: string, fieldId: string, value: unknown) => api(dm, 'entity.setField', { id, fieldId, value });

  // ---- Elara's spellcaster, open to her campaign, with two slot circles and a limit of one ----
  const ilsabet = await create('character', CHARACTER, [heart]);
  await api(dm, 'entity.setOwner', { id: ilsabet, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id: ilsabet, audience: ALL });
  await api(dm, 'entity.setModules', { id: ilsabet, modules: ['spellcasting'] });
  await set(ilsabet, 'slots_1', { cur: 2, max: 2 });
  await set(ilsabet, 'slots_2', { cur: 1, max: 1 });
  await set(ilsabet, 'memorize_limit', 1);
  // Three spells of the library that everyone sees: a 1st with Concentration, a 2nd ritual, a cantrip.
  const spell = async (name: string, circle: number) => {
    const id = await create('spell', name);
    await api(dm, 'entity.setVisibility', { id, audience: ALL });
    await set(id, 'circle', circle);
    return id;
  };
  const ember = await spell(EMBER, 1);
  await set(ember, 'casting_time', ['Standard']);
  await set(ember, 'concentration', 'Yes');
  const ward = await spell(WARD, 2);
  await set(ward, 'ritual', true);
  await spell(SPARK, 0);

  const page = `/s/${systemId}/characters/${ilsabet}/spells`;
  const list = (p: Page) => p.locator('[data-spells-known]');
  const row = (p: Page, name: string) => list(p).locator(`li[data-spell-row="${name}"]`);
  const slots = (p: Page, fieldId: string) => p.locator(`[data-slot-buttons="${fieldId}"]`);

  // ---- The DM adds two spells in Edit mode and sets a source ----
  await dm.goto(page);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await list(dm).getByRole('button', { name: '+ Add spell', exact: true }).click();
  for (const name of [EMBER, WARD]) {
    await list(dm).getByLabel('Spells to add', { exact: true }).selectOption({ label: name });
    await list(dm).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(row(dm, name)).toBeVisible();
  }
  await list(dm).getByRole('button', { name: 'Done', exact: true }).click();
  await row(dm, EMBER).getByLabel(`Source of ${EMBER}`, { exact: true }).fill('Wizard (S4)');
  await row(dm, EMBER).getByLabel(`Source of ${EMBER}`, { exact: true }).press('Enter');
  await expect(row(dm, EMBER)).toHaveAttribute('data-source', 'Wizard (S4)');
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');

  // Grouped by circle, with the marks and the source.
  await expect(list(dm).locator('[data-circle="1"]').locator(`li[data-spell-row="${EMBER}"]`)).toHaveCount(1);
  await expect(list(dm).locator('[data-circle="2"]').locator(`li[data-spell-row="${WARD}"]`)).toHaveCount(1);
  await expect(row(dm, EMBER).locator('[data-mark="concentration"]')).toHaveCount(1);
  await expect(row(dm, WARD).locator('[data-mark="ritual"]')).toHaveCount(1);
  await expect(row(dm, EMBER).locator('[data-spell-details]')).toHaveText('Standard · from Wizard (S4)');

  // ---- In Read mode: tick Memorized, use a slot and regain it, use one, then a new day ----
  await row(dm, EMBER).getByLabel(`Memorized: ${EMBER}`, { exact: true }).click();
  await expect(row(dm, EMBER)).toHaveAttribute('data-memorized', 'yes');
  await expect(list(dm).locator('[data-memorized-count]')).toHaveAttribute('data-memorized-count', '1');
  await expect(list(dm).locator('[data-memorized-count]')).toHaveAttribute('data-over', 'no');
  await expect(slots(dm, 'slots_1')).toHaveAttribute('data-slots-left', '2');
  await slots(dm, 'slots_1').getByRole('button', { name: 'Use one 1st Circle slot', exact: true }).click();
  await expect(slots(dm, 'slots_1')).toHaveAttribute('data-slots-left', '1');
  await slots(dm, 'slots_1').getByRole('button', { name: 'Regain one 1st Circle slot', exact: true }).click();
  await expect(slots(dm, 'slots_1')).toHaveAttribute('data-slots-left', '2');
  await slots(dm, 'slots_2').getByRole('button', { name: 'Use one 2nd Circle slot', exact: true }).click();
  await expect(slots(dm, 'slots_2')).toHaveAttribute('data-slots-left', '0');
  // Circles with no slots are not shown while reading.
  await expect(dm.locator('[data-field="slots_3"]')).toHaveCount(0);
  await list(dm).getByRole('button', { name: 'New day', exact: true }).click();
  await expect(slots(dm, 'slots_2')).toHaveAttribute('data-slots-left', '1');
  await expect(row(dm, EMBER)).toHaveAttribute('data-memorized', 'yes');
  await dm.screenshot({ path: path.join(shots, 'w2-s4-spells-known-dm.png'), fullPage: true });

  const known = async (p: Page, name: string) =>
    (await api<{ kind: string; data: Record<string, unknown>; other: { name: string } }[]>(p, 'entity.links', { id: ilsabet }, true)).find(
      (l) => l.kind === 'knows' && l.other.name === name,
    )?.data;
  await expect.poll(() => known(dm, EMBER)).toEqual({ memorized: true, source: 'Wizard (S4)' });

  // ---- The owner on a phone: one column, a spell in the side panel, the count warns above the limit ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  elara.on('dialog', (d) => d.accept());
  await login(elara, 'elara', 'elara-password');
  await elara.goto(page);
  await expect(row(elara, EMBER)).toHaveAttribute('data-memorized', 'yes');
  const first = (await row(elara, EMBER).boundingBox())!;
  const second = (await row(elara, WARD).boundingBox())!;
  expect(Math.abs(first.x - second.x)).toBeLessThan(2);
  expect(second.y).toBeGreaterThan(first.y + first.height - 1);
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await row(elara, WARD).getByLabel(`Memorized: ${WARD}`, { exact: true }).click();
  await expect(row(elara, WARD)).toHaveAttribute('data-memorized', 'yes');
  const count = list(elara).locator('[data-memorized-count]');
  await expect(count).toHaveAttribute('data-memorized-count', '2');
  await expect(count).toHaveAttribute('data-over', 'yes');
  await expect(count).toContainText('Memorized: 2 of 1');
  await elara.screenshot({ path: path.join(shots, 'w2-s4-spells-known-owner-phone.png'), fullPage: true });

  const panel = elara.locator('[data-side-panel]');
  await row(elara, EMBER).locator(`[data-panel-link="${ember}"]`).click();
  await expect(panel).toHaveAttribute('data-side-panel', ember);
  await expect(panel.locator('[data-entity-name]')).toHaveText(EMBER);
  await expect(panel.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  // The spell's own list of the characters that know it keeps working.
  await expect(panel.locator('[data-links="Characters"]')).toContainText(CHARACTER);
  await panel.getByRole('button', { name: 'Close the side panel', exact: true }).click();
  await expect(panel).toHaveCount(0);

  // ---- The DM sees the owner's tick in the History and undoes it ----
  await dm.goto(`/s/${systemId}/characters/${ilsabet}/basic`);
  await dm.getByRole('button', { name: 'History', exact: true }).click();
  const change = dm.locator('[data-history] > div', { hasText: `changed “${WARD}”: memorized` });
  await expect(change).toHaveCount(1);
  await change.getByRole('button', { name: 'Undo this' }).click();
  await expect.poll(() => known(dm, WARD)).toEqual({});

  // ---- Another player of the campaign sees the character, but none of its spells ----
  const miraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  await mira.goto(`/s/${systemId}/characters/${ilsabet}/preview`);
  await expect(mira.locator('[data-editor]')).toBeVisible();
  await expect(mira.locator('[data-spells-known]')).toHaveCount(0);
  expect(await mira.content()).not.toContain('Wizard (S4)');
  expect(await api(mira, 'entity.links', { id: ilsabet }, true)).toEqual([]);

  await dmContext.close();
  await elaraContext.close();
  await miraContext.close();
});

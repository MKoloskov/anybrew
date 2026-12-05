import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The Combat page by the owner's design (task U9). Runs after phase0.spec.ts and
// u2-character-list.spec.ts in the same database: the DM "dm", Elara and Mira (both Heart of
// Anauroch) exist. Everything this test makes carries "(U9)" in its name, so no other test meets it.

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
const CHARACTER = 'Calissa Vey (U9)';
const CONDITION = 'Bleeding (U9)';

type Modifier = { id: string; name: string; target: string | null; kind: string; value: string; active: boolean };
type Sheet = { values: Record<string, unknown>; combat: { stats: Record<string, { value: number | null }> } | null };

test('combat: the DM adds Mage Armor and Bless, the owner ticks them on a phone and plays from Read mode', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;

  // ---- Elara's character, open to her campaign: DEX 14, Armor Class 12, 20 of 30 hit points ----
  const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER, campaignIds: [heart] });
  await api(dm, 'entity.setOwner', { id, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id, audience: ALL });
  for (const [fieldId, value] of [
    ['dex', 14],
    ['ac', 12],
    ['hp', 20],
    ['hp_max', 30],
    ['speed_walk', 30],
    ['hit_dice', { cur: 3, max: 5 }],
    ['attacks', { columns: ['Attack', 'Bonus', 'Damage', 'Range', 'Notes'], rows: [['Dagger (U9)', '+5', '1d4+2 piercing', '20/60 ft', 'Finesse']] }],
  ] as const)
    await api(dm, 'entity.setField', { id, fieldId, value });
  const sheet = (page: Page) => api<Sheet>(page, 'entity.get', { id }, true);
  const modifiers = async () => ((await sheet(dm)).values.combat_modifiers ?? []) as Modifier[];
  const url = (page: string) => `/s/${systemId}/characters/${id}/${page}`;

  // ---- The DM, in Edit: two modifiers, each field saved before the next is typed ----
  await dm.goto(url('combat'));
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(dm.locator('[data-combat]')).toBeVisible();
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const input = dm.locator('[data-modifiers-input]');
  const addModifier = async (n: number, name: string, target: string, kind: string, value: string) => {
    await input.locator('[data-add-modifier]').click();
    await expect(input.locator('[data-modifier-row]')).toHaveCount(n);
    await expect.poll(async () => (await modifiers()).length).toBe(n);
    await input.getByLabel(`Name of modifier ${n}`, { exact: true }).fill(name);
    await input.getByLabel(`Name of modifier ${n}`, { exact: true }).press('Enter');
    await expect.poll(async () => (await modifiers())[n - 1]?.name).toBe(name);
    await input.getByLabel(`Target of modifier ${n}`, { exact: true }).selectOption({ label: target });
    await expect.poll(async () => (await modifiers())[n - 1]?.target).not.toBeNull();
    await input.getByLabel(`Kind of modifier ${n}`, { exact: true }).selectOption({ label: kind });
    await expect.poll(async () => (await modifiers())[n - 1]?.kind).toBe(kind === 'Add' ? 'add' : 'set');
    await input.getByLabel(`Value of modifier ${n}`, { exact: true }).fill(value);
    await input.getByLabel(`Value of modifier ${n}`, { exact: true }).press('Enter');
    await expect.poll(async () => (await modifiers())[n - 1]?.value).toBe(value);
  };
  await addModifier(1, 'Mage Armor', 'Armor Class', 'Set the base', '13 + DEX');
  await addModifier(2, 'Bless', 'Attacks and saves', 'Add', '+1d4');
  expect(await modifiers()).toMatchObject([
    { name: 'Mage Armor', target: 'ac', kind: 'set', value: '13 + DEX', active: false },
    { name: 'Bless', target: 'attack_save', kind: 'add', value: '+1d4', active: false },
  ]);

  // The DM alone adds a condition to the list of the System.
  await dm.getByLabel('New condition for this System').fill(CONDITION);
  await dm.getByRole('button', { name: 'Add to the list', exact: true }).click();
  await expect(dm.locator(`[data-extra-condition="${CONDITION}"]`)).toBeVisible();
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');

  // Nothing is active yet: Armor Class is the stored 12, in the usual colour.
  const tile = (page: Page, key: string) => page.locator(`[data-combat] [data-tile="${key}"]`);
  await expect(tile(dm, 'ac')).toHaveAttribute('data-value', '12');
  await expect(dm.locator('[data-combat] [data-changed]')).toHaveCount(0);
  await expect(dm.locator('[data-modifier="Mage Armor"]')).toHaveAttribute('data-active', 'no');

  // ---- Elara, the owner, on a phone: she ticks both in Read mode ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(url('combat'));
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  await expect(tile(elara, 'ac')).toHaveAttribute('data-value', '12');
  const plainColour = await tile(elara, 'ac').locator('[data-tile-value]').evaluate((el) => getComputedStyle(el).color);

  await elara.getByLabel('Active: Mage Armor', { exact: true }).click();
  await expect(elara.locator('[data-modifier="Mage Armor"]')).toHaveAttribute('data-active', 'yes');
  // 13 + the DEX modifier of 14: the tile changes value and colour, with the base and the name beside it.
  await expect(tile(elara, 'ac')).toHaveAttribute('data-value', '15');
  await expect(tile(elara, 'ac')).toHaveAttribute('data-changed', '');
  await expect(tile(elara, 'ac').locator('[data-tile-value]')).toHaveText('15');
  await expect(tile(elara, 'ac').locator('[data-shown-mods]')).toContainText('base 12');
  await expect(tile(elara, 'ac').locator('[data-shown-mods]')).toContainText('=15 Mage Armor');
  expect(await tile(elara, 'ac').locator('[data-tile-value]').evaluate((el) => getComputedStyle(el).color)).not.toBe(plainColour);
  // The stored value did not change.
  expect((await sheet(elara)).values.ac).toBe(12);

  await elara.getByLabel('Active: Bless', { exact: true }).click();
  await expect(elara.locator('[data-modifier="Bless"]')).toHaveAttribute('data-active', 'yes');
  // A die is not added into the number: it stands under the saving throw and beside the attack bonus.
  await expect(tile(elara, 'save_dex')).toHaveAttribute('data-changed', '');
  await expect(tile(elara, 'save_dex').locator('[data-tile-value]')).toHaveText('+2');
  await expect(tile(elara, 'save_dex').locator('[data-shown-mods]')).toHaveText('+1d4 Bless');
  const bonus = elara.locator('[data-attack-row="0"] [data-attack-bonus]');
  await expect(bonus).toHaveAttribute('data-changed', '');
  await expect(bonus).toContainText('+5');
  await expect(bonus.locator('[data-dice]')).toHaveText('+1d4');
  // Initiative has no modifier and keeps the usual colour.
  await expect(tile(elara, 'initiative')).not.toHaveAttribute('data-changed', '');

  // ---- Damage, Heal and Temp ----
  const hp = elara.locator('[data-combat-card="hp"] [data-hp-current]');
  const press = async (action: 'damage' | 'heal' | 'temp', amount: string) => {
    await elara.getByLabel('Amount', { exact: true }).fill(amount);
    await elara.locator(`[data-hp-action="${action}"]`).click();
  };
  await expect(hp).toHaveAttribute('data-hp-current', '20');
  await press('damage', '7');
  await expect(hp).toHaveAttribute('data-hp-current', '13');
  // Heal stops at the maximum.
  await press('heal', '100');
  await expect(hp).toHaveAttribute('data-hp-current', '30');
  // Damage takes the temporary points first.
  await press('temp', '5');
  await expect(hp).toHaveAttribute('data-hp-temp', '5');
  await press('damage', '8');
  await expect(hp).toHaveAttribute('data-hp-temp', '0');
  await expect(hp).toHaveAttribute('data-hp-current', '27');
  await expect(elara.getByLabel('Amount', { exact: true })).toHaveValue('');

  // ---- A condition from the list (5E and the DM's own), a hit die, exhaustion ----
  const conditions = elara.locator('[data-combat-card="state"] [data-conditions]');
  await elara.getByLabel('Add a condition', { exact: true }).selectOption({ label: 'Prone' });
  await expect(conditions.locator('[data-condition="Prone"]')).toBeVisible();
  await elara.getByLabel('Add a condition', { exact: true }).selectOption({ label: CONDITION });
  await expect(conditions).toHaveAttribute('data-conditions', `Prone|${CONDITION}`);
  await elara.getByRole('button', { name: 'Remove Prone', exact: true }).click();
  await expect(conditions).toHaveAttribute('data-conditions', CONDITION);
  // The owner does not change the list of the System.
  await expect(elara.locator('[data-condition-list]')).toHaveCount(0);

  await elara.getByRole('button', { name: 'Spend a hit die', exact: true }).click();
  await expect(elara.locator('[data-hit-dice]')).toHaveAttribute('data-hit-dice', '2');
  await elara.getByRole('button', { name: 'More exhaustion', exact: true }).click();
  await expect(elara.locator('[data-exhaustion]')).toHaveAttribute('data-exhaustion', '1');
  await elara.getByLabel('Success 1', { exact: true }).click();
  await expect.poll(async () => (await sheet(elara)).values.death_success).toBe(1);

  // On a phone the page does not scroll sideways.
  expect(await elara.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await elara.screenshot({ path: path.join(shots, 'u9-combat-phone.png'), fullPage: true });

  // ---- Home shows the changed Armor Class as well ----
  await elara.goto(url('home'));
  const home = elara.locator('[data-home] [data-tile="ac"]');
  await expect(home).toHaveAttribute('data-changed', '');
  await expect(home.locator('[data-tile-value]')).toHaveText('15');
  await expect(home).toContainText('Mage Armor');
  await elara.screenshot({ path: path.join(shots, 'u9-home-phone.png'), fullPage: true });

  // ---- The DM sees the same on Combat and on Stats; every press is in the History ----
  await dm.goto(url('combat'));
  await expect(tile(dm, 'ac')).toHaveAttribute('data-value', '15');
  await expect(tile(dm, 'ac')).toHaveAttribute('data-changed', '');
  await dm.screenshot({ path: path.join(shots, 'u9-combat-dm.png'), fullPage: true });
  await dm.goto(url('stats'));
  const acRow = dm.locator('.sheet-row', { hasText: 'Armor Class (AC)' });
  await expect(acRow.locator('[data-changed]')).toHaveText('15');
  const history = await api<{ key: string | null }[]>(dm, 'entity.history', { id }, true);
  for (const key of ['hp', 'hp_temp', 'combat_modifiers', 'conditions', 'hit_dice', 'exhaustion', 'death_success'])
    expect(history.some((c) => c.key === key), `History has a change of ${key}`).toBe(true);

  // ---- Mira, another player of the campaign, receives nothing of the page ----
  const miraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  await mira.goto(url('combat'));
  await expect(mira).toHaveURL(new RegExp(`/characters/${id}/preview$`));
  await expect(mira.locator('[data-combat]')).toHaveCount(0);
  const outside = await sheet(mira);
  expect(outside.combat).toBeNull();
  const text = JSON.stringify(outside);
  for (const word of ['Mage Armor', 'Bless', CONDITION, 'combat_modifiers', 'conditions']) expect(text, word).not.toContain(word);

  await dmContext.close();
  await elaraContext.close();
  await miraContext.close();
});

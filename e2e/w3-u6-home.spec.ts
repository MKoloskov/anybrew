import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// The Home page by the owner's design (task U6). Runs after phase0.spec.ts and
// u2-character-list.spec.ts in the same database: the DM "dm", Elara and Mira (both Heart of
// Anauroch) exist. Everything this test makes carries "(U6)" in its name, so no other test meets it.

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
const CHARACTER = 'Tamsin Reed (U6)';
const FEAT = 'Arcane Recovery (U6)';

type Sheet = { values: Record<string, unknown> };

test('home: the owner on a phone reads the sheet at a glance, chooses six skills and plays from Read mode', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;

  // ---- Elara's character: a caster with slots, a feature with two uses per short rest, one attack ----
  const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER, campaignIds: [heart] });
  await api(dm, 'entity.setOwner', { id, ownerId: elaraId });
  await api(dm, 'entity.setVisibility', { id, audience: ALL });
  await api(dm, 'entity.setModules', { id, modules: ['spellcasting'] });
  for (const [fieldId, value] of [
    ['level', 5],
    ['race', 'Human'],
    ['faction', 'Cormyr'],
    ['tags', ['War Wizards (U6)']],
    ['dex', 14],
    ['int', 16],
    ['wis', 14],
    ['ac', 13],
    ['hp', 20],
    ['hp_max', 30],
    ['speed_walk', 30],
    ['skill_arcana_prof', true],
    ['save_int_prof', true],
    ['hit_dice', { cur: 3, max: 5 }],
    ['slots_1', { cur: 2, max: 4 }],
    ['money', 1240],
    ['attacks', { columns: ['Attack', 'Bonus', 'Damage', 'Range', 'Notes'], rows: [['Fire Bolt (U6)', '+5', '1d10 fire', '120 ft', '']] }],
  ] as const)
    await api(dm, 'entity.setField', { id, fieldId, value });
  const feat = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'feature', name: FEAT })).id;
  await api(dm, 'entity.setField', { id: feat, fieldId: 'uses', value: '2' });
  await api(dm, 'entity.setField', { id: feat, fieldId: 'recharge', value: 'short' });
  await api(dm, 'entity.setVisibility', { id: feat, audience: ALL });
  await api(dm, 'entity.link', { fromId: id, kind: 'has', toId: feat, data: {} });
  const sheet = (page: Page) => api<Sheet>(page, 'entity.get', { id }, true);
  const url = (page: string) => `/s/${systemId}/characters/${id}/${page}`;

  // ---- Elara, the owner, on a phone: Home opens in Read mode ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const elara = await elaraContext.newPage();
  elara.on('dialog', (d) => d.accept());
  await login(elara, 'elara', 'elara-password');
  await elara.goto(url('home'));
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const home = elara.locator('[data-home]');
  await expect(home).toBeVisible();

  // The line under the title and the tiles; no abilities.
  await expect(home.locator('[data-home-about]')).toHaveText('Human · Cormyr');
  await expect(home.locator('[data-home-tag="War Wizards (U6)"]')).toBeVisible();
  const tile = (key: string) => home.locator(`[data-tile="${key}"]`);
  await expect(tile('level')).toHaveAttribute('data-value', '5');
  await expect(tile('ac')).toHaveAttribute('data-value', '13');
  await expect(tile('hp')).toHaveAttribute('data-value', '20');
  await expect(tile('speed_walk')).toHaveAttribute('data-value', '30');
  // 10 + Perception (WIS 14).
  await expect(tile('passive_perception')).toHaveAttribute('data-value', '12');
  await expect(home.locator('[data-ability]')).toHaveCount(0);

  // The six saving throws, with a mark on the proficient one.
  const saves = home.locator('[data-home-card="saves"]');
  await expect(saves.locator('[data-tile]')).toHaveCount(6);
  await expect(saves.locator('[data-tile="save_int"]')).toContainText('●');
  await expect(saves.locator('[data-tile="save_dex"]')).not.toContainText('●');
  await expect(saves.locator('[data-tile="save_dex"] [data-tile-value]')).toHaveText('+2');

  // ---- Most used skills: a suggestion until six are chosen, then the choice ----
  const skills = home.locator('[data-home-card="skills"]');
  await expect(skills).toHaveAttribute('data-skills-chosen', '0');
  await expect(skills.locator('[data-tile]')).toHaveCount(6);
  // The proficient skill is among the suggested ones.
  await expect(skills.locator('[data-tile="skill_arcana"]')).toContainText('●');
  await skills.getByRole('button', { name: 'Choose skills…', exact: true }).click();
  const chooser = skills.locator('[data-skill-chooser]');
  await expect(chooser).toHaveAttribute('data-picked', '6');
  // Six are ticked, so a seventh cannot be.
  await expect(chooser.locator('[data-skill="skill_stealth"]')).toBeDisabled();
  await chooser.locator('[data-skill="skill_nature"]').uncheck();
  await expect(chooser).toHaveAttribute('data-picked', '5');
  await chooser.locator('[data-skill="skill_stealth"]').check();
  await expect(chooser).toHaveAttribute('data-picked', '6');
  await chooser.getByRole('button', { name: 'Save the choice', exact: true }).click();
  await expect(skills).toHaveAttribute('data-skills-chosen', '6');
  await expect(skills.locator('[data-tile="skill_stealth"] [data-tile-value]')).toHaveText('+2');
  await expect(skills.locator('[data-tile="skill_nature"]')).toHaveCount(0);
  const stored = (await sheet(elara)).values.home_skills as string[];
  expect(stored).toHaveLength(6);
  expect(stored).toContain('skill_stealth');
  expect(stored).not.toContain('skill_nature');

  // ---- At hand: Damage and Heal, a slot, a hit die, a limited use, Inspiration ----
  const atHand = home.locator('[data-home-card="at-hand"]');
  const hp = atHand.locator('[data-hp-current]');
  await expect(hp).toHaveAttribute('data-hp-current', '20');
  await atHand.getByLabel('Amount', { exact: true }).fill('7');
  await atHand.locator('[data-hp-action="damage"]').click();
  await expect(hp).toHaveAttribute('data-hp-current', '13');
  await expect(tile('hp')).toHaveAttribute('data-value', '13');
  await expect(atHand.getByLabel('Amount', { exact: true })).toHaveValue('');
  // Heal stops at the maximum.
  await atHand.getByLabel('Amount', { exact: true }).fill('100');
  await atHand.locator('[data-hp-action="heal"]').click();
  await expect(hp).toHaveAttribute('data-hp-current', '30');

  const slots = atHand.locator('[data-home-slots="1"]');
  await expect(slots).toHaveAttribute('data-slots-free', '2');
  await atHand.getByRole('button', { name: 'Use a 1st-circle slot', exact: true }).click();
  await expect(slots).toHaveAttribute('data-slots-free', '1');
  await atHand.getByRole('button', { name: 'Regain a 1st-circle slot', exact: true }).click();
  await expect(slots).toHaveAttribute('data-slots-free', '2');

  await atHand.getByRole('button', { name: 'Spend a hit die', exact: true }).click();
  await expect(atHand.locator('[data-hit-dice]')).toHaveAttribute('data-hit-dice', '2');

  const uses = atHand.locator(`[data-uses="${FEAT}"]`);
  await expect(uses).toHaveAttribute('data-max', '2');
  await atHand.getByRole('button', { name: `${FEAT}: use 1 of 2`, exact: true }).click();
  await expect(uses).toHaveAttribute('data-used', '1');

  await atHand.getByLabel('Inspiration 1', { exact: true }).click();
  await expect(atHand.locator('[data-home-inspiration]')).toHaveAttribute('data-home-inspiration', '1');

  // ---- The rests and the new day ----
  await atHand.getByRole('button', { name: 'Short rest', exact: true }).click();
  await expect(uses).toHaveAttribute('data-used', '0');
  await expect(atHand.locator('[data-home-said]')).toContainText('1 counter reset');
  await atHand.getByRole('button', { name: 'New day', exact: true }).click();
  await expect(slots).toHaveAttribute('data-slots-free', '4');

  // ---- Today, Attacks, Carrying, Latest progression ----
  const today = home.locator('[data-home-card="today"]');
  await expect(today.locator('[data-home-memorized]')).toHaveAttribute('data-home-memorized', '0');
  await today.getByLabel('Add a condition', { exact: true }).selectOption({ label: 'Prone' });
  await expect(today.locator('[data-condition="Prone"]')).toBeVisible();
  await expect(home.locator('[data-home-card="attacks"] [data-attack-row="0"]')).toContainText('Fire Bolt (U6)');
  const carrying = home.locator('[data-home-card="carrying"]');
  await expect(carrying.locator('[data-home-carried]')).toHaveAttribute('data-home-carried', '0');
  await expect(carrying.locator('[data-home-money]')).toContainText('$1,240');
  await expect(home.locator('[data-home-card="progression"]')).toBeVisible();

  // On a phone the page does not scroll sideways.
  expect(await elara.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await elara.screenshot({ path: path.join(shots, 'u6-home-phone.png'), fullPage: true });

  // A card leads to the page its values come from.
  await home.locator('[data-home-card="attacks"] [data-home-link]').click();
  await expect(elara).toHaveURL(new RegExp(`/characters/${id}/combat$`));
  await expect(elara.locator('[data-combat]')).toBeVisible();

  // ---- The DM sees the same Home, with the owner's choice; every press is in the History ----
  await dm.goto(url('home'));
  const dmHome = dm.locator('[data-home]');
  await expect(dmHome.locator('[data-home-card="skills"]')).toHaveAttribute('data-skills-chosen', '6');
  await expect(dmHome.locator('[data-home-card="skills"] [data-tile="skill_stealth"]')).toBeVisible();
  await expect(dmHome.locator('[data-tile="hp"]')).toHaveAttribute('data-value', '30');
  await dm.screenshot({ path: path.join(shots, 'u6-home-dm.png'), fullPage: true });
  // In Edit, Home is the fields of other pages as before; the choice of skills is not a field to type into.
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(dm.locator('[data-field="home_skills"]')).toHaveCount(0);
  const history = await api<{ key: string | null }[]>(dm, 'entity.history', { id }, true);
  for (const key of ['home_skills', 'hp', 'slots_1', 'hit_dice', 'inspiration', 'conditions'])
    expect(history.some((c) => c.key === key), `History has a change of ${key}`).toBe(true);

  // ---- Mira, another player of the campaign, receives nothing of the page ----
  const miraContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const mira = await miraContext.newPage();
  await login(mira, 'mira', 'mira-password');
  await mira.goto(url('home'));
  await expect(mira).toHaveURL(new RegExp(`/characters/${id}/preview$`));
  await expect(mira.locator('[data-home]')).toHaveCount(0);
  const outside = await sheet(mira);
  expect(outside.values.home_skills).toBeUndefined();
  expect(outside.values.hp).toBeUndefined();
  const refused = await mira.request.post('/trpc/home.setSkills', { data: { id, skills: [] } });
  expect(refused.status()).toBe(403);

  await miraContext.close();
  await elaraContext.close();
  await dmContext.close();
});

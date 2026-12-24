import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { openPage } from './sheet-pages';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.
// C7: choices inside an ability. A class gives an ability with two options and one that chooses a
// spell. The DM adds the first from the Add panel and is asked for the option; "Add all" asks for the
// spell, which the DM skips and fills in later with "Choose…" on the row. Elara on a phone sees both
// choices under their abilities, and has no "Choose…" in Edit either.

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

const HERO = 'W4C7 Corvin';
const DUELIST = 'W4C7 Duelist';
const STYLE = 'W4C7 Combat Style';
const TWIN = 'W4C7 Twin Blades';
const GUARD = 'W4C7 Long Guard';
const TRICK = 'W4C7 Signature Trick';
const FOOTWORK = 'W4C7 Footwork';
const SPELL = 'W4C7 Mirror Step';
const duelistFile = {
  anybrew: 'class',
  name: DUELIST,
  hitDie: 10,
  features: [
    { name: STYLE, level: 1, choose: { count: 1, from: 'options' }, options: [{ name: TWIN, description: '<p>Two weapons at once.</p>' }, { name: GUARD, description: '<p>Reach and patience.</p>' }] },
    { name: FOOTWORK, level: 1 },
    { name: TRICK, level: 2, choose: { count: 1, from: 'spell' } },
  ],
};

type LinkRow = { id: string; kind: string; data: { of?: string; level?: number }; other: { id: string; name: string } };

test('choices: the DM adds an ability and picks one of its two options, then a spell with "Choose…"; the owner on a phone sees both and cannot choose', async ({ browser }) => {
  const dmContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const classId = (await api<{ ruleId: string }>(dm, 'entity.importClass', { systemId, data: duelistFile, dryRun: false })).ruleId;
  const spell = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'spell', name: SPELL })).id;
  const hero = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: HERO, campaignIds: [] })).id;
  await api(dm, 'entity.setOwner', { id: hero, ownerId: elaraId });
  await api(dm, 'entity.setField', { id: hero, fieldId: 'classes', value: [{ classId, subclass: null, level: 3 }] });
  const sheet = `/s/${systemId}/characters/${hero}`;
  const links = (page: Page) => api<LinkRow[]>(page, 'entity.links', { id: hero }, true);
  /** What is chosen under an ability of the hero, by name, as the server sends it to this person. */
  const chosenUnder = async (page: Page, ability: string) => {
    const all = await links(page);
    const link = all.find((l) => l.kind === 'has' && l.other.name === ability);
    return all.filter((l) => l.kind === 'chose' && l.data.of === link?.id).map((l) => l.other.name);
  };

  // ---- DM, in Edit on Class Abilities: the options are no lines of the Add panel ----
  await dm.goto(sheet);
  await openPage(dm, 'Class Abilities', true);
  const features = dm.locator('[data-links="Class features"]');
  const block = features.locator(`[data-ability-add="class"] [data-ability-block="${DUELIST}"]`);
  await expect(block).toHaveAttribute('data-ability-count', '3');
  await expect(block.locator(`li[data-ability="${TWIN}"]`)).toHaveCount(0);
  await expect(block.locator(`li[data-ability="${GUARD}"]`)).toHaveCount(0);

  // ---- "+ Add" on the ability with two options opens its choice ----
  await block.getByRole('button', { name: `Add ${STYLE}, level 1`, exact: true }).click();
  const styleDialog = dm.getByRole('dialog', { name: `Choose for ${STYLE}, level 1`, exact: true });
  await expect(styleDialog).toBeVisible();
  await expect(styleDialog.locator('li[data-candidate]')).toHaveCount(2);
  await expect(styleDialog.locator(`li[data-candidate="${TWIN}"]`)).toBeVisible();
  await expect(styleDialog.locator(`li[data-candidate="${GUARD}"]`)).toBeVisible();
  await dm.screenshot({ path: path.join(shots, 'c7-choice-dialog.png'), fullPage: true });
  await styleDialog.getByRole('checkbox', { name: `Choose ${TWIN}`, exact: true }).check();
  await styleDialog.getByRole('button', { name: 'Save choice', exact: true }).click();
  await expect(styleDialog).toHaveCount(0);
  const styleRow = features.locator(`li[data-link="${STYLE}"][data-link-level="1"]`);
  await expect(styleRow.locator(`[data-choices="${STYLE}"] [data-choice="${TWIN}"]`)).toBeVisible();
  await expect(styleRow.locator('[data-choice]')).toHaveCount(1);
  await expect.poll(() => chosenUnder(dm, STYLE)).toEqual([TWIN]);

  // ---- "Add all up to level 3" stops at the ability that chooses a spell; the DM skips it ----
  await block.getByRole('button', { name: 'Add all up to level 3', exact: true }).click();
  const trickDialog = dm.getByRole('dialog', { name: `Choose for ${TRICK}, level 2`, exact: true });
  await expect(trickDialog).toBeVisible();
  await expect(trickDialog.locator(`li[data-candidate="${SPELL}"]`)).toHaveCount(1);
  await trickDialog.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(trickDialog).toHaveCount(0);
  await expect(block).toHaveAttribute('data-ability-count', '0');
  const trickRow = features.locator(`li[data-link="${TRICK}"][data-link-level="2"]`);
  await expect(trickRow).toBeVisible();
  await expect(trickRow.locator('[data-choice]')).toHaveCount(0);
  await expect(features.locator(`li[data-link="${FOOTWORK}"]`)).toBeVisible();
  // The plain ability asks for nothing: no "Choose…" on its row.
  await expect(features.locator(`li[data-link="${FOOTWORK}"]`).getByRole('button', { name: /^Choose for/ })).toHaveCount(0);
  expect(await chosenUnder(dm, TRICK)).toEqual([]);

  // ---- "Choose…" on the row fills it in later ----
  await trickRow.getByRole('button', { name: `Choose for ${TRICK}, level 2`, exact: true }).click();
  await expect(trickDialog).toBeVisible();
  await trickDialog.getByRole('checkbox', { name: `Choose ${SPELL}`, exact: true }).check();
  await trickDialog.getByRole('button', { name: 'Save choice', exact: true }).click();
  await expect(trickDialog).toHaveCount(0);
  await expect(trickRow.locator(`[data-choices="${TRICK}"] [data-choice="${SPELL}"]`)).toBeVisible();
  await expect.poll(() => chosenUnder(dm, TRICK)).toEqual([SPELL]);
  // A chosen option is no row of its own, and the chosen spell is no known spell.
  await expect(features.locator(`li[data-link="${TWIN}"]`)).toHaveCount(0);
  await expect(features.locator('li[data-link]')).toHaveCount(3);
  expect((await links(dm)).filter((l) => l.kind === 'knows')).toEqual([]);
  await dm.screenshot({ path: path.join(shots, 'c7-choices-dm.png'), fullPage: true });

  // ---- The owner on a phone: both choices under their abilities, and no "Choose…" ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(sheet);
  await elara.getByLabel('Page of the sheet').selectOption({ label: 'Class Abilities' });
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const hers = elara.locator('[data-links="Class features"]');
  await expect(hers.locator('li[data-link]')).toHaveCount(3);
  const herStyle = hers.locator(`li[data-link="${STYLE}"] [data-choices="${STYLE}"]`);
  const herTrick = hers.locator(`li[data-link="${TRICK}"] [data-choices="${TRICK}"]`);
  await expect(herStyle.locator(`[data-choice="${TWIN}"]`)).toBeVisible();
  await expect(herTrick.locator(`[data-choice="${SPELL}"]`)).toBeVisible();
  await expect(hers.locator('[data-choice]')).toHaveCount(2);
  // The chosen spell opens its page.
  await expect(herTrick.locator(`[data-choice="${SPELL}"]`).getByRole('link', { name: SPELL, exact: true })).toHaveAttribute('href', `/s/${systemId}/spells/${spell}`);
  await expect(hers.getByRole('button', { name: /^Choose/ })).toHaveCount(0);
  await elara.screenshot({ path: path.join(shots, 'c7-choices-phone.png'), fullPage: true });
  // In Edit as well: her choices, and no button to choose, add or remove with.
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(hers.locator('[data-choice]')).toHaveCount(2);
  await expect(hers.getByRole('button')).toHaveCount(0);
  await expect(elara.getByRole('dialog')).toHaveCount(0);
  // The server refuses her, and sends her what was chosen.
  const mine = await links(elara);
  const trickLink = mine.find((l) => l.kind === 'has' && l.other.name === TRICK)!;
  expect(await status(elara, 'choice.get', { linkId: trickLink.id }, true)).toBe(403);
  expect(await status(elara, 'choice.set', { linkId: trickLink.id, picks: [] })).toBe(403);
  expect(await chosenUnder(elara, STYLE)).toEqual([TWIN]);
  expect(await chosenUnder(elara, TRICK)).toEqual([SPELL]);

  await dmContext.close();
  await elaraContext.close();
});

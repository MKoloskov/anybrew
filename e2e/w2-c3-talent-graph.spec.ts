import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and Elara (Heart of Anauroch) exist.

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

// Five talents: two lines from Spark, one from Beam to Sun (Sun has no tier), and Crown needs "any 2".
const NOTE = `**Talent Branches**

*Points Total: 30*

LANTERN PATRON

1) Lantern Tree (Lantern Patron) - light and shadow
	1) Name: Lantern Spark (+) {2 PP}
		1) Type: Minor Upgrade
		2) Prereq: -
		3) Tier: 1
		4) Description: A small light in the palm.
	2) Name: Lantern Beam {3 PP}
		1) Type: Major Upgrade
		2) Prereq: Lantern Spark
		3) Tier: 2
	3) Name: Lantern Glare {3 PP}
		1) Type: Major Upgrade
		2) Prereq: Lantern Spark
		3) Tier: 2
	4) Name: Lantern Sun {5 PP}
		1) Type: Milestone Upgrade
		2) Prereq: Lantern Beam
		3) Description: The beam becomes a small sun.
	5) Name: Lantern Crown {4 PP}
		1) Type: Major Upgrade
		2) Prereq: any 2 talents in this tree
		3) Tier: 3
`;

test('talent graph: nodes and lines, unlocking, the remembered view, taking a talent on a phone', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;
  const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: 'Wren Lanternbearer', campaignIds: [heart] });
  await api(dm, 'entity.setOwner', { id, ownerId: elaraId });
  await api(dm, 'entity.setModules', { id, modules: ['talent_tree'] });
  const classPage = `/s/${systemId}/characters/${id}/class`;

  // ---- The DM loads the tree from the note text ----
  await dm.goto(classPage);
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await dm.getByRole('button', { name: 'Load from the note…' }).click();
  await dm.getByLabel('Talent note text').fill(NOTE);
  await dm.getByRole('button', { name: 'Load', exact: true }).click();
  await expect(dm.getByText('Loaded 1 trees with 5 talents, 1 of them taken.')).toBeVisible();
  await expect(dm.getByText('Spent 2 of 30 PP')).toBeVisible();

  // ---- The graph is the default view: one node per talent, a line per prerequisite ----
  await expect(dm.getByRole('button', { name: 'Graph', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const tree = dm.locator('[data-tree="Lantern Tree (Lantern Patron)"]');
  await expect(tree.locator('[data-talent-graph] svg')).toBeVisible();
  await expect(tree.locator('[data-talent]')).toHaveCount(5);
  await expect(tree.locator('[data-edge]')).toHaveCount(3);
  await expect(tree.locator('[data-edge="Lantern Spark > Lantern Beam"]')).toHaveCount(1);
  await expect(tree.locator('[data-edge="Lantern Spark > Lantern Glare"]')).toHaveCount(1);
  await expect(tree.locator('[data-edge="Lantern Beam > Lantern Sun"]')).toHaveCount(1);
  const node = (page: Page, name: string) => page.locator(`[data-talent-graph] [data-talent="${name}"]`);
  await expect(node(dm, 'Lantern Crown')).toHaveAttribute('data-any', '2');
  await expect(node(dm, 'Lantern Spark')).toHaveAttribute('data-state', 'taken');
  await expect(node(dm, 'Lantern Beam')).toHaveAttribute('data-state', 'available');
  await expect(node(dm, 'Lantern Sun')).toHaveAttribute('data-state', 'locked');
  await expect(node(dm, 'Lantern Crown')).toHaveAttribute('data-state', 'locked');
  // Lower tiers are drawn above higher ones; the untiered Sun sits below its prerequisite.
  const top = async (name: string) => (await node(dm, name).boundingBox())!.y;
  expect(await top('Lantern Spark')).toBeLessThan(await top('Lantern Beam'));
  expect(await top('Lantern Beam')).toBeLessThan(await top('Lantern Sun'));
  expect(await top('Lantern Beam')).toBeLessThan(await top('Lantern Crown'));

  // ---- Choosing a node shows its full card; taking it unlocks what needs it ----
  await node(dm, 'Lantern Sun').click();
  const sunCard = dm.locator('[data-talent-card="Lantern Sun"]');
  await expect(sunCard).toContainText('Requires: Lantern Beam');
  await expect(sunCard).toContainText('The beam becomes a small sun.');
  await expect(sunCard).toContainText('Locked');
  await node(dm, 'Lantern Beam').click();
  await expect(sunCard).toHaveCount(0);
  await expect(dm.locator('[data-talent-card="Lantern Beam"]')).toBeVisible();
  await dm.getByRole('button', { name: 'Take Lantern Beam', exact: true }).click();
  await expect(dm.getByText('Spent 5 of 30 PP')).toBeVisible();
  await expect(node(dm, 'Lantern Beam')).toHaveAttribute('data-state', 'taken');
  await expect(node(dm, 'Lantern Sun')).toHaveAttribute('data-state', 'available');
  await expect(node(dm, 'Lantern Crown')).toHaveAttribute('data-state', 'available');
  await dm.screenshot({ path: path.join(shots, 'w2-c3-talent-graph-dm.png'), fullPage: true });

  // ---- The Cards view, remembered after a reload ----
  await dm.getByRole('button', { name: 'Cards', exact: true }).click();
  await expect(dm.locator('[data-talent-graph]')).toHaveCount(0);
  await expect(tree.locator('[data-talent]')).toHaveCount(5);
  await dm.reload();
  await expect(dm.getByRole('button', { name: 'Cards', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(dm.locator('[data-talent-graph]')).toHaveCount(0);
  await expect(dm.locator('[data-talent="Lantern Beam"]')).toHaveAttribute('data-state', 'taken');
  await dm.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(node(dm, 'Lantern Beam')).toHaveAttribute('data-state', 'taken');

  // ---- Elara, the owner, takes a talent on a phone ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(classPage);
  await expect(node(elara, 'Lantern Glare')).toHaveAttribute('data-state', 'available');
  await node(elara, 'Lantern Glare').click();
  await elara.getByRole('button', { name: 'Take Lantern Glare', exact: true }).click();
  await expect(node(elara, 'Lantern Glare')).toHaveAttribute('data-state', 'taken');
  await expect(elara.getByText('Spent 8 of 30 PP')).toBeVisible();
  // The wide tree scrolls inside its own box; the page itself does not scroll sideways.
  const box = elara.locator('[data-tree="Lantern Tree (Lantern Patron)"] [data-talent-graph]');
  expect(await box.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await elara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'w2-c3-talent-graph-phone.png'), fullPage: true });
  // The pick is stored.
  await elara.reload();
  await expect(node(elara, 'Lantern Glare')).toHaveAttribute('data-state', 'taken');
});

import { expect, test, type Page } from '@playwright/test';

// Import that keeps ids, "Restore" (task F17).
// Runs after the other files ("y-" sorts last), because it adds a System to the list.

async function api<T = any>(page: Page, name: string, input: unknown, query = false): Promise<T> {
  const res = query
    ? await page.request.get(`/trpc/${name}?input=${encodeURIComponent(JSON.stringify(input))}`)
    : await page.request.post(`/trpc/${name}`, { data: input });
  expect(res.ok(), `${name}: ${await res.text()}`).toBeTruthy();
  return (await res.json()).result.data as T;
}

test('restore: a System from another server comes in under its own ids, and a second restore is refused', async ({ browser }) => {
  const context = await browser.newContext();
  const dm = await context.newPage();
  await dm.goto('/');
  await dm.getByLabel('Login name').fill('dm');
  await dm.getByLabel('Password').fill('dm-password');
  await dm.getByRole('button', { name: 'Log in' }).click();
  await expect(dm.locator('header.bar')).toBeVisible();

  // ---- An export file as another server would have made it: other ids, and a player this server does not know ----
  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const { id: heroId } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: 'Restored Hero' });
  const data = await api<any>(dm, 'system.export', { systemId }, true);
  const ids: string[] = [
    data.system.id,
    ...data.campaigns.map((c: any) => c.id),
    ...data.parties.map((p: any) => p.id),
    ...data.entities.map((e: any) => e.id),
    ...data.links.map((l: any) => l.id),
    ...data.requests.flatMap((r: any) => [r.id, ...r.messages.map((m: any) => m.id)]),
  ];
  let text = JSON.stringify(data);
  for (const id of ids) text = text.split(JSON.stringify(id)).join(JSON.stringify(`r-${id}`));
  const elsewhere = JSON.parse(text);
  elsewhere.files = [];
  elsewhere.members.push({ userId: 'restored-player-1', username: 'restoredplayer', displayName: 'Restored Player', role: 'player' });
  const hero = elsewhere.entities.find((e: any) => e.id === `r-${heroId}`);
  hero.ownerId = 'restored-player-1';
  const file = { name: 'elsewhere.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(elsewhere)) };

  // ---- Restore it: the System opens under the id of the file ----
  await dm.getByRole('link', { name: 'Data' }).click();
  await expect(dm.getByRole('radio', { name: /^Import as a copy/ })).toBeChecked();
  await dm.getByRole('radio', { name: /^Restore/ }).check();
  await dm.locator('section', { has: dm.getByRole('heading', { name: 'Import', exact: true }) }).locator('input[type=file]').setInputFiles(file);
  await expect(dm).toHaveURL(new RegExp(`/s/r-${systemId}`));

  // The character has the address it had on the other server.
  await dm.goto(`/s/r-${systemId}/characters/r-${heroId}`);
  await expect(dm.getByText('Restored Hero').first()).toBeVisible();

  // ---- The unknown player has an account again, without a password; the DM sets one ----
  await dm.goto(`/s/r-${systemId}`);
  await dm.getByRole('link', { name: 'People' }).click();
  const row = dm.locator('li', { hasText: 'Restored Player' });
  await expect(row).toContainText('No password yet');
  dm.on('dialog', (d) => void (d.type() === 'prompt' ? d.accept('restored-password') : d.accept()));
  await row.getByRole('button', { name: 'Set password' }).click();
  await expect(row).not.toContainText('No password yet');

  // The player logs in and finds their character.
  const playerContext = await browser.newContext();
  const player = await playerContext.newPage();
  await player.goto('/');
  await player.getByLabel('Login name').fill('restoredplayer');
  await player.getByLabel('Password').fill('restored-password');
  await player.getByRole('button', { name: 'Log in' }).click();
  await expect(player.locator('header.bar')).toBeVisible();
  await player.goto(`/s/r-${systemId}/characters/r-${heroId}`);
  await expect(player.getByText('Restored Hero').first()).toBeVisible();

  // ---- The same file a second time: refused, with the reason ----
  await dm.getByRole('link', { name: 'Data' }).click();
  await dm.getByRole('radio', { name: /^Restore/ }).check();
  await dm.locator('section', { has: dm.getByRole('heading', { name: 'Import', exact: true }) }).locator('input[type=file]').setInputFiles(file);
  await expect(dm.getByRole('alert')).toContainText('this System is already on this server');
  const systems = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  expect(systems.filter((s) => s.id === `r-${systemId}`)).toHaveLength(1);
});

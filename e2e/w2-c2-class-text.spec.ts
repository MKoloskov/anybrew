import { expect, test, type Page } from '@playwright/test';

// The free-text Class follows the class list (task C2). Runs after phase0.spec.ts in the same
// database. Everything this test makes carries "(C2)" in its name.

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
const CHARACTER = 'Selene Brightwater (C2)';
const CLASS = 'Loremaster (C2)';

test('the class list writes the Class text, which shows on the character card', async ({ browser }) => {
  const context = await browser.newContext();
  const dm = await context.newPage();
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const classId = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'rule', name: CLASS })).id;
  await api(dm, 'entity.setModules', { id: classId, modules: ['class'] });
  await api(dm, 'entity.setVisibility', { id: classId, audience: ALL });
  const id = (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER })).id;
  await api(dm, 'entity.setVisibility', { id, audience: ALL });
  // The card shows the Class line: keep what other tests chose and add it.
  const system = await api<{ cardFields: string[] }>(dm, 'system.get', { systemId }, true);
  if (!system.cardFields.includes('class'))
    await api(dm, 'system.setCardFields', { systemId, fields: [...system.cardFields, 'class'] });

  // Choose the class and its level on the sheet (Basic Info, Edit mode).
  await dm.goto(`/s/${systemId}/characters/${id}/basic`);
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await dm.getByLabel('Add a class').selectOption({ label: CLASS });
  const level = dm.getByLabel(`Level in ${CLASS}`);
  await level.fill('3');
  await level.press('Enter');
  await expect(dm.locator('[data-class-text-hint]')).toHaveText('Comes from the class list.');

  // The server wrote the text; the field is read-only now.
  await expect.poll(async () => (await api(dm, 'entity.get', { id }, true)).values.class).toBe(`${CLASS} 3`);

  // The card of the character list shows it.
  await dm.goto(`/s/${systemId}/characters`);
  const card = dm.locator(`li[data-entity="${CHARACTER}"]`);
  await expect(card.locator('[data-card-field="class"]')).toHaveText(new RegExp(`${CLASS.replace(/[()]/g, '\\$&')} 3`));
  await context.close();
});

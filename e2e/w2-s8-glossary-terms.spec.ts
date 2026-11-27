import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Runs after phase0.spec.ts in the same database: the DM "dm" and the player Elara exist.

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

const DEFINITION = 'A faint shield that turns aside one spell; Glimmerwards fade at dawn.';

test('glossary terms in long texts: marked, with the definition on hover and on a tap', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  await login(dm, 'dm', 'dm-password');
  await api(dm, 'auth.setLanguage', { language: 'en' });

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const create = async (typeKey: string, name: string) => (await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey, name })).id;

  // ---- Two terms: one with an alias, and a longer one that contains it ----
  const ward = await create('glossary', 'Glimmerward');
  await api(dm, 'entity.setNameRu', { id: ward, nameRu: 'Мерцающий оберег' });
  await api(dm, 'entity.setField', { id: ward, fieldId: 'definition', value: DEFINITION });
  await api(dm, 'entity.setField', { id: ward, fieldId: 'aliases', value: ['Glimmerwards'] });
  const greater = await create('glossary', 'Greater Glimmerward');
  await api(dm, 'entity.setField', { id: greater, fieldId: 'definition', value: 'A Glimmerward that lasts an hour.' });

  // ---- A spell whose texts use them ----
  const spell = await create('spell', 'Veil of Sparks');
  await api(dm, 'entity.setField', { id: spell, fieldId: 'summary', value: 'Raises a Glimmerward.' });
  await api(dm, 'entity.setField', {
    id: spell,
    fieldId: 'description',
    value:
      '<p>Cast a Glimmerward on an ally. Two GLIMMERWARDS stack, and a greater\nglimmerward lasts longer. ' +
      'Only a Glimmerwardsmith can make one. <a href="https://example.com/">Glimmerward</a> <code>Glimmerward</code></p>',
  });
  await api(dm, 'entity.setTranslation', { id: spell, fieldId: 'description', text: '<p>Наложите Glimmerward на союзника.</p>' });

  // ---- DM, Read mode: the term, the alias, another letter case and the longer term are marked; nothing else ----
  await dm.goto(`/s/${systemId}/spells/${spell}`);
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  const description = dm.locator('[data-editor] div.rich');
  await expect(description).toContainText('Glimmerwardsmith');
  const marks = description.locator('[data-term]');
  await expect(marks).toHaveText(['Glimmerward', 'GLIMMERWARDS', /^greater\s+glimmerward$/]);
  await expect(marks.nth(0)).toHaveAttribute('data-term', 'Glimmerward');
  await expect(marks.nth(1)).toHaveAttribute('data-term', 'Glimmerward');
  await expect(marks.nth(2)).toHaveAttribute('data-term', 'Greater Glimmerward');
  // Not inside a link or code.
  await expect(description.locator('a [data-term], code [data-term]')).toHaveCount(0);
  // The plain long text is marked too.
  await expect(dm.locator('[data-editor] p.whitespace-pre-wrap [data-term="Glimmerward"]')).toHaveText(['Glimmerward']);
  // The look of a label: a dotted underline.
  expect(await marks.first().evaluate((el) => getComputedStyle(el).textDecorationStyle)).toBe('dotted');

  // Hover shows the definition; Escape closes it.
  await marks.first().hover();
  const popover = dm.getByRole('tooltip');
  await expect(popover).toHaveText(DEFINITION);
  await dm.screenshot({ path: path.join(shots, 'w2-s8-term-hover.png') });
  await dm.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);

  // Not inside the editors.
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await expect(dm.locator('[data-editor] [data-term]')).toHaveCount(0);
  await dm.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');

  // On the page of the term, its own definition does not mark it.
  await dm.goto(`/s/${systemId}/glossary/${ward}`);
  await expect(dm.locator('[data-editor]')).toContainText(DEFINITION);
  await expect(dm.locator('[data-editor] [data-term]')).toHaveCount(0);

  // ---- Elara, reading in Russian on a phone ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await api(elara, 'auth.setLanguage', { language: 'ru' });
  await elara.goto(`/s/${systemId}/spells/${spell}`);
  // The Russian translation is shown, and the English term inside it is marked.
  const russian = elara.locator('[data-editor] div.rich');
  await expect(russian).toContainText('Наложите');
  const term = russian.locator('[data-term="Glimmerward"]');
  await expect(term).toHaveCount(1);
  await expect(term).toHaveText('Glimmerward');

  // A tap shows the Russian form and then the definition; a tap elsewhere closes it.
  await term.tap();
  const tip = elara.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(`Мерцающий оберег${DEFINITION}`);
  // The box stays on the screen of the phone.
  const box = (await tip.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await elara.screenshot({ path: path.join(shots, 'w2-s8-term-tap-phone.png') });
  await elara.locator('[data-entity-name]').tap();
  await expect(tip).toHaveCount(0);

  await api(elara, 'auth.setLanguage', { language: 'en' });
});

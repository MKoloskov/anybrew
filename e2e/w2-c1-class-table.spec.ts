import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const shots = path.resolve(import.meta.dirname, 'screenshots');

// Class table values that feed sheet fields (task C1). Runs after phase0.spec.ts in the same database:
// the DM "dm" and the player Elara (Heart of Anauroch) exist. Everything this test makes carries
// "(C1)" in its name, so no other test meets it.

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

const CLASS = 'Ember Sorcerer (C1)';
const CHARACTER = 'Tamsin Embervale (C1)';

/** The slots of a circle on the Memorization page (U12): it carries how many are free and how many there are. */
const slots = (page: Page, circle: number) => page.locator(`[data-slot-circle="${circle}"]`);

test('class table: the DM maps slot columns, a level-up fills the spell slots', async ({ browser }) => {
  const dmContext = await browser.newContext();
  const dm = await dmContext.newPage();
  dm.on('dialog', (d) => d.accept());
  await login(dm, 'dm', 'dm-password');

  const [{ id: systemId }] = await api<{ id: string }[]>(dm, 'system.list', undefined, true);
  const system = await api<{ campaigns: { id: string; name: string }[]; members: { userId: string; displayName: string }[] }>(dm, 'system.get', { systemId }, true);
  const heart = system.campaigns.find((c) => c.name === 'Heart of Anauroch')!.id;
  const elaraId = system.members.find((m) => m.displayName === 'Elara')!.userId;

  // ---- A class with spell slot columns, and Elara's character who took it before the mapping ----
  const { ruleId } = await api<{ ruleId: string }>(dm, 'entity.importClass', {
    systemId,
    dryRun: false,
    data: {
      anybrew: 'class',
      name: CLASS,
      hitDie: 6,
      table: {
        columns: ['Level', 'Features', '1st', '2nd'],
        rows: [
          ['1', 'Spellcasting', '2', '-'],
          ['2', '-', '3', '-'],
          ['3', '-', '4', '2'],
        ],
      },
    },
  });
  const { id } = await api<{ id: string }>(dm, 'entity.create', { systemId, typeKey: 'character', name: CHARACTER, campaignIds: [heart] });
  await api(dm, 'entity.setOwner', { id, ownerId: elaraId });
  await api(dm, 'entity.setModules', { id, modules: ['spellcasting'] });
  await api(dm, 'entity.setField', { id, fieldId: 'classes', value: [{ classId: ruleId, subclass: null, level: 1 }] });

  // ---- The DM confirms the proposed mapping on the class document ----
  await dm.goto(`/s/${systemId}/rules/${ruleId}`);
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const fills = dm.locator('[data-class-fills]');
  await expect(fills.locator('[data-fill-proposal]')).toContainText('1st → 1st Circle (Spellcasting)');
  await expect(fills.locator('[data-fill-proposal]')).toContainText('2nd → 2nd Circle (Spellcasting)');
  await expect(fills).toContainText('values added up');
  await fills.getByRole('button', { name: 'Use the proposed mapping', exact: true }).click();
  await expect(fills.locator('[data-fill="1st"]')).toContainText('1st Circle (Spellcasting)');
  await expect(fills.locator('[data-fill="2nd"]')).toContainText('2nd Circle (Spellcasting)');
  await expect(fills.locator('[data-fill-proposal]')).toHaveCount(0);
  await dm.screenshot({ path: path.join(shots, 'w2-c1-class-mapping.png'), fullPage: true });

  // ---- The class was chosen before: "Fill from class tables" fills it now ----
  await dm.goto(`/s/${systemId}/characters/${id}/basic`);
  await dm.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dm.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  await dm.locator('[data-classes]').getByRole('button', { name: 'Fill from class tables', exact: true }).click();
  await expect(dm.locator('[data-fill-result]')).toHaveText('1 field filled.');
  await dm.goto(`/s/${systemId}/characters/${id}/memorization`);
  await expect(slots(dm, 1)).toHaveAttribute('data-slots-free', '2');
  await expect(slots(dm, 1)).toHaveAttribute('data-slots-max', '2');
  await expect(slots(dm, 2)).toHaveCount(0); // a dash in the table: a circle without slots is not shown

  // ---- Elara raises the level on a phone; the spell slots follow on Memorization ----
  const elaraContext = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone width
  const elara = await elaraContext.newPage();
  await login(elara, 'elara', 'elara-password');
  await elara.goto(`/s/${systemId}/characters/${id}/basic`);
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'edit');
  const level = elara.locator(`[data-class="${CLASS}"]`).getByLabel(`Level in ${CLASS}`, { exact: true });
  await level.fill('3');
  await level.blur();
  await expect(elara.locator(`[data-class="${CLASS}"]`)).toContainText('2nd: 2');
  await elara.goto(`/s/${systemId}/characters/${id}/memorization`);
  await expect(elara.locator('[data-editor]')).toHaveAttribute('data-editor', 'read');
  // The slots already there are kept; the maximum follows the table.
  await expect(slots(elara, 1)).toHaveAttribute('data-slots-free', '2');
  await expect(slots(elara, 1)).toHaveAttribute('data-slots-max', '4');
  await expect(slots(elara, 2)).toHaveAttribute('data-slots-free', '2');
  await expect(slots(elara, 2)).toHaveAttribute('data-slots-max', '2');
  // The fields themselves are filled in under Edit, where the mark "from class" stands.
  await elara.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(elara.locator('[data-from-class="slots_1"]')).toContainText('from class');
  await elara.getByRole('button', { name: 'Done', exact: true }).click();
  await elara.screenshot({ path: path.join(shots, 'w2-c1-slots-phone.png'), fullPage: true });

  // The fill is in the change log, for the DM to undo.
  const history = await api<{ key: string | null; newValue: unknown }[]>(dm, 'entity.history', { id }, true);
  expect(history.find((c) => c.key === 'slots_1')?.newValue).toEqual({ cur: 2, max: 4 });

  await elaraContext.close();
  await dmContext.close();
});

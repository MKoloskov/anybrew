import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { entities } from '../src/db/schema';
import { world } from './helpers';

// Task F29 (point I of the security review): an outside link in formatted text opens in a new tab
// with "noopener noreferrer"; a mention, a link inside the app, opens in the same tab.

const NEW_TAB = 'target="_blank" rel="noopener noreferrer"';

describe('links in formatted text', () => {
  it('are stored with the new tab, and a mention without it', async () => {
    const { dm, systemId } = await world([]);
    const { id: inn } = await dm.entity.create({ systemId, typeKey: 'wiki', name: 'The Inn' });
    const { id } = await dm.entity.create({ systemId, typeKey: 'wiki', name: 'Links' });
    await dm.entity.setField({
      id,
      fieldId: 'text',
      value: `<p>See <a href="https://example.com/map" target="_self" rel="opener">the map</a> and <a data-mention="${inn}" target="_blank">The Inn</a>.</p>`,
    });
    expect((await dm.entity.get({ id })).values.text).toBe(
      `<p>See <a href="https://example.com/map" ${NEW_TAB}>the map</a> and <a data-mention="${inn}" data-type="wiki">The Inn</a>.</p>`,
    );
  });

  it('get the new tab when read, also in a text stored before', async () => {
    const { db, dm, systemId } = await world([]);
    const { id } = await dm.entity.create({ systemId, typeKey: 'wiki', name: 'Old text' });
    const row = db.select().from(entities).where(eq(entities.id, id)).get()!;
    db.update(entities)
      .set({ values: { ...row.values, text: '<p><a href="https://example.com/old">old link</a></p>' } })
      .where(eq(entities.id, id))
      .run();
    expect((await dm.entity.get({ id })).values.text).toBe(`<p><a href="https://example.com/old" ${NEW_TAB}>old link</a></p>`);
  });
});

import { describe, expect, it } from 'vitest';
import { world } from './helpers';

const DM_ONLY = { all: false, players: [], parties: [] };

describe('the spell list rows (S11)', () => {
  it('carry the circle, casting, tags and summary the browser needs, only from what the viewer may see', async () => {
    const { dm, systemId, players } = await world(['alice']);
    const alice = players.alice!;

    const fireball = await dm.entity.create({ systemId, typeKey: 'spell', name: 'Fireball' });
    await dm.entity.setField({ id: fireball.id, fieldId: 'circle', value: 3 });
    await dm.entity.setField({ id: fireball.id, fieldId: 'action', value: '1 action' });
    await dm.entity.setField({ id: fireball.id, fieldId: 'tags', value: ['pyromancy', 'blast-zone'] });
    await dm.entity.setField({ id: fireball.id, fieldId: 'summary', value: 'A bright streak' });
    // The DM closes two fields of this spell to the players.
    await dm.entity.setFieldVisibility({ id: fireball.id, nodeId: 'tags', audience: DM_ONLY });
    await dm.entity.setFieldVisibility({ id: fireball.id, nodeId: 'summary', audience: DM_ONLY });

    const secret = await dm.entity.create({ systemId, typeKey: 'spell', name: 'Forbidden Word' });
    await dm.entity.setField({ id: secret.id, fieldId: 'summary', value: 'Only the DM knows it' });
    await dm.entity.setVisibility({ id: secret.id, audience: DM_ONLY });

    // The DM receives both spells with every value.
    const dmRows = await dm.entity.list({ systemId, typeKey: 'spell' });
    expect(dmRows.map((r) => r.name)).toEqual(['Fireball', 'Forbidden Word']);
    expect(dmRows[0]!.info).toMatchObject({ circle: 3, action: '1 action', tags: ['pyromancy', 'blast-zone'], summary: 'A bright streak' });
    expect(dmRows[1]!.info.summary).toBe('Only the DM knows it');

    // The player receives the open spell without the closed values, and not the DM-only spell at all.
    const rows = await alice.entity.list({ systemId, typeKey: 'spell' });
    expect(rows.map((r) => r.name)).toEqual(['Fireball']);
    expect(rows[0]!.info).toMatchObject({ circle: 3, action: '1 action', tags: [], summary: null });
    const sent = JSON.stringify(await alice.entity.list({ systemId }));
    for (const hidden of ['pyromancy', 'blast-zone', 'A bright streak', 'Forbidden Word', 'Only the DM knows it']) expect(sent).not.toContain(hidden);
  });
});

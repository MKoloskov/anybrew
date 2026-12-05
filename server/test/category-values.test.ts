import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { entities, systems, translations } from '../src/db/schema';
import { migrateSchemas } from '../src/schemas/migrate';
import { currentSchemaVersion, schemaMigrations } from '../src/schemas/versions';
import { DM_ONLY } from '../src/visibility';
import { world } from './helpers';

// F9: version 1 deletes the old `category` values of features.

describe('schema version 1: the old category values of features are deleted', () => {
  it('is the first real entry: a remove of "category" on the type feature', () => {
    expect(currentSchemaVersion()).toBeGreaterThanOrEqual(1);
    expect(schemaMigrations[0]).toMatchObject({ version: 1, ops: [{ op: 'remove', type: 'feature', id: 'category' }] });
  });

  async function legacy() {
    const w = await world(['alice']);
    const make = async (name: string, values: Record<string, unknown>, type = 'feature') => {
      const { id } = await w.dm.entity.create({ systemId: w.systemId, typeKey: type, name });
      w.db.update(entities).set({ values }).where(eq(entities.id, id)).run();
      return id;
    };
    const a = await make('Second Wind', { category: 'Feats', ftype: 'Feat', class: 'Fighter', tier: 1, summary: 'Heal' });
    const b = await make('Plain', { ftype: 'Racial', class: 'Elf' });
    // Another type that happens to hold a value with the same id must stay untouched.
    const other = await make('Sword', { category: 'martial' }, 'item');
    w.db.update(entities).set({ fieldVisibility: { category: DM_ONLY, ftype: DM_ONLY } }).where(eq(entities.id, a)).run();
    w.db.insert(translations).values({ entityId: a, fieldId: 'category', lang: 'ru', text: 'Черты', sourceSnapshot: 'x', updatedBy: 'x', updatedAt: 1 }).run();
    w.db.insert(translations).values({ entityId: a, fieldId: 'summary', lang: 'ru', text: 'Лечение', sourceSnapshot: 'x', updatedBy: 'x', updatedAt: 1 }).run();
    w.db.update(systems).set({ schemaVersion: 0 }).where(eq(systems.id, w.systemId)).run();
    const row = (id: string) => w.db.select().from(entities).where(eq(entities.id, id)).get()!;
    return { ...w, a, b, other, row };
  }

  it('brings a System at version 0 to version 1 and keeps every other value', async () => {
    const w = await legacy();
    expect(migrateSchemas(w.db).migrated).toEqual([w.systemId]);
    expect(w.row(w.a).values).toEqual({ ftype: 'Feat', class: 'Fighter', tier: 1, summary: 'Heal' });
    expect(w.row(w.a).fieldVisibility).toEqual({ ftype: DM_ONLY });
    expect(w.row(w.b).values).toEqual({ ftype: 'Racial', class: 'Elf' });
    expect(w.row(w.other).values).toEqual({ category: 'martial' });
    expect(w.db.select().from(translations).where(eq(translations.entityId, w.a)).all().map((t) => t.fieldId)).toEqual(['summary']);
    expect(w.db.select().from(systems).where(eq(systems.id, w.systemId)).get()!.schemaVersion).toBe(currentSchemaVersion());
  });

  it('does not touch a System that is already at version 1', async () => {
    const w = await legacy();
    w.db.update(systems).set({ schemaVersion: 1 }).where(eq(systems.id, w.systemId)).run();
    // Later versions may still run (U13: version 2); version 1 is not run again.
    migrateSchemas(w.db);
    expect(w.row(w.a).values).toMatchObject({ category: 'Feats' });
    expect(w.db.select().from(translations).where(and(eq(translations.entityId, w.a), eq(translations.fieldId, 'category'))).all()).toHaveLength(1);
  });

  it('imports an export of version 0, and one without a version, without the value', async () => {
    const w = await legacy();
    const exported = await w.dm.system.export({ systemId: w.systemId });
    expect(exported.schemaVersion).toBe(0);
    const { schemaVersion: _none, ...unversioned } = exported;
    for (const data of [exported, unversioned]) {
      const { systemId } = await w.dm.system.import({ data });
      const rows = w.db.select().from(entities).where(eq(entities.systemId, systemId)).all();
      const feature = rows.find((r) => r.name === 'Second Wind')!;
      expect(feature.values).toEqual({ ftype: 'Feat', class: 'Fighter', tier: 1, summary: 'Heal' });
      expect(rows.find((r) => r.name === 'Sword')!.values).toEqual({ category: 'martial' });
      expect(w.db.select().from(translations).where(eq(translations.entityId, feature.id)).all().map((t) => t.fieldId)).toEqual(['summary']);
      expect(w.db.select().from(systems).where(eq(systems.id, systemId)).get()!.schemaVersion).toBe(currentSchemaVersion());
    }
  });
});

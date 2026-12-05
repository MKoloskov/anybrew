import { describe, expect, it } from 'vitest';
import { cleanSkillChoice, HOME_SKILLS_MAX } from '../src/home';
import { code, world } from './helpers';

// The Home page (task U6): the one thing it stores, the choice of the "most used skills", and who may make it.

const ALL = { all: true, players: [], parties: [] };

/** Alice's character, open to everyone, so Bob receives its outside view. */
async function sheet() {
  const w = await world(['alice', 'bob']);
  const alice = w.players.alice!;
  const bob = w.players.bob!;
  const { id } = await alice.entity.create({ systemId: w.systemId, typeKey: 'character', name: 'Calissa' });
  await w.dm.entity.setVisibility({ id, audience: ALL });
  const chosen = async (who = alice) => (await who.entity.get({ id })).values.home_skills;
  return { ...w, alice, bob, id, chosen };
}

describe('Home: the most used skills', () => {
  it('keeps only offered skills, none twice, in the order of the sheet, and at most six', () => {
    const offered = ['skill_a', 'skill_b', 'skill_c'];
    expect(cleanSkillChoice(offered, ['skill_c', 'skill_a', 'skill_c'])).toEqual(['skill_a', 'skill_c']);
    expect(cleanSkillChoice(offered, [])).toEqual([]);
    expect(cleanSkillChoice(offered, ['skill_x'])).toBeNull();
    const many = Array.from({ length: HOME_SKILLS_MAX + 1 }, (_, i) => `skill_${i}`);
    expect(cleanSkillChoice(many, many)).toBeNull();
    expect(cleanSkillChoice(many, many.slice(1))).toHaveLength(HOME_SKILLS_MAX);
  });

  it('the owner and the DM choose; the choice is stored in the order of the sheet and logged', async () => {
    const { alice, dm, id, chosen } = await sheet();
    expect(await chosen()).toBeUndefined();
    expect(await alice.home.setSkills({ id, skills: ['skill_stealth', 'skill_arcana', 'skill_perception'] })).toEqual({ skills: ['skill_stealth', 'skill_arcana', 'skill_perception'] });
    expect(await chosen()).toEqual(['skill_stealth', 'skill_arcana', 'skill_perception']);
    await dm.home.setSkills({ id, skills: ['skill_insight', 'skill_athletics'] });
    // Athletics stands before Insight on the sheet.
    expect(await chosen()).toEqual(['skill_athletics', 'skill_insight']);
    const history = await dm.entity.history({ id });
    expect(history.filter((c) => c.target === 'field' && c.key === 'home_skills')).toHaveLength(2);
    // An empty choice removes the value: Home then shows its own suggestion.
    await alice.home.setSkills({ id, skills: [] });
    expect(await chosen()).toBeUndefined();
  });

  it('refuses a seventh skill, a field that is not a skill, and a sheet that is not a character', async () => {
    const { alice, dm, id, systemId, chosen } = await sheet();
    const seven = ['athletics', 'acrobatics', 'stealth', 'arcana', 'history', 'nature', 'religion'].map((s) => `skill_${s}`);
    expect(await code(alice.home.setSkills({ id, skills: seven }))).toBe('BAD_REQUEST');
    await alice.home.setSkills({ id, skills: seven.slice(0, 6) });
    expect(await chosen()).toHaveLength(6);
    for (const wrong of ['skill_arcana_prof', 'skill_arcana_bonus', 'skill_juggling', 'str', 'save_dex'])
      expect(await code(alice.home.setSkills({ id, skills: [wrong] }))).toBe('BAD_REQUEST');
    expect(await chosen()).toHaveLength(6);
    const rule = await dm.entity.create({ systemId, typeKey: 'rule', name: 'A rule' });
    expect(await code(dm.home.setSkills({ id: rule.id, skills: [] }))).toBe('FORBIDDEN');
  });

  it('is written by its own procedure only, and the DM table does not offer it', async () => {
    const { alice, dm, id, systemId } = await sheet();
    expect(await code(alice.entity.setField({ id, fieldId: 'home_skills', value: ['skill_arcana'] }))).toBe('FORBIDDEN');
    expect(await code(dm.entity.setField({ id, fieldId: 'home_skills', value: ['anything'] }))).toBe('FORBIDDEN');
    expect((await alice.entity.get({ id })).editableFields).not.toContain('home_skills');
    expect(await code(dm.dmTable.setColumns({ systemId, columns: ['home_skills'] }))).not.toBe('OK');
  });

  it('a player who is not the owner receives nothing of it and may choose nothing', async () => {
    const { alice, bob, id, chosen } = await sheet();
    await alice.home.setSkills({ id, skills: ['skill_arcana'] });
    const seen = await bob.entity.get({ id });
    expect(seen.values.home_skills).toBeUndefined();
    expect(JSON.stringify(seen.schema)).not.toContain('home_skills');
    expect(await code(bob.home.setSkills({ id, skills: [] }))).toBe('FORBIDDEN');
    expect(await chosen()).toEqual(['skill_arcana']);
  });

  it('a hidden character answers like one that does not exist', async () => {
    const { bob, dm, systemId } = await sheet();
    const npc = await dm.entity.create({ systemId, typeKey: 'character', name: 'Hidden NPC' });
    expect(await code(bob.home.setSkills({ id: npc.id, skills: [] }))).toBe('NOT_FOUND');
  });
});

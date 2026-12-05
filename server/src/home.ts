// The Home page of a character (task U6, PLAN.md 15.3). Home shows values of other pages and stores
// one thing of its own: the "most used skills", up to six skills chosen for this character by its
// owner or the DM (the field `home_skills`, written by home.setSkills only).

import type { EntitySchema, SchemaField } from './schemas/types';
import { allFields } from './schemas/types';

/** The field that holds the choice: the ids of the chosen skill totals, in the order of the sheet. */
export const HOME_SKILLS = 'home_skills';
export const HOME_SKILLS_MAX = 6;

const SKILL_TOTAL = /^skill_[a-z0-9_]+$/;

/** The skills of a sheet: the computed totals `skill_<name>`, in the order of the sheet. */
export function skillFields(schema: EntitySchema): SchemaField[] {
  return allFields(schema).filter((f) => f.type === 'computed' && SKILL_TOTAL.test(f.id));
}

/**
 * The choice as it is stored: only skills among `offered` (the skills the caller receives), none
 * twice, in the order of the sheet. Null when a skill is not offered or there are more than six.
 */
export function cleanSkillChoice(offered: string[], chosen: string[]): string[] | null {
  if (chosen.some((id) => !offered.includes(id))) return null;
  const next = offered.filter((id) => chosen.includes(id));
  return next.length <= HOME_SKILLS_MAX ? next : null;
}

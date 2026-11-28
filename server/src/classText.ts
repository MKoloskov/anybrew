import type { ClassPick } from './classes';

/** The Class text a class list stands for: "Wizard 5 / Fighter 2", a chosen subclass in brackets. */
export function classText(picks: ClassPick[], nameOf: (classId: string) => string | null): string {
  return picks
    .map((p) => ({ name: nameOf(p.classId), p }))
    .filter((c) => c.name)
    .map((c) => `${c.name} ${c.p.level}${c.p.subclass ? ` (${c.p.subclass})` : ''}`)
    .join(' / ');
}

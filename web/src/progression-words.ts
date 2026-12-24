import type { Out } from './trpc';

// The words of a recorded progression entry (tasks U8 and U13), shared by the Progression History
// page and the "Latest progression" card of Home (U6).

export type Entry = Out['progression']['list']['entries'][number];
export type Session = NonNullable<Entry['session']>;

/** What an entry says: the words before the name, the kind of thing for when the name is not sent, the words after, and the tab its page is on. */
export const WORDS: Record<Entry['kind'], { verb: string; thing: string; tab: string }> = {
  class_taken: { verb: 'Took the class', thing: 'a class', tab: 'rules' },
  class_dropped: { verb: 'Dropped the class', thing: 'a class', tab: 'rules' },
  level_up: { verb: 'Level up in', thing: 'a class', tab: 'rules' },
  level_down: { verb: 'Level down in', thing: 'a class', tab: 'rules' },
  feature_added: { verb: 'Gained the feature', thing: 'a feature', tab: 'features' },
  feature_removed: { verb: 'Lost the feature', thing: 'a feature', tab: 'features' },
  spell_added: { verb: 'Learned the spell', thing: 'a spell', tab: 'spells' },
  spell_removed: { verb: 'Lost the spell', thing: 'a spell', tab: 'spells' },
  talent_taken: { verb: 'Took the talent', thing: 'a talent', tab: '' },
  talent_returned: { verb: 'Gave back the talent', thing: 'a talent', tab: '' },
};

/** "Took a class", "Gained a feature": the same sentence without the name. */
export const unnamed = (kind: Entry['kind']) => `${WORDS[kind].verb.replace(/ the \w+$/, '')} ${WORDS[kind].thing}`;

/** The level in the class, after a class entry: "level 1", "level 2 → 3". */
export function classLevels(e: Entry): string {
  const { classLevel, from } = e.detail;
  if (e.kind === 'class_dropped') return from !== undefined ? `was level ${from}` : '';
  if (classLevel === undefined) return '';
  return from !== undefined ? `level ${from} → ${classLevel}` : `level ${classLevel}`;
}

/** After a feature taken from a class (C6): the class and the level gained, "Alternate Wizard, level 4". */
export function gainedFrom(e: Entry): string {
  const { className, gained, choice, ofName } = e.detail;
  // An option, feat or spell chosen inside an ability (C7): "chosen for Signature Spell".
  const chosen = choice ? (ofName ? `chosen for ${ofName}` : 'chosen inside an ability') : '';
  return [className ?? '', gained !== undefined ? `level ${gained}` : '', chosen].filter(Boolean).join(', ');
}

/** "Session 14", or the title of a log without a number. */
export const sessionName = (s: Session) => (s.number !== null ? `Session ${s.number}` : (s.title ?? 'Session log'));


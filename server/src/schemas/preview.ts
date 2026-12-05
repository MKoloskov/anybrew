// The Preview of a character (PLAN.md 15.2): what another player of the campaign receives of it.
// The main portrait, the name and the kind always reach them. The rest is one choice of the DM for
// the whole System ("Preview fields…"), kept in its settings like the card fields: a field that is
// not ticked is not sent to other players at all.

/** Fields of the character that another player always receives, with its name. */
export const PREVIEW_ALWAYS = ['portrait', 'kind'];

/**
 * What the DM can tick. `fields` are the sheet fields a tick opens to other players; Player name
 * and Class and level are not fields: they are worked out for the Preview (preview.ts), so that
 * only the display name and only the text "Wizard 5" leave the server. `start` is the choice of a
 * System whose DM has not chosen yet.
 */
export const PREVIEW_FIELDS = [
  { key: 'allegiance', label: 'Allegiance', fields: ['faction'], start: true },
  { key: 'race', label: 'Race', fields: ['race'], start: true },
  { key: 'history', label: 'Open Character History', fields: ['description'], start: true },
  { key: 'title', label: 'Public title', fields: ['public_title'], start: false },
  { key: 'gender', label: 'Gender', fields: ['gender'], start: false },
  { key: 'status', label: 'Status', fields: ['status'], start: false },
  { key: 'player', label: 'Player name', fields: [], start: false },
  { key: 'pictures', label: 'Extra pictures', fields: ['preview_pictures'], start: true },
  { key: 'class', label: 'Class and level', fields: [], start: false },
] as const;
export type PreviewFieldKey = (typeof PREVIEW_FIELDS)[number]['key'];

/** The pictures of the gallery that may be marked "Show on Preview" at once. */
export const PREVIEW_PICTURES_MAX = 3;

/** The chosen keys in the order of the list, from what the settings of a System hold. Unknown keys are dropped. */
export function previewChoice(stored: readonly string[] | undefined): PreviewFieldKey[] {
  return PREVIEW_FIELDS.filter((f) => (stored ? stored.includes(f.key) : f.start)).map((f) => f.key);
}

/** The ids of the sheet fields that a choice opens to another player: the outside view of a character. */
export function previewOutside(stored: readonly string[] | undefined): string[] {
  const chosen = new Set<string>(previewChoice(stored));
  return [...PREVIEW_ALWAYS, ...PREVIEW_FIELDS.filter((f) => chosen.has(f.key)).flatMap((f) => [...f.fields])];
}

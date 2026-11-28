import { isClassFeature, plural } from '../features';
import { propertyColumns, propertyFilters } from './SpellTable';
import { characterFilter, distinct, holdersColumn, NONE, valueFilter, type LibraryConfig, type LibraryContext, type LibraryFilter, type LibraryFolder, type ListRow } from './Lists';

// How each section of the library is browsed: its columns, filters, search and folders.
// A section listed here gets the library browser; the others stay plain lists.

const byName = (list: ListRow[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));
const byLevel = (list: ListRow[]) => [...list].sort((a, b) => (a.info.tier ?? 0) - (b.info.tier ?? 0) || a.name.localeCompare(b.name));

// ---------- Features ----------

/** Class features → class → features, with every other type as its own folder. */
function featureFolders(shown: ListRow[]): LibraryFolder[] {
  const classFeatures = shown.filter((e) => isClassFeature(e.info.ftype));
  const classes = [...distinct(classFeatures.map((e) => e.info.class)), ...(classFeatures.some((e) => !e.info.class) ? [NONE] : [])];
  const otherTypes = distinct(shown.filter((e) => !isClassFeature(e.info.ftype)).map((e) => e.info.ftype));
  const untyped = shown.filter((e) => !e.info.ftype);
  return [
    ...(classFeatures.length > 0
      ? [
          {
            id: 'features:class',
            title: 'Class features',
            children: classes.map((cls) => ({
              id: `features:class:${cls}`,
              title: cls === NONE ? 'No class' : cls,
              rows: byLevel(classFeatures.filter((e) => (cls === NONE ? !e.info.class : e.info.class === cls))),
            })),
          },
        ]
      : []),
    ...otherTypes.map((t) => ({ id: `features:type:${t}`, title: plural(t), rows: byLevel(shown.filter((e) => e.info.ftype === t)) })),
    ...(untyped.length > 0 ? [{ id: 'features:untyped', title: 'No type', rows: byLevel(untyped) }] : []),
  ];
}

const features: LibraryConfig = {
  plural: 'features',
  noun: 'feature',
  viewKey: 'features-view',
  columns: [
    { key: 'ftype', title: 'Type', className: 'w-24', value: (e) => e.info.ftype },
    { key: 'class', title: 'Class', className: 'w-20', value: (e) => e.info.class },
    { key: 'tier', title: 'Lvl', className: 'w-10 text-right', value: (e) => e.info.tier, cellClassName: 'text-right' },
    holdersColumn,
  ],
  filters: [
    valueFilter('ftype', 'Type', (e) => e.info.ftype, { withNone: true }),
    valueFilter('class', 'Class', (e) => e.info.class, { withNone: true }),
    characterFilter,
  ],
  search: (e) => [e.name, e.nameRu, e.info.ftype, e.info.class],
  groupings: [{ key: 'type', label: 'type', folders: featureFolders }],
  folderRow: (e, { bilingual }) => (
    <>
      {e.info.tier !== null && <span className="mr-1 text-xs text-muted">[{e.info.tier}]</span>}
      {bilingual(e.name, e.nameRu)}
      {!isClassFeature(e.info.ftype) && e.info.class && <span className="ml-1 text-xs text-muted">· {e.info.class}</span>}
      {e.info.subclass && <span className="ml-1 text-xs text-muted">· {e.info.subclass}</span>}
    </>
  ),
};

// ---------- Spells ----------

/** 1 → "1st", 2 → "2nd", 3 → "3rd", 4 → "4th", 11 → "11th". */
function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
/** The name of a circle in a filter or a folder: "Cantrip", "1st circle"… */
const circleName = (circle: number) => (circle === 0 ? 'Cantrip' : `${ordinal(circle)} circle`);

/** A folder per circle, cantrips first; a spell without a circle goes to the last folder. */
function circleFolders(shown: ListRow[]): LibraryFolder[] {
  const none = shown.filter((e) => e.info.circle === null);
  return [
    ...distinct(shown.map((e) => e.info.circle)).map((c) => ({
      id: `spells:circle:${c}`,
      title: c === 0 ? 'Cantrips' : circleName(c),
      rows: byName(shown.filter((e) => e.info.circle === c)),
    })),
    ...(none.length > 0 ? [{ id: 'spells:circle:none', title: 'No circle', rows: byName(none) }] : []),
  ];
}

/** A folder per spell list, the lists by name; a spell in two lists is in both folders. Spells in no list go to the last folder. */
function listFolders(shown: ListRow[], ctx: LibraryContext): LibraryFolder[] {
  const known = new Set(ctx.spellLists.map((l) => l.id));
  return [
    ...[...ctx.spellLists]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((l) => ({ id: `spells:list:${l.id}`, title: l.name, rows: byName(shown.filter((e) => e.listIds.includes(l.id))) }))
      .filter((f) => f.rows.length > 0),
    ...(shown.some((e) => !e.listIds.some((id) => known.has(id)))
      ? [{ id: 'spells:list:none', title: 'In no list', rows: byName(shown.filter((e) => !e.listIds.some((id) => known.has(id)))) }]
      : []),
  ];
}

/** The "List" filter of the Spells tab: spells in a chosen spell list. */
const listFilter: LibraryFilter = {
  key: 'list',
  label: 'List',
  options: (_rows, ctx) => ctx.spellLists.map((l) => ({ value: l.id, label: l.name })),
  match: (e, wanted) => (wanted === NONE ? e.listIds.length === 0 : e.listIds.includes(wanted)),
  withNone: true,
};

/** A folder per school, in the order of the names; a spell without a school goes to the last folder (S1). */
function schoolFolders(shown: ListRow[]): LibraryFolder[] {
  const none = shown.filter((e) => !e.info.school);
  return [
    ...distinct(shown.map((e) => e.info.school)).map((school) => ({
      id: `spells:school:${school}`,
      title: school,
      rows: byName(shown.filter((e) => e.info.school === school)),
    })),
    ...(none.length > 0 ? [{ id: 'spells:school:none', title: 'No school', rows: byName(none) }] : []),
  ];
}

/** The "Available to" filter: spells a chosen class may learn (S1). */
const classFilter: LibraryFilter = {
  key: 'available_to',
  label: 'Available to',
  withNone: true,
  options: (rows) => distinct(rows.flatMap((e) => e.info.availableTo)).map((c) => ({ value: c, label: c })),
  match: (e, wanted) => (wanted === NONE ? e.info.availableTo.length === 0 : e.info.availableTo.includes(wanted)),
};

const spells: LibraryConfig = {
  plural: 'spells',
  noun: 'spell',
  viewKey: 'spells-view',
  columns: [
    { key: 'circle', title: 'Circle', className: 'w-16', value: (e) => e.info.circle, show: (e) => (e.info.circle === 0 ? 'Cantrip' : e.info.circle) },
    { key: 'action', title: 'Casting', className: 'w-24', value: (e) => e.info.action, tooltip: (e) => e.info.action ?? undefined },
    // The table scrolls sideways (S2), so every column shows at every width.
    { key: 'school', title: 'School', className: 'w-20', value: (e) => e.info.school, tooltip: (e) => e.info.school ?? undefined },
    {
      key: 'available_to',
      title: 'Available to',
      className: 'w-24',
      value: (e) => e.info.availableTo.join(', '),
      tooltip: (e) => e.info.availableTo.join(', ') || undefined,
    },
    holdersColumn,
  ],
  filters: [
    valueFilter('circle', 'Circle', (e) => e.info.circle, { show: (v) => circleName(Number(v)), withNone: true }),
    valueFilter('action', 'Casting', (e) => e.info.action, { withNone: true }),
    valueFilter('school', 'School', (e) => e.info.school, { withNone: true }),
    classFilter,
    listFilter,
    characterFilter,
  ],
  search: (e) => [e.name, e.nameRu, ...e.info.tags, e.info.summary, e.info.school, ...e.info.availableTo],
  // The spell table (S2): every property the viewer may see as a column, a filter on each with fixed values, and views.
  more: (system) => ({ columns: propertyColumns(system), filters: propertyFilters(system) }),
  commonFilters: ['circle', 'action', 'school', 'available_to', 'list', 'character'],
  views: true,
  groupings: [
    { key: 'circle', label: 'circle', folders: circleFolders },
    { key: 'school', label: 'school', folders: schoolFolders },
    { key: 'list', label: 'list', folders: listFolders },
  ],
  folderRow: (e, { bilingual }) => (
    <>
      {bilingual(e.name, e.nameRu)}
      {e.info.action && <span className="ml-1 text-xs text-muted">· {e.info.action}</span>}
    </>
  ),
};

/** The sections browsed with the library browser, by entity type. */
export const LIBRARIES: Partial<Record<string, LibraryConfig>> = { feature: features, spell: spells };

# Class abilities and handbooks — plan

Written 2026-11-28. Nothing in this document is built yet.
This is the full plan of the feature. The decisions are also in `PLAN.md` section 13; the tasks are C6 to C10 and M4 in `TODOs.md`. When the two disagree, the decisions in `PLAN.md` win and this document is corrected.

## 1. The goal

A handbook converted from a PDF (the first one: Alternate Wizard) ends up in the app as a class with its abilities. The DM opens a character's Class Abilities page and adds the abilities of the character's classes with one click, one at a time or all at once.

Example: Calissa is an Alternate Wizard (Diviner) of level 8. The DM opens Class Abilities, presses Edit, and sees everything Alternate Wizard gives up to level 8 that she does not have yet. "Add all up to level 8" gives her all of it; where an ability holds a choice, the app asks for it.

## 2. What exists today

- **Class file and import.** Claude converts a PDF into a class file in a session; the DM imports it on the Rules tab through a review screen. Alternate Wizard is imported: one class document and 67 features (8 of the class, 59 of its 11 subclasses), each with its level.
- **Class list on a character.** Class, subclass and level are chosen on Basic Info. They set Level and Hit Dice and fill sheet fields from the class table, such as spell slots.
- **Automatic "from class" rows.** The Class Abilities and Subclass Abilities pages list every feature of the class up to the character's level. These rows are not the character's own: they cannot be removed, hold no choice and no counter.
- **Features added by hand.** "+ Add feature" links a library feature to the character. It offers every class feature of every class in one drop-down.
- **Progression History** records every feature added to or removed from a character, with the character's level at that moment.

What is wrong with it for this goal:

- The automatic rows cannot differ from the book, and the characters do.
- The Alternate Wizard file is incomplete. It has Ability Score Improvement once (the class gives it at levels 4, 8, 12, 16 and 19) and Signature Spell once (levels 7, 11 and 15), and "Focus School" (levels 10 and 18) is missing.
- Choices inside an ability and limited uses are only text.

## 3. Decisions (owner, 2026-11-28)

1. **Explicit, not automatic.** A character has a class ability only when it was added. The automatic "from class" rows go away.
2. **Only the DM adds and removes features on a character.** This covers every feature, not only class abilities. Players keep ticking the use counters.
3. **The sheet shows only what the character has.** What the class still offers is in the Add panel, not on the sheet.
4. **An ability given several times** is offered once per level it is given at, up to the character's level. A level 8 character is offered Ability Score Improvement twice (levels 4 and 8).
5. **Choices inside an ability are the norm.** An ability can hold options, and the character records what was chosen.
6. **A chosen spell or feat is a real link to the library**, not a typed text.
7. **An ability can have limited uses,** with a counter on the sheet and one button each for a short and a long rest.
8. **A handbook** is an entry of the System that refers to everything created because of it: classes, mechanics, feats, spells.
9. **The old class features of the Chronica import** move to classes named "2014 Wizard", "2014 Sorcerer", "2014 Warlock", "2014 Monk", "2014 Rogue" and "2014 Cleric".
10. **The handbook PDFs** are in `X:\Campaign Manager\Rules imports\PDFs`.

## 4. How it works for the DM

### 4.1 Adding abilities (task C6)

- On Class Abilities, in Edit, the DM sees an **Add panel** with one block per class of the character.
- A block lists the abilities of that class up to the character's level in it that she does not have yet, in level order, each with "+ Add". Abilities above her level are not offered.
- "Add all up to level N" adds everything in the block.
- An ability given at several levels has one line per level: "Ability Score Improvement · level 4" and "· level 8". Each is added separately and is its own row on the sheet.
- Subclass Abilities works the same way for the chosen subclass.
- After a level-up the panel holds the new abilities. Nothing is added by itself.
- The general "+ Add feature" stays for exceptions: an ability of another class, or one above the level.
- Each added ability is logged, can be undone in History, and gets its entry in Progression History.
- Removing an ability is the "×" on its row, as today.

A player sees the abilities the character has and no Add panel.

### 4.2 Choices (task C7)

An ability can ask for a choice when it is added. There are three kinds:

| Kind | Example | What is recorded |
|---|---|---|
| One or more of the ability's own options | a fighting style, a tradition's focus | The chosen options, each a library feature of its own, listed under the ability. |
| An entry of the library | a spell for Signature Spell, a feat instead of an Ability Score Improvement | A real link to that spell or feat, shown under the ability. |
| Something with no library entry | which ability score was raised | A short "Choice" text on the character's copy of the ability. |

- The ability says how many to choose and from what.
- "Add all" stops at each ability with a choice and asks; the DM can also skip the choice and fill it in later with "Choose…" on the row.
- A choice can be changed later by the DM. Removing the ability removes its choices.
- A feat or spell can only be chosen when it is in the library. Today the library holds 8 feats and 32 spells, so some choices need the entry made first or brought by a handbook (4.4).

### 4.3 Limited uses (task C8)

- A feature has **Uses** (a number, or a formula such as the proficiency bonus) and **Recharge** (short rest, long rest, other).
- On the sheet such an ability has a counter, "used of maximum". The character's player ticks it in Read mode, like the other counters.
- The DM can set an own maximum for one character, for an ability whose uses grow in a way the formula does not cover.
- "Short rest" and "Long rest" buttons on the sheet reset the counters: a short rest those that recharge on a short rest, a long rest both kinds. Each reset is logged and can be undone.

### 4.4 Handbooks (task M4)

- A handbook is a rules document with a "Handbook" section attached, in the way a class is a rules document with a "Class" section. It needs no new tab.
- A **handbook file** holds several parts in one file: classes, features that belong to no class (feats, mechanics), spells and rule texts. It is imported through the same kind of review screen as a class file today: everything is listed before anything is saved, and single entries can be left out.
- Everything the import creates or updates is linked to the handbook. The handbook's page lists it by type, each entry opening its own page; an entry's page names its handbook.
- Importing the same file again updates the entries and does not double them.
- A class file of today is a handbook with one class in it; the class import becomes one part of the handbook import.

## 5. How it is stored

- **An added ability is a link** Character –has→ Feature, as every feature of a character is today. The link data gets the class it came from and the level it was gained at. The same feature can be linked several times, once per level.
- **Features get new fields:** "Levels gained" (the existing Level stays and is the first of them), "Uses", "Recharge", and for choices "Choose how many" and "Choose from" (own options, feats, or spells).
- **An option is a feature** with a link `option_of` to its parent. It has its own page, translation, visibility and search results, and is left out of the Add panel as a separate line.
- **A chosen option, feat or spell** is a link from the character that names the ability's link it belongs to, so it is shown under that ability and removed with it. A chosen spell is not counted among the spells known unless the DM also adds it there.
- **The counter** (used, and the DM's own maximum) is kept in the link data of the character's ability.
- **The Add panel's list** is worked out on the server from the class list and the links, and sent to the DM only.
- **Rights, checked on the server:** only the DM makes and removes feature links of a character and sets choices and an own maximum. The character's player may change the "used" number and press the rest buttons, nothing else.
- **No new table is expected.** The new feature fields are additions to the schema and need a new schema snapshot, not a schema change entry. The work runs on a copy of the data (`npm run dev:copy`), never on the live database.

## 6. The class file, version 2

The file format of today gets four additions per feature. A file without them still imports as before.

```json
{
  "name": "Ability Score Improvement",
  "levels": [4, 8, 12, 16, 19],
  "choose": { "count": 1, "from": "text", "label": "Ability scores raised, or a feat" }
},
{
  "name": "Signature Spell",
  "levels": [7, 11, 15],
  "choose": { "count": 1, "from": "spell" }
},
{
  "name": "Fighting Style",
  "level": 1,
  "choose": { "count": 1, "from": "options" },
  "options": [
    { "name": "Archery", "description": "…" },
    { "name": "Defense", "description": "…" }
  ]
},
{
  "name": "Studious Recovery",
  "level": 2,
  "uses": "1",
  "recharge": "short rest"
}
```

Fighting Style is only an illustration of options; it is not part of Alternate Wizard. Whether "a feat instead of an Ability Score Improvement" is offered as a feat link depends on the rules the owner plays by; the converter writes what the handbook says.

## 7. What changes for what exists

- The automatic "from class" rows disappear. A character with a class list shows no class abilities until the DM adds them. Today that is only Calissa; after C6 the DM presses "Add all up to level 8" once for her.
- A player can no longer add or remove a feature on their own character.
- The level, hit dice, proficiencies and the fields filled from the class table keep working as they do.
- The abilities linked to characters by the Chronica import stay linked. After C10 they are listed under their "2014 …" class.

## 8. Tasks and order

| Order | Task | What | Size | Where |
|---|---|---|---|---|
| 1 | C6 | Abilities added by hand, the Add panel, repeated abilities, DM-only rule, `levels` in the class file. | 3 | Branch `c6-class-abilities` |
| 2 | C7 | Choices: options, linked spells and feats, the typed choice; `choose` and `options` in the class file. | 4 | Own branch, after C6 |
| 2 | C8 | Limited uses, counters, rest buttons; `uses` and `recharge` in the class file. | 3 | Own branch, after C6 |
| 3 | C9 | Convert Alternate Wizard again from its PDF into version 2, import it, add Calissa's abilities. | 2 | On the PC, live data |
| any time | C10 | The six "2014 …" classes for the Chronica features. | 1 | On the PC, live data |
| 4 | M4 | Handbooks: the handbook page, the handbook file and its import. | 4 | Own branch, after C6 to C8 |

C7 and C8 do not depend on each other and can be built side by side. Each task has server tests for its rules (who may add, what a player receives, repeated abilities, choices removed with their ability, counter rights) and a browser test as the DM and as the character's player; each gets its owner's check in `Test-plan.md` when it is built.

## 9. Open points

- **Subclass at a level.** A class gives its subclass at a certain level (Arcane Tradition at 3). Whether the Add panel should stop a subclass ability from being added before the subclass is chosen is decided in C6; the proposal is that the block simply does not appear until a subclass is chosen.
- **Abilities that improve with level** ("at 10th level this becomes…") stay as text in the ability. Splitting them into steps is not planned.
- **Whether a chosen spell also counts as known** on Spells Known is left to the DM by hand for now (section 5).

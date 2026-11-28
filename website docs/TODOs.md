# AnyBrew Campaign Manager — TODOs

Last updated: 2026-11-28 (round A of wave 2 done: F9, C3, S9, V7, S8, S11, W1 and I1 merged into `wave-2`; S12 and V11 added).
The single list of open work for this project. Every new task goes here, not into other files.
One exception (owner, 2026-11-27): the owner's checks of what is built are in `Test-plan.md`, with their steps. A new owner check goes there, not here; a fault found by a check becomes a task here.
First filled from `PLAN.md`, the README and the Chronica import documents; the code itself was not audited, so a task marked "check" may turn out to be done.

## How to read the ratings

**Priority**
- **P1** — do next: blocks other work or risks losing data.
- **P2** — the planned next steps.
- **P3** — wanted, can wait.
- **P4** — later or optional.

**Complexity**
- **1** — minutes, one small change.
- **2** — one short session, one part of the app.
- **3** — one full session, several parts of the app, new tests.
- **4** — several sessions, a new mechanism.
- **5** — a new subsystem or a change of architecture.

**Model**
- **Fable 5.2** — architecture, anything that touches the visibility filter or the storage model, and the hardest tasks (complexity 4 to 5).
- **Opus 5.5 (medium)** — general feature work (complexity 3, some 2).
- **Sonnet 5.5** — small, well-described changes (complexity 2).
- **Haiku 5.5** — mechanical work: renames, list edits, simple data entry (complexity 1).
- **Owner** — only the owner can do it; no model.

A new task gets the next free number in its section. A finished task is moved to "Done" at the bottom with its date.

## Wave 2: the structure of the app, built by parallel flows

Planned 2026-11-28 (owner: many tasks at once, checked together; `CLAUDE.md` Rule 6). The wave branch is `wave-2`. Each task below is one cloud flow on its own branch, started from `wave-2` and squash-merged back into it by the coordinator. The tasks keep their rows and ratings in their own sections; this is only the order. A round starts when the round before it is merged, because its tasks build on that code. How a session runs a round is written in `multi-plan.md`. The owner checks the whole wave at the end, with the steps collected in `Test-plan.md`, and then gives the word for `main`.

**In the wave already:** F22, F19, F15, F20, and round A: F9, C3, S9, V7, S8, S11, W1, I1.

**Round A — done 2026-11-28:** eight flows side by side (F9, I1, S11, C3, S8, S9, W1, V7), all merged into `wave-2`. Their rows are in "Done", their checks in `Test-plan.md`.

**Round B — started 2026-11-28, eleven flows; merged so far: F23, C2, S3, I5. The rows below are running or wait for their merge. Their prompts are in `website docs/flows/round-b`.** W5 moved to round C: it lists the story beats a session touched, which W4 builds in this round.

| Task | What | Model | Builds on |
|---|---|---|---|
| I2 + I4 | Inventory table columns and carried weight, one flow | Opus 5.5 | I1 |
| I3 | Side panel for an item | Opus 5.5 | I1 |
| S1 | Spell schema, 25 properties; Component and Quality | Opus 5.5 | S11; the coordinator puts the text of the three Obsidian `_Schema` notes into the prompt |
| C1 | Class table values feed sheet fields | Opus 5.5 | — |
| W2 | `@mentions` and "Mentioned in" | Fable 5.2 | W1 |
| W4 | Story beats | Opus 5.5 | W1 |
| W7 | Global search | Opus 5.5 | W1 |

**Round C — after round B is merged:**

| Task | What | Model | Builds on |
|---|---|---|---|
| S2 | Spell table: filters, columns, saved views | Opus 5.5 | S1, S11 |
| S4 + U7 | Known and memorized spells, slots, the Spells Known page, one flow | Opus 5.5 | S1, C1 |
| W3 | Secret blocks | Fable 5.2 | W1, W2 |
| U8 | Progression History recorded automatically | Fable 5.2 | C1 |
| W5 | Campaign summary page and session logs (moved from round B) | Sonnet 5.5 | W1, W4 |
| F12 | ESLint, last and alone: it touches almost every file | Sonnet 5.5 | everything |

**After round C:** the coordinator runs the whole wave on the PC and reads the full CI run; the owner checks the wave by `Test-plan.md`; faults become tasks and are fixed on the wave; the wave goes to `main` on the owner's word.

**Not in wave 2:**
- Needs the owner's design first: U5, U6, U9, U10.
- Needs the PC (live data, a secret, or folders outside the repository): F1, F2, C4, C5, S5, S6, S7, S10, W6, I6 and the A tasks. F1 and F2 can run in a session on the PC next to the wave.
- Needs a decision or comes later: F7 (what to keep and for how long), F10 (only when needed), F16 (after F1), F6 (the security review: after the wave, before players).
- A wave of their own: D1 to D4 (the DM summary table and live updates), then M and L.

**What to expect:**
- A flow builds from `PLAN.md` and its task row and can ask nobody. What they leave open, the flow decides and names in its report; the coordinator lists these decisions with the task's check in `Test-plan.md`, so the owner can overrule them.
- A flow cannot run the browser tests. A browser test it wrote is first run by CI; when it fails, the coordinator fixes it or sends the flow back.
- Flows that meet in the same file are merged one after another and the later one is fitted by the coordinator. Table migrations and the schema snapshot take their final numbers at the merge.

## A. Owner actions

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| A2 | Approve or correct the 12 item names in `Chronica Exports\English names - added at import.md` (3 are marked "?"). | P2 | 1 | Owner |
| A3 | Set the owner of each imported character once players have accounts (the player numbers are in `Import report.md`). | P2 | 1 | Owner |
| A4 | Look through the differences listed in `Import report.md` (for example Calissa's Armor Class has no number) and correct the sheets where needed. | P3 | 1 | Owner |
| A5 | Upload character portraits, item pictures and the 2 maps by hand: the Chronica export held no picture files. | P4 | 1 | Owner |
| A6 | Create the dedicated Obsidian folder that will be imported as the wiki. Blocks W6. | P3 | 1 | Owner |
| A7 | Resolve spell conflicts between Obsidian, Chronica and the Google Sheet in the review list, when S7 has produced it. | P3 | 2 | Owner |
| A12 | Switch on branch protection for `main` on GitHub (merge only through a pull request with green CI), if the GitHub plan allows it for a private repository. After F11. | P3 | 1 | Owner |
| A13 | Finish moving Claude Code's data to `X:\!Claude`: fully close VS Code (every window), reopen it, check that Claude Code still works and that new sessions appear in `X:\!Claude\config\projects`, then run `X:\!Claude\finish-move.ps1` (copies the last bits, asks YES, deletes the old folders on C:). If Claude asks to sign in again, sign in. Optional: move the Claude desktop app's data (`C:\Users\ellador\AppData\Local\Claude-Data`, 10.5 GB) only through the app's own Settings > This computer > System > Storage, if it offers a location. | P2 | 1 | Owner |

## F. Foundation (phase 0 leftovers and upkeep)

Order of work (owner, 2026-11-18): structure first, hosting after, players last. Changed by the owner on 2026-11-27: hosting moves ahead. F1 and F2 follow A1 at once; the owner's PC stays the master of the live data and the server holds a restored copy until the structure is built. F16 is needed only when the live data moves to the server. F6 still comes before players are invited.

Order of the F tasks (owner, 2026-11-27):
1. Wave 1, done: F8, F13, F11, F14.
2. F17, done 2026-11-27. U4b followed, built 2026-11-27; its pictures go into both kinds of import (copy and restore).
3. Between feature tasks: F12 (F9, F15, F19, F20, F18 and F21 done).
4. Hosting, after A1 (now, owner 2026-11-27): F1, then F2 right after it. F16 when the live data moves to the server.
5. Before players are invited: F6.
6. Only when needed: F10, and F7 after U4b.

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| F1 | Deploy to the VPS with Docker and Caddy (HTTPS); a DM and a player log in on the live server. The server and DNS are set up through the provider's API; the token is kept in secrets, never in the repository; deleting a server or data needs the owner's confirmation. The server gets a restored copy of the System (Restore import); the owner's PC stays the master (owner, 2026-11-27). Waits for A1. | P2 | 3 | Opus 5.5 (medium) |
| F2 | Scheduled nightly backup (`npm run backup`) and a copy of the result to storage off the server, an S3-type object storage: the database copies and the shared `backups\uploads` picture folder (copy only new files). Right after F1. Waits for A1. | P2 | 2 | Sonnet 5.5 |
| F22 | Parallel flows in the cloud, collected in a wave (`CLAUDE.md` Rule 6; owner, 2026-11-27 and 2026-11-28). Working: a session on the PC starts each flow as a cloud routine (the `RemoteTrigger` tool, environment "Default"; the cloud clock runs about 4.5 minutes behind the PC, so a flow starts that much later), the flow builds on its own branch and pushes it, CI checks it, the coordinator reviews it and squash-merges it into the wave branch. First wave: `wave-2`, with F22, F19, F15 and F20 in it. Still to do: start later flows from the wave branch, not from `main` (check whether a routine can name the branch, otherwise the prompt tells the flow to switch); the owner's check of the wave and its merge into `main`; then this task is done. | P2 | 1 | Fable 5.2 |
| F12 | ESLint for `server` and `web` (TypeScript and React rules), existing findings fixed or switched off with a reason, added to CI (F11). | P3 | 2 | Sonnet 5.5 |
| F16 | Release workflow: a `release` branch that only moves forward to a checked commit of `main`; the workflow copies the database, runs the migrations as its own step, validates (`schema:audit`, a short smoke test), switches to the new version, and returns to the copy and the previous version on failure. After F1. | P3 | 4 | Fable 5.2 |
| F10 | Schema migrations for removing or renaming a whole entity type. The schema check refuses such a change until this exists; build it when a type first has to go or change its key. | P4 | 3 | Fable 5.2 |
| F6 | Security review of the visibility filter before the first real players join the live server: every endpoint, search, links, images, imports, the ZIP export and import routes (`/api/export`, `/api/import`). After F1, before players are invited. | P3 | 4 | Fable 5.2 |
| F7 | Delete picture files that no field holds any more (replaced or removed pictures stay in `server\data\uploads`; they are no longer served). The same for the pictures of deleted requests (`request_files`, U4b): the rows go with the request, the files stay. Pictures uploaded for a message that was never sent are already removed a day later, with their uploader's next upload; one who never uploads again leaves up to 20 behind, which this task can clear as well. Keep the ones an undo in the change log could bring back, or delete only after a set time. The backup folder `backups\uploads` is never pruned either; decide whether it follows, and the same for the copy in `X:\Campaign Manager\backups\uploads`. Until 2026-11-27 the browser tests also wrote their uploaded pictures into the live `server\data\uploads`; those files belong to no live field and can go too. | P4 | 2 | Sonnet 5.5 |

## C. Character sheet leftovers (phase 1)

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| C1 | Feed class table values into sheet fields (spell slots and other per-level numbers) instead of only showing the table line. | P2 | 3 | Opus 5.5 (medium) |
| C4 | Rename the items of A2 in the app after approval. | P3 | 1 | Haiku 5.5 |
| C5 | Convert further class handbooks from PDF to class files and import them (one PDF per session). | P3 | 2 | Opus 5.5 (medium) |

## U. Character UX rework and Player Requests (PLAN.md section 10)

Decisions are in `PLAN.md` section 10.7. Build in this order; each step leaves the app working.

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| U5 | Preview page by the owner's design: which fields other players receive beyond the first version, and how the page looks. The server rule itself is built in U1. Needs the owner's design. | P3 | 2 | Fable 5.2 |
| U6 | Home page of the sheet: the owner's design of the summary. | P3 | 2 | Opus 5.5 (medium) |
| U7 | Spells Known page: spell slot allotments, spells per day rules, binding memorized spells for the day. Designed and built together with S4. | P3 | 4 | Opus 5.5 (medium) |
| U8 | Progression History recorded automatically from level-ups, added features and spells, with the level and the session. | P3 | 4 | Fable 5.2 |
| U9 | Combat page: the owner's full list of combat stats and modifiers beyond AC, HP, hit dice, initiative, death saves and the Attacks table. | P3 | 2 | Opus 5.5 (medium) |
| U10 | Apply the two-level layout (list, then focused page) to other sections, if the owner asks for it. | P4 | 3 | Opus 5.5 (medium) |

## V. Look and theme: Slate & Brass (PLAN.md section 11)

Build in this order. V1, V2, V3, V4 and V7 are done; V1 shipped alone so the owner can compare light and dark on today's look. The owner's check of V4 is V10 in `Test-plan.md`, that of V7 is in its "Wave 2" section.

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| V11 | Login page pictures in the export and import of a System: they are left out today (V7), so a System restored on another server, such as the VPS, starts with the stone background until the DM uploads them again. Decide first whether they belong to the System's file at all, since the login page shows the pictures of all Systems together. | P4 | 2 | Sonnet 5.5 |

Also in other tasks: portrait frames (cards in U2, sheet header in U3b), d20 dividers on the sheet (U3b, done), spell School field (S1) and school colour dots (S2).

## I. Items and inventory (phase 2)

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| I2 | Inventory table with chosen item columns (weight, scarcity, price, type). | P2 | 2 | Opus 5.5 (medium) |
| I3 | Side panel: an item opens beside the character without leaving the sheet. Reused later for spells. | P2 | 3 | Opus 5.5 (medium) |
| I4 | Carried weight total with encumbrance thresholds. | P2 | 2 | Sonnet 5.5 |
| I6 | Enter the bag names that the Chronica export lost, once containers exist (I1). | P4 | 1 | Owner |

## S. Spellbook, glossary, translation (phase 3)

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| S1 | Generate the Spell schema (25 properties) from the Obsidian `_Schema\Spell.md` note; do the same for Component and Quality. | P2 | 3 | Opus 5.5 (medium) |
| S2 | Spell table: filters on every structured field of S1, School and class lists as columns and folders, saved views taken from `Spell Compendium.base`. Builds on S11. | P2 | 3 | Opus 5.5 (medium) |
| S4 | Known and memorized marks with the source on the character's spells; slot tracking on the sheet. | P2 | 3 | Opus 5.5 (medium) |
| S5 | Fill the 12 spell pages that were imported by name only (Command, Hex, Misty Step…). | P3 | 1 | Haiku 5.5 |
| S6 | Obsidian re-import on demand: update what changed, imported rules read-only in the app. | P2 | 4 | Fable 5.2 |
| S7 | Review list for spell conflicts between Obsidian, Chronica and the Google Sheet. | P3 | 3 | Opus 5.5 (medium) |
| S10 | Translate the exported texts into Russian in a session (repeats after each export). | P3 | 2 | Sonnet 5.5 |
| S12 | Bulk translation of short texts: the Russian names of entities (`nameRu`) in the translation file of S9, exported where missing and imported back. S9 covers long texts only. | P3 | 2 | Sonnet 5.5 |

## W. Wiki and campaign (phase 4)

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| W2 | `@mentions` of any entity and the "Mentioned in" list, without leaking hidden entities. | P3 | 4 | Fable 5.2 |
| W3 | Secret blocks: visibility per paragraph, removed on the server. | P3 | 4 | Fable 5.2 |
| W4 | Story beats: status, order, session number, links to involved entities. | P3 | 2 | Opus 5.5 (medium) |
| W5 | Campaign summary page and session logs. | P3 | 2 | Sonnet 5.5 |
| W6 | Markdown and Obsidian import: `[[links]]` become mentions, folders become the page hierarchy. Waits for A6. | P3 | 3 | Opus 5.5 (medium) |
| W7 | Global search across everything the user may see, in English and Russian, with a filter by type. In the plan (4.8) but in no phase. | P3 | 3 | Opus 5.5 (medium) |

## D. DM summary table and live updates (phase 5)

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| D1 | Live updates over WebSocket from the change log, replacing the 10-second refresh; each viewer receives only what they may see. | P3 | 5 | Fable 5.2 |
| D2 | DM summary table: chosen rows and columns, each cell the real field editor. | P3 | 4 | Opus 5.5 (medium) |
| D3 | Saved views ("Combat", "Travel", "Downtime"). | P3 | 2 | Sonnet 5.5 |
| D4 | Bulk actions: a value or a delta applied to selected rows. | P3 | 2 | Opus 5.5 (medium) |

## M. Import screen (phase 6)

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| M1 | JSON and CSV import: pick the type, map keys to fields with suggestions, preview, import; saved mappings. | P4 | 4 | Opus 5.5 (medium) |
| M2 | Duplicate detection by name and source, with merge or skip. | P4 | 2 | Sonnet 5.5 |
| M3 | Bundle D&D 5e SRD content (CC-BY-4.0) as starter data. | P4 | 2 | Sonnet 5.5 |

## L. Later (phase 7)

| ID | Task | Priority | Complexity | Model |
|---|---|---|---|---|
| L1 | Schema builder: fields and groups defined in the app instead of in code. | P4 | 5 | Fable 5.2 |
| L2 | Crafting: recipes as entities linking inputs to outputs; the screen for it. | P4 | 4 | Opus 5.5 (medium) |
| L3 | VTT for online combat: tokens linked to sheets, real-time sync. To be planned separately. | P4 | 5 | Fable 5.2 |
| L4 | Convert an NPC to a player character and back. Check whether it exists. | P4 | 2 | Sonnet 5.5 |

## Frozen

Not tasks until the owner asks:
- Generating images on the site and storing style documents (needs a paid OpenAI API key).
- Translating the app's own buttons and menus.
- PDF upload inside the app (the owner chose conversion in a session).
- A separate accent colour per System (PLAN.md section 11.5): not needed while the owner works with a single System.
- Rarity field and rarity colours on items (PLAN.md section 11.5): on hold; rarity differs from the Scarcity column in I2.

## Done

| ID | Task | Finished |
|---|---|---|
| I5 | One-off custom items on a character (`PLAN.md` 4.2). "+ One-off item" on the Inventory page, in Edit, for whoever may edit the character, a player on their own character included: a name and a quantity. The server makes an ordinary Item and links it in one step (`entity.createOneOff`), marks it one-off (a field `oneoff` that only the server sets; new marker `serverOnly` on schema fields), gives it to the character's owner and shows it to the owner and the DM only. A player can create an item in no other way. A one-off item is left out of "+ Add item" for every character, carries a "one-off" mark on its row, and is listed on the Items tab apart, under "One-off items", for those who may see it. Removing it from the inventory deletes the item after a confirmation (the DM can restore it from "Deleted items", and it is then back in the inventory). On its page the DM can "Make a library item": the mark is cleared, the item is open to everyone and belongs to no one. 6 server tests in `server/test/oneoff.test.ts`, browser test `e2e/w2-i5-custom-items.spec.ts`. At the merge its change to who may edit a field was joined with C2's. The owner's check is I5 in `Test-plan.md`. Built by a cloud flow (Sonnet 5.5). In `wave-2`. | 2026-11-28 |
| S3 | Spell lists as entities (`PLAN.md` 4.3). A new entity type `spelllist` with a description; only the DM makes lists, and a new list is open to players like spells. A spell is in a list through a link of kind `lists` from the list to the spell (`server/src/spell-lists.ts`); the server refuses any other pair and the same spell twice. The list rows of spells carry the ids of the lists the viewer may see. On the Spells tab: a "List" filter, "Folders by list" (a spell in two lists is in both folders, "In no list" last), and for the DM a "Spell lists..." panel to make, rename and delete lists (`web/src/components/SpellLists.tsx`). A spell's page has "In lists", where the DM adds or removes it in Edit; a list's page shows its spells by circle. Lists have no tab of their own. 7 server tests in `server/test/spell-lists.test.ts`, browser test `e2e/w2-s3-spell-lists.spec.ts`. The owner's check is S3 in `Test-plan.md`. Built by a cloud flow (Sonnet 5.5). In `wave-2`. | 2026-11-28 |
| C2 | The free-text Class of a character follows its class list. Decided by the coordinator: the text is kept, not removed, because the 14 imported characters have only the text and no class list. While the class list is not empty the server writes the Class text from it whenever the list changes ("Wizard 5", "Wizard 5 / Fighter 2", a chosen subclass in brackets; `server/src/classText.ts`, `applyClassText` in `entity.ts`), as a logged change, and the field is read-only with the hint "Comes from the class list"; a typed text is refused then. With an empty class list the text stays as typed and editable; clearing the list keeps the last text. Cards and Home read the text as before. No schema change. 3 server tests in `server/test/class-text.test.ts`, browser test `e2e/w2-c2-class-text.spec.ts`. The owner's check is C2 in `Test-plan.md`. Built by a cloud flow (Sonnet 5.5). In `wave-2`. | 2026-11-28 |
| F23 | `restore.test.ts` and `request-pictures.test.ts` make their folders through the helper `testDir` of `server/test/tmp.ts`, like the other server tests. Nothing else changed. Built by a cloud flow (Haiku 5.5). In `wave-2`. | 2026-11-28 |
| I1 | Inventory on the character sheet (`PLAN.md` 4.2). The Inventory page shows the character's items in `web/src/components/Inventory.tsx`: rows grouped under their container (items in no container first), each with name, quantity, Equipped and Attuned, notes and the DM-only chip. Quantity, Equipped and Attuned are counters: whoever may edit the character changes them in Read mode too. In Edit: the container (typed, with the character's containers offered), notes, "This copy…" and removing. "This copy…" gives one copy its own name, Russian name and own values of the item's fields; the sheet shows them marked "this copy", and the library item is not changed. On the server a new procedure `entity.updateLink` changes the data of a link with the rights of link and unlink; for `owns` links the shape is checked (`server/src/inventory.ts`: quantity 0 to 9999, the two marks, container up to 80 characters, `note`, overrides checked against the item's fields), other link kinds stay free. Each change is one entry in the change log of the character, shown in History in words with the item's name, and the DM can undo it. An override of an item field the viewer may not see is not sent to them and survives their edits. The data travels in the export and both kinds of import unchanged. No database change. 7 server tests in `server/test/inventory.test.ts`, browser test `e2e/w2-i1-inventory.spec.ts` (DM, the owner on a phone, another player). At the merge its change to `entity.link` was joined with W1's. The owner's check is I1 in `Test-plan.md`. Built by a cloud flow (Opus 5.5). In `wave-2`. | 2026-11-28 |
| W1 | Wiki pages (`PLAN.md` 4.4). A new entity type `wiki` (`server/src/schemas/wiki.ts`): Summary, Categories, Text (formatted) and a DM-only group "DM notes"; only the DM creates pages, and a new page is DM-only until the DM opens it. A page has at most one parent page, stored as a link of kind `parent` (`server/src/wiki.ts`): the server refuses a second parent, a parent that is not a wiki page of the same System, the page itself and a loop; only the DM sets or clears a parent; deleting a page puts its child pages at the top level. A child whose parent the viewer may not see is at the top level for them, and nothing of the parent is sent; the list rows carry the parent id only when the viewer may see the parent. A "Wiki" tab before Notes (`web/src/components/WikiTree.tsx`, icon Library): the pages as a tree whose branches open and close (remembered per browser), a search over name, Russian name, summary and categories, a category filter, the campaign filter, "New wiki page", the DM-only tint and chip; the page on the right in Read mode with the trail of parent pages above its name and its child pages under the text; in Edit the choice of parent (pages of its own branch are not offered) and "+ Child page". `EntityEditor` got two small openings for it (`above`, `below`). Translation, visibility, history, export and both kinds of import work as for every entry. 9 server tests in `server/test/wiki.test.ts`, browser test `e2e/w2-w1-wiki.spec.ts` (DM, a player on a phone); `e2e/v3-look.spec.ts` knows the tenth tab. The owner's check is W1 in `Test-plan.md`. Built by a cloud flow (Opus 5.5). In `wave-2`. | 2026-11-28 |
| S11 | One shared library browser, and the Spells section like Features (`PLAN.md` section 12). `FeatureBrowser` became `LibraryBrowser` in `web/src/components/Lists.tsx`, set up per section by data in `web/src/components/libraries.tsx`: the columns after Name, the filters, what the search reads, one or more ways to file folders, and what a folder row shows. Features keep exactly what they had. Spells get the table (Name, Circle with 0 as "Cantrip", Casting, Characters), the filters Circle, Casting and Character, a search over name, Russian name, tags and summary, folders by circle ("Cantrips", "1st circle"…, "No circle" last), their own remembered view (`spells-view`), the wide left column and the DM-only tint and chip. A section with several folder groupings offers a "Folders by" choice, ready for School in S1. List rows carry tags and summary in `info` (`server/src/list-info.ts`), only from values the viewer may see. One server test in `server/test/spell-list.test.ts`, browser test `e2e/w2-s11-spells.spec.ts` (DM, a player on a phone). Items and Rules stay plain lists. The owner's check is S11 in `Test-plan.md`. Built by a cloud flow (Opus 5.5). In `wave-2`. | 2026-11-28 |
| S8 | Glossary terms are highlighted in long texts (`PLAN.md` 4.9). In every long text as it is read (plain and formatted, in Read mode and wherever it is shown read-only, also inside a Russian translation) the glossary terms and their aliases are marked with a dotted underline: whole words only, in any letter case, the longest term where two overlap, every occurrence; not inside links and code, not in the editors, not in request messages, and not a term's own name on its own page. A term without a definition is not marked. The definition opens in a small popover on hover, on keyboard focus and on a tap, and closes on leaving, a tap elsewhere or Escape (`web/src/components/TermPopover.tsx`); a Russian reader sees the Russian form of the term above it. Sheet labels that are terms use the same popover instead of the browser tooltip. One matcher is built per glossary (`web/src/glossary-match.ts`); formatted text is rebuilt node by node as elements, never as an HTML string (`GlossaryText.tsx`). Found and fixed on the server: `entity.glossary` sent a term's definition and aliases straight from the stored values; it now sends them only when the viewer may see those fields. One server test in `server/test/phase1.test.ts`, browser test `e2e/w2-s8-glossary-terms.spec.ts`, `e2e/phase1.spec.ts` adjusted to the popover. The owner's check is S8 in `Test-plan.md`. Built by a cloud flow (Opus 5.5). In `wave-2`. | 2026-11-28 |
| V7 | Artwork carousel on the login page (`PLAN.md` 11.5). The DM of a System uploads pictures for the login page on a "Login page pictures" card of the Data tab (`web/src/components/LoginPictures.tsx`): PNG, JPEG, WebP or GIF up to 8 MB, at most 20 per System, each with a title of up to 120 characters; the title can be changed, the order moved, a picture removed (row and file). They are the only pictures served without a login, kept apart from every other upload: their own table `login_pictures` (table migration 0007), their own folder `server\data\login-pictures`, and their own routes in `server/src/login-pictures.ts`. Without a login a visitor gets the list (id and title only, nothing of the System or the uploader) and a picture at `/api/login-picture/<id>`, which serves only ids of that table; entity pictures and request pictures stay behind the login, and their ids answer "not found" there. A player or an outsider who tries to manage them gets "not found". The login and invite pages (`LoginCarousel.tsx`) show the pictures of all Systems on the server behind the card, each for eight seconds with a soft fade (none with reduced motion), the title in a corner, a dark veil over the picture, starting at a random one; without pictures the page is the stone texture as before. `npm run backup`, the nightly copy and `npm run dev:copy` carry the new folder; the README says so. Not in the export and import of a System (new task V11). 8 server tests in `server/test/login-pictures.test.ts`, browser test `e2e/w2-v7-login-carousel.spec.ts`. Fixed at the merge: the backup test left its database open, so its folder could not be removed on Windows. The owner's check is V7 in `Test-plan.md`. Built by a cloud flow (Fable 5.2). In `wave-2`. | 2026-11-28 |
| S9 | Bulk translation (`PLAN.md` 4.10). A new router `translation` (`server/src/routers/translation.ts`), DM only: `exportFile` returns one JSON file with a header (format `anybrew-translation`, version 1, the System), a line of instructions for the translator, the Glossary, and every long text of every entry that is not deleted, whose English is not empty and whose Russian is missing or outdated, with an empty `ru` to fill in; fields of modules and of custom sections count. A text whose English was last written by a player is left out. `importFile` checks the whole file first (format, version, the System it was made for) and refuses it with nothing written; then each filled entry is stored through the same code as a translation written on the page (`cleanTranslation`, `writeTranslation` in `entity.ts`: rich text cleaned, a change log entry), with the file's English as its source, so a text whose English changed since the export arrives marked outdated. Skipped and counted: left empty, entry or field gone, of another System, same Russian already stored. A "Translation" card on the Data tab (`web/src/components/TranslationCard.tsx`) says how many texts wait, downloads the file, imports it and shows the summary. A player gets FORBIDDEN, an outsider NOT_FOUND. 5 server tests in `server/test/bulk-translation.test.ts`, browser test `e2e/w2-s9-bulk-translation.spec.ts`; the export and restore browser tests now name the Import card's file field. The owner's check is S9 in `Test-plan.md`. New task: S12. Built by a cloud flow (Opus 5.5, 6 minutes). In `wave-2`. | 2026-11-28 |
| C3 | The talent tree is drawn as a graph (`web/src/components/TalentGraph.tsx`, used by `TalentTree.tsx`): one node per talent with name, cost and type, a line from every prerequisite to the talent that needs it, rows by tier from the lowest (a talent without a tier sits below its prerequisites). The state shows by colour and by shape: a filled tick for taken, a ring for available, a padlock and a dashed outline for locked. A talent that needs "any N talents of this tree" has an "any N" mark, one whose prerequisite is in another tree an "other tree" mark. A node is a button, also by keyboard; choosing it opens the talent's full card under the graph with the same Take, Untake and Contract level controls. The All / Taken / Available filter fades the other nodes instead of hiding them. The cards stay as a second view behind a "Graph / Cards" switch, remembered per browser (`talent-view`); the graph is the default. A wide tree scrolls sideways inside its own box. Drawn in SVG with its own layout, no new package; no server change. Browser test `e2e/w2-c3-talent-graph.spec.ts` (DM, the owner on a phone); one step added in `e2e/phase1.spec.ts`. The owner's check is C3 in `Test-plan.md`. Built by a cloud flow (Opus 5.5). In `wave-2`. | 2026-11-28 |
| F9 | The old "Category" values of features are deleted: schema change version 1 in `server/src/schemas/versions.ts`, the first real entry of the list, a `remove` of `category` on the type `feature`. A System at version 0 loses the value, its audience override and its translation at the next server start (after the usual safety copy of the database), and an older export file loses them at import; `ftype`, `class` and every other value stay, and other types are not touched. The schema check (`fingerprint.ts`) now accepts a `remove` of an id that is already retired, and still refuses an unknown id; `category` stays retired. The versioning tests start from an empty list, and the guard test uses the real one. 4 server tests in `server/test/category-values.test.ts`, one more in `schema-versioning.test.ts`. No check by hand for the owner: the value was shown nowhere. Built by a cloud flow (Sonnet 5.5, 103 seconds). In `wave-2`. | 2026-11-28 |
| A1 | Hosting account and domain, started on the owner's word of 2026-11-27, ahead of the structure (`PLAN.md` section 7). The address is `anybrew.quest`, bought at Namecheap for two years (auto-renew on, domain privacy on). A Hetzner Cloud account with the project "AnyBrew" and a Read & Write API token, saved in `X:\Campaign Manager\misc\hetzner-token.txt` (outside the repository) and checked against the API. Claude created the empty DNS zone `anybrew.quest` in the project; the owner set the domain's nameservers at Namecheap to Hetzner's (`hydrogen.ns.hetzner.com`, `oxygen.ns.hetzner.com`, `helium.ns.hetzner.de`), confirmed by public DNS lookups. No server exists yet; F1 creates it. | 2026-11-28 |
| F20 | "Import as a copy" is limited to someone who runs a System on the server, like Restore and like creating an empty System (owner's decision, 2026-11-28). `importSystem` in `server/src/routers/system.ts` refuses both kinds of import before anything is written; the JSON import and the ZIP route share the check (the ZIP route answers 403, "Only a DM can import a System"). The web app needed no change: the Data tab is shown to a DM only, so this closes the way around the app, not a button. No other way for a player to make a System was found. Two server tests (`restore.test.ts`, `archive.test.ts`). No check by hand for the owner: a player has no screen for it. Built by a cloud flow (Sonnet 5.5, 92 seconds). In `wave-2`. | 2026-11-28 |
| F15 | Check of migration numbering: `npm run migrations:check -w server` (`server/src/migration-check.ts`), also a step in CI. It fails when the table migrations in `server/drizzle` are not consecutive, a number repeats, or the `.sql` files, the journal and the snapshots do not agree; when the schema change versions in `versions.ts` are not consecutive; and when the branch does not continue `origin/main` (something of `main` changed or missing, a new entry not after its last). A branch behind `main` fails until it is brought up to date. 19 server tests in `server/test/migration-check.test.ts`. Built by a cloud flow (Sonnet 5.5, 2.5 minutes); found in the review on the PC and fixed: the check did not run on Windows. In `wave-2`. | 2026-11-28 |
| F19 | Server tests no longer write to the system temp folder on drive C:. The four tests (`archive`, `character-ux`, `live-guard`, `schema-versioning`) make their folders through one helper, `server/test/tmp.ts`, in `server\data\test-tmp`, on the PC and in CI alike (decided in the session instead of `X:\Campaign Manager\tmp`: it needs no setting per machine and stays on X:). Built by a cloud flow (Haiku 5.5, 74 seconds), the first to push its branch. In `wave-2`. | 2026-11-28 |
| A14 | The Claude GitHub App is installed for `MKoloskov/anybrew` by the owner, so cloud flows can push their branches. Asked for by the cloud test of 2026-11-27, whose push was refused. | 2026-11-28 |
| U4b | Player Requests, step 2, pictures in messages (`PLAN.md` 10.4). Up to 10 pictures per message (PNG, JPEG, WebP, GIF, 8 MB each), added with a button, dropped or pasted; they go to the server when the message is sent, are shown under its text and open large with the gallery's view (`PictureViewer` in `web/src/components/Gallery.tsx`). A message may be pictures without text. Table `request_files` (migration 0006); upload at `/api/request-upload` for members of the System, the picture belongs to no message and is served to nobody until `request.create` or `request.reply` attaches it (only the sender's own, of this System, each once); read at `/api/request-file/<id>`, only for the request's player and the DMs, never at the address of entity pictures. An account may have 20 unsent pictures waiting; its unsent ones older than a day are removed with its next upload. Part of the ZIP export and of both kinds of import: a copy gives new ids, a restore keeps them and refuses when one is on the server; a request that is left out writes no picture; a JSON file brings the messages without pictures. 19 server tests in `server/test/request-pictures.test.ts`, a second browser test in `e2e/u4-requests.spec.ts`. Built on the branch `u4b-request-pictures`, merged into `main` on the owner's word; the owner's check is U4d in `Test-plan.md`. | 2026-11-27 |
| F17 | Import that keeps ids, "Restore", next to "Import as a copy" (a choice on the Data tab; `mode` on `system.import` and `/api/import?mode=restore`; `importSystem` in `server/src/routers/system.ts`). The System, campaigns, parties, entries, links, requests, messages and pictures keep their ids, and the System its creation date. Refused with nothing written when the server holds the System or any single object of the file (the message names the System in the way), when a different picture file with the same id is on disk, or when the ids of the file are damaged or repeated. Only someone who runs a System on the server may restore. People: an account with the same id, or else the same login name, is taken as the same person; a missing member account is made again under its old id without a password (nobody can log in to it), marked "No password yet" for the DM on the People tab, who sets one, for a DM account made this way too. 10 server tests in `server/test/restore.test.ts` (their temporary files go to `server\data\test-tmp`), browser test `e2e/y-restore.spec.ts`. Found and fixed: a picture brought in by an import kept the uploader id of the file. No database change. Built on the branch `f17-restore-import`, merged into `main` on the owner's word. | 2026-11-27 |
| F21 | Wave 1 merge finished on the owner's word: `wave-1-foundation` squash-merged into `main`, `main` pushed to GitHub, the branch deleted on the PC and on GitHub. The F17 branch was merged and deleted the same way. | 2026-11-27 |
| F18 | First CI run on GitHub: the browser tests failed on Linux because Playwright loads its config in every worker and each load removed the e2e run folders, the running server's own folder too (Linux deletes open files), so every picture upload failed. Only the first load now picks and cleans the run folder (`ANYBREW_E2E_RUN`). The actions moved to v5 (Node 24). The run on `wave-1-foundation` is green in 1m37s. GitHub CLI 2.106.0 installed in `X:\Campaign Manager\tools\gh`, signed in, settings in `tools\gh-config` (pass `GH_CONFIG_DIR`). | 2026-11-27 |
| F8 | Nightly backup on the owner's PC: `npm run backup:copy` (`server/src/backup-copy.ts`) writes a backup and copies the database copies and `backups\uploads` to `X:\Campaign Manager\backups`, only what is new, keeping the newest 30 copies, with a line per run in `backup-log.txt`; the Windows scheduled task "AnyBrew nightly backup" runs it at 03:00 or at the next chance, set up by `scripts\install-backup-task.ps1`; installed and run once with success. `backup.ts` now exports `writeBackup` and `pruneCopies`. | 2026-11-27 |
| F11 | CI on GitHub Actions (`.github/workflows/ci.yml`), on every push and pull request: `npm ci`, type check of server and web (new root command `npm run typecheck`), server tests, `schema:check`, Playwright browser tests in Chromium; the browser test report is kept for 7 days when a run fails. A newer push cancels the older run. All checks pass on this PC; the first run on GitHub is F18. | 2026-11-27 |
| F13 | Branch rules in `CLAUDE.md` (Rule 4) and in the README ("Working on a branch"): one branch per task from the latest `main`, named after the task; work and fixes stay on it; squash merge into `main` only on the owner's word; then the branch is deleted. Also `CLAUDE.md` Rule 5: nothing is stored on drives C: or D:. | 2026-11-27 |
| F14 | A branch on a copy of the data: `npm run dev:copy` (`server/src/dev-copy.ts`) copies the live database and pictures once into `server\data\branches\<branch>\` and runs the app on it at port 5174 (server 3002), next to the live app; `-- --fresh` makes a new copy. `openDb` refuses the live database from any branch but `main`, a detached HEAD included (`server/src/db/live-guard.ts`; off in production and with `ANYBREW_ALLOW_LIVE_DB=1`); 5 server tests in `server/test/live-guard.test.ts`. The vite proxy follows `API_PORT`. Found and fixed on the way: the browser tests kept their database in `server\data` and so wrote pictures into the live uploads folder; each run now has its own folder `server\data\e2e\run-<time>\`. | 2026-11-27 |
| U4a | Player Requests, step 1, the threads (`PLAN.md` 10.4): `requests` and `request_messages` tables (migration 0004); router `server/src/routers/request.ts` (list, waiting, get, create, reply, resolve, reopen, remove); rich-text messages cleaned on the server, nothing edited after sending; a player starts a request, the DM starts one addressed to a chosen player; only the DM resolves, reopens and deletes; a "Requests" tab for everyone with the count of requests that wait for the reader (on a phone the count sits on the icon); Open and Archive folders; another player gets "not found"; requests of a removed player stay for the DM as "former member" and no longer count; part of the JSON and ZIP export and import (left out when the player has no account on the server; message text cleaned again); 14 server tests in `server/test/requests.test.ts`, browser test `e2e/u4-requests.spec.ts`. | 2026-11-18 |
| V4 | DM-only style (`PLAN.md` section 11.9): for the DM, a faint brass tint, a dashed brass outline and a "who can see it" chip on what players cannot see: list rows (Notes, Spells, Items, Rules, Glossary, Features table and folders), character cards, the name line of a page, sections and fields, and the rows of features, spells and items on a character sheet. On a character only what its own player cannot see is marked; a part opened to other players gets the quiet "Also seen by" chip. While reading the chip is a label, in Edit it is the button that opens the choice (the amber eye button is gone). The server sends the audience with list rows, links and class features to the DM only; server test in `server/test/visibility.test.ts`, browser test `e2e/v4-dm-only.spec.ts` (DM, and a player on a phone who gets no chip, no tint and no audience). New files `web/src/components/Visibility.tsx`; styles `.chip`, `.secret`, `.secret-row` in `web/src/index.css`. | 2026-11-18 |
| V6 | Owner check after V2, V9 and V3 (look, Read / Edit modes, tab icons, login page): done by the owner. | 2026-11-18 |
| U3c | Owner check of U3, the focused character sheet (both steps): done by the owner. | 2026-11-18 |
| F5 | Schema versioning: it did not exist, so it was built (`PLAN.md` section 6). A schema version per System; a list of schema changes in `server/src/schemas/versions.ts` (rename, remove, move, convert, modules, stated change of default audience) that carries values, audience overrides, translations, pictures and the change log along; run on server start after a safety copy of the database, and on import of an older export; newer data is refused. A snapshot of all ids (`snapshot.json`) and a guard test that fails when a schema changes without the matching entry; commands `schema:check`, `schema:accept`, `schema:audit`. A change that a removed field made can no longer be undone from the history. Found and fixed: group and field both named `progression`. 20 server tests in `server/test/schema-versioning.test.ts`. | 2026-11-18 |
| U3b | Focused character sheet, step 2: compact header above every page (main portrait in its brass frame or the first letter, name, the quiet line, a d20 divider); Home first version in Read mode (class and level, tiles for Level, AC, HP, Initiative, Proficiency, the six abilities, tags; Home is left out of the search counts); Preview first version (main portrait large, Allegiance, Race, Open Character History); the gallery screen on Basic Info (framed grid, main marked, large view with arrows and Escape, make main and remove in the view, several pictures at once or dropped, "n of 30"); numbers in the text font because Marcellus SC draws 0 like O; browser test `e2e/u3-sheet-pages.spec.ts` extended. | 2026-11-18 |
| U3a | Focused character sheet, step 1: "← Characters" in place of the site navigation inside a sheet; right-hand page menu (a drop-down on a phone) with only the pages the viewer has (another player: Preview only); an address per page (`/s/<system>/characters/<id>/<page>`), unknown or hidden pages fall back to Home or Preview; every page opens in Read; features split onto Class / Subclass / Hero Abilities, items on Inventory, spells on Spells Known, each "+ Add" offering only what belongs on that page; "Sheet settings" (who can see it, owner, kind, campaigns, modules, custom sections, history, delete) at the bottom of Basic Info; search counts per page in the menu; a new character opens on Basic Info; browser tests rewritten, new `e2e/u3-sheet-pages.spec.ts`. | 2026-11-18 |
| F3 | Pictures in the backup and the export: `npm run backup` also copies new pictures into one shared `backups\uploads` folder (never pruned, so every database copy finds its pictures); the Data tab exports a ZIP (`export.json` plus `pictures/`) with every picture of the System, replaced ones included for undo, or a plain JSON file with "Include pictures" unticked; a ZIP import gives pictures new ids and writes them to disk, old JSON files still import; routes in `server/src/archive.ts`; 10 server tests in `server/test/archive.test.ts`, browser test `e2e/x-export-pictures.spec.ts`. | 2026-11-18 |
| F4 | Commit the work to git: done by the owner; only fresh changes are uncommitted. From now on a commit is offered after each Summary update (`CLAUDE.md`, Rule 3). | 2026-11-18 |
| A10 | Stone-texture login page: fine for now (`PLAN.md` section 11.7, question 3). | 2026-11-18 |
| V3 | Section icons on the nine tabs, from the Lucide icon package `lucide-react` (`web/src/components/Icons.tsx`); on a phone the labels drop, the icons stay on one line and the label is the tooltip; d20 beside the System name and above empty lists (section lists and the character list); login, setup and invite pages on a dark stone texture, same in both modes, with a brass-framed card and the d20 logo; browser test `e2e/v3-look.spec.ts`. | 2026-11-18 |
| U2 | Character list page: full-width cards (main portrait in a brass frame or the first letter, bilingual name, allegiance, the DM's card fields), All / PC / NPC / Aux tabs with counts that follow the other filters, tag chips (all ticked tags must match), campaign filter, name search, "Reset filters"; PC, then NPC, then Aux, alphabetical inside each; tab, tags, campaign and search kept per viewer in the browser; "Card fields…" panel for the DM on the list; folders removed; a card opens the sheet on its own page with "← Characters"; browser test `e2e/u2-character-list.spec.ts` (DM, owner, other player, other campaign). | 2026-11-18 |
| U1 | Server side of the character UX rework: 16 sheet pages in the schema, groups filed onto them with unchanged field ids, Background, Tags (DM edits), Allegiance label, Progression History, Attacks and Combat modifiers, portrait gallery with a main portrait, card field choice on the System, card values in the character list, everything except the Preview closed to other players (sheet, links, class details, "who has this"); a picture is served only while a visible field holds it; 18 new server tests in `server/test/character-ux.test.ts`. | 2026-11-18 |
| A8 | Answer the 9 open questions on the character UX rework (PLAN.md section 10.7). | 2026-11-17 |
| A11 | Choose the font for Russian headings: Spectral SC (PLAN.md section 11.3). | 2026-11-18 |
| V9 | Read and Edit modes on every entity page (PLAN.md section 11.8): Read by default with plain text and empty fields hidden, Edit / Done button, counters usable while reading, a new page opens in Edit; browser test `e2e/read-mode.spec.ts`. | 2026-11-18 |
| V2 | Slate & Brass restyle: colour tokens for both modes in `web/src/index.css`, every component off raw `stone` / `sky` colours, Source Sans 3, Marcellus SC and Spectral SC (Russian letters) served from our server, 3 / 4 px corners, dark top bar with brass tab underline, brass line on sheet groups, icon on the "translation outdated" mark; browser tests in `e2e/theme.spec.ts`. | 2026-11-18 |
| V8 | Owner check of V1: the drop-down switch is fine. | 2026-11-18 |
| V1 | Light / dark switch: System, Light, Dark in the header, kept per device; mode set before the app loads; Tailwind `dark:` driven by `data-theme`; browser test `e2e/theme.spec.ts`. | 2026-11-18 |
| A9 | Choose a design direction: Slate & Brass, with every small touch except a colour per System (PLAN.md section 11). | 2026-11-17 |

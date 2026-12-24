# AnyBrew Campaign Manager — Summary

Last updated: 2026-12-24. The project's rules now live in `anybrew\Project rules.md`, a copy of the owner's personal project rules of 2026-12-21 with this project's values, additions and overrides; `CLAUDE.md` only points to it (2026-12-24). The app is hosted at https://anybrew.quest and people use it; the site is the master of the data and the owner's PC holds nightly copies. Rounds A and B of wave 3 are in `main` and on the site since 2026-12-05, with the security fixes: class abilities taken by hand, live updates, the DM summary table, and the owner's designed sheet pages Preview, Combat, Spells Known with Memorization and Progression History by date, giving a character to a player, and limited uses with rests. The owner checked them on a test site first, and every account and entry came through the upgrade unchanged. A new version now goes to the site through a deployment that copies the database, checks the result and goes back by itself on a failure (F16). The Home page by the owner's design (U6) is built and in `main` since 2026-12-05, not on the site yet; the rest of round C comes next. A commit is offered after each Summary update.
A short picture of the project as it stands. The full plan and every decision are in `PLAN.md`; open work is in `TODOs.md`; the full plan of class abilities and handbooks is in `Class-abilities-plan.md`; the decisions on process and infrastructure are in `Teuz_plan.md`; how to run the app is in `..\README.md`.

## What it is

A campaign manager for homebrew settings and custom rule systems, used in the browser on PCs, tablets and phones.
It is for the owner's own groups only (about 5 to 15 accounts), not a public product.
Claude writes the code. The owner tests behaviour and does not read code, so automated tests carry the review.

## Where things are

| Place | What is in it |
|---|---|
| `X:\Campaign Manager\anybrew` | The app: `server\` (API, database, visibility filter), `web\` (browser app), `e2e\` (browser tests). |
| `anybrew\Project rules.md` | The rules every session follows: the owner's personal project rules with this project's values filled in, and its own additions and overrides. `anybrew\CLAUDE.md` and `X:\Campaign Manager\CLAUDE.md` only point to it. |
| `anybrew\website docs` | `PLAN.md`, this summary, `TODOs.md`, `Test-plan.md` (the owner's checks of what is built, with their steps), `Class-abilities-plan.md`, `Teuz_plan.md`, and the prompts of the cloud flows in `flows`. How a session runs a round of parallel cloud flows is `PLAN.md` section 14. |
| https://anybrew.quest | The live app and the master of the data: one Hetzner Cloud server (project "AnyBrew") with the app and Caddy as two Docker containers, the data in `/srv/anybrew/data`, the database copies made before each deployment in `/srv/anybrew/pre-release`. When switched on, a test site runs beside it at https://test.anybrew.quest on a copy of the data (`scripts\test-site.ps1`). |
| `anybrew\server\data` | The PC's own copy of the data, used for development: the database `anybrew.db`, uploaded pictures in `uploads`, backups in `backups` (database copies, their pictures in `backups\uploads`, and the copies made before a schema change, `before-schema-…`). Also the data copies of branches in `branches\<branch>` and the throwaway data of browser test runs in `e2e`. |
| `X:\Campaign Manager\backups` | The nightly copy of the PC's backups, outside the repository, with `backup-log.txt`. In its folder `site`: the copies of the site's database and pictures made by `scripts\pull-data.ps1`, with `site-backup-log.txt`. |
| `X:\!Claude\tools` | The GitHub CLI (`gh\bin\gh.exe`), signed in to the owner's GitHub account, with its settings in `gh-config`; shared by all projects since 2026-12-19 (before: `X:\Campaign Manager\tools`). Claude uses it to read CI runs and their logs. |
| `X:\Campaign Manager\misc` | Secrets outside the repository: the Hetzner API token (`hetzner-token.txt`), the key to the server and its SSH settings. Never copied into the repository or a chat. |
| `X:\Campaign Manager\tmp` | Temporary files of the sessions. Nothing is stored on drives C: or D: (`Project rules.md` part 9). |
| `X:\Campaign Manager\Chronica Exports` | The 15 Chronica JSON exports, the two English-name lists and the import report. |
| `X:\Campaign Manager\Rules imports` | Class files converted from PDF handbooks (now: `Alternate Wizard.class.json`); the PDFs themselves are in its folder `PDFs`. |
| `X:\Abyss\D&D Faerun Reboot` | The Obsidian vault: still the master copy for rules, spells and Elara's talent note. |

## How it is built

- **System** is the top-level container: one rule set with all its content. Nothing is shared between Systems.
- **Campaign** is a filter inside a System: a group of players and a tag on content. Content filed under a campaign is closed to players of other campaigns. Rules, items and spells belong to no campaign.
- **Roles:** DM (sees and edits everything in the System) and player (owns their characters).
- **Everything is an entity** of some type with a schema of groups and fields. Characters, NPCs, items, spells, features, rules and notes share the same storage, sheet, search and visibility code. Relations (owns, knows, has) are links, not copies.
- **Visibility** is set on an entity, a group or a field (DM only, chosen players, chosen parties, all) and is enforced on the server: hidden data is never sent to the browser.
- **A character is closed to other players except its Preview.** A player who may see someone else's character receives the main portrait, name, allegiance, race, Open Character History and the kind (PC, NPC, Aux). Everything else, including its features, spells, items and classes, goes to the owner and the DM. The DM can open a single section or field on one character.
- **Character list:** a page of cards with All / PC / NPC / Aux tabs, tag chips, the campaign filter and a name search; PCs first, then NPCs, then Aux, alphabetical inside each. A card opens the character's sheet on its own page.
- **Character sheet:** 17 pages with a menu on the right (a drop-down on a phone) and an address per page. Each viewer has only the pages they may see: the DM all 17, the owner all but DM Secrets, another player only the Preview. Inside a sheet the site navigation gives way to one "← Characters" button.
- **Player Requests** are not entities: a request is a thread between one player and the DMs of a System, in its own tables. The server sends a request, and the pictures of its messages, only to its player and to the DMs.
- **Change log:** every field edit is recorded with who, when, old and new value, and the DM can undo it.
- **Bilingual:** English is the source. A Russian reader sees "English (Russian)" for names and labels, and full Russian translations of long texts. The app's own buttons stay English.
- **Login:** invite link plus password, no email service. The DM resets passwords.
- **Stack:** TypeScript everywhere. React, Vite and Tailwind in the browser; Node.js with Fastify, tRPC and Zod on the server; SQLite in one file with Drizzle; Vitest and Playwright for tests. Hosting: one VPS at Hetzner Cloud with Docker and Caddy, at `anybrew.quest`.

## What is done

**Phase 0, Foundation — built and hosted.**
Accounts by invite link, Systems with a switcher, roles, campaigns with their wall, parties, entity and link storage, change log with undo, the server-side visibility filter with tests, export and import of a whole System, a backup command.
- **Pictures in the backup and the export (F3, 2026-11-18).** `npm run backup` copies the database and every new picture into one shared `backups\uploads` folder that is never pruned, so every database copy finds its pictures. The Data tab exports a ZIP file with the System and all its pictures (replaced ones too, so an undo still finds them), or a plain JSON file with "Include pictures" unticked. Importing a ZIP creates a new System with its pictures under new ids; old JSON files still import, without pictures. Only the DM can export.
- **Two kinds of import (F17, 2026-11-27).** The Data tab offers "Import as a copy" (a new System beside the others, with new ids and page addresses, as before) and "Restore": the same System again with every id kept, for a server that does not hold it, such as the move to the VPS. A restore is refused, with nothing written, when the server already holds the System or any single part of the file; the message names the System in the way. Only someone who runs a System on the server may restore. People come back too: an account with the same login name on the server is taken as the same person, and a missing member account is made again under its old id without a password. Nobody can log in to such an account until the DM sets a password on the People tab, where it is marked "No password yet". The export file holds no passwords. On the owner's PC a restore of the live System is always refused, because the System is there.
- **Schema versioning (F5, 2026-11-18).** Every System records the version of the schemas its data fits. A numbered list of schema changes (`server\src\schemas\versions.ts`) carries stored data along when a schema changes: values, audience overrides, translations, pictures and the change log follow a renamed, removed, moved or converted field. It runs on server start, after a full copy of the database to `backups\before-schema-v<n>-<time>.db`, and on import of an older export; data from a newer version of the app is refused. A schema change never shows a field to more people than before, and a change of who sees a field by default must be stated on purpose. A server test compares the schemas with an accepted snapshot of every id (`snapshot.json`) and fails, with the lines to write, when a schema changed without the matching entry. The live System is at version 0, the schemas of 2026-11-18.
- **Nightly backup on the owner's PC (F8, 2026-11-27).** The Windows scheduled task "AnyBrew nightly backup" runs `npm run backup:copy` every night at 03:00, or at the next chance if the PC was off. It writes a backup and copies the database copies and pictures to `X:\Campaign Manager\backups`, only what is new, keeping the newest 30 copies, and adds a line to `backup-log.txt`. That folder is on the same drive X: as the live data: it guards against a broken database or a mistake, not against a failed drive. The task is set up, changed or removed with `scripts\install-backup-task.ps1`.
- **Imports are for someone who runs a System (F20, 2026-11-28, in `wave-2`).** "Import as a copy" is refused, like Restore and like creating an empty System, for an account that is DM of no System, before anything is written. The Data tab was already shown to a DM only; this closes the way around the app.
- **The hosted site (F1, 2026-11-28; in `main` since 2026-12-04).** The app runs at https://anybrew.quest (`www` redirects there) on one Hetzner Cloud server made through the Hetzner API (`scripts\create-server.ps1`): the app and Caddy, which provides HTTPS, as two Docker containers; login to the server by key only. Deployment runs from the owner's PC only, with `scripts\deploy.ps1`.
- **The site is the master of the data (owner, 2026-12-04; F26).** People have accounts there and content is entered there. `scripts\pull-data.ps1` copies the site's database and pictures to `X:\Campaign Manager\backups\site` without changing anything on the site; a nightly scheduled task for it is prepared (`-Install`). `scripts\push-data.ps1`, which replaces the site's data with the PC's, now refuses without `-OverwriteTheMaster` and first pulls what it would replace.
- **A deployment that keeps the data safe (F16, main part, 2026-12-05).** `scripts\deploy.ps1` takes the branch `main` only. It builds the image while the old version runs, copies the site's data to the PC, stops the app, copies the database as it stands to `/srv/anybrew/pre-release` (the newest 5 are kept), and starts the new version, whose table migrations and schema changes run at that start. Then it checks that the app answers, that the counts of accounts, memberships, entries, links and logged changes are the same as before, and that the schema audit is clean. On a failed check the copy and the version before go back by themselves. The site is away for some seconds.
- **The test site (2026-12-05).** `scripts\test-site.ps1 -Up` starts a second app on the server at https://test.anybrew.quest, on a fresh copy of the live data, with the version to be tried; `-Down` stops it and deletes the copy. It is closed by a key of its own in front of the login: a link with the key, printed by `-Up` and kept on the server only. The owner checks a wave there from any device, and `deploy.ps1 -TestSite` tries the deployment steps there first. It is switched off now.
Missing: a backup to storage off both the server and the PC (F2, put off by the owner), and of F16 the `release` branch and the migrations as a step of their own.

**Phase 1, Character sheets — complete.**
- Character sheet built from the Chronica stat groups, with formulas, tick boxes, pools, lists and tables; sheet search; custom sections and fields on a single character.
- Characters are PC, NPC or Aux, listed by campaign and then by kind.
- Sheet modules: Spellcasting, Sorcery, Class stats, Masks, Supplies, Talent tree.
- Talent tree for Elara, loaded from the Obsidian note and shown as cards per tree with taken, available and locked talents and the points spent.
- Rules section. A rules table can feed the sheets: the Proficiency Bonus comes from its table.
- Classes: a rules document marked "Class" with hit die, proficiencies, subclasses and class table. A class is imported from a class file through a review screen, or made by hand. A character has a list of classes with subclass and level, which sets Level, Hit Dice and first-class proficiencies and lists the class features.
- Features section as a searchable, filterable table with a folder view.
- First small versions of the Spells and Items sections, and a panel on the sheet listing a character's features, spells and items.
- Russian reading language, translations written by the DM in the sheet, "not translated" and "outdated" marks.
- Glossary section with definitions on hover over sheet labels.
- Portrait upload, rich text with clean-up on the server.

**Look and theme, Slate & Brass — built 2026-11-18, checked by the owner (V6)** (`PLAN.md` section 11, tasks V1, V2, V3, V4, V9).
- A Light / Dark / System switch in the header, kept per device; the page opens in the right mode without a flash.
- Slate greys with a brass accent, as named colours for both modes; a dark top bar with a brass line and a brass underline on the active tab; a brass line on sheet groups; small corners.
- Fonts served from our own server: Source Sans 3 for text, Marcellus SC for names and headings, Spectral SC for the Russian letters in headings.
- Read and Edit modes on every entity page: a page opens for reading (plain text, empty fields hidden); the Edit button opens the full editor and becomes Done. Counters (tick boxes, pips, pools, talent picks) stay usable while reading. A new page opens in Edit.
- Section icons on the tabs (on a phone only the icons stay), a thin d20 as the logo mark and in empty lists, and a login page with a dark stone texture and a brass-framed card.
- DM-only style (V4, `PLAN.md` section 11.9). For the DM, what players cannot see has a faint brass tint, a dashed brass outline and a chip saying who can see it ("DM only", "Anna (owner)", "Party 2"): list rows, character cards, the name line of a page, sections and fields, and the rows of features, spells and items on a character sheet. On a character only what its own player cannot see is marked; a part opened to other players has a quiet "Also seen by" chip. While reading the chip is a label; in Edit it is the button that opens the choice. A player's browser receives no audience, so players see no chip and no tint.

**Character UX rework, server step (U1) — built 2026-11-18.**
- The character sheet is divided into 16 pages in its schema; every section is filed on a page, and field ids did not change. The Combat page shows AC, HP, hit dice and initiative, which stay stored in Secondary Stats.
- New fields: Background, Tags (only the DM edits them), a Progression History table, an Attacks table, Combat modifiers. Faction is now labelled Allegiance.
- Portrait gallery: up to 30 pictures per character, one of them the main portrait. A picture is served only while a field the viewer may see holds it.
- The DM's choice of card fields is stored on the System and travels with the export. The character list sends the card values of each character, only from fields the viewer may see.
- 18 server tests cover these rules as DM, owner and other player.

**Character list (U2) — built 2026-11-18.**
- "Characters" is a full-width page of cards: main portrait in a thin brass frame (or the first letter of the name), the name in both languages, allegiance, and the further fields the DM ticks under "Card fields…" (race, class, level, kind, status, disposition, owner, campaign, tags), one choice for everyone.
- Tabs All / PC / NPC / Aux with counts that follow the other filters; tag chips (a character must have every ticked tag); campaign filter; name search in English or Russian; "Reset filters". Each viewer's tab, tags, campaign and search are kept in their own browser.
- Order: PCs, then NPCs, then Aux, alphabetical inside each; on All each kind has a small heading. The old folders by campaign and kind are gone.
- A card opens the character's sheet (U3).
- Browser test `e2e/u2-character-list.spec.ts` covers the DM, the owner, another player of the campaign (Preview only, no tags) and a player of another campaign (sees nothing).

**Focused character sheet (U3) — built 2026-11-18, checked by the owner (U3c).**
- Inside a sheet the site navigation gives way to one "← Characters" button. A menu on the right (a drop-down on a phone) switches between the 16 pages; each page has its own address (`/s/<system>/characters/<id>/<page>`), so reload, Back and a shared link land on the same page.
- The sheet opens on Home for the owner and the DM, and on Preview for another player, who has no other page unless the DM opened a part to them. A new character opens on Basic Info, in Edit. Every page opens in Read mode, also after Edit was on for the page before.
- A header above every page: the main portrait in its brass frame (or the first letter), the name, the kind, campaign and owner line, and a d20 divider.
- Home (by the owner's design, U6; in `main`, not on the site yet): the line under the title (class and level, race, allegiance, tags); tiles for Level, Armor Class, Hit Points, Initiative, Proficiency, Speed, Passive Perception and Spell save DC; the six saving throws; six skills chosen per character by its owner or the DM with "Choose skills…", the only thing Home stores (until a choice is made, the proficient and the highest skills); "At hand", usable without Edit: Damage and Heal, spell slots with Use and Regain, hit dice, limited uses, Inspiration, Short rest, Long rest and New day; "Today" (memorized count, conditions, concentration), Attacks, Carrying and the latest progression entry, each with a link to its page. No abilities. Until it is deployed the site shows the first version (tiles, the six abilities, the tags). Preview (first version): the main portrait large, Allegiance, Race, Open Character History.
- Features are split onto Class, Subclass and Hero Abilities (a feature naming a subclass goes to Subclass, another class feature to Class, everything else to Hero); items are on Inventory, spells on Spells Known. Each "+ Add" offers only what belongs on its page.
- "Sheet settings" at the bottom of Basic Info: who can see the sheet, owner, kind, campaigns, sheet modules, custom sections, History, Delete.
- The search works across pages: the open page shows its matches, and the menu shows the count of every other page.
- The portrait gallery on Basic Info: framed pictures with the main one marked, a large view with arrow keys, "Make main" and "Remove", several pictures at once or dropped, up to 30.
- Browser test `e2e/u3-sheet-pages.spec.ts` (DM, owner on a phone, another player); the older sheet tests were rewritten for the pages.

**Player Requests, the threads (U4a) — built 2026-11-18; check closed 2026-12-04.**
- "Requests" is a tab for everyone, between Notes and People, with the count of open requests that wait for the reader: for the DM those whose last message is from the player, for the player those whose last message is from the DM. On a phone the count sits on the icon.
- A player writes a request to the DM: a subject and a message in formatted text (bold, lists, headings, quotes, tables), cleaned on the server. The DM can also start a thread, addressed to one chosen player.
- Both sides write further messages while the request is open. Nothing is changed after sending. Only the DM marks a request resolved, reopens it, or deletes it for good.
- Two folders on both sides, Open and Archive (resolved), each with its count. A resolved request has no reply box.
- A player sees only their own requests; another player gets "does not exist", also by the direct address. Every DM sees and answers all of them.
- The requests of a player removed from the System stay for the DM, marked "former member", and no longer count as waiting; the player sees them again when added back.
- Requests are part of the JSON and ZIP export and import. A request whose player has no account on the importing server is left out.
- 14 server tests in `server/test/requests.test.ts`; browser test `e2e/u4-requests.spec.ts` (DM, a player on a phone, another player).

**Player Requests, pictures in messages (U4b) — built 2026-11-27, in `main`; check closed 2026-12-04.**
- A message carries up to 10 pictures (PNG, JPEG, WebP or GIF, 8 MB each), added with the "Add pictures…" button, dropped onto the message box or pasted, such as a screenshot. They wait in the browser as small previews and go to the server when Send is pressed.
- A message may be pictures without text. Nothing is changed after sending.
- A message shows its pictures under the text in small frames; a click opens the large view of the portrait gallery, with arrows and Escape.
- Only the request's player and the DMs receive a picture. Everyone else gets "not found", also by the direct address; a picture that was uploaded and not sent is served to nobody.
- When the DM deletes a request, its pictures are no longer served; the files stay on disk until the clean-up (F7).
- An account may have 20 unsent pictures waiting; its unsent ones older than a day are removed with its next upload.
- The ZIP export holds the pictures. "Import as a copy" gives them new ids; "Restore" keeps the ids and is refused when one of them is already on the server. A request that is left out brings no pictures. A JSON file brings the messages without pictures.
- The pictures have their own table (`request_files`, table migration 0006); the live database gets it at the next start of the app.
- 19 server tests in `server/test/request-pictures.test.ts`; a second browser test in `e2e/u4-requests.spec.ts` (a player on a phone, the DM, another player).

**Wave 2, round A — built 2026-11-28 by eight cloud flows, in `main`; checked by the owner in its basics, closed 2026-12-04.**
- **Inventory on the sheet (I1).** The Inventory page lists a character's items by container, with quantity, Equipped and Attuned as counters that work in Read mode, notes, and "This copy…": an own name and own values of the item's fields for one copy, without changing the library item. Changes are logged and the DM can undo them. An own value of an item field a viewer may not see is not sent to them.
- **Spells like Features (S11).** One library browser, set up per section by data, serves Features and Spells: a sortable table, filters, search, and folders. Spells have the columns Name, Circle, Casting and Characters and folders by circle. Items and Rules stay plain lists.
- **Wiki (W1).** A "Wiki" tab with pages in a tree: a page has a summary, categories, a formatted text and DM notes, and at most one parent page. Only the DM creates pages and arranges the tree; a new page is DM-only. A page whose parent a player may not see is at the top level for that player, with no trace of the parent.
- **Talent tree as a graph (C3).** Each tree is drawn as boxes in rows by tier with lines to what they unlock; a box opens the talent's card. The cards stay behind a "Graph / Cards" switch.
- **Glossary terms in long texts (S8).** Terms and their other spellings are underlined in long texts as they are read; the definition opens on hover, focus or tap, with the Russian form for a Russian reader. A term's definition is now sent only to those who may see that field.
- **Bulk translation (S9).** The Data tab downloads every long text without a current Russian translation, with the Glossary, as one JSON file, and imports the translated file back. A text whose English changed in between arrives marked outdated.
- **Login page pictures (V7).** The DM uploads pictures for the login page on the Data tab, each with a title; the login and invite pages show them behind the card, one after the other. They are the only pictures served without a login, in their own table and folder; every other picture stays behind the login. They are in the backup, not in the export of a System.
- **Old Category values deleted (F9).** Schema change version 1, the first real one: a System moves to it at the next start, after a safety copy of the database.

**Wave 2, round B — built 2026-11-28 by eleven cloud flows, in `main`; checked by the owner in its basics, closed 2026-12-04.**
- **Inventory columns and carried weight (I2, I4).** The DM chooses which item fields the inventory shows as columns (Weight, Value, Scarcity, Type). Under the list stands the carried weight, with a subtotal per container and the encumbrance state from Strength (5, 10 and 15 times STR).
- **Side panel (I3).** An item opens beside the sheet instead of leaving it; the open panel is part of the address. It is ready for spells.
- **One-off items (I5).** The owner of a character adds an item that exists only in that inventory; the DM sees such items apart from the library and can make one a library item.
- **The 25 spell properties (S1).** A spell has the properties of the owner's Obsidian note in five groups, with a new field type for "several of a fixed list". School and "Available to" are columns, filters and folders of the Spells tab. Component and Quality exist as types for the crafting data, without a screen yet.
- **Spell lists (S3).** The DM makes named lists of spells; a spell can be in several. The Spells tab filters and files folders by list.
- **Class text and class tables (C2, C1).** The Class text of a character follows its class list. On a class document the DM maps columns of the class table to sheet fields; a level-up then sets them (spell slots first of all), and "Fill from class tables" does it on demand.
- **Story beats (W4).** A "Story" tab: beats in the DM's order with a status, a session number and the entries they involve; a new beat is DM-only. The page of an involved entry lists its beats. The tab bar scrolls sideways on a phone.
- **@mentions (W2).** Typing `@` in a formatted text offers the entries the writer may see. A mention is stored by id and sent to each reader as a link with the entry's current name, or as the plain words "[unavailable entry]" when the reader may not see it. A page lists under "Mentioned in" the entries that mention it. One new table, the index of mentions (table migration 0008).
- **Global search (W7).** A search field in the header finds a word in names and in the texts of fields, only in what the caller may see, with a piece of the text around the match and a filter by type.
- **Two fixes.** Two older tests use the shared test folder helper (F23). A table field no longer loses cells typed quickly one after another (F24, an older fault that the wave's browser tests uncovered).

**Wave 2, round C — built 2026-11-28 by six cloud flows, in `main`; checked by the owner in its basics, closed 2026-12-04.**
- **The spell table (S2).** The Spells tab filters on every structured property and shows any of them as a column. Three views are built in from the owner's `Spell Compendium.base` ("All spells", "By level", and for the DM "Drafts to assess"); the DM saves further views for the whole System.
- **Known and memorized spells (S4, U7).** The Spells Known page lists a character's spells by circle, each with a source, a note and a Memorized tick box, opened in the side panel. Spell slots have use and regain buttons; "New day" refills them, "Clear memorized" unticks the marks. Memorizing is one hand-filled "Can memorize" number with a count that warns; the rules of spells per day by class wait for the owner's design (U12).
- **Secret blocks (W3).** Whole blocks of a formatted text can be marked for the DM only or for chosen players and parties. Every formatted text that is sent, searched or indexed for a reader first passes through that reader's filter, which removes the blocks they may not read without a trace; the code cannot hand values on without it. A writer who cannot read a block does not wipe it.
- **Progression History recorded (U8).** A level-up, a class taken or dropped, a feature or spell added or removed and a talent taken or given back each write an entry with the character's total level, in a table of their own (table migration 0010). The owner and the DM add a session number and a note. Recording starts with the update; the hand-filled table stays.
- **Session logs and the campaign summary (W5).** The Story tab has the views Beats, Sessions and Summary. A session log names the beats it touched; the summary shows a campaign's overview text (written by the DM, table migration 0009), its beats by status and its last logs.
- **ESLint (F12).** `npm run lint` checks the whole repository and runs in CI.

**Chronica import — run once on 2026-11-16.**
14 characters (6 filled in, 8 nearly empty), 88 features, 32 spells, 67 items, 3 notes, 193 links. Typed totals that differ from the computed ones are kept as a Bonus on the row. Details are in `Chronica Exports\Import report.md`.

## How the work is run

**Built 2026-11-27 (Wave 1):**
- **One branch per task** (F13, `Project rules.md` part 5 and the README): made from the latest `main`, named after the task; work and fixes stay on it; it is squash-merged into `main` only on the owner's explicit word, then deleted. Wave 1 and F17 were each squash-merged into `main` on 2026-11-27 and pushed.
- **A branch runs on a copy of the data** (F14): `npm run dev:copy` copies the live database and pictures once into `server\data\branches\<branch>` and runs the app on it at http://localhost:5174, next to the live app. The server refuses to open the live database from any branch but `main`, so an unmerged migration cannot reach the live data. The browser tests also keep their own data folder now; until 2026-11-27 they wrote their pictures into the live uploads folder.
- **CI on GitHub Actions** (F11) on every push and pull request: type check of server and web, server tests, the schema check and the browser tests. The first run on GitHub found that on Linux the browser tests deleted the data folder of their own running server; that is fixed, and the branch `wave-1-foundation` is green (F18). The browser test report of a failed run can be downloaded from the run.

**Built 2026-11-28 (in `main` with wave 2):**
- **Parallel flows in the cloud** (F22, `Project rules.md` part 6). Several tasks are built at the same time, each by a cloud session on its own branch of a clone from GitHub, not on the owner's PC. A session on the PC is the coordinator: it starts each flow as a cloud routine with the task and the rules in its prompt, reads the flow's report, and reviews its branch.
- **Waves.** Finished flows are collected on a wave branch (`wave-2` for wave 2), one squash commit per task. The coordinator merges a flow into the wave without asking, when its GitHub checks are green and its changes are read and run on the PC. The owner checks the whole wave at once with `npm run dev:copy`, and the wave reaches `main` only on the owner's word.
- **What a flow cannot do.** It has no live data, no secrets and no folders outside the repository; it cannot run the browser tests (they run in CI after its push) and it never runs on Windows, so the coordinator runs every branch on the PC before the merge. Shared documents are written by the coordinator, not by flows.
- **Pushing** (`Project rules.md` 2.5 and 6.1): work done on the owner's PC is pushed only on the owner's word; a cloud session pushes its own task branch and never `main`. The Claude GitHub App is installed for the repository.
- **First results:** F19 (74 seconds), F15 (2.5 minutes) and F20 (92 seconds) ran side by side. One fault was found on the PC and fixed: the new migration check did not run on Windows.
- **Round A of wave 2:** eight flows started together and all pushed their branches within about fifteen minutes; reviewing and merging them one at a time took about an hour. Two merges needed a small fix by hand where two flows met in one file, and one test failed only on Windows (a database left open) and was fixed at the merge. New browser tests are named `w2-<task>-…` so they run after the first setup. The merged flow branches are still on GitHub: deleting them from the coordinator's session was refused by its permission check.
- **Round B of wave 2:** eleven flows. Their prompts were committed to the wave (`website docs/flows/round-b`) and each routine was told to read its file, which keeps the start of a round short. Eight were merged in the first evening; then the account's 5-hour usage limit, which the flows and the coordinator share, stopped the last three for about seven hours. Two flows needed nothing by hand, several merges needed both sides of a conflict kept, one flow was sent back for a second pass (C1), and the coordinator closed one gap between two flows that neither could see: the global search read stored mention names. Routines are limited to ten creations at a time.
- **Migration numbering check** (F15): `npm run migrations:check -w server`, also a step in CI. It fails when the table migrations or the schema change versions are not consecutive, repeat, or do not continue what `main` has. With it, several flows may change the database at once; each takes its final numbers at its merge into the wave.
- **Server tests keep their temporary folders on drive X:** (F19), in `server\data\test-tmp`.
- The project rules live inside the repository, so cloud sessions read them: since 2026-12-24 in `Project rules.md`, which `CLAUDE.md` points to.

**Decided 2026-11-21** (`Teuz_plan.md`); all built except the release workflow (F16) and branch protection (A12):
- **The stack stays.** MongoDB, Express and plain JavaScript were considered and rejected; so was AWS S3 as hosting, because the app needs a running server and pictures are handed out only after a visibility check. The VPS with Docker and Caddy stays the plan.
- **More in CI:** ESLint (F12, built). Branch protection on `main` is open (A12).
- **Hosting is set up by Claude through the provider's API** (server, DNS, deployment), with a token limited to the Hetzner project "AnyBrew", kept in `X:\Campaign Manager\misc\hetzner-token.txt`, outside the repository; the app itself gets no outward admin API.
- **Releases** (F16, not built; next on the PC): a `release` branch that only points at a checked commit of `main`, and a workflow that copies the database, migrates, validates and returns to the copy on failure (F16).
- **Ids:** every object keeps its id for life. Importing a System as a copy gives new ids on purpose; the "Restore" import keeps them (F17, built, see Phase 0).
- **If a hosting ever has no persistent disk:** attach a volume, or replicate SQLite to an S3-type storage, or move the database to a managed service through Drizzle. Not needed on a VPS.

## What is next

**Wave 3 — planned and started 2026-12-04** (`TODOs.md`, section "Wave 3"; the wave branch is `wave-3`).
- **Round A, built 2026-12-04 by seven cloud flows:** the security review of the visibility filter (F6), class abilities taken by hand (C6), live updates over WebSocket (D1), the DM summary table on the Characters page (D2), Russian names in the translation file (S12), search results for types without a tab (W8), and the Session of a progression entry filled from the session logs (U11). With all seven merged, the type check, lint, 415 server tests, the schema and migration checks and 49 browser tests pass. Their prompts are in `website docs/flows/wave-3-round-a`, their checks in `Test-plan.md`.
  - **Security review** (`Security-review.md`): every way out of the server was listed and tried as each kind of person. Nine findings were fixed; one of them was open to ordinary players (the list of session logs sent the id and name of a hidden entry mentioned in a log). The others needed a DM account or a hand-edited import file. Not fixed and now tasks: limits on logins and uploads (F27), accounts added by an import and passwords of a player of two DMs (F28, needs the owner's decision), smaller points (F29, F30). The 69 security tests fail when a new procedure is not put on their lists.
  - **Class abilities:** the automatic "from class" rows are gone. The DM adds abilities from an Add panel, one or all up to the character's level; each is logged with the class and the level gained. Only the DM adds and removes features on a character.
  - **Live updates:** an open page hears within seconds that something it shows has changed and asks for it again through the usual filtered calls; the connection itself carries no content. Without a connection the 10-second refresh stays.
  - **DM summary table:** a switch "Cards / Table" on the Characters page; the DM picks the columns, and each cell is the field itself, saved and logged as on the sheet.
- **Round B, built 2026-12-05 by six cloud flows** (the owner put the designed sheet pages ahead of all else, `PLAN.md` section 15): with all six merged, 481 server tests and 55 browser tests pass.
  - **Giving a character (U14):** Owner is the first field of Home, Basic Info and Stats, changed by the DM in Read mode; the People tab lists each player's characters with "Give a character…" and "Take back"; the Characters page has "No owner" and "Give to…"; an invite link may carry a character.
  - **Preview (U5):** the DM chooses once for the System which fields other players receive of every character; new Public title, Gender and up to 3 marked gallery pictures.
  - **Combat (U9):** conditions, exhaustion, concentration, defences, Damage / Heal / Temp; combat modifiers with a target that, while active, change the shown stat everywhere, in a colour of its own. Stored values stay as they are.
  - **Spells Known and Memorization (U12):** the full list with a "Today" tick against a limit that comes from the class's "Spells prepared" formula; a second page where spells are cast into slots, with upcast, Regain and "New day".
  - **Progression History (U13):** the Date of a session log is a real date, and an entry shows the session whose date is the latest on or before its own.
  - **Limited uses (C8):** Uses and Recharge on a feature, a counter on the character, "Short rest" and "Long rest".
- **Round C:** the Home page by the owner's design (U6) is built, ahead of the round, and in `main` since 2026-12-05, not deployed. Next: choices inside an ability (C7), saved views and bulk actions of the DM table (D3, D4).
- **Round D:** handbooks (M4).
- **On the PC, next to the wave:** Alternate Wizard again in the version 2 class file (C9), and the "2014 …" classes (C10), both on the site's data.
- **On the site since 2026-12-05.** On the owner's word `wave-3` was rebased onto `main` (which had the security fixes as a commit of its own), tried on the test site, checked there by the owner, and deployed (commit `59218d2`). The System went from schema version 1 to 4. Before and after: 5 accounts, 5 memberships, 274 entries, 194 links, 422 logged changes and the 8 open logins. The site held no session logs, combat modifiers or "Can memorize" numbers, so the conversions changed no entry. What people notice: the automatic "from class" abilities are gone from the sheets until the DM adds them with "Add all".
- On 2026-12-05 every branch on GitHub was compared with `wave-3`. All were merged except one later commit of the D1 flow, pushed after its merge; what the wave still lacked of it was taken: an answer already on its way no longer undoes an inventory counter or a spell tick just made.

**Order of work — as it stands on 2026-12-04** (`PLAN.md` section 7, `TODOs.md` section F). Hosting is done and the site is the master of the data, earlier than first planned: the owner invited people to the tech demo. So the steps that were to come "before the site becomes the master" come now: the security review (F6, done in round A) and the release workflow (F16). The off-server backup (F2) is put off on the owner's word; the nightly copy of the site to the PC stands in for it.

**Sheet pages by the owner's design — decided 2026-12-04; all built: round B, and Home (U6) on 2026-12-05** (`PLAN.md` section 15, tasks U5, U6, U9, U12 and U13; mock-ups at https://claude.ai/artifact/3BBBXkAZNgCJirbXCrbmVV).
- **Preview (U5):** new public fields (Public title, Gender, Status, Player name, up to 3 extra pictures, Class and level). The DM ticks under "Preview fields…" which of them other players receive, one choice for the whole System; a field that is not ticked is not sent.
- **Home (U6):** no abilities; a stripe of the six saving throws and a stripe of six skills chosen per character by its owner or the DM; counters at hand that work without Edit, today's state, attacks, carrying and the latest progression entry.
- **Spells (U12):** two pages. Spells Known is the full list with a "Today" tick. Memorization, a new 17th page, is today's list and the slots: casting puts a spell into a free slot of its own or a higher circle, and the slot shows what it was used on. The limit of the list comes from a "Spells prepared" formula in the class document, which the DM can change (classic 5E as the start); a tick over the limit is refused.
- **Combat (U9):** conditions, exhaustion, concentration, defences, damage and heal buttons. An active combat modifier is added into its stat, or replaces its base value (Mage Armor), and the changed stat is shown in a colour of its own with the base beside it. This changes "no automatic bonuses" for combat modifiers only.
- **Progression History (U13):** the session of an entry worked out by date from the session logs each time it is shown, in place of the number that U11 stores; it needs the Date of a session log as a real date.
- **Order:** U5, U9, U12 and U13 are built and on the site; U6 is built and in `main`, waiting for a deployment.

**Class abilities taken by hand, and handbooks — decided 2026-11-28, in wave 3** (`PLAN.md` section 13, `Class-abilities-plan.md`, tasks C6 to C10 and M4).
- A character will have a class ability only when the DM added it: an Add panel on Class Abilities and Subclass Abilities offers, per class of the character, the abilities up to its level that are not taken yet, one at a time or all at once (C6). The automatic "from class" rows of today go away. Only the DM adds and removes features on a character.
- An ability the class gives several times, such as Ability Score Improvement, is offered once per level reached.
- Choices inside an ability (C7): options are picked when the ability is added; a chosen spell or feat is a real link to the library.
- Limited uses (C8): a counter on the sheet with the recharge type, and "Short rest" and "Long rest" buttons that reset the counters.
- Alternate Wizard is converted again from its PDF (C9): today's file has one Ability Score Improvement and one Signature Spell, and lacks "Focus School".
- The old classes of the Chronica import become "2014 Wizard", "2014 Sorcerer" and so on (C10).
- A handbook (M4) is a page under Rules that lists every class, feat, spell and rule created from it, imported from one file.

**The look.** The samples are on the "AnyBrew Look Book" page (https://claude.ai/artifact/1i94FWp71kWs5kvnB3wQur). Not now: rarity colours on items (on hold) and a separate colour per System.

**Phases after that:**

| Phase | Content |
|---|---|
| 2 | Items and inventory: built in wave 2. |
| 3 | Spellbook: built in wave 2; the Memorization page and spells per day by class in wave 3 (U12). Open: the Obsidian re-import (S6), the spell conflict list (S7). |
| 4 | Wiki and campaign: built in wave 2. Open: the Obsidian import (W6). |
| 5 | DM summary table with inline edits, bulk actions and live updates: in wave 3. |
| 6 | Import screen for JSON and CSV with field mapping. |
| 7 | Later: schema builder, crafting, VTT. |

## Open points

- The site's accounts and whatever is typed there exist on the server and on the owner's PC: the scheduled task "AnyBrew nightly site copy" runs `scripts\pull-data.ps1` every night at 03:30 (installed 2026-12-05), and every deployment makes a copy first. There is no copy off both (F2).
- A table cell typed just before another, or just before leaving the page, is now and then not saved (F31). Seen once in a browser test on GitHub; the code is on the site since wave 2.
- The portrait frame in the sheet header and on every card of the Characters page becomes one upright shape, 4 to 5, whatever the picture (V12): in `main` since 2026-12-05, not on the site yet: the deploy waits for the owner's word.
- The security review of the visibility filter is done (F6) and its fixes are on the site. Still open from it: limits on logins and uploads (F27), accounts added by an import (F28), smaller points (F29, F30).
- The repository on GitHub is public by GitHub's own answer of 2026-12-04; the documents called it private. The secrets are outside it.
- 41 merged branches of waves 2 and 3, of the deployment and of the security fixes are still on GitHub, and on the PC `wave-3`, `f16-release`, `wave-3-before-rebase` (the wave as it was before the rebase), `c6-class-abilities`, `f26-pull-data` and `f6-security-fixes` with its worktree in `X:\Campaign Manager\tmp\f6-main`: deleting them from a session was refused by its permission check each time; the owner can delete them. All are inside `main`.
- The PC's own data (`server\data`) is no longer the master and is not updated from the site by itself; `npm run dev:copy` works on that older copy. The app on the PC is now wave 3 too, and upgrades that older data at its next start, after its own copy.

- Schema changes cannot yet remove or rename a whole entity type; the schema check refuses it until that is built (F10).
- Login page pictures are not part of the export of a System (V11).
- Component and Quality have no screen yet (L5).
- Decisions the coordinator or a flow took in wave 2 that the owner may overrule are listed under each task in `Test-plan.md` ("Decided by…"): among them the encumbrance thresholds, spell lists without a tab of their own, "Story" as a twelfth tab, and class values of several classes being added up.
- Branch protection on `main` (A12) is not switched on yet.
- A System cannot be deleted in the app, so a restore can be tried on the owner's PC only with an empty data folder.
- Claude Code's own data is not fully moved off drive C: yet (A13).
- A flow cannot run the browser tests; a browser test written by a flow is first run by CI on GitHub.
- Imported characters have no owners and are visible to the DM only, because the export has no player names.
- Picture files that were replaced or removed stay on disk (task F7); they are no longer served. The same goes for the pictures of deleted requests. The backup picture folders are never pruned either. Some of the files in the live uploads folder may be pictures from earlier browser test runs.
- The new Home (U6) is not on the site yet. On Home, empty values show as "–". On a phone the sticky search bar covers part of a sheet page while scrolling (U15).
- A new message in a request shows up within 10 seconds, with the regular refresh; there is no other notice, and inside a character sheet the count is not shown.
- Frozen: generating images on the site. It needs a paid OpenAI API key.

# AnyBrew Campaign Manager — Test plan

Last updated: 2026-12-24 (wave 4: the checks of rounds C and D added).
The owner's checks of what is built: what to do in the app, and what should happen. Automated tests already cover each of these; this list is for the owner's own eyes and hands.

## How to use it

- Start the app with `npm run dev` in `X:\Campaign Manager\anybrew` and open http://localhost:5173. Everything in this file is in `main`.
- The checks under "Wave 2" are best run on a copy of the data; how to open it is written there.
- For a phone, open the same address from the phone, or make the browser window narrow.
- Tick a step when it works: change `[ ]` to `[x]`. When something is wrong, write a line under the step, or tell Claude.
- A check with every step ticked is moved to "Checked" at the bottom with the date. A fault becomes a task in `TODOs.md`.
- To test as a player you need a player account: People tab, invite link, open it in a private window.

## Open checks

The checks of waves 4 and 3 are below. Everything older was closed by the owner on 2026-12-04; a fault met later becomes a task in `TODOs.md`.

## Wave 4 (on the branch `wave-4`, not in `main`)

Open the wave on a copy of the data: in `X:\Campaign Manager\anybrew`, `git checkout wave-4`, then `npm run dev:copy`, and open http://localhost:5174.

### F31 — a table saves one change at a time

- [ ] On a character, open a page with a table (Stats, the Proficiency Bonus table of a class, or Attacks). Type into three cells quickly one after another, pressing Tab between them, then reload: all three are kept.
- [ ] Type into a cell and, without leaving it, click another page of the sheet. Come back: the value is there.
- [ ] Type into a cell and close the tab at once. Open the character again: the value is there.
- [ ] Tick and untick several Combat modifiers and several boxes of a "several of a list" field quickly; after a reload the last state is kept.

Decided by the flow: every field keeps its own queue, so while a save is on its way the later changes wait and only the newest is sent; a refused save does not block the next one. The server is unchanged.

### U15 — the search bar on a phone

- [ ] On a phone (or a narrow window), open a character and scroll down: the bar "Search this character / Edit" is one thin line and covers little of the page.
- [ ] Type a search: the match counter and the arrows appear only now; a match you jump to is not hidden under the bar.
- [ ] Edit and Done still say their word. On a wide screen the bar is as before.

Decided by the flow: the search field takes the room that is left; the bar is 44 px high on a phone.

### F29 — links in a new tab, the content security policy, always HTTPS

- [ ] Write a text with an outside link (on a sheet's Description, a wiki page or a request message), save it, and click the link in Read mode: it opens in a new tab.
- [ ] A link written before this change also opens in a new tab: an old wiki page, and an old request message.
- [ ] Click a mention (`@name`) in a text: it opens in the same tab.
- [ ] On the test site (`npm run dev:copy` does not send the policy: Vite serves the page there), open the browser's developer tools, Console, and go through Home, a sheet, a wiki page, the editor, Requests (choose a picture, see its preview), Data, and the login page with its pictures: no "Refused to…" or "Content Security Policy" message.
- [ ] Light and dark mode still switch, and a reload does not flash the wrong colours.
- [ ] Live updates still work: change a number in one browser and see it in another.
- [ ] After the next deployment: `curl -sI https://anybrew.quest` shows `strict-transport-security: max-age=31536000` and `content-security-policy: …`. The same for the test site.
- [ ] Import a translation file with a line of another System's entry and one of a deleted entry: both are listed under "entry or field not found in this System, or not a long text".

Decided by the flow: texts stored before get the new-tab attributes when they are read; the theme script is a file of its own, so the policy needs no exception; no inline styles allowed; the policy is on every answer; HSTS for one year, without subdomains and preload; an id of another System counts as gone in the translation import.

### M4 — handbooks

- [ ] As the DM, on the Rules tab there is a second button, "Import a handbook file…", under "Import a class file…".
- [ ] Choose a small handbook file. Make one by hand from the example at the top of `server/src/handbooks.ts`, with one class, one feat, one spell and one rule. The review "Review the handbook file" lists Classes (with the class's abilities indented under it), Features, Spells and Rules, each marked "new", and shows "N of N entries will be imported".
- [ ] Untick one entry and the count goes down. Untick a class and its abilities become disabled.
- [ ] Press Import. The handbook's page opens with "In this handbook · N", grouped by type. Each name opens its own page.
- [ ] The spell's page (or the feat's, or the class's) shows "From the handbook" with a link back.
- [ ] In the Rules list, the handbook row says "Handbook" and the class row says "Class".
- [ ] Import the same file again: everything says "updates the existing one", and after the import nothing appears twice in the lists or on the handbook's page.
- [ ] Change one text in the file and import it again: the entry shows the new text.
- [ ] Make one entry DM-only. As a player (also on a phone), the handbook's page does not list it.
- [ ] Make the handbook DM-only. As a player, an entry's page no longer shows "From the handbook".
- [ ] Try a file with a wrong spell value, such as `"circle": "three"`. It is refused with a message that names the spell and the field, and nothing is written.
- [ ] The old "Import a class file…" still works.

Decided by the flow: the link goes from the entry to the handbook (`in_handbook`), one per entry, DM-only to make; a class, a feature, a rule and the handbook are found again by name among their own kind only, so a handbook and a class of the same name stay two documents; a feature of the file is a Feat unless it says otherwise; leaving out a class leaves out its abilities; new entries are open to everyone, as with the class import; the Rules tab has two import buttons.

### F30 and F33 — the server's set-up, a log line for a lockout

- [ ] `npm run dev:copy` on the wave branch: the app starts, you can log in, and live updates still work (open a character in two tabs, change a number in one).
- [ ] Fail a login 10 times: the window of `npm run dev:copy` shows one line about the lockout with the name and the address, and no password.
- [ ] Try an 11th time: the page says "Too many attempts", and no second line appears.

Decided by the flow: the line is written at the tenth failure; a name and an address closed by the same attempt make one line.

### F32 — npm audit fix

- [ ] `npm run dev:copy` on the wave branch starts, and a page opens and works.

Decided by the flow: `domutils` was raised too, since `npm audit fix` did it without a breaking change.

### C7 — choices inside an ability

On the wave branch with `npm run dev:copy`, as the DM unless it says otherwise.

- [ ] Features: open a class ability, press Edit. Set "Choose from" to "Its own options". A card "Options" is under the fields: add two options by name with "+ Add option". Each opens its own page, which says "An option of" with the parent.
- [ ] Open a character of that class, Class Abilities, Edit. The two options are not lines of the Add panel, and "+ Add feature" does not offer them.
- [ ] Press "+ Add" on the ability: a dialog asks for the option. Tick one, "Save choice". The option stands under the ability on the sheet and opens its page.
- [ ] Make another ability of the class with "Choose from" = "Spells of the library", given at two levels. "Add all up to level N" asks for each in turn; press "Skip" on one. Its row says "Nothing chosen yet" and has "Choose…"; choose a spell with it.
- [ ] The chosen spell is not on Spells Known and not on Memorization.
- [ ] Change a choice with "Choose…": the old entry goes, the new one stands there. With "Choose how many" = 2, a third tick is not possible.
- [ ] An ability with "Choose from" = "A typed text" and a "Choice label": the dialog has one text field; the text stands under the ability with its label.
- [ ] Remove an ability with "×": its choices are gone with it. History lists each removed choice.
- [ ] History: undo the choosing of an entry (it leaves the sheet); undo the adding of an ability (its choices leave with it).
- [ ] Progression History: "Gained the feature … (chosen for …)" and "Learned the spell … (chosen for …)"; nothing for a typed choice.
- [ ] As the player who owns the character, on a phone: the choices stand under their abilities; in Edit there is no "Choose…".
- [ ] Choose a DM-only spell for that player's character: the player does not see it under the ability; Progression History tells them "Learned a spell" without the name.
- [ ] As another player: nothing of the character's abilities or choices.
- [ ] Rules: import a class file with `choose` and `options` (section 6 of `Class-abilities-plan.md`). The review screen shows "Choose 1: …" and the option names under the ability. Import the same file again: nothing is doubled.
- [ ] Export the System and import it as a copy: the character of the copy has the same choices under the same abilities.

Decided by the flow: a chosen option, feat or spell is a link of its own kind (`chose`), so a chosen spell is not on Spells Known or Memorization and the chooser is not listed under "Characters that have it"; only the DM chooses; "+ Add" adds the ability first and then asks, "Skip" leaves it without a choice; an option starts with the audience of its parent; options do not nest; a typed choice writes no Progression History entry; a chosen entry, or a choice under an ability, that the reader may not see is not sent at all.

### F27 — limits on logins, uploads and request sizes

On the PC, on the copy of the data:

- [ ] Log in with a wrong password 10 times: each time "Wrong name or password". The 11th time: "Too many attempts. Try again in 15 minutes." The right password gets the same answer now.
- [ ] In the same state, a browser that was already logged in keeps working.
- [ ] Restart the app: the right password logs in at once (a restart clears the counts).
- [ ] As a player, upload a portrait and a gallery picture, attach a picture to a request; as the DM, add a login picture: all work as before.
- [ ] Type a long page (several screens of formatted text with a table) and save it: it saves as before.
- [ ] Data tab: export the System as JSON and import it as a copy; import a translation file: both work as before.

On the site, after the deployment (only these prove that the app sees the visitors' addresses):

- [ ] Claude checks on the server that the app has `TRUST_PROXY` set to `caddy` and finds Caddy's address.
- [ ] On a phone on mobile data (not the home Wi-Fi), log in 11 times with a made-up name and a wrong password, a different name each time: the 11th answers "Too many attempts". Then on the PC at home log in with the right password: it works. If the PC is refused too, every visitor shares one count: tell Claude.
- [ ] On the phone, 15 minutes later, the login works again.

Decided by the flow: a login name is closed for 15 minutes after 10 failures even when an outsider makes them (a logged-in browser keeps working; a restart of the app clears the counts); a successful login does not clear the count of its address; an IPv6 address counts by its /64 range; players behind one home router share one count; 300 picture uploads per account in 24 hours; a tRPC call holds 1 MB, a file import 50 MB (DM only); the counts are kept in memory.

### D3 and D4 — saved views and bulk actions of the DM table

- [ ] As the DM, open Characters → Table. Above the table, "Table view" offers "No view: the System's columns" and the start views Combat, Travel and Downtime.
- [ ] Choose "View: Combat (start view)". The columns become HP, max HP, temp HP, AC, Initiative, Conditions, Concentration and the death saves, and the kind tab goes to All.
- [ ] Choose "Travel". Only PCs are shown, with speed, passive Perception, Survival, hit dice and exhaustion.
- [ ] Tick a tag or change the kind tab. "Changed" and "Save" appear. Press "Save": the view is now a saved "Travel", and the other two start views are gone from the list.
- [ ] "Save as new view…", name it, and save. Then "Rename view…" and "Delete view" work. Reload the page: the view last used is still chosen.
- [ ] With a view chosen, "Columns…" changes only that view's columns (shown as "Changed" until saved). With "No view" it changes the System's columns as before.
- [ ] Tick two characters. The bar shows "2 ticked". Choose "Current HP", "Change by" and −8, then Apply. The bar says "2 changed" and the cells show the new values.
- [ ] Open one of the two sheets in another tab beforehand. It shows the new hit points without a reload. Its History has the change, and "Undo this" gives the old value back for that character only.
- [ ] Tick a character with the Spellcasting module and one without. Change "Spell Slots – 1st Circle" by −1. The bar shows "1 changed, 1 skipped (no such field)", and the current slots never go below 0 or above the maximum.
- [ ] Add the condition "Poisoned" to several characters, then remove it. The Conditions column and the Combat page show it.
- [ ] A tick box column ("Tick"/"Clear"), a choice ("Status") and a short text ("Background") can be set for all ticked rows.
- [ ] On a phone the view bar and the bulk bar wrap inside the screen.
- [ ] As a player: no table, no views, no bulk bar.
- [ ] Export the System and import it as a copy. The saved views are there, and a view with a campaign points at the copy's campaign.

Decided by the flow: the views are shared by all DMs; choosing a view does not change the System's column choice; the start views Combat, Travel and Downtime cannot be renamed or deleted and are gone once a view is saved; the Conditions are a read-only column changed only by a bulk add or remove; a character without the field, or on which it cannot be changed, is skipped and counted; a pool never filled in stays empty; a bulk action is all or nothing.

## Wave 3, round C (U6 on the site since 2026-12-20)

### U6 — Home

- [ ] Open your character as its player: Home shows the tiles, six saving throws and six skills, and no abilities.
- [ ] Press "Choose skills…", untick one, tick another, save. The stripe shows your six; a seventh cannot be ticked. The choice stays after a reload.
- [ ] Without Edit: type an amount and press Damage, then Heal. The Hit Points tile follows; Heal stops at the maximum.
- [ ] On a caster: Use a slot, Regain it, then "New day" frees every slot.
- [ ] Spend a hit die, tick a limited use, tick Inspiration; press Short rest and the short-rest counter is back.
- [ ] Add a condition under Today; it is also on Combat.
- [ ] Tick an active modifier on Combat (Mage Armor): Armor Class on Home changes value and colour.
- [ ] The links Memorization, Combat, Inventory and Progression History open their pages.
- [ ] As the DM, open the same character: the same Home with the player's skills.
- [ ] As another player of the campaign: the character opens on Preview, with no Home.
- [ ] On a phone: nothing scrolls sideways.

## Wave 3, round B (on the site since 2026-12-05)

To open the wave on the PC: stop the app, `git switch wave-3`, `npm install`, `npm run dev:copy -- --fresh`, open http://localhost:5174. The mock-ups are in `website docs/mockups` and at https://claude.ai/artifact/3BBBXkAZNgCJirbXCrbmVV. Each flow's own report, with every decision it took, is on its run page (the links are in the chat of 2026-12-04); the decisions below are those put into the prompts.

### U14 — giving a character to a player

- [ ] Open a character as the DM, in Read mode: Owner is the first thing on Home, on Basic Info and on Stats. Choose a player there without pressing Edit; the choice stays after a reload.
- [ ] People tab: under that player the character is listed. "Take back": it leaves the list. "Give a character…": find one by name, give it.
- [ ] Give a character that another player owns: the app asks once before it moves.
- [ ] Characters page: the filter "No owner" shows only characters without an owner; "Give to…" on a card gives one without opening the sheet.
- [ ] Make a new character and choose its owner in the form.
- [ ] Make a player invite link that carries a character. Open the link in a private window: the page does not name the character. Join: the new account owns the character.
- [ ] As a player whose character was taken back while their page was open: the sheet goes away by itself.

Decided: giving a character never changes who else may see it; if the new owner could not see their own character, the DM is told at that moment. The invite page does not name the character.

### U5 — Preview

- [ ] Open the Preview page of a character as the DM and compare it with the mock-up.
- [ ] "Preview fields…": tick Public title, Gender and Player name; untick Race.
- [ ] As the character's player: write a Public title on the sheet; open a picture of the gallery and mark "Show on Preview"; a fourth mark is refused.
- [ ] As another player of the same campaign: the Preview shows the title, the gender, the player's name and the marked pictures, and no Race. Untick "extra pictures" as the DM: the pictures are gone for them.
- [ ] Tick "Class and level": the other player sees a text such as "Wizard 5" and cannot open the class from it.

Decided: Allegiance, Race, Open Character History and extra pictures start ticked, Class and level unticked; the panel is on the Preview page of any character.

### U9 — Combat

- [ ] Open Combat as the DM and compare it with the mock-up.
- [ ] In Edit add a modifier "Mage Armor": target Armor Class, "set the base", value `13 + DEX`. Add "Bless": target attacks and saves, "add", value `+1d4`.
- [ ] As the character's player, in Read mode: tick Mage Armor Active. Armor Class changes value and colour, with the base beside it, on Combat, on Home and on Stats; untick: it is back.
- [ ] Tick Bless: "+1d4" stands beside the saves and attack bonuses; the numbers do not change.
- [ ] Damage 5, Heal 3, Temp 4, then Damage 6: the temporary points go first.
- [ ] Tick a condition; as the DM add a condition of your own to the list.
- [ ] As the DM, the summary table shows the changed Armor Class.

Decided: with two active "set the base" modifiers on one stat the higher result counts; old modifier lines became rows without a target, not active. Open in `PLAN.md` 15.6: the final list of targets.

### U12 — Spells Known and Memorization

- [ ] Open a class on the Rules tab as the DM: "Spells prepared" holds a formula (Wizard: INT modifier + class level). Change it and see "Can memorize" follow on a character.
- [ ] As the player of a caster: Spells Known is the full list; tick "Today" up to the limit; one more is refused with a message.
- [ ] Memorization: the ticked spells are listed. Cast one into its own circle and once into a higher one: the slots show its name. Cast until no slot is free: Cast is refused.
- [ ] "Regain" frees one slot. "New day" frees all and keeps the list. "Clear the list" empties it.
- [ ] As the DM set an own number on that character: it wins over the formula.
- [ ] A class set to "does not prepare": all its known spells are on Memorization, without ticks.

Decided: several classes have one limit each, counted by the spell's Source (Claude's reading, yours to overrule); a class whose name the app does not know starts without a limit and says so.

### U13 — Progression History by date

- [ ] Open a session log: Date is a date field. Old logs kept their dates; one whose date could not be read has "Date as written: …" on top of its summary.
- [ ] Give two logs of a campaign dates around today, then add a feature to a character of that campaign: the entry is under the log with the latest date not after today.
- [ ] Change the date of a log: the entry moves by itself.
- [ ] Set a session by hand on an entry: marked "by hand". "Back to auto": it returns.
- [ ] As a player, with a log players cannot see yet: the group shows its number and date, no title and no link.

### C8 — limited uses and rests

- [ ] On a feature set Uses 3 and Recharge "Short rest"; on another Uses `prof_bonus` and "Long rest".
- [ ] As the player of a character with both, in Read mode: use two of the first and one of the second; a fourth use of the first is refused.
- [ ] "Short rest": the first is full again, the second is not. "Long rest": both are.
- [ ] As the DM: History has the rest as one change; undo it and the counts are back. Set an own maximum of 5 on the first for this character.

Decided: a rest resets ability counters only. Hit points and hit dice stay with Combat, spell slots with "New day". Home (U6, next round) puts the buttons together.

## Wave 3, round A (on the site since 2026-12-05)

Wave 3 is checked as a whole when its rounds are built; these are the checks of round A. To open the wave: stop the app, `git switch wave-3`, `npm install`, `npm run dev:copy -- --fresh`, open http://localhost:5174. The copy is made from the PC's own data, which is older than the site's.

Decisions that were put into the prompts, or taken at a merge, and that the owner may overrule, are listed under each check. The flows' own reports are on their run pages at claude.ai/code.

### C6 — class abilities taken by hand

- [ ] Open a character that has a class and a level (Calissa). Class Abilities shows no automatic "from class" rows any more: only what was added.
- [ ] Press Edit. An Add panel lists, per class, the abilities up to the character's level that she does not have, in level order. Nothing above her level is offered.
- [ ] "+ Add" on one ability: it appears on the sheet and leaves the panel.
- [ ] "Add all up to level N": the rest appear.
- [ ] Subclass Abilities: a block appears only when a subclass is chosen.
- [ ] Progression History has an entry for each added ability, with the class and the level gained.
- [ ] History (Sheet settings): the adding of an ability can be undone; the ability leaves the sheet.
- [ ] As the character's player: the abilities are there; there is no Add panel, no "+ Add feature" and no "×" on a feature. Counters, spells and items work as before.

Decided: only the DM adds and removes every feature, not only class abilities (`PLAN.md` 13.3). An ability given at several levels needs a class file with `levels`; Alternate Wizard gets it with C9, so today its Ability Score Improvement is offered once.

### D2 — the DM summary table

- [ ] As the DM on the Characters page: a switch "Cards / Table". "Table" shows the same characters as the cards, after the same filters.
- [ ] "Columns…": tick Hit Dice and a spell slot field, quickly one after the other. Both columns appear and stay after a reload.
- [ ] Change a number (hit points) and a pool in a cell; Enter or leaving the cell saves. The character's sheet shows the same value, and its History has the change.
- [ ] A character without the module of a column (no Spellcasting) has an empty cell there.
- [ ] Scroll a wide table: the names and the header stay in place.
- [ ] As a player: no switch; the address `/characters/table` shows the cards.

Decided: the table is on the Characters page because the tab bar is full; default columns are level, hit points, armor class and the six abilities; the table is a desktop screen and only scrolls sideways on a phone.

### D1 — live updates

- [ ] Open the same character sheet as the DM in one browser and as its player in another (a private window). Change a number as one of them: the other sees it within about three seconds, without a reload.
- [ ] While typing in a field, a change by the other person does not move the cursor or wipe what is half typed.
- [ ] As the DM open a wiki page to players: it appears in the player's Wiki list by itself; close it again: it disappears.
- [ ] A player writes a request: the DM's Requests count rises by itself.
- [ ] Stop and start the app (`Ctrl+C`, then the same command): the open pages keep working and catch up after a few seconds.

Decided: the connection carries no content, only "ask again for this entry / this list / the requests", and only to people who may see it. Without a connection the app refreshes every 10 seconds as before; with one, every 60 seconds as a safety net. One account may have 8 live tabs; a ninth takes the place of the one that was silent longest, which goes back to the 10-second refresh.

### F6 — security review

- [ ] Read the first section ("In short") and the findings of `website docs/Security-review.md`.
- [ ] Decide points A (limits), B and C (accounts and imports): they are tasks F27 and F28 in `TODOs.md`.
- [ ] Say whether the fixes go to the site now, ahead of the wave (the branch `f6-security-fixes`).
- [ ] People tab: "set password" still works for a player of your System.

Nothing else to check by hand: the fixes are proven by 69 server tests.

### S12, W8, U11 — small tasks

- [ ] S12. Data tab, Translation card: it says how many names wait. Download the file: it has a list `names`. Fill one `ru`, import the file: the entry has that Russian name, and the summary says "1 name stored".
- [ ] W8. Search for the name of a spell list in the header: it is listed under Spells and opens a page that shows the list.
- [ ] U11. Write a session log with a number in a campaign, then add a feature to a character of that campaign: the new entry of its Progression History has that session number, marked "from the session log". Type another number: the mark goes.

Decided: S12 leaves out names of entries that a player owns; U11 takes the number also from a log players cannot see yet. U11's rule is replaced by the owner's design of the same day (U13: by the date of the log).


## Closed on 2026-12-04, steps kept for reference

The steps below were not ticked one by one. They stay as a description of what each task should do, and the lists "Decided by…" under them are still decisions the owner may overrule.

### U4c — Player Requests, the threads (built 2026-11-18)

As a player, on PC and on a phone:
- [ ] Write a request (subject and text). It appears under Open as "Waiting for the DM".
- [ ] No "Mark resolved" and no "Delete" button for the player.

As the DM:
- [ ] The count beside "Requests" shows 1. On a phone it sits on the icon.
- [ ] Answer with formatted text (bold, a list). The count goes away; the row says "Waiting for the player".
- [ ] "Mark resolved": the request moves to Archive on both sides, and nobody can write in it.
- [ ] "Reopen": it is back under Open, with the reply box.
- [ ] "New request" to a chosen player: it lies in that player's Open folder and counts as waiting for them.
- [ ] "Delete" a request: it is gone for the DM and for the player.

As another player:
- [ ] The first player's request is not in the list.
- [ ] Opening its address (copied from the DM's browser) shows "This request does not exist, or it was deleted."

### U4d — Player Requests, pictures in messages (built 2026-11-27)

As a player, on PC and on a phone:
- [ ] In a new request, "Add pictures…" adds pictures as small previews with "n of 10".
- [ ] A picture dropped onto the message box is added.
- [ ] A pasted screenshot (Ctrl+V in the message box) is added, and nothing lands in the text.
- [ ] The cross on a preview removes it.
- [ ] An eleventh picture is refused with a message.
- [ ] A file that is not a picture (a PDF, say) is refused with a message.
- [ ] Send a message with a picture and no text: it is sent.
- [ ] The sent pictures show under the message, in the order they were added.
- [ ] A click opens a picture large; the arrows step through the pictures of that message; Escape closes it.

As the DM:
- [ ] The player's pictures show and open large.
- [ ] Answer with text and a picture; the player sees both.
- [ ] Delete a request with pictures: it is gone for both.

As another player:
- [ ] The request is not in the list, and the address of one of its pictures (right-click a picture as the DM, copy the image address) shows "Not found".

Export and import (Data tab, as the DM):
- [ ] Export with pictures (ZIP), then "Import as a copy": the new System has the request with its pictures.

### V10 — DM-only style (built 2026-11-18)

As the DM, on PC and on a phone, in Light and in Dark:
- [ ] Notes and Features lists: rows that players cannot see have a faint brass tint and a chip.
- [ ] Character cards that players cannot see have the tint, the dashed outline and the chip.
- [ ] A note and a character while reading: the chip beside the name; DM Secrets is marked; a section opened to other players has the quiet "Also seen by" chip.
- [ ] In Edit, the chip is a button: change who can see something through it.
- [ ] An item players cannot see is marked in a character's inventory.
- [ ] Say whether the tint is strong enough.

As a player:
- [ ] No chip and no tint anywhere.

### T1 — Two kinds of import (F17, built 2026-11-27)

As the DM, on the Data tab:
- [ ] "Import as a copy" of an export: a second System appears beside the first, named "… (imported)".
- [ ] "Restore" of an export of a System that is on this PC: refused, and the message names the System in the way. Nothing changed.

A full restore can be tried only on a server that does not hold the System; that comes with hosting (F1).

### T2 — Export with pictures (F3, built 2026-11-18)

As the DM, on the Data tab:
- [ ] Export with "Include pictures" ticked: a ZIP file is downloaded. Opened, it holds `export.json` and a `pictures` folder.
- [ ] Export with it unticked: one JSON file.
- [ ] As a player: the Data tab offers no export.

### T3 — Nightly backup (F8, built 2026-11-27)

- [ ] `X:\Campaign Manager\backups\backup-log.txt` has a line for last night (or for the last time the PC was on at night).
- [ ] The folder holds database copies with recent dates, and an `uploads` folder with pictures.

### T4 — The hosted site (F1, built 2026-11-28)

At https://anybrew.quest, not on the PC's own address. On the day of the deployment the address may not open from the home network for about an hour; a phone on mobile data shows it at once.

- [ ] The address opens with a padlock (HTTPS) and shows the login page, not the setup screen.
- [ ] `www.anybrew.quest` leads to the same page.
- [ ] Log in as DM with the name and password of the PC. The Systems, characters and pictures are the ones of the PC.
- [ ] Reload a page deep in the app (a character sheet): it opens again, not an error page.
- [ ] People tab: create an invite link. It starts with `https://anybrew.quest`.
- [ ] Open the link in a private window, or on a phone: a new player account can be made and sees the System.
- [ ] As that player: upload a picture where a player may (a portrait or a request message). It shows after a reload.

## Wave 2 (in `main` since 2026-11-28; closed on 2026-12-04 like the checks above)

The tasks of wave 2 are checked together. The wave is complete and in `main`; each task that needs the owner's eyes has its check here.

### How to open the wave

- [ ] Stop the app if it runs. In `X:\Campaign Manager\anybrew` run `git switch main`, then `git pull`.
- [ ] Run `npm install` (a task of the wave may have added a package), then `npm run dev:copy -- --fresh`. It copies the live data once and prints the address.
- [ ] Open http://localhost:5174. You see your own System with your data; nothing you do here changes the live data.
- [ ] When done, close the window. The live app starts with `npm run dev` as before; it then runs the code of wave 2 on the live data, and its first start applies the wave's changes to the live database (table migrations 0008 to 0010 and schema change version 1). Make a backup first (`npm run backup`).

### C3 — the talent tree as a graph (merged 2026-11-28)

On Elara's sheet, the page with the talent tree, on PC:
- [ ] Each tree is a graph: talents as boxes in rows by tier, with lines from a talent to the ones that need it.
- [ ] Taken, available and locked talents differ by colour and by mark (tick, ring, padlock with a dashed outline).
- [ ] A talent that needs "any N talents of this tree" shows an "any N" mark.
- [ ] A click on a box opens the talent's card under the graph, with the description; a second click or the cross closes it.
- [ ] "Take" on the card marks the talent, the points line changes, and what needed it becomes available.
- [ ] "Taken" and "Available" fade the other boxes.
- [ ] "Cards" shows the old cards; after a reload the page still shows Cards. Switch back to "Graph".

On a phone:
- [ ] A wide tree scrolls sideways inside its own box; the page itself does not.
- [ ] A talent can be taken by tapping its box and "Take".

Decided by the flow:
- The filter fades boxes in the graph instead of hiding them, so the lines stay in place.
- A long name is cut to two lines in the box; the full name is on the card.
- A prerequisite in another tree has no line; the box gets an "other tree" mark.
- The chosen view is one choice for all characters in the browser, not one per character.

### S9 — bulk translation (merged 2026-11-28)

As the DM, on the Data tab:
- [ ] A "Translation" card says how many texts wait for translation.
- [ ] "Download texts to translate" saves a `.json` file. Opened in a text editor it holds the glossary and a list of texts, each with an English `source` and an empty `ru`.
- [ ] Write a Russian text into the `ru` of one entry, save the file, and choose it with "Import translated file…". The card says "1 translation stored" and how many were skipped as left empty.
- [ ] With Russian as the reading language, that text on its page is now Russian.
- [ ] The count on the card is one lower.
- [ ] Change the English of that text on its page: it is marked "translation outdated", and it is in the next downloaded file with its old Russian.
- [ ] An export file of the System (not a translation file) chosen here is refused with a message.

As a player:
- [ ] There is no Data tab, as before.

Decided by the flow:
- The file is JSON. Each entry also carries the names of its entry and field, so the translator sees what the text belongs to.
- "Written by a player" means: the last edit of the English in the change log was made by someone who is not a DM. A text with no edit in the log, such as an imported one, counts as the DM's.
- A translation file of another System is refused as a whole.
- The card counts the texts by building the file each time the Data tab is opened.
- Russian names of entries are not in the file (new task S12).

### V7 — artwork carousel on the login page (merged 2026-11-28)

As the DM, on the Data tab:
- [ ] A "Login page pictures" card says that anyone with the address of the site can see these pictures.
- [ ] Type a title, press "Add picture…" and choose a picture: it appears in the list with a small preview. Add a second one.
- [ ] Change a title in the list and click elsewhere: it is kept after a reload.
- [ ] The arrows change the order; "Remove" takes a picture away.
- [ ] A file that is not a picture is refused with a message.

Logged out (or in a private window), on PC and on a phone:
- [ ] The login page shows one of the pictures over the whole page, its title in the lower left corner, and the login card stays readable.
- [ ] After about eight seconds the next picture fades in.
- [ ] Still logged out, the address of a portrait (`/api/file/…`, copied from a character while logged in) shows "Not found".
- [ ] With every picture removed again, the login page is the stone texture as before.

Decided by the flow:
- A picture is uploaded for the login page directly; an existing portrait cannot be marked for it.
- The login page shows the pictures of all Systems on the server together, in a fixed order, starting at a random one.
- The pictures are managed over their own addresses (`/api/login-pictures/…`), not through the app's usual calls.
- A picture stays eight seconds; the fade takes 1.2 seconds.
- The login pictures are not part of the export of a System (task V11).

### S8 — glossary terms in long texts (merged 2026-11-28)

As the DM:
- [ ] Take a glossary term that has a definition, and add another spelling under "Also written as" (a plural, say).
- [ ] Write the term, the other spelling and the term in capitals into the description of a spell or a note. In Read mode all three have a dotted underline.
- [ ] A longer word that only contains the term is not underlined.
- [ ] Moving the mouse onto an underlined word shows the definition in a small box; moving away closes it.
- [ ] In Edit mode the text in the editor has no underlines.
- [ ] On the term's own page, its name is not underlined in its own definition.
- [ ] A sheet label that is a glossary term (Perception, for example) shows the same box.

With Russian as the reading language, on a phone:
- [ ] A tap on an underlined word shows the Russian form of the term and the definition; a tap elsewhere closes it.
- [ ] The box stays inside the screen when the word is near the right edge.
- [ ] In a text that has a Russian translation, a term written in English inside the Russian text is underlined as well.

Decided by the flow:
- Word forms come only from "Also written as"; plurals are not guessed.
- A term without a definition is not marked.
- Terms are not marked inside links and code, in request messages, in names, in table fields and in talent descriptions.
- Sheet labels now open the same box instead of the browser's own tooltip, so they work on a tap too.

### S11 — the Spells section like Features (merged 2026-11-28)

As the DM, on the Spells tab:
- [ ] The spells are a table with the columns Name, Circle, Casting and Characters; a cantrip shows "Cantrip".
- [ ] A click on a column heading sorts by it; a second click turns the order; spells without a value stay last.
- [ ] The filters Circle, Casting and Character narrow the list; "Reset filters" brings all back.
- [ ] The search finds a spell by a word of its name, its Russian name, a tag or its summary.
- [ ] "Folders" files the spells by circle: Cantrips, 1st circle, 2nd circle… After a reload the page is still on Folders.
- [ ] A spell opens on the right, in Read mode.
- [ ] A spell that players cannot see has the brass tint and its chip.

On the Features tab:
- [ ] Everything works as before: table, filters, sorting, folders.

As a player, on a phone:
- [ ] The Spells tab shows the same table without the DM-only spells.

Decided by the flow:
- A spell without a circle is filed in a last folder "No circle", and the Circle filter offers "Circle: none".
- The Casting filter lists the casting texts exactly as written, so "1 action" and "1 Action" are two choices.
- The search of Features is unchanged: it does not read tags and summary.

### W1 — wiki pages (merged 2026-11-28)

As the DM:
- [ ] There is a "Wiki" tab before Notes. On a phone all tab icons still fit on one line.
- [ ] "New wiki page…" makes a page and opens it in Edit. Write a summary, a category and a text.
- [ ] In Edit, "+ Child page" under the text makes a page under this one. The tree on the left shows it under its parent; the arrow closes and opens the branch, and it stays so after a reload.
- [ ] The child page shows the trail of its parent pages above its name; the parent lists its child pages under the text.
- [ ] In Edit, "Parent page" moves a page under another page or to the top level; pages under it are not offered.
- [ ] The search finds a page by its name, summary or category; the category filter narrows the tree.
- [ ] A new page has the brass tint and the "DM only" chip until it is opened to players.
- [ ] Delete a page that has child pages: the child pages are now at the top level.

As a player, on a phone:
- [ ] A page opened to players is in the Wiki tab; a DM-only page is not.
- [ ] A page opened to players whose parent is DM-only is at the top level, with no trail.
- [ ] There is no "New wiki page" field.

Decided by the flow:
- Only the DM sets or clears a parent page, also on a page a player might own later.
- A child page made with "+ Child page" is filed under the same campaigns as its parent.
- While a search or filter is on, every branch is open and the arrows do nothing.
- Restoring a deleted parent from the Data tab does not put its child pages back under it.

### I1 — inventory on the sheet (merged 2026-11-28)

As the DM or the character's owner, on the Inventory page of a character, on PC and on a phone:
- [ ] The items are a list with the columns Qty, Equipped and Attuned.
- [ ] Without pressing Edit, + and − change the quantity, and the two tick boxes can be ticked.
- [ ] In Edit, type a container ("Backpack") for an item: the item moves under the heading "Backpack". A second item is offered "Backpack" when typing.
- [ ] In Edit, a note typed for an item shows under its name after Done.
- [ ] "This copy…": give the item its own name and its own weight, "Save this copy". The row shows the own name, a "this copy" mark and the own weight; the item's page in the Items tab is unchanged.
- [ ] "Back to the library item" removes the own name and values.
- [ ] "+ Add item" and the cross to remove an item work as before.
- [ ] On the item's page, "Characters that have it" still lists the character.

As the DM:
- [ ] History of the character lists the changes in words ("changed "Rope": quantity 1 → 3"), and "Undo this" puts the old value back.

As another player of the campaign:
- [ ] The character's Inventory page is not there.

Decided by the flow:
- A quantity of 0 keeps the item in the list; only the cross removes it.
- The quantity is typed in Edit; in Read it changes by + and − only.
- An own value can be given to text, number, yes / no, choice and list fields of an item, not to pictures.
- Adding or removing an item cannot be undone from History, only a change of its data.
- The container is a typed name on each item; renaming a container means retyping it on its items.

### S2 — the spell table: filters, columns, saved views (merged 2026-11-28)

As the DM, on the Spells tab:
- [ ] The view choice offers "All spells", "By level" and "Drafts to assess"; each shows its own columns, and "Drafts to assess" lists only spells with Status = draft.
- [ ] "By level" groups the spells by circle.
- [ ] "More filters" opens the filters on the other properties (Domain, Scarcity, Legality, Concentration and so on); a filter narrows the table.
- [ ] A click on any column heading sorts by it.
- [ ] A wide view scrolls sideways and the Name column stays in place.
- [ ] With filters and a sort set, the table can be saved as a new view; it is still there after a reload, and can be renamed and deleted.
- [ ] The Features tab looks and works as before.

As a player, also on a phone:
- [ ] The views have no L33tness and no Status column, and "Drafts to assess" is not offered.
- [ ] The filters open as one panel behind a button and work.
- [ ] You can choose a view but not save, rename or delete one.

Decided by the coordinator and the flow:
- The three built-in views are taken from your `Spell Compendium.base`, column for column.
- Saved views belong to the whole System, not to one person.
- A property the DM closed on one spell only leaves an empty cell for that spell; it does not remove the column.

### W3 — secret blocks (merged 2026-11-28)

As the DM, in a formatted text (for example the Text of a wiki page that players may see), in Edit:
- [ ] With the cursor in a paragraph, or several paragraphs selected, "Secret" makes them one secret block: tinted, outlined, with the chip "DM only".
- [ ] The audience choice beside the button sets chosen players or parties; the chip names them.
- [ ] "Secret" on a secret block makes it ordinary text again.
- [ ] After Done the block is shown in the DM-only style with its chip.

As a player in the audience of a block:
- [ ] You read the paragraphs as ordinary text, with no mark.

As a player outside the audience, also on a phone:
- [ ] The block is not there, and nothing shows that something is missing.
- [ ] The search in the header does not find a word of the block.
- [ ] A page mentioned only inside the block does not list this page under "Mentioned in".

As a player on your own character's text (for example Notes):
- [ ] You can make a secret block for "Only me and the DM" and add other players; you cannot make one you could not read.
- [ ] When you edit a text that holds a block hidden from you and save it, the DM still finds the block in its place.

Decided by the flow:
- A secret block is always whole top-level blocks, never a part of a paragraph, and never inside a list, a quote, a table or another block.
- There is no "everyone" audience for a block: a block only narrows.
- A reader in the audience who cannot edit the text is not told that the paragraphs are secret.
- A block the server cannot read as well-formed becomes DM-only.
- Request messages and the campaign overview take no secret blocks.

### S4 and U7 — known and memorized spells, slots, the Spells Known page (merged 2026-11-28)

As the DM, on a character with the Spellcasting module, page "Spells Known":
- [ ] In Edit, a spell is added from the library with the search; it appears under its circle, cantrips first.
- [ ] A spell takes a source (the character's classes are offered) and a note.
- [ ] In Read mode the Memorized tick box works, and "Memorized: N of limit" follows; above the "Can memorize" number it turns to the warning colour.
- [ ] A click on a spell's name opens the spell beside the sheet.
- [ ] A slot pool with a maximum has "use one" and "regain one"; a circle without slots is not shown in Read mode.
- [ ] "New day" sets every slot pool to its maximum and leaves the Memorized marks; "Clear memorized" unticks them all.
- [ ] Each of these changes is a line in History and can be undone there.
- [ ] Spell names typed by hand earlier are still there, in the closed block "Typed spell lists (old)".

As the owner of the character, on a phone:
- [ ] The list reads in one column, and the tick boxes and slot buttons work.

As another player:
- [ ] You do not see the spells of a character that is not yours, unless the DM opened that page to you.

Decided by the coordinator and the flow:
- Memorizing is the same for every class: one hand-filled "Can memorize" number and a count that warns; nothing is refused. The rules of spells per day by class are task U12 and wait for your design.
- "New day" does not untick the Memorized marks; "Clear memorized" is a button of its own.
- The hand-typed spell lists are kept and not converted into linked spells.

### U8 — Progression History recorded automatically (merged 2026-11-28)

As the DM, on a character:
- [ ] The page "Progression History" has "Recorded by the app" with a line that says since when, and the old table below as "Written by hand" with its content.
- [ ] Raising the level in a class adds "Level up in <class> (level 1 → 2)" under the new total level.
- [ ] Adding a feature and a spell adds "Gained the feature …" and "Learned the spell …"; removing them adds "Lost …". The name is a link to its page.
- [ ] Taking a talent adds "Took the talent …".
- [ ] In Edit, an entry takes a Session number and a note; "Hide" hides it, and only you can "Show again".
- [ ] Undoing a level-up in History marks its entry "undone in History" and adds no second entry.

As the owner of the character, also on a phone:
- [ ] You read the entries and can set the Session and a note.
- [ ] An entry about a DM-only feature reads "Gained a feature", without its name.

Decided by the flow:
- The entries are kept in a table of their own, not worked out from the change log, because the change log is the DM's and the page is the player's too.
- Characters that exist already get no invented past; recording starts with this update.
- The Session of an entry is typed by hand for now (task U11).
- A hidden entry is kept; the DM still sees it.

### W5 — session logs and the campaign summary (merged 2026-11-28)

As the DM, on the Story tab:
- [ ] The switch Beats / Sessions / Summary is above the list; Back and a reload keep the view.
- [ ] Under Sessions, "New session log…" adds a log; it opens in Edit and carries "DM only".
- [ ] After a session number and a date are typed, the list shows "Session N · date" and sorts the logs newest first.
- [ ] In Edit, "Story beats touched" lets you choose a beat and add it; × removes it. The beat's page lists the log under "Sessions".
- [ ] Under Summary, with a campaign chosen, you can write the overview; the beats are listed by status with counts, and the last five logs with their first lines.

As a player, also on a phone:
- [ ] Sessions shows only the logs opened to you, without the Secrets and without hidden beats.
- [ ] Summary shows the overview of your campaign only, and its counts include only beats you may see.
- [ ] Nothing gets wider than the screen.

Decided by the coordinator and the flow:
- No new tab: the logs and the summary are views of the Story tab.
- A new log is DM-only until the DM opens it, like a story beat.
- The Date is a short text, so any way of writing a date fits; the logs are sorted by session number.
- The campaign overview takes no @mentions.
- With no campaign chosen, the Summary shows the overviews of all campaigns the reader belongs to, read-only.

### W2 — @mentions and "Mentioned in" (merged 2026-11-28)

As the DM, in a formatted text (for example the Text of a wiki page), in Edit:
- [ ] Typing `@` and the start of a name opens a list of entries, each with its type; the arrows move in it, Enter or a click puts the mention into the text.
- [ ] After Done the mention is a bold link with an `@`; a click opens the page of the entry in its tab.
- [ ] That page lists the page you wrote on under "Mentioned in".
- [ ] After the mentioned entry is renamed, the mention shows the new name.
- [ ] After the mentioned entry is deleted, the mention reads "[unavailable entry]"; after it is restored, it is a link again.
- [ ] A request message offers no `@` list.

As a player, also on a phone, on a page that mentions one entry you may see and one that is DM-only:
- [ ] The visible entry is a link; the DM-only one reads "[unavailable entry]", and its name is nowhere on the page.
- [ ] "Mentioned in" on a page lists only pages you may see.
- [ ] The `@` list in your own texts offers only entries you may see.
- [ ] The search in the header does not find the DM-only entry by its name through the page that mentions it.

Decided by the flow:
- A mention the reader may not follow reads "[unavailable entry]", the same for a hidden and a deleted entry, so the words tell nothing.
- When a player edits a text that holds a mention hidden from them, the mention is kept as long as they leave the words "[unavailable entry]" in place.
- Request messages take no mentions.
- After an import, a mention of an entry the file does not hold becomes plain text.
- On a character, "Mentioned in" is on the Basic Info page.

### W4 — story beats (merged 2026-11-28)

As the DM, on the new Story tab:
- [ ] "New story beat…" adds a beat; it opens in Edit, is last in the list and carries "DM only".
- [ ] The arrows move a beat up and down; dragging a beat onto another one moves it too. The first beat cannot go up.
- [ ] The status choice in the list changes the status without opening the beat; the coloured dot and the word follow.
- [ ] The search, the status filter and the campaign filter narrow the list.
- [ ] In Edit, "Involved" lets you choose a character, a wiki page or another entry and add it; × removes it.
- [ ] The page of an involved character or wiki page lists the beat under "Story beats", with its status and session number.

As a player, also on a phone:
- [ ] The Story tab shows only the beats opened to you, in the DM's order, each with its status as a word.
- [ ] There are no arrows, no status choice and no Edit; the Secrets are not shown.
- [ ] An opened beat lists only the involved entries you may see.
- [ ] All the tab icons stay on one line; the bar can be pushed sideways when they do not fit.

Decided by the coordinator and the flow:
- "Story" is a tab of its own, between Wiki and Notes; the tab bar scrolls sideways on a phone and does not wrap.
- A beat cannot involve another beat.
- Moving a beat is a line in its History ("order"); the order itself cannot be typed.
- A beat filed under a campaign is seen only by that campaign's players, like other entries.

### C1 — class table values fill sheet fields (merged 2026-11-28)

As the DM, on a class document (Rules) whose class table has spell slot columns, in Edit:
- [ ] "Table columns that fill sheet fields" proposes the slot columns for the spell slot fields ("1st → 1st Circle (Spellcasting)"). "Use the proposed mapping" saves them, and the list shows them at once.
- [ ] A further pair can be added with the two choices (a column, a sheet field) and removed with ×.

On a character with the Spellcasting module that has this class:
- [ ] Raising the level in the class sets the maximum of each mapped spell slot pool from the table line of the new level; slots already used stay used.
- [ ] Lowering the level lowers a pool that is above its new maximum.
- [ ] A dash in the table leaves the field alone.
- [ ] A filled field carries "· from class" beside its label.
- [ ] For a class chosen before the mapping existed, "Fill from class tables" under the class list fills the fields and says how many.
- [ ] Each fill is a line in History and can be undone there.

As a player:
- [ ] On your own character a level-up fills the slots the same way; on a class document the mapping cannot be changed.

Decided by the flow:
- Only number and pool fields can be filled; Level and Hit dice cannot, because classes set them already.
- A character with several classes that fill the same field gets the values added up. The multiclass slot rules of a system may differ, so such sheets need a look by hand; the class document says so.
- Only spell slot columns are proposed; every other column is mapped by hand.
- A field of a module the character does not have is skipped without a message.

### S1 — the 25 spell properties (merged 2026-11-28)

As the DM, on a spell's page:
- [ ] The page has five groups: What it is, Casting, Effect, World, Source. An old spell still shows its Circle and its casting text ("Casting (as imported)").
- [ ] In Edit, School is a choice of the eight schools; "Available to", Domain and Casting time are tick boxes where several can be ticked.
- [ ] In Read mode the ticked values read as one line ("Bard, Wizard"), and empty properties are hidden.
- [ ] L33tness, Imported from and Status carry the "DM only" mark.
- [ ] On the Spells tab, School and "Available to" are columns (on a wide window) and filters; "Folders by school" files the spells by school.
- [ ] The search finds a spell by its school or by a class it is available to.

As a player:
- [ ] The spell's page shows the properties without L33tness, Imported from and Status.

Decided by the coordinator and the flow:
- The imported casting text is kept next to the new Casting time, so nothing imported is lost.
- Concentration and Incapacitation are choices of "Yes" and "No" as in the note; Ritual is a tick box.
- Component and Quality exist as types but have no screen yet (task L5).

### W7 — global search (merged 2026-11-28)

As the DM, on PC:
- [ ] A search field is in the header of every page; Ctrl+K puts the cursor in it.
- [ ] Typing two letters or more shows results grouped by type, with the found word marked in a piece of the text.
- [ ] A part of a word is enough ("fir" finds Fireball). A word from a Russian translation is found too.
- [ ] The chips above the results filter by type.
- [ ] A click on a result opens the entry; for a character, the sheet page that holds the found field.
- [ ] Escape or a click elsewhere closes the results.

As a player, on a phone:
- [ ] The search is an icon that opens the field.
- [ ] A word that stands only in a DM-only note, or in a DM-only field of a page you can see, gives no result.

Decided by the flow:
- One result per entry: the first match found, the name before the fields.
- The search asks the server 0.2 seconds after the last key.
- Results of types without a tab, such as spell lists, are counted but not listed (task W8).

### I2 and I4 — inventory columns and carried weight (merged 2026-11-28)

As the DM:
- [ ] An item's page has two new fields, Scarcity (a choice) and Type (typed; types already in use are offered). Fill them and a weight on two items.
- [ ] On a character's Inventory page, "Columns…" opens four tick boxes: Weight, Value, Scarcity, Type. Ticked ones appear as columns for every character.
- [ ] Under the list, "Carried" shows the total weight; it changes with + and − on a quantity.
- [ ] A container heading shows the weight of its items.
- [ ] An item without a weight is counted in "n items have no weight".
- [ ] A copy with its own weight ("This copy…") counts with that weight.
- [ ] With enough weight the state changes from "Not encumbered" to "Encumbered" (over 5 × Strength), "Heavily encumbered" (over 10 ×) and "Over the most carried" (over 15 ×).

As the owner, on a phone:
- [ ] The chosen columns show as a small second line under each item's name, and the row is not wider than the screen.
- [ ] There is no "Columns…" button.

Decided by the flow:
- The thresholds are fixed in the sheet as 5, 10 and 15 times Strength; the two older Encumbrance fields got the labels "Encumbered" and "Heavily encumbered".
- A character without a Strength value shows the weight without a state.
- Weights are summed in the pounds of the Weight field and rounded to two decimals.

### I3 — the side panel (merged 2026-11-28)

As the owner or the DM, on a character's Inventory page, on PC:
- [ ] A click on an item's name opens the item in a panel on the right; the inventory stays visible beside it.
- [ ] Escape, the Close button and the browser's Back close it.
- [ ] With the panel open, a reload opens it again.
- [ ] A copy with its own name or values shows them at the top of the panel, above the library item.
- [ ] "Open the full page" goes to the item in the Items tab. Ctrl + click on the name opens that page in a new tab.
- [ ] Whoever may edit the item can press Edit inside the panel.

On a phone:
- [ ] The panel covers the screen and closes with its button.

Decided by the flow:
- Opening another item while the panel is open replaces it; Back then closes the panel in one step.
- The panel is 30 rem wide from the large screen size up; below that it covers the screen.

### S3 — spell lists (merged 2026-11-28)

As the DM, on the Spells tab:
- [ ] "Spell lists..." opens a panel: make a list ("Wizard"), rename it, make a second one and delete it.
- [ ] On a spell's page, in Edit, "In lists" adds the spell to a list and takes it out again. Add two spells to the list.
- [ ] The "List" filter shows only the spells of a list; "List: none" shows the spells in no list.
- [ ] "Folders", then "Folders by list": a folder per list, and "In no list" last.
- [ ] A click on a list's name opens its page with its description and its spells by circle.

As a player:
- [ ] The list and its spells are there, without any DM-only spell; there is no "Spell lists..." button.

Decided by the flow:
- Deleting a list leaves its spells untouched.
- A list's page opens inside the Spells tab; lists have no tab of their own.

### I5 — one-off items (merged 2026-11-28)

As a player on your own character, on the Inventory page, on a phone:
- [ ] In Edit, "+ One-off item": a name ("A sealed letter") and a quantity. It is in the inventory with a "one-off" mark.
- [ ] Quantity, marks, container and notes work on it as on any item.
- [ ] Its name opens its page, where you can rename it and write a description.
- [ ] The cross removes it after a question that says it will be deleted.

As the DM:
- [ ] The Items tab lists it under "One-off items", apart from the library.
- [ ] "+ Add item" on another character does not offer it.
- [ ] On its page, "Make a library item" moves it into the library list, open to everyone.
- [ ] A removed one-off item is under "Deleted items" on the Data tab; "Restore" puts it back into the character's inventory.

As another player of the campaign:
- [ ] Nothing of the one-off item is shown.

Decided by the flow:
- A one-off item of a character without an owner is seen by the DM only.
- In Edit, an item's page shows a "One-off item" tick box that nobody can change by hand.

### C2 — the Class text follows the class list (merged 2026-11-28)

As the DM, on a character:
- [ ] Choose a class and a level in the class list (Basic Info). The Class text beside it becomes "Wizard 5" (the class and its level) and can no longer be typed; a hint says "Comes from the class list".
- [ ] Add a second class, or a subclass: the text follows ("Wizard 5 (Evoker) / Fighter 2").
- [ ] The character's card in the character list shows the same text when Class is a card field.
- [ ] Remove every class from the list: the last text stays and can be typed again.
- [ ] An imported character without a class list keeps its typed Class as it was.

Decided by the coordinator and the flow:
- The text field is kept and filled, not removed: the imported characters have only the text.
- A class the viewer may not see is left out of the text.

### In the wave so far, nothing to check by hand

- F22 (rules for parallel flows), F19 (test folders) and F15 (migration numbering check) change no screen.
- F20 (importing a copy only for someone who runs a System) has no screen for a player; two server tests cover it.
- F23 (two older tests use the test folder helper) changes no screen.
- F12 (ESLint) changes no screen: `npm run lint` and a new CI step.
- F24 (a table field no longer loses cells typed quickly) has no check of its own: typing a few cells of a rules table quickly, one after another, and finding them all after a reload is enough.
- F9 (the old "Category" values of features deleted) changes no screen: the value was shown nowhere. When the wave is opened, the copy of the data moves to schema version 1 at the start, after a safety copy in `backups`. Decided by the flow: the schema check accepts a `remove` of an id that is already retired; the versioning tests start from an empty list of changes instead of being renumbered; the change is dated 2026-11-27 (the cloud's date).

## Checked

| ID | Check | Date |
|---|---|---|
| V6 | Look after V2, V9 and V3: Read / Edit modes, tab icons, login page. | 2026-11-18 |
| U3c | The focused character sheet, both steps. | 2026-11-18 |
| V8 | Light / dark switch. | 2026-11-18 |
| U4c, U4d, V10, T1, T2, T3, T4 | Player Requests with pictures, the DM-only style, both imports, the export with pictures, the nightly backup, the hosted site. Basics checked by the owner; closed without ticking each step. | 2026-12-04 |
| Wave 2 | C3, S9, V7, S8, S11, W1, I1, S2, W3, S4 and U7, U8, W5, W2, W4, C1, S1, W7, I2 and I4, I3, S3, I5, C2. Basics checked by the owner; closed without ticking each step. | 2026-12-04 |

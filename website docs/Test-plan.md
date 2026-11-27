# AnyBrew Campaign Manager — Test plan

Last updated: 2026-11-27 (created; U4c, U4d and V10 moved here from `TODOs.md`; T1 to T3 added).
The owner's checks of what is built: what to do in the app, and what should happen. Automated tests already cover each of these; this list is for the owner's own eyes and hands.

## How to use it

- Start the app with `npm run dev` in `X:\Campaign Manager\anybrew` and open http://localhost:5173. Everything below is in `main`.
- For a phone, open the same address from the phone, or make the browser window narrow.
- Tick a step when it works: change `[ ]` to `[x]`. When something is wrong, write a line under the step, or tell Claude.
- A check with every step ticked is moved to "Checked" at the bottom with the date. A fault becomes a task in `TODOs.md`.
- To test as a player you need a player account: People tab, invite link, open it in a private window.

## Open checks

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

## Checked

| ID | Check | Date |
|---|---|---|
| V6 | Look after V2, V9 and V3: Read / Edit modes, tab icons, login page. | 2026-11-18 |
| U3c | The focused character sheet, both steps. | 2026-11-18 |
| V8 | Light / dark switch. | 2026-11-18 |

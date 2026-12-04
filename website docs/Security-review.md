# Security review of the visibility filter (task F6)

Date: 2026-12-04. Reviewed: the branch `wave-3` as it stood that day (the server in `server/src`). Branch of the review: `f6-security-review`.

The one hard rule of the app: a person never receives data they may not see. This review went through every way data leaves the server, tried to break each one as the people who must not get the data, wrote a server test for each, fixed what was small, and lists the rest here.

## In short

- **Ordinary players: one leak found, fixed.** The list of session logs sent the name and the id of a hidden entry when a log's summary mentioned it (finding 5). It is on the site today. Everything else a player can call held: the sheet, the lists, search, links, mentions, backlinks, pictures, requests, history, progression, the glossary, the campaign summary.
- **Someone who runs a System on the same server (another DM): four serious holes found, all fixed.** Through "set a new password" and through a hand-edited import file such a person could take over any account, write into another System, and plant a script in another System's pages (findings 1 to 4). Today the DMs of the site are people the owner chose, so nobody outside could use these; they matter the day a second DM is not fully trusted.
- **Not fixed, for the owner to decide:** no limit on login attempts and on uploads (A), what an import may do with accounts that already exist (B), who resets the password of a player of two DMs (C), and smaller points (D to M).
- **Tests:** 5 new test files, 69 tests. They call all 84 procedures and all 13 other routes as every kind of person. A new procedure or route that is not put on their lists fails a test, and so does a change that sends a hidden marker word or a hidden id to anyone.

## How it was tested

`server/test/security-world.ts` builds one System with everything the rules know (a hidden page, a deleted page, pages for one campaign, one player and one party, secret blocks, mentions of hidden entries, a field closed on one entry, Russian texts, a character with DM Secrets and balance notes, items, spells and features both open and hidden, copies of items with their own texts, requests with pictures, a hidden story beat and session log, a saved spell view) and a second System beside it. Every piece of data that somebody may not see carries a marker word, with the list of people who may receive it; the same for the ids of hidden things.

The people: the DM; Alice and Bob, players of one campaign (Bob owns the character Borin, Alice sees it from outside); Carol, a player of the other campaign; Dave, removed from the System, with his session still open; Erin, whose password the DM reset, on her old session; Zed, the DM of the second System and no member of the first; and a visitor without a login.

| Test file | What it proves |
|---|---|
| `security-reads.test.ts` | Every query, called by every person with every id there is (also hidden ones and those of the other System): no answer holds a marker or an id the person may not have. The DM does receive every marker, and the players receive their own, so the test is not passing on an empty answer. A hidden entry and one that does not exist answer the same. A search for a hidden word finds nothing and counts nothing. |
| `security-writes.test.ts` | The list of all 84 procedures with who may call each. Without a login: refused. From outside the System: the same answer as for a System that does not exist. As a player on a hidden thing: exactly the answer of a thing that does not exist. As a player on what is the DM's or another player's: refused. After all refused calls the database is unchanged. Plus what an owner may not write on their own character. |
| `security-http.test.ts` | The list of the 13 routes outside tRPC. Each picture is served to exactly the people who may see it; everyone else gets the answer of a picture that does not exist. Uploads, the ZIP export and import, the login pictures. The headers. |
| `security-import.test.ts` | A hand-edited import file reaches nothing of another System (findings 2, 3, 4), its texts are cleaned, and its pictures are never written outside the uploads folder. |
| `security-accounts.test.ts` | Whose password a DM may set (finding 1), logins, sessions, invite links, and 36 attacks on the cleaner of formatted text. |

All of them fail on the code as it was before the fixes, each at the finding it belongs to.

## What was reviewed: every way out of the server

"Member" is anyone in the System named by the call; a person outside it gets "not found", the answer of a System that does not exist (`viewerFor` in `server/src/trpc.ts`). "Seen" means the entry passes `canSeeEntity` and its fields pass `filterSchema` and `filterValues` (`server/src/visibility.ts`), formatted texts pass the secret-block reader (`secrets.ts`) and the mention resolver (`mentions.ts`). An entry that is not seen answers "not found", the same as one that does not exist (`loadVisible` in `routers/entity.ts`). R = `security-reads.test.ts`, W = `security-writes.test.ts`, H = `security-http.test.ts`, I = `security-import.test.ts`, A = `security-accounts.test.ts`; other names are older test files.

### tRPC procedures

| Way out | Who may call it | What it returns, and where it is filtered | Test |
|---|---|---|---|
| `auth.status` | everyone | whether the first setup is needed; the caller's own account | R, W |
| `auth.setup` | everyone, only while there is no account at all | makes the first DM | W, `core` |
| `auth.login` | everyone | sets the session; a wrong name and a wrong password answer the same | A |
| `auth.logout` | everyone | ends the session | A |
| `auth.inviteInfo` | everyone who has the link | the name of the System and of the campaign, the role | A |
| `auth.acceptInvite` | everyone who has an unused link | makes an account and joins | A, `core` |
| `auth.setLanguage`, `auth.changePassword` | logged in, own account | nothing; a new password ends the other sessions | A, W |
| `auth.joinWithInvite` | logged in, with an unused link | joins; never changes the role of someone already in | A |
| `system.list` | logged in | the caller's own Systems | R |
| `system.create`, `system.import` | someone who runs a System | a new System; the import: findings 1 to 4 and B | W, I, `archive`, `restore` |
| `system.get` | member | name, role; of members only the DMs and the people of the caller's campaigns, login names to the DM only; the caller's campaigns and their parties; card fields, columns, spell views without what the viewer may not see (`routers/system.ts`, `spell-table.ts`) | R, `visibility` |
| `system.setCardFields`, `setInventoryColumns`, `rename`, `createInvite`, `listInvites`, `revokeInvite`, `removeMember`, `resetPassword`, `createCampaign`, `updateCampaign`, `deleteCampaign`, `createParty`, `updateParty`, `deleteParty` | DM | campaigns and parties are found only inside the System named | W, A |
| `system.export` | DM | everything of the System; no password, session or invite | R, H |
| `entity.types` | member | the kinds of entry and whether the caller may make them | R |
| `entity.list` | member | seen entries; of each only seen values, the card, the parent page, the spell lists and the holders the viewer may know; the audience to the DM only | R, `visibility`, `character-ux` |
| `entity.get` | member, seen entry | `toDto`: the filtered schema and values, Russian texts of seen fields, audiences to the DM only | R, `visibility`, `secret-blocks`, `mentions` |
| `entity.glossary` | member | seen terms, the definition only where its field is seen | R, `phase1` |
| `entity.links` | member, seen entry | links whose other end is seen and of the same System; nothing of what a character has unless the caller is its owner or the DM; a copy's own values only for seen fields of the item | R, I, `inventory` |
| `entity.classInfo`, `entity.classFillOptions` | member, seen entry | read from the filtered values; a class the viewer may not see is "not found" | R |
| `entity.history`, `entity.listDeleted` | DM | the change log with old values; the deleted entries | R, W |
| `entity.create` | member | players make characters and notes only, under their own campaigns only | W |
| `entity.rename`, `setNameRu`, `delete` | owner or DM | nothing | W |
| `entity.setField` | owner or DM, and only a field they see and may edit | nothing; a hidden field answers like a missing one; hidden secret blocks and mentions stay in the text | W, `secret-blocks`, `mentions` |
| `entity.removePicture`, `setMainPicture` | whoever may edit the gallery | nothing | W, `character-ux` |
| `entity.fillFromClasses` | whoever may edit the class list | how many fields changed | W |
| `entity.link`, `unlink`, `updateLink`, `createOneOff` | owner or DM of the entry the link starts from; both ends seen; wiki tree, story cast and session links DM only | the new id | W, `inventory`, `oneoff` |
| `entity.setOwner`, `setCampaigns`, `setModules`, `setTranslation`, `setCustomSchema`, `importTalents`, `setVisibility`, `setFieldVisibility`, `makeLibraryItem`, `importClass` | DM | counts and a review of the file | W |
| `entity.restore`, `entity.revert` | DM | nothing; a player gets "not found" (finding 6); only on entries of the DM's own System (finding 2) | W, I |
| `story.move` | DM | how many beats were written; a player gets "not found" (finding 6) | W, `story-beats` |
| `request.list`, `request.waiting` | member | a player's own requests; all of them for the DM | R, `requests` |
| `request.get`, `request.reply` | the player of the request, the DMs | the thread | R, W, `requests` |
| `request.create` | member, in their own name; a DM to a chosen player | the new id; takes only the sender's own unsent pictures | W, `request-pictures` |
| `request.resolve`, `reopen`, `remove` | DM | nothing | W |
| `translation.exportFile`, `translation.importFile` | DM | every long text of the System; a summary of the import (point F) | R, W, `bulk-translation` |
| `search.system` | member | matches in seen entries and seen fields only; the counts too (`search.ts`) | R, `search` |
| `mention.choices` | member | name and type of every seen entry | R |
| `mention.in` | member, seen entry | seen entries that mention it in a seen field outside any closed secret block | R, `mentions`, `secret-blocks` |
| `progression.list` | whoever receives the Progression page of the character | the entries; the name of a class, feature or spell only when it is seen | R, `progression` |
| `progression.setSession`, `setNote`, `setHidden` | owner or DM | nothing; an entry of a character that is not seen is "not found" | W, `progression` |
| `spells.newDay`, `spells.clearMemorized` | owner or DM | counts | W, `spells-known` |
| `spellView.save`, `rename`, `delete` | DM | the new id | W, `spell-table` |

### Routes outside tRPC

| Way out | Who may use it | Where it is checked | Test |
|---|---|---|---|
| `POST /api/upload` | whoever may edit the picture field named | `fieldAccess` in `routers/entity.ts`; four picture types, 8 MB | H, `phase1` |
| `GET /api/file/:id` | whoever sees a field that holds the picture now | `canSeeFile`; sent as a picture, never as a page | H, `phase1`, `login-pictures` |
| `POST /api/request-upload` | member | `files.ts`; 20 unsent pictures per account | H, `request-pictures` |
| `GET /api/request-file/:id` | the player of the request, the DMs | `visibleRequestFile` in `routers/request.ts` | H, `request-pictures` |
| `GET /api/export/:systemId` | DM | `archive.ts` | H, `archive` |
| `POST /api/import` | someone who runs a System, asked before the body is read (finding 7) | `archive.ts`, `importSystem` | H, I, `archive`, `restore` |
| `GET /api/login-pictures`, `GET /api/login-picture/:id` | everyone: the login page | id and title only; serves nothing but login pictures | H, `login-pictures` |
| `GET`, `POST /api/login-pictures/:systemId`, `PUT …/order`, `PATCH`, `DELETE /api/login-picture/:id` | DM | `login-pictures.ts` | H, `login-pictures` |
| the built web app (static files) | everyone | holds no data; served from `web/dist` only | not tested (it needs the running server) |

## Findings

In the order of how bad they are. "Another DM" means someone who runs any System on the same server.

### Fixed

**1. High. A DM could take over any account.**
Who could do what: a DM could set a new password for any player of a System of theirs, and then log in as that person. An account is one person in every System they are in, and an import file puts accounts that already exist into the new System (by their id, or, in a restore, by their login name). So another DM could list any player in a file, import it, set that player's password, and read everything the player sees elsewhere. The same way a DM could take over a person who is a player with them and a DM somewhere else.
How to reproduce (before the fix): as a second DM, export a System, add a line to `members` with a player's login name, import the file as a restore, then call "set password" for that player in the new System.
Fix: a DM sets the password of an account only when the DM runs every System the account is in, and the account is a player in each (an account without a password, made again by a restore, may also be a DM). `system.resetPassword` in `server/src/routers/system.ts`. Test: `security-accounts.test.ts`, "whose password a DM may set". What this leaves open: points B and C.

**2. High. Another DM could write into a System that is not theirs, through "undo".**
Who could do what: an import file brought its change log in as it was, also a line that named an entry of another System. The importer, as the DM of the new System, could then "undo" that line, and the server wrote the old value of the line into the other System's entry: any field, the name, or the data of any link. Needed: the id of the entry (ids are in page addresses).
How to reproduce: add `{ entityId: <id of a page of the other System>, target: "name", oldValue: "Renamed", … }` to `changes` of an export file, import it, call `entity.revert` with the id of the new change.
Fix: the import leaves out whatever points at an entry the file does not hold (links, Russian texts, pictures, changes; `ownOnly` in `routers/system.ts`); `entity.revert` refuses a change whose entry is of another System, and a link that is not of that entry. Test: `security-import.test.ts`.

**3. High. A script could be planted in a page, also in a page of another System.**
Who could do what: the Russian text of a field and the own texts of an item copy were stored as an import file held them and sent to the browser without cleaning (the English texts are cleaned on the way out; these two were not). The browser shows them as formatted text, so a script in the file ran in the browser of whoever opened the page, with that person's rights. Together with finding 2 the Russian text could be attached to an entry of another System, so it would have run for that System's DM.
Fix: both are cleaned on the way out (`toDto` and `entity.links` in `routers/entity.ts`); the import leaves out a Russian text of an entry it does not hold. Test: `security-import.test.ts`, "is cleaned before it reaches a browser".

**4. Medium. A link across two Systems showed data of the other System.**
Who could do what: an import file could hold a link between an entry of the file and an entry of another System. `entity.links` then gave the importer the name, the kind and the list values (type, class, level, circle) of the other System's entry, whatever its audience; and the planted entry showed up on the other System's page as a link.
Fix: the import leaves such links out; `entity.links` reads only links of the entry's own System and never shows an entry of another System. Test: `security-import.test.ts`.

**5. Medium. The list of session logs gave away a hidden entry. This one is open to ordinary players on the site today.**
Who could see what: every player who may see a session log. When the summary of the log mentions an entry the player may not see (or a deleted one), the list of entries (`entity.list`) sent the summary as it is stored: with the id of the hidden entry and the name it was written with. The page of the log itself was right ("[unavailable entry]"); only the list row was wrong, in a value the screen does not show, so it is visible in the browser's network tab, not on the page.
How to reproduce: as the DM, mention a DM-only page in the summary of an open session log. As a player, open the Sessions tab and look at the answer of `entity.list` in the browser's developer tools: the row of the log holds `data-mention="<id>">Name of the hidden page`.
Fix: the list resolves the mentions of every formatted text before anything reads it (`entity.list` in `routers/entity.ts`). Test: `security-reads.test.ts` (it failed on exactly this).

**6. Low. Three calls told a player whether something exists.**
`entity.revert`, `entity.restore` and `story.move` answered "forbidden" for a thing that exists and "not found" for one that does not. The ids of changes are counted up, so a player could watch how many changes are made in the System. Fix: a player gets "not found" in all three. Test: `security-writes.test.ts`, "exactly as about one that does not exist", which holds every procedure to this.

**7. Low. Anyone could send a 1 GB file to the import.**
The ZIP import read its whole body (up to 1 GB) before it looked at who sent it. Fix: the login and "runs a System" are checked first (`archive.ts`). Test: `security-http.test.ts`.

**8. Low. The unused invite links of a removed DM kept working.**
A DM who was removed from a System could come back as a DM through an invite link they had made before. Fix: removing a member removes their unused links (`system.removeMember`). Test: `security-accounts.test.ts`.

**9. Low. No security headers.** Every answer now says: do not guess the type of a file, do not show the site inside a frame of another site, do not send the page address on to other sites (`server/src/security-headers.ts`, one line in `server.ts`). Test: `security-http.test.ts`. Not added: see point J.

### Not fixed: needs the owner's decision or is larger

**A. Medium. No limits.**
- Login: any number of password attempts, from anyone. Passwords need 8 characters and are stored with argon2, which is slow to guess against, but nothing stops the guessing. Proposal: at most 10 failed attempts per login name and per address in 15 minutes, kept in memory (to know the address behind Caddy the server must be told to trust the proxy).
- Uploads: every upload into a portrait or gallery leaves its file on disk, also after it is replaced (task F7 clears them). A player with a character can fill the disk. Proposal: a number of uploads per account per day.
- Sizes: every tRPC call may be 50 MB, also without a login; the picture routes read 8 MB before they check the login; the data of a link of a free kind has no size limit.
- The package `fflate` (ZIP) has a known fault: a broken ZIP can make it run without end (advisory GHSA-px8p-9vwx-vf98). Since finding 7 only someone who runs a System can send a ZIP. Proposal: `npm audit fix`.

**B. Medium, decision. An import adds accounts that exist to the new System without asking them.**
A copy takes a member by account id, a restore by login name, in the role the file says. After fix 1 the importer can no longer set their password, but: the person finds a System in their list they never joined, and their own DM can no longer set their password (the account is now also in a System that DM does not run). Proposal: an import brings in only accounts that are already in a System the importer runs; everyone else is invited by link.

**C. Low, decision. A player of two DMs.** After fix 1 neither DM can set this player's password; the player changes it themselves while they know it. If they forget it, nobody can help. Proposal: a one-time "set a new password" link that a DM hands over, instead of the DM typing a password.

**D. Low, decision. A class the players may not see, given to a player's character.** When the DM takes a hidden class for a player's character, the sheet shows the owner the name of the class (the Class text is written from it) and the class list holds its id. The Progression page hides the same name. Probably right as it is (a player knows their class); named because the two pages disagree.

**E. Low. A login name can be told to exist.** The login answers the same words for a wrong name and a wrong password, but takes longer for a name that exists. The invite page says "This login name is taken" (only with a valid link). Proposal: together with the limits of A.

**F. Low. The translation file import tells a DM whether an id is an entry of another System** ("made for another System" against "no longer exists"). Ids cannot be guessed. Proposal: one reason for both.

**G. Low. Two small values everyone who sees an entry receives:** the time of its last change (it moves when a hidden field changes) and the account id of its owner (not the name). Named for completeness.

**H. Low. A visible calculated field is worked out from all values, hidden ones too.** If the DM closes a field on one sheet and leaves open a field calculated from it, the result still tells something. Today no built-in formula reads a DM-only field.

**I. Low. Links in formatted text open in the same tab.** The cleaner means to open them outside with "noopener noreferrer", but those attributes are dropped again. No leak (the new header keeps the address from being sent on); a new task for the behaviour.

**J. Low. Two headers are missing.** A content security policy would be a second wall against a planted script; it needs the browser tests, which a cloud flow cannot run. "Always HTTPS" (HSTS) belongs in the Caddy file (hosting, not reviewed).

**K. Note. Uploaded files are not checked to be pictures.** Only the type the sender names is checked. Harmless: they are served only as one of the four picture types, with "do not guess the type"; SVG and HTML are refused.

**L. Note. A removed player keeps their login.** Their open session sees nothing of the System from the next call on (the membership is asked on every call); their characters stay theirs if they are added again.

**M. Note. An empty server belongs to its first visitor.** While there is no account, anyone can run the first setup. By design; it matters only for a new server with an empty database.

### Checked and found right

- Passwords: argon2id, never sent, never in an export. Session tokens: 32 random bytes, only their hash is stored, 90 days, ended by logout, by a change of password (other browsers) and by a DM's reset (all browsers).
- The session cookie: not readable by scripts, sent on same-site calls only, HTTPS only in production (the Docker image sets production).
- Invite links: 32 random bytes, one use, 14 days, the DM can take them back; a link never changes the role of someone already in the System.
- A removed player and a player after a password reset: every call refused on the old session.
- The cleaner of formatted text: 36 attacks (scripts, pictures with handlers, `javascript:` links in several spellings, frames, forms, styles, broken mention and secret-block attributes): nothing that runs gets through; a secret block with an unreadable audience becomes DM-only, never wider.
- ZIP import: only `export.json` and files named `pictures/<plain name>.<ext>` are unpacked, each up to its size limit; a picture is written under a new id (copy) or a checked plain id (restore), never under a path from the file.
- Pictures: an id typed in by hand is never taken as a field value; a replaced picture is no longer served to those who saw only the field; each kind of picture is served at its own address only.

## What was not reviewed

- The hosting: the server, the firewall, Docker, Caddy, the backups.
- The scripts in `scripts/`.
- The web app, except the one place where it shows stored text as HTML (`web/src/components/RichText.tsx`).
- Denial of service, beyond naming the missing limits.
- The work of the other flows of this round: D1 (live updates over WebSocket, a new way out), D2 (the DM table), C6, S12, W8, U11. When they are merged, each new procedure and route must be put on the lists of `security-writes.test.ts` and `security-http.test.ts` (the tests fail until it is), and `security-reads.test.ts` should call each new query.
- The cookie flags and the static files in the running server: `server.ts` starts the real server when it is loaded, so the tests cannot load it. Read, not tested.
- The packages the app uses, beyond `npm audit` (one finding, in A).

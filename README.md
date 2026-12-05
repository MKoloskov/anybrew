# AnyBrew Campaign Manager

The plan, decisions and phases are in `website docs\PLAN.md`. This file only says how to run what exists.

## Run it on this PC

Double-click **Start AnyBrew.bat**. It starts the app and opens http://localhost:5173.
Close the black window to stop it.

The first visit shows a one-time setup screen that creates the DM account and the first System.
A System is one rule set with all its content; **+ System** in the header adds another (for a different game).
Campaigns are made on the People tab. A campaign is a group of players and a tag on content, not a separate place.

To try it as a player on the same PC, create an invite link on the People tab and open it in a
private (incognito) window, so the two logins do not share a session.

## The hosted site

The app also runs at https://anybrew.quest, on one server at Hetzner Cloud (project "AnyBrew"): the app and Caddy, which provides HTTPS, as two Docker containers. Since 2026-12-04 the site is the master of the data: people have accounts there, and content is entered there. This PC holds copies of it, made every night.

Everything is done from this PC. The key to the server and its SSH settings are in `X:\Campaign Manager\misc` and nowhere else.

| Command | What it does |
|---|---|
| `powershell -File scripts\deploy.ps1` | Puts the last commit of `main` on the site, and keeps the data safe while doing it: builds the image on the server while the old version runs, copies the site's data to this PC, stops the app, copies the database as it stands to `/srv/anybrew/pre-release/<time>-<commit>` (the newest 5 are kept), starts the new version, and checks it: the app answers, the counts of accounts, memberships, entries, links and logged changes are the same, the schema audit is clean. When a check fails, the copy and the version before go back by themselves. The site is away for some seconds. Another branch than `main` is refused (`-AnyBranch` lifts that for one run). |
| `powershell -File scripts\test-site.ps1 -Up -Ref <branch>` | Starts the test site at https://test.anybrew.quest: a second app on the server with the version of that branch, on a fresh copy of the live data. The live site is not changed. The test site answers "Not found" until the browser has opened the link with its key once; the link is printed at the end, and the key is kept on the server only. `-Down` stops it and deletes its copy of the data. `scripts\deploy.ps1 -TestSite -Ref <branch>` runs the deployment steps on the test site instead of the live one; with `-SimulateFailure` a check fails on purpose, to try the way back. |
| `powershell -File scripts\pull-data.ps1` | Copies the site's data to this PC, into `X:\Campaign Manager\backups\site`: the database as `anybrew-site-<time>.db` (the newest 30 are kept) and every picture. Changes nothing on the site and nothing in the data of this PC. The scheduled task "AnyBrew nightly site copy" runs it every night at 03:30 (`-Install` sets it up, `-Remove` takes it away); each run adds a line to `site-backup-log.txt` there. |
| `powershell -File scripts\push-data.ps1 -Yes -OverwriteTheMaster` | Replaces everything on the site with the data of this PC, also accounts and what was entered there. Not for normal use any more: only on the owner's word for that one run. It first copies the site's data to this PC; the replaced data is also kept once on the server, in `/srv/anybrew/data-previous`. |
| `ssh -F "X:\Campaign Manager\misc\anybrew-ssh-config" anybrew` | A shell on the server. The app is in `/srv/anybrew`: `compose.yml`, `Caddyfile`, `.env` (the image in use), `data`. |
| `powershell -File scripts\create-server.ps1` | Made the server, its firewall, the key and the DNS records. Needed again only for a new server. |

- **To go back one version:** a failed deployment goes back by itself. By hand, later: the version before does not start on a database the new one has upgraded, so both go back together, and what was typed since the deployment is lost. On the server, in `/srv/anybrew`: `docker compose stop app`; copy `anybrew.db`, `anybrew.db-wal` and `anybrew.db-shm` from the folder in `pre-release` over the ones in `data` (remove those that the folder does not have); copy `.env.previous` over `.env`; `docker compose up -d`.
- **Backups of the site:** on the server itself each run of `pull-data.ps1` leaves a database copy in `/srv/anybrew/data/backups` (the newest 30), and each deployment one in `/srv/anybrew/pre-release` (the newest 5). The copy on this PC is the only one off the server until F2.
- **Not there yet:** a backup to storage off both the server and this PC (F2), a `release` branch and migrations as a step of their own (the rest of F16), and deployment from GitHub (F25).

## Where the data is

Everything is in one file: `server\data\anybrew.db`. Deleting it resets the app to first-run setup.

- **Pictures:** uploaded images are files in `server\data\uploads`. The pictures a DM chose for the login page are public and live apart from them, in `server\data\login-pictures`.
- **Backup:** `npm run backup` writes a timestamped copy of the database to `server\data\backups` and keeps the newest 30. It also copies every new picture into `server\data\backups\uploads`; that folder is shared by all copies and never pruned. To restore: stop the server, put the chosen copy back as `server\data\anybrew.db` (delete `anybrew.db-wal` and `anybrew.db-shm`), and copy `backups\uploads` into `server\data\uploads`. The login page pictures are copied the same way, into `backups\login-pictures`, and go back into `server\data\login-pictures`.
- **Nightly copy outside the repository:** `npm run backup:copy` writes a backup as above, then copies the database copies and `backups\uploads` to `X:\Campaign Manager\backups` (or to the folder given after `--`). Only new files are copied; the newest 30 copies are kept there too, and no picture is removed. Each run adds a line to `backup-log.txt` in that folder. The Windows scheduled task "AnyBrew nightly backup" runs it every night at 03:00, or at the next chance if the PC was off. Set it up, change it or remove it with `scripts\install-backup-task.ps1` (options `-Target`, `-At`, `-Remove`).
- **Export:** the Data tab downloads the whole System. With "Include pictures" (the default) it is a ZIP file holding `export.json` and every uploaded picture of the System; without, it is one JSON file. Either can be imported as a new System; a JSON file brings no pictures.
- **Import:** the Data tab offers two ways. "Import as a copy" makes a new System beside the others, with new ids and page addresses. "Restore" brings the same System back with its ids, for a server that does not hold it (a move to another server); it is refused when the System or any part of it is already there. A restore makes missing member accounts again without a password, and the DM sets one for each on the People tab.

## Working on a branch

Every task is built on its own branch, made from the latest `main` and named after the task (for example `f11-ci`). Its work and its fixes stay on that branch. It is merged into `main` as one squash commit, and only when the owner says so. After the merge the branch is deleted.

Several tasks can be built at the same time by cloud sessions, each on its own branch (the rules are in `CLAUDE.md`, Rule 6). Their branches are collected on a wave branch such as `wave-2`, one squash commit per task; the owner checks the wave as a whole, and it reaches `main` only when the owner says so. To look at a wave on this PC: `git switch wave-2`, then `npm run dev:copy`.

A branch never runs on the live data. A table migration or a schema change that is not merged yet would change the live database for good, and `main` would then refuse to start on it. So the server refuses to open `server\data\anybrew.db` from any branch but `main`. On a branch, start the app with:

    npm run dev:copy

It copies the live database and pictures once into `server\data\branches\<branch>\` and runs the app on that copy at http://localhost:5174 (server on port 3002), so it can run next to the live app. Later runs keep working on the same copy; `npm run dev:copy -- --fresh` makes a new one. The copy can be deleted after the merge. Setting `ANYBREW_ALLOW_LIVE_DB=1` switches the check off; don't.

## Checks

GitHub Actions runs the type check, the lint, the server tests, the schema check, the migration numbering check and the browser tests on every push and pull request (`.github\workflows\ci.yml`). A failed run shows as a red mark on the commit and the branch, and its browser test report can be downloaded from the run.

| Command | What it proves |
|---|---|
| `npm run typecheck` | The TypeScript of the server and of the web app compiles. |
| `npm run lint` | ESLint (`eslint.config.js`) finds no error in `server`, `web` and `e2e`: unused code, unsafe `any`, the rules of React hooks. |
| `npm test` | Server tests: accounts, invites, the change log, export/import, that a player cannot receive hidden data through any endpoint, and that campaigns and Systems stay closed to outsiders. |
| `npm run test:browser` | A real browser plays a DM and two players of different campaigns through setup, invites, a note with secret parts, the campaign wall, history and undo. Screenshots land in `e2e\screenshots`. Each run has its own database and pictures in `server\data\e2e`. |
| `npm run schema:check -w server` | The schemas in the code match the accepted snapshot. After a schema change it lists what the change needs (see the top of `server\src\schemas\versions.ts`). |
| `npm run migrations:check -w server` | The numbering of the table migrations (`server\drizzle`) and of the schema changes (`versions.ts`): consecutive, no repeats, files and journal agree, and the branch continues `origin/main` without changing or inserting before what main has. Skipped part: the comparison with main when `origin/main` is not fetched (`git fetch origin main`). Runs in CI. |
| `npm run schema:accept -w server` | Stores the schemas as the new snapshot, once nothing is missing. Commit `snapshot.json` with the code. |
| `npm run schema:audit -w server` | Looks through the database for data stored under ids no schema knows. Changes nothing. |

When a schema change carries data along, the server copies the database to `server\data\backups\before-schema-v<n>-<time>.db` before it starts. To take the change back: stop the server, put that copy back as `anybrew.db`, and run the earlier version of the code.

## Layout

- `server\` — the API, database and visibility filter. `src\visibility.ts` is the one place that decides what a viewer may see.
- `web\` — the browser app.
- `e2e\` — browser tests.
- `Dockerfile`, `deploy\` — the image of the hosted app, its compose file, the Caddy settings and the first-boot setup of the server.
- `scripts\` — the nightly backup task, and the commands of the hosted site.

# Teuz's suggestions — review and plan of updates

Written: 2026-11-21.
Ten suggestions on how to run the work and the infrastructure of AnyBrew were reviewed against the project as it stands. This file records the decision on each one and the order in which the accepted ones are built.
The tasks themselves are in `TODOs.md` (F11 to F17, A12, and changed F1, F2, A1); this file only names them.

## 1. Decisions

| # | Suggestion | Decision |
|---|---|---|
| 0 | Stack: MongoDB, React JS, Express | **Rejected**, except React, which we already use. The stack of `PLAN.md` section 8 stays. |
| 1 | Automated tests in GitHub CI: React Testing Library, Playwright, ESLint | **Accepted**, without React Testing Library for now. |
| 2 | Every feature in a branch, worked on in the cloud, squash-merged into `main` | **Accepted**, with one addition: a branch is checked on a copy of the data. |
| 3 | Data migrations go into one chronological pool | **Accepted.** The pool exists; a check of the numbering is added. |
| 4 | Releases come from a separate branch, with migration and validation after it | **Accepted**, with a simpler branch: `release` only points at a commit of `main`. |
| 5 | A branch is merged into `main` only on the owner's explicit word | **Accepted.** |
| 6 | Releases go through a workflow that applies the migrations | **Accepted.** Built together with hosting. |
| 7 | Persistent unique ids on all objects (MongoDB GUIDs) | **Principle accepted**, already true without MongoDB. One gap is closed: an import that keeps ids. |
| 8 | Hosting: a simple AWS S3 CDN | **Rejected** as hosting. An S3-type storage is used for the off-server backup. |
| 9 | A REST API so that Claude can set up the hosting itself | **Accepted:** the hosting provider must have an API, through which Claude sets up the hosting. This reading was confirmed by the owner on 2026-11-21. |

## 2. Reasons

### 0. Stack

- The app is built and tested on TypeScript, React + Vite, Fastify + tRPC + Zod, and SQLite + Drizzle. A change of database and server means rewriting the whole server and proving the visibility filter again, which is the riskiest part of the project.
- **MongoDB:** half of the data is relational (links between entities, members, campaigns, parties, requests, the change log). The document part, the field values, is already stored as JSON inside SQLite. MongoDB would add a second service to run and back up; today a backup is a copy of one file. It pays off with many simultaneous writers, not with 5 to 15 accounts.
- **Express:** Fastify does the same job. tRPC shares types between the server and the browser, so a renamed field fails the build instead of failing for a player. The owner does not read code, so this check matters.
- **Plain JavaScript:** would drop that same check.

**What if the hosting has no persistent disk?** The database file, the uploaded pictures and the backups need a disk that survives a restart. A VPS has one, so the plan is not affected. If the hosting ever has none, in this order of cost:
1. Attach a volume, where the platform offers one. No code change.
2. Keep SQLite and replicate it continuously to an S3-type storage (Litestream); the database is restored from there on start. Works for one server instance, which is all we need.
3. Move the database to a managed service: Turso (SQLite over the network) or PostgreSQL. All database access goes through Drizzle, so this replaces the storage layer, not the app.

In cases 2 and 3 the pictures and backups move to an S3-type storage, and the server still hands out each picture after checking who may see it.

### 1. Tests in CI

- The tests exist (Vitest on the server, Playwright in the browser) but run only by hand. The repository has no CI and no ESLint.
- **React Testing Library is left out for now:** it would be a third layer between the server tests, which prove visibility, and the browser tests, which prove the screens. It is added when a complex browser-only component appears, such as the DM summary table (D2).

### 2. Branches, cloud, squash

- Today every commit goes straight to `main`, and commits mix tasks. One branch per task and a squash merge give one commit per task.
- Work in the cloud is possible: the repository is on GitHub.
- **The addition:** the live database is on the owner's PC. A branch with a migration must not start on it: after going back to `main` the server refuses to start, because the database is "from a newer version". So a branch is started on a copy of the database and pictures (F14).

### 3. Migration pool

- Two numbered lists exist: table migrations (`server/drizzle`, 0000 to 0005) and schema changes (`server/src/schemas/versions.ts`, built in F5).
- **Added:** two branches can take the same next number. The number becomes final at the merge, and a check in CI fails when the numbers are not consecutive or repeat (F15).

### 4 and 6. Release branch and release workflow

- The valuable part is the validation after the migration. Order of a release: copy of the database, migration as its own step, validation (`schema:audit` and a short smoke test), switch to the new version, automatic return to the copy and the previous version on failure.
- The `release` branch has no commits of its own; it is only moved forward to a checked commit of `main`. A branch with its own fixes would drift from `main`, with no gain for one developer.
- Both have meaning only on a live server, so they are built with hosting (F16, after F1).

### 5. Merge on the owner's word

- It continues the existing rule "commit only after confirmation" (`CLAUDE.md`, Rule 3) and is written into `CLAUDE.md` (F13).
- Branch protection on GitHub (merge only through a pull request with green CI) is switched on if the owner's GitHub plan allows it for a private repository (A12).

### 7. Persistent ids

- Every object has a random text id that never changes, and every schema field has a stable id guarded by the snapshot test. MongoDB is not needed for this.
- **The gap:** importing a System gives every object a new id. This is on purpose, so an import makes a copy beside the original. A second mode, "restore with the same ids", is needed before hosting, so that addresses of pages and later re-imports keep pointing at the same objects (F17).

### 8. S3 as hosting

- S3 with a CDN serves static files only. The app needs a running server: the API, the visibility filter, the database.
- Pictures cannot lie on a public CDN: the server hands out a picture only to a viewer who may see its field.
- Only the browser part could move to S3, which would make two hostings out of one. The VPS with Docker and Caddy stays (`PLAN.md` section 8).
- **Used instead:** an S3-type storage as the target of the nightly off-server backup (F2).

### 9. API for setting up the hosting

- **What it means (confirmed 2026-11-21):** the provider has an API, and Claude sets up the server, DNS and deployment through it. Hetzner has an API and a command-line tool; deployment runs from GitHub Actions. The access token has narrow rights and is kept in secrets, never in the repository. Deleting a server or data needs the owner's confirmation each time. This is now part of A1 and F1.
- **Not meant and not built:** a REST API of the app itself, open to the internet for administration. It is an extra way in, and the app's own API is tRPC.

## 3. Order of work

**Step 1, now, before further feature work.** After it every task runs in its own branch with automatic tests.

| Order | Task | Content |
|---|---|---|
| 1 | F13 | The branch rules in `CLAUDE.md`: one branch per task, squash merge into `main` only on the owner's word. |
| 2 | F11 | CI on GitHub: type check, server tests, browser tests and the schema check on every push. |
| 3 | F14 | Starting a branch on a copy of the data. |
| 4 | F12 | ESLint, added to CI. |
| 5 | F15 | Check of the migration numbering. |
| — | A12 | Owner: branch protection on GitHub, if the plan allows it. |

**Step 2, before hosting.**

| Task | Content |
|---|---|
| F17 | Import of a System that keeps its ids ("restore"). |

**Step 3, with hosting** (after the structure of the app is built, `PLAN.md` section 7).

| Order | Task | Content |
|---|---|---|
| 1 | A1 | Owner: VPS account, domain, and an API token with narrow rights. |
| 2 | F1 | Deployment to the VPS, set up through the provider's API. |
| 3 | F2 | Nightly backup to an S3-type storage off the server. |
| 4 | F16 | The `release` branch and the release workflow with migration, validation and return on failure. |
| 5 | F6 | Security review of the visibility filter, before players are invited (unchanged). |

## 4. Open questions

None. Closed on 2026-11-21:
1. **Suggestion 9** meant an API of the hosting provider, so it is accepted in full.
2. **The disk question** is not pursued: the plan stays with a VPS, which has a persistent disk. The three ways in section 2 remain as a fallback only.

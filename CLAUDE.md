# Campaign Manager — project rules

These rules apply to every session started in `X:\Campaign Manager` or any folder inside it.

Project documents are in `X:\Campaign Manager\anybrew\website docs`:
- `PLAN.md` — the plan and all decisions.
- `Summary.md` — a short picture of the project as it stands.
- `TODOs.md` — the single list of open work.
- `Test-plan.md` — the owner's checks of what is built, with their steps.

## Rule 1: offer to update the Summary when a task is finished

When the task of the session is finished, and before the final message, ask the owner:
"Shall I update `Summary.md` with what changed in this session?"

- Ask once per finished task, not after every message, and not when the session only answered a question or read files.
- On "yes", update `Summary.md` so it describes the project as it is now (not a log of the session), and set its "Last updated" date.
- Do not update `Summary.md` without being asked or without this confirmation.

## Rule 2: all TODOs live in `TODOs.md`

- Every open task, follow-up, "not built yet" or "waits for the owner" item is written into `TODOs.md`. Do not keep TODO lists in other files, in code comments or only in the chat.
- Every task has three ratings, as defined at the top of `TODOs.md`:
  - **Priority:** P1 to P4.
  - **Complexity:** 1 to 5.
  - **Model:** Fable 5.2 for architecture, visibility and storage work and the hardest tasks; Opus 5.5 (medium) for general feature work; Sonnet 5.5 for small well-described changes; Haiku 5.5 for mechanical work; Owner for what only the owner can do.
- One exception (owner, 2026-11-27): the owner's checks of built work ("Owner check of …") live in `Test-plan.md`, not in `TODOs.md`. When a task is built that the owner should try by hand, add its check there as a list of steps to tick, and set that file's "Last updated" date. A fault found by a check becomes a task in `TODOs.md`.
- A new task goes into the fitting section with the next free ID.
- When a task is finished, move it to the "Done" table with the date. When work uncovers a new task, add it in the same session.
- Set the "Last updated" date of `TODOs.md` on every change.

## Rule 3: offer to commit after the Summary is updated

When the owner has asked to update `Summary.md` (Rule 1) and the update is written, ask the owner:
"Shall I commit the changes of this session to git?"

- Ask only then: not earlier in the session, and not when the owner declined the Summary update or the session changed no files.
- On "yes", commit the session's changes, including the updated documents, with a message that says what changed.
- Do not commit without this confirmation.
- Do not push any work done on the owner's PC without the owner's word (owner, 2026-11-27).
- A cloud session (work that runs off the owner's PC, on a clone from GitHub) commits and pushes to its own task branch without asking: that is how its work is saved. It never pushes to `main`.

## Rule 4: one branch per task

The repository is `X:\Campaign Manager\anybrew` (GitHub `origin`, default branch `main`).

- Every task from `TODOs.md` is built on its own branch, made from the latest `main` and named after the task, for example `f11-ci` or `u4b-request-pictures`. Never work or commit directly on `main`.
- The work, the review fixes and the follow-ups of a task stay on its branch. Commits (Rule 3) go to that branch.
- A branch reaches `main` only on the owner's explicit word. A task branch is merged as one squash commit whose message says what the task changed: either straight into `main`, or into a wave branch (Rule 6), which then moves `main` forward without a second squash, so `main` keeps one commit per task. Pushing from the owner's PC still needs the owner's word (Rule 3).
- A branch that changes the database (a table migration in `server/drizzle` or a schema change in `server/src/schemas/versions.ts`) never runs against the live database: start it with `npm run dev:copy`, which works on a copy of the data. The server refuses to open the live database from any branch but `main`.
- After a merge, the branch is deleted, and its data copy in `server\data\branches` can be removed.

## Rule 6: parallel flows in the cloud, collected in a wave

Several tasks may be built at the same time, each by a cloud session on its own branch (Rule 4), on a clone from GitHub and not on the owner's PC (owner, 2026-11-27). One session on the owner's PC is the coordinator: it starts the flows, reviews their branches and merges them into the wave.

- **The wave branch.** Finished flows are collected on one branch named `wave-<number>`, made from the latest `main`. The owner checks the whole wave at once on the PC (`npm run dev:copy` on the wave branch), not task by task (owner, 2026-11-28).
- **Into the wave without asking.** The coordinator merges a flow's branch into the wave as one squash commit, without asking the owner each time, when the flow's checks are green on GitHub and the coordinator has read its changes. It pushes the wave branch after each such merge. The flow's branch is then deleted.
- **Checked on the PC before the merge.** A flow runs on Linux and cannot run the browser tests. Before merging a flow, the coordinator runs the type check, the server tests, the schema check, the migration check and any new command of the branch on the PC; the browser tests are taken from the branch's CI run on GitHub.
- **Into `main` on the owner's word.** The wave reaches `main` only on the owner's explicit word, once per wave, with green CI on the wave. `main` moves forward to the wave without a second squash, so it keeps one commit per task.
- **A flow starts from the wave branch**, so it has the rules and the tasks merged before it. It is started as a cloud routine whose prompt holds the task, the files to read first, the rules of this section and the form of the report; a flow can ask nobody, so what the task leaves open is decided in the prompt or by the flow, and named in its report.
- **A flow does not edit the shared documents** (`TODOs.md`, `Summary.md`, `Test-plan.md`, `PLAN.md`). It ends with a report: what was built, the text for the "Done" table, the steps of the owner's check, and any new task it found. The coordinator writes these into the documents on the wave branch when it merges the flow. This replaces Rules 1 and 2 inside a flow; a flow does not ask the Rule 1 and Rule 3 questions.
- **Database changes.** Until the numbering check (F15) is in the wave, only one open flow at a time changes the database (a table migration in `server/drizzle`, a change in `server/src/schemas/versions.ts` or in the schema snapshot). With the check in place several may run; each takes its final numbers when it is merged into the wave.
- **Flows that would rewrite the same part of the app** are not started side by side; the coordinator resolves the smaller conflicts at the merge.
- **A flow never has the live data.** Its tests run on an empty database, as in CI.
- **Not for a flow:** a task that writes into the live data, needs a secret, or reads folders outside the repository (`Chronica Exports`, `Rules imports`). It is done on the PC.
- There is no fixed limit on the number of flows.

## Rule 5: nothing is stored on drives C: or D:, ever

- Do not write any Claude-related or project-related file to drive C: or D:: no project files, no memory, no backups, no temporary files, no copies, no logs, no downloads. Use drive X:. This is permanent.
- Claude Code's own data (settings, sessions, memory, plugins) lives in `X:\!Claude\config` (`CLAUDE_CONFIG_DIR`); its temporary files in `X:\!Claude\tmp` (`CLAUDE_CODE_TMPDIR`). The global rules are in `X:\!Claude\config\CLAUDE.md`.
- Temporary files of this project go into `X:\Campaign Manager\tmp` (not in the repository), not into a scratchpad or the system temp folder on C:.
- Backups go to `X:\Campaign Manager\backups`.
- A hook (`X:\!Claude\hooks\block-c-d.ps1`) blocks file-tool writes to C: and D:; shell commands must follow the rule by themselves.
- Programs that keep their own install files on C: (Windows, VS Code, Node, npm, Playwright browsers, the Windows task scheduler, the Claude desktop app) are left as they are; do not add new data there.

# Project rules — Campaign Manager (AnyBrew)

Last updated: 2026-12-24 (moved from `CLAUDE.md` into this file and brought up to the personal rules of 2026-12-21).
Copied from the personal rules (`X:\!Claude\Personal project rules.md`) of: 2026-12-21.

The rules of this project. Every session in `X:\Campaign Manager` or any folder inside it reads this file at the start and follows it. This file wins over the personal rules; the global rules in `X:\!Claude\config\CLAUDE.md` still apply.

All parts of the personal rules apply: the repository is on GitHub (part 6), the project has data that must not be lost (part 7) and a hosted site (part 8).

Each part is marked:
- **[rule]** — stated by the owner.
- **[practice]** — how the work has been done, never stated as a rule. The owner may drop or change these.

Three rules already apply everywhere through `X:\!Claude\config\CLAUDE.md` and are only named here: nothing is stored on drives C: or D: (part 9), the model of a subagent is chosen by its task (part 3), and every session plans first and works only on the owner's word (rule 2.7).

## Values of this project

| Value | This project |
|---|---|
| Project folder | `X:\Campaign Manager` |
| Repository | `X:\Campaign Manager\anybrew`; GitHub `origin`, default branch `main` |
| Documents folder | `X:\Campaign Manager\anybrew\website docs` |
| Temporary files | `X:\Campaign Manager\tmp`, outside the repository |
| Backups | `X:\Campaign Manager\backups`, outside the repository |
| Secrets | `X:\Campaign Manager\misc`, outside the repository |
| The checks | Type check `npm run typecheck`; lint `npm run lint`; server tests `npm test`; browser tests `npm run test:browser`; build `npm run build`; data checks `npm run schema:check -w server` and `npm run migrations:check -w server` |
| Project tools | `X:\Campaign Manager\tools`; shared tools in `X:\!Claude\tools` (GitHub CLI `X:\!Claude\tools\gh\bin\gh.exe` with `GH_CONFIG_DIR` set to `X:\!Claude\tools\gh-config`) |
| Live site | https://anybrew.quest, one Hetzner Cloud server; test site https://test.anybrew.quest when switched on |
| Master of the data | The live site (owner, 2026-12-04). The Obsidian vault `X:\Abyss\D&D Faerun Reboot` is still the master of rules and spells. |
| Folders outside the repository the project reads | `X:\Campaign Manager\Chronica Exports`, `X:\Campaign Manager\Rules imports` |

## Additions and overrides of this project

1. **Models (owner, 2026-12-21, to save usage). Overrides the table of part 3.** Fable 5.2 is used for design tasks and reviews only. Opus 5.5 (medium) builds everything, including visibility and storage work and the hardest tasks. The table in part 3 below is changed to match.
2. **Branches that change the database (owner, 2026-11-27). Adds to part 7.** A branch that changes the database (a table migration in `server/drizzle` or a schema change in `server/src/schemas/versions.ts`) is started with `npm run dev:copy`, which works on a copy of the data. The server refuses to open the live database from any branch but `main`. After the merge, the branch's data copy in `server\data\branches` can be removed.
3. **The owner checks a wave on the PC (owner, 2026-11-28). Adds to part 6.1.** The owner checks the whole wave at once with `npm run dev:copy` on the wave branch. Before a larger change goes live, it is also checked on the test site (part 8; owner, 2026-12-24).
4. **The coordinator's checks on the PC. Adds to 6.3 step 6.** Before merging a flow, the coordinator runs the type check, the server tests, the schema check, the migration check and any new command of the branch on the PC. The browser tests are taken from the branch's CI run on GitHub.
5. **Database changes in flows. Adds to part 6.1.** The check of the migration numbering is in place (F15, built in wave 2): `npm run migrations:check -w server`, also a step in CI. So several flows may change the database at once (a table migration in `server/drizzle`, a change in `server/src/schemas/versions.ts` or in the schema snapshot); each takes its final numbers when it is merged into the wave.
6. **Not for a flow. Adds to part 6.1.** A task that reads `Chronica Exports` or `Rules imports` is done on the PC.
7. **The data and the site (owner, 2026-12-04). Adds to parts 7 and 8.** The live site is the master of the data: people have accounts there and content is entered there. `scripts\pull-data.ps1` copies the site's data to `X:\Campaign Manager\backups\site` (nightly scheduled task "AnyBrew nightly site copy"). `scripts\push-data.ps1` refuses to replace the site's data without `-OverwriteTheMaster`. Deployment runs from the owner's PC only, with `scripts\deploy.ps1`; the test site with `scripts\test-site.ps1`. Secrets (the Hetzner token, the server key) are in `X:\Campaign Manager\misc`.

## 1. Project documents

**[rule]** Every project keeps these documents in one folder of its repository (here `website docs`). Each has a "Last updated" date in its first lines, set on every change.

| Document | What it holds |
|---|---|
| `PLAN.md` | The plan and every decision. A decision names who made it and when, for example "(owner, 2026-11-27)". |
| `Summary.md` | A short picture of the project as it stands now. Not a log of sessions. |
| `TODOs.md` | The single list of open work, and the "Done" table. |
| `Test-plan.md` | The owner's checks of what is built, as steps to tick. |
| `README.md` (repository root) | Only how to run what exists: the commands, where the data is, how to work on a branch, what each check proves. |

**[practice]**
- The documents are in plain language. The owner tests behaviour and does not read code, so the documents say what a thing does for its user, and automated tests carry the review of the code.
- Documents that overlap are merged. A runbook is a section of `PLAN.md`, not a file of its own.
- A session starts by reading `Summary.md`, `TODOs.md` and the sections of `PLAN.md` that its task names.

**[practice]** The parts of each document, in this order:

- **`PLAN.md`:** numbered sections. First the decisions made, then the goals, the core concept, the features, the phases, the open decisions, the stack. Every later feature plan is a new numbered section with its decision date in the heading.
- **`Summary.md`:** the "Last updated" line with the state in a few sentences; "What it is"; "Where things are" (a table: place, what is in it, covering the repository, the documents, the data, the backups, the tools, the secrets, the temporary files); "How it is built"; then the state of each area.
- **`TODOs.md`:** the "Last updated" line with what changed; "How to read the ratings"; when a wave is planned, its section with the rounds; one section per letter, each a table `ID | Task | Priority | Complexity | Model`; "Frozen"; "Done", a table `ID | Task | Finished`, newest first.
- **`Test-plan.md`:** the "Last updated" line; "How to use it" (how to start the project, how to tick a step, what happens with a fault); "Open checks", one heading per task with its steps and "Decided:" under them; "Checked".

## 2. Rules of every session

### 2.1 Offer to update the Summary when a task is finished **[rule]**

When the task of the session is finished, and before the final message, ask the owner: "Shall I update `Summary.md` with what changed in this session?"

- Ask once per finished task, not after every message, and not when the session only answered a question or read files.
- On "yes", update `Summary.md` so that it describes the project as it is now, and set its "Last updated" date.
- Do not update `Summary.md` without being asked or without this confirmation.

### 2.2 All TODOs live in `TODOs.md` **[rule]**

- Every open task, follow-up, "not built yet" or "waits for the owner" item is written into `TODOs.md`. No TODO lists in other files, in code comments or only in the chat.
- Tasks are grouped in sections with a letter each: one for the owner's own actions, one for foundation and upkeep, then one per area of the project. A new task goes into the fitting section with the next free ID, for example `F12`.
- Every task has three ratings, defined at the top of `TODOs.md`:
  - **Priority:** P1 do next (blocks other work or risks losing data), P2 the planned next steps, P3 wanted and can wait, P4 later or optional.
  - **Complexity:** 1 minutes and one small change; 2 one short session and one part of the project; 3 one full session, several parts, new tests; 4 several sessions and a new mechanism; 5 a new subsystem or a change of architecture.
  - **Model:** see part 3.
- When a task is finished, move it to the "Done" table with the date and one paragraph: what was built, the main files, the tests, and what was found and fixed on the way.
- When work uncovers a new task, add it in the same session.
- The owner's checks of built work do not go into `TODOs.md`. They go into `Test-plan.md` (2.3).
- Things the owner has put aside are listed under "Frozen": they are not tasks until the owner asks.

### 2.3 The owner's checks live in `Test-plan.md` **[rule]**

- When a task is built that the owner should try by hand, add its check to `Test-plan.md` as a list of steps to tick (`- [ ]`), and under it the decisions that were taken while building.
- A check with every step ticked is moved to "Checked" with the date.
- A fault found by a check becomes a task in `TODOs.md`.

### 2.4 Offer to commit after the Summary is updated **[rule]**

When the owner has asked for the Summary update and it is written, ask: "Shall I commit the changes of this session to git?"

- Ask only then: not earlier in the session, and not when the owner declined the Summary update or the session changed no files.
- On "yes", commit the session's changes, including the updated documents, with a message that says what changed.
- Do not commit without this confirmation.

### 2.5 What needs the owner's word, each time **[rule]**

- Pushing any work done on the owner's PC.
- Merging into `main`.
- Deploying to a live site. "Merge and push" does not include "deploy".
- Replacing or deleting live data, deleting a server, and deleting anything other than a merged task branch.

A go-ahead covers the one action it was given for, not the next one of its kind.

### 2.6 Questions to the owner are asked in the chat **[rule]**

(owner, 2026-12-20) Every question for the owner is written in the chat, in full, as one numbered list with a proposal for each, so the owner can answer there without opening a file.

- A document may record that a point is open and link to the chat's question, but a question that exists only in a document has not been asked.
- When a document holds the background (a design, a review), the chat still states each question and its proposal on its own, in a sentence or two; the document is named for the details.
- This holds for every message that waits for the owner: the final report of a task or wave, the questions before planning, and decisions a design leaves open.

### 2.7 Plan first, work on the owner's word **[rule]**

(owner, 2026-12-21) Global: the full rule is in `X:\!Claude\config\CLAUDE.md` under "Plan first, work on the owner's word", and applies to every session, in a project or outside one.

- Every new session starts with a discussion and a plan. Nothing is built or changed until the plan is agreed and the owner clearly says to start, for example "You can start working".
- Answers to questions and agreement with a point of the plan are not the go-ahead; when unsure, ask.
- The go-ahead covers the agreed plan only, and does not replace the go-aheads of 2.5.
- A cloud flow is exempt: its prompt is the plan and the go-ahead (6.1).

## 3. Models

**[rule]** The model of a task is written in its row in `TODOs.md`. Changed for this project (owner, 2026-12-21; addition 1):

| Model | Work |
|---|---|
| Fable 5.2 | Design tasks and reviews only. |
| Opus 5.5 (medium) | All building: general feature work, the planning of features, and also architecture, visibility (access rules), storage work and the hardest tasks (complexity 3 to 5, some 2). |
| Sonnet 5.5 | Small, well-described changes (complexity 2). |
| Haiku 5.5 | Mechanical work: renames, list edits, simple data entry (complexity 1). |
| Owner | What only the owner can do. |

**When the session's model is not the model of the task's row (owner, 2026-12-19).** Before starting, the session says so once and proposes to build the task in a subagent that runs on the row's model. On "yes", the session writes the subagent's brief (the task, the files to read first, the rules, the checks, the form of the report), then reads its changes, runs the checks itself and writes the documents. On "no", the session builds the task itself.

Subagents follow the global rule: Sonnet or Haiku for mechanical or high-volume work, Opus for work that needs judgment, Fable only when the owner asks; say which model each runs on when starting more than two.

## 4. Pipeline: from an idea to tasks

**[practice]** A feature is planned before anything is built.

1. Read `Summary.md`, `TODOs.md` and the fitting parts of `PLAN.md`, and look at the code the feature touches.
2. Write the plan as a new numbered section of `PLAN.md`: what exists today, what is to be built, how it is stored, what changes for existing behaviour, the build order.
3. Ask the owner the open questions as one numbered list, so that the owner can answer "1 - yes, 2 - the first option". Give a proposal with each question.
4. Write the answers into the plan as decisions, with "owner" and the date. What Claude proposed and the owner did not confirm is marked as a proposal.
5. Split the work into tasks in `TODOs.md`, with their ratings and the order to build them in. Each step leaves the project working.
6. For a screen the owner wants to design: make mock-ups first, readable on a PC and on a phone. They are kept in the documents folder (`website docs\mockups`); where a mock-up and the plan differ, the plan wins.
7. Build only when the owner says so (rule 2.7).

## 5. Pipeline: building one task

**[rule]** for the branch rules, **[practice]** for the rest.

1. **Branch.** Every task from `TODOs.md` is built on its own branch, made from the latest `main` and named after the task: its ID and a short name, for example `f12-lint` or `u4b-request-pictures`. Never work or commit directly on `main`, with two exceptions (owner, 2026-12-19; taken over for this project by the owner, 2026-12-24): the first commit of a new repository, and a commit that changes only documents. The work, the review fixes and the follow-ups of a task stay on its branch.
2. **Build.** Change only what the task needs, in the style of the code around it. No new package without need; name any that is added.
3. **Tests.** New automated tests for what was built, at the level that proves it: tests of the logic, and a test through the real interface when the task has a screen. Where users have different rights, test as each kind of user; what a user may not see is never sent to them, and this is enforced and tested on the server side, not by hiding things on the screen.
4. **Checks.** Run all the checks of the project (see "Values of this project") before a commit. All must pass. A failure is reported, never hidden.
5. **Documents.** Move the task to "Done"; add its check to `Test-plan.md`; add the tasks found on the way.
6. **End of the session.** The Summary question (2.1), then the commit question (2.4). The commit goes to the task's branch. A commit message starts with the task's ID: `<ID>: <what the task changed>`; a commit of documents only is `Docs: <what changed>`.
7. **Merge.** A branch reaches `main` only on the owner's explicit word, as one squash commit whose message says what the task changed, so `main` keeps one commit per task. After the merge the branch is deleted (and its data copy, addition 2).

When the repository is on GitHub, CI runs the same checks on every push and pull request (`.github/workflows/ci.yml`).

## 6. Pipeline: a wave of parallel cloud flows

**[rule]** For a project with a GitHub repository. Several tasks are built at the same time, each by a cloud session (a "flow") on its own branch, on a clone from GitHub and not on the owner's PC. One session on the owner's PC is the coordinator: it starts the flows, reviews their branches and merges them.

**[practice]** What must exist before the first flow:
- The repository is on GitHub, and the project's `CLAUDE.md`, `Project rules.md` and documents are inside it.
- CI on GitHub runs the checks on every push.
- The owner has installed the Claude GitHub App for the repository; without it a flow cannot push its branch.
- The GitHub CLI in `X:\!Claude\tools` is signed in, so the coordinator can read CI runs.
- The checks pass on an empty clone: a flow has no data and no secrets.

### 6.1 The rules

- **The wave branch.** Finished flows are collected on one branch named `wave-<number>`, made from the latest `main`. The owner checks the whole wave at once, not task by task, on the PC with `npm run dev:copy` on the wave branch (addition 3).
- **Rounds.** A wave is planned in `TODOs.md` as rounds: a table per round with task, model and what it needs. Tasks that would rewrite the same part of the project are not put side by side. A round starts when the round before it is merged. The coordinator does not move a task to another round without telling the owner why.
- **A flow starts from the wave branch**, so it has the rules and the tasks merged before it.
- **A flow can ask nobody.** What the task leaves open is decided in the prompt or by the flow, which chooses the simpler option and names every such decision in its report. A question that only the owner can answer and that changes the result much is asked before the flow starts.
- **A flow commits and pushes its own task branch without asking.** That is how its work is saved. It never pushes to `main` or to the wave branch, and opens no pull request.
- **A flow does not edit the shared documents** (`TODOs.md`, `Summary.md`, `Test-plan.md`, `PLAN.md`, `Project rules.md`, `CLAUDE.md`). It ends with a report: what was built, every decision it took, the exact results of the checks, the branch and commit, the text for the "Done" table, the steps of the owner's check, and any new task it found. The coordinator writes these into the documents on the wave branch. Inside a flow this replaces 2.1 to 2.4.
- **Into the wave without asking.** The coordinator merges a flow's branch into the wave as one squash commit, without asking the owner each time, when the flow's checks are green on GitHub and the coordinator has read its changes and run the checks on the PC (addition 4). It pushes the wave branch after each merge and deletes the flow's branch.
- **Into `main` on the owner's word.** Once per wave, after the owner's check, with green CI on the wave. `main` moves forward to the wave without a second squash, so it keeps one commit per task.
- **Database changes.** Unless a check of the migration numbering is in place (here it is: F15, addition 5), only one open flow at a time changes the database (a table migration in `server/drizzle`, a change in `server/src/schemas/versions.ts` or in the schema snapshot). With the check, several may run; each takes its final numbers when it is merged into the wave.
- **A flow never has the live data.** Its tests run on empty data, as in CI.
- **Not for a flow:** a task that writes into live data, needs a secret, or reads folders outside the repository (such as `Chronica Exports` and `Rules imports`, addition 6). It is done on the PC.
- **A security fault does not wait for the wave.** It becomes a task on its own branch from `main` and goes out on the owner's word.
- There is no fixed limit on the number of flows. The flows and the coordinator share the account's usage limit; a round with several heavy flows can use it up.

### 6.2 The prompt of a flow **[practice]**

A flow starts with nothing but its prompt and the repository. The coordinator writes each prompt from the task's row and the plan section it names, after a short look at the code it will touch. Each prompt is saved in the documents folder as `flows/<wave and round>/<ID>-<model id>.txt` and committed before the round starts. The frame:

1. **Who you are.** One of several parallel flows on this repository; what the project is and what it is built with; nobody can answer questions; decide, choose the simpler option, name every decision in the report.
2. **Start.** The exact command that fetches `main` and the wave branch and makes the task branch from the wave branch. What to read first: `Project rules.md`, the plan sections, the files.
3. **Task.** What exists today. What to build, in numbered steps. The decisions already made. What is out of scope.
4. **Tests.** The tests to add, and which of them cannot be run in the cloud and are left to CI.
5. **Rules.** Work only on the task branch. Do not edit the shared documents. What the task may do to the database and which numbers to take. Which other flows run at the same time, which files they share, and to keep changes in shared files small and put new code into new files. Change only what the task needs. The list of checks to run before committing; all must pass; do not hide a failure. The commit message starts with `<ID>:`; then push; no pull request.
6. **Final report.** As in 6.1.

What a flow needs from outside the repository goes into its prompt as text.

### 6.3 The coordinator's steps **[practice]**

1. **Start** each flow as a one-time cloud routine (the `RemoteTrigger` tool, loaded with `ToolSearch`, `action: "create"`, a start time a few seconds ahead), with the model of the task's row, the repository as its source, only the file tools and Bash allowed, and the owner's connectors cleared. Send the calls of a round in one message. Keep the trigger ids: listing all routines returns every prompt in full.
2. **Wait** with one long background wait, not by polling; the cloud sends no notice. A finished flow has pushed its branch; the run log of its trigger ends with its report; `gh run list --branch <branch>` shows the CI run of the push.
3. **Before each merge,** look at the state of the folder. Other sessions may work in it: changes the coordinator did not make are left alone, and the owner is asked.
4. **Read the diff** of the flow against the wave. Look for what the task did not ask for, for data sent to users who should not get it, and for tests that prove little.
5. **Squash-merge** into the wave, one flow at a time: first the flows that meet nobody, last the ones that share files. Resolve conflicts by keeping the intent of both sides. Give migrations their final numbers.
6. **Run the checks on the PC** before committing: the type check, the server tests, the schema check, the migration check and any new command of the branch (addition 4). A flow ran on Linux and never on Windows. Checks a flow could not run, such as the browser tests, are taken from its CI run.
7. **When something is wrong:** fix it when it is small, and say so in the commit. Otherwise undo the merge and send the flow back with a new prompt that names the existing branch and the fault.
8. **Commit** as one commit, `<ID>: <what the task changed>`. Then write the documents on the wave branch (the "Done" row, the new tasks, the owner's check with "Decided by the flow") and commit them as `Docs: <ID> done`. Push the wave, delete the flow's branch.
9. **After the last merge of a round:** check the CI run of the wave, bring `Summary.md` up to date, and report to the owner: what is in the wave, what was fixed by hand, what the flows decided, what is open. Then ask whether to start the next round.

Known limits of a flow (2026-12-05; check again before relying on them): it cannot download a browser, so it cannot run browser tests; it cannot read the owner's drives; it starts a few minutes after it is created. The exact tool calls of this project, and what was tried and does not work, are written into `PLAN.md` as its runbook.

## 7. Data safety

For a project with data that must not be lost.

**[rule]**
- **A branch never runs on the live data.** A branch is started on a copy of the data (`npm run dev:copy`, addition 2), and the program itself refuses to open the live data from any branch but `main`. The copy is removed after the merge.
- **One master of the data.** It is written down which place holds the master copy: the live site (addition 7). Content is entered there; every other place holds copies. A script that would overwrite the master refuses to run without an explicit switch (`push-data.ps1 -OverwriteTheMaster`), and first saves what it would replace.
- **Secrets stay outside the repository** in one folder of the project (`X:\Campaign Manager\misc`), and are never copied into the repository or a chat. An access token has narrow rights.

**[practice]**
- **Changes to the shape of the data are numbered lists** in the repository. A check in CI fails when numbers repeat, leave a gap, or do not continue `main`. A change that would lose stored data is refused until a migration for it exists.
- **A copy before every change of the data's shape,** made by the program itself.
- **Nightly backups** by a scheduled task: only new files are copied, a fixed number of the newest copies is kept, and each run adds a line to a log file. The backup lives outside the repository.
- **Tests never touch live data.** They make their own folders inside the project, never in the system temp folder.
- **A security review before other people are let in.** Every way out of the server is listed and tried as each kind of user, and the tests keep that list, so a new way out that is not put on it fails a test.

## 8. Releases to a hosted site

For a project with a live site. **[practice]**, except the first point.

- **[rule]** A deploy happens only on the owner's word, and only from `main`.
- Hosting is set up through the provider's API by scripts in the repository, run from the owner's PC. No key to the server is stored on GitHub unless the owner decides otherwise.
- Before a larger change goes live, the owner checks it on a test site (`scripts\test-site.ps1`): a second copy on the server, on a fresh copy of the live data, closed to everyone without its key.
- A deployment (`scripts\deploy.ps1`) keeps the data safe: it builds the new version while the old one runs, copies the live data, starts the new version and checks it (it answers; the counts of the main data are the same as before). When a check fails, the copy and the version before go back by themselves.
- After a release, `TODOs.md` records the counts before and after, and where the data of before is kept.

## 9. Where files go

**[rule]**, global: nothing Claude-related or project-related is written to drive C: or D:, ever. For this project:

- Temporary files go into `X:\Campaign Manager\tmp`, outside the repository.
- Backups go into `X:\Campaign Manager\backups`.
- Tools shared by several projects are in `X:\!Claude\tools`; a tool of this project only is in `X:\Campaign Manager\tools`. Their settings are beside them.
- Tests are set up so that they do not write to the system temp folder.
- Programs that keep their own install files on C: (Windows, VS Code, Node, npm, Playwright browsers, the Windows task scheduler, the Claude desktop app) are left as they are; no new data is added there.

## 10. Working with the owner

**[practice]**
- The owner does not read code. A report says what changed for the user of the project, what was checked and how, what was fixed on the way, what was decided without the owner, and what is open.
- Questions go to the owner in the chat (rule 2.6) as one numbered list, each with a proposal. The owner answers by number, often in a word.
- A risk that is found becomes a task with a proposed place in the order, not only a remark in the chat.
- When the owner's wish and a written rule differ, say so and ask which stands; when the owner changes a rule, write the change into this file with "owner" and the date, and ask once whether it belongs in the personal rules too.
- When the personal rules have a newer "Last updated" date than the one in this file's header, tell the owner and offer to bring this copy up to date; the additions and overrides above stay.

## 11. Working habits

**[practice]**
- Change the project documents with the Edit tool, which keeps their line endings. After a larger edit, check that the file holds no tab characters and no conflict markers.
- When a script must edit a file, write the script to a file in `X:\Campaign Manager\tmp` and run it. A script passed inline to the shell can lose its backslashes.
- Before switching a branch, resetting or cleaning, look at `git status`. Changes the session did not make belong to someone else.
- What was tried and does not work is written into the runbook under "do not try it again".
- A task marked "check" in `TODOs.md` may turn out to be done already: look before building.
- Say exactly what was verified and how: "read and parsed, not run" is different from "run".

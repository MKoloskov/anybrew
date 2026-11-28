# AnyBrew — running wave 2 with parallel cloud flows

Last updated: 2026-11-28 (wave 2 is finished and in `main`; the file stays as the runbook for a next wave).
A runbook for the coordinator: a Claude Code session on the owner's PC that starts cloud flows, reviews their branches and merges them into the wave. It is written so that a fresh session can run a round without the history of the session that set this up.

To use it, the owner opens a new session in `X:\Campaign Manager\anybrew` and says, for example: "Run round A of wave 2 by `website docs/multi-plan.md`."

The rules are in `CLAUDE.md` (Rule 6 above all). The tasks, their rounds and their ratings are in `TODOs.md`, section "Wave 2"; this file does not repeat them. Read only the rows and the `PLAN.md` sections of the round you run.

## 1. State on 2026-11-28

- Wave 2 is finished: rounds A, B and C were merged into `wave-2`, and on the owner's word of 2026-11-28 `main` was moved forward to it. The sections below describe how its rounds were run; for a next wave, read `wave-2` as the new wave branch.
- The Claude GitHub App is installed for `MKoloskov/anybrew`: a flow can clone and push branches.
- Proven: three flows side by side, each one to three minutes for a small task.

## 2. Facts you need

| Thing | Value |
|---|---|
| Repository | `https://github.com/MKoloskov/anybrew` (private) |
| Starting a flow | The `RemoteTrigger` tool. It is deferred: load it with `ToolSearch`, query `select:RemoteTrigger`. |
| Cloud environment | `env_013vNneQBWL7WXCxCZNb3Qzv` ("Default") |
| Model ids | `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`. Use the model of the task's row. |
| GitHub CLI | `X:\Campaign Manager\tools\gh\bin\gh.exe`, with `GH_CONFIG_DIR` set to `X:\Campaign Manager\tools\gh-config` |
| Temporary files | `X:\Campaign Manager\tmp`. Never drive C: or D: (`CLAUDE.md` Rule 5). |

What does not work, so do not try it again:
- The Agent tool with `isolation: "remote"` fails in this folder and leaves a worktree behind.
- `RemoteTrigger` with `action: "list"` returns every routine with its whole prompt, tens of thousands of tokens. Keep the trigger ids from your own `create` calls and use `list_runs` with a trigger id.
- A flow cannot run the browser tests (the browser download is blocked in the cloud). Tell it not to try. CI on GitHub runs them after its push.
- A flow cannot read `X:\`, the Obsidian vault, `Chronica Exports`, `Rules imports` or the live database. What it needs from there goes into its prompt as text.

## 3. Starting a flow

One `RemoteTrigger` call with `action: "create"` per flow; send the calls of a round in one message. The body:

```json
{
  "name": "anybrew flow <ID>: <short name>",
  "run_once_at": "<UTC time of this PC now, plus 20 seconds>",
  "enabled": true,
  "clear_mcp_connections": true,
  "job_config": {
    "ccr": {
      "environment_id": "env_013vNneQBWL7WXCxCZNb3Qzv",
      "session_context": {
        "model": "<model id>",
        "sources": [{"git_repository": {"url": "https://github.com/MKoloskov/anybrew"}}],
        "allowed_tools": ["Bash", "Read", "Write", "Edit", "Glob", "Grep"]
      },
      "events": [{"data": {
        "uuid": "<a fresh lowercase v4 uuid>",
        "session_id": "",
        "type": "user",
        "parent_tool_use_id": null,
        "message": {"role": "user", "content": "<the prompt>"}
      }}]
    }
  }
}
```

- Get the time with `date -u -d "+20 seconds" +%Y-%m-%dT%H:%M:%SZ` and the ids with `python -c "import uuid;print(uuid.uuid4())"`.
- The cloud clock runs about 4.5 minutes behind this PC. A flow created this way starts about five minutes later. That is normal; `list_runs` is empty until then.
- `clear_mcp_connections: true` keeps the owner's connectors out of the flow; a flow does not need them.
- A routine cannot be deleted from here. A fired one-time routine switches itself off.

## 4. The prompt of a flow

A flow starts with nothing but its prompt and the repository, and can ask nobody. Write each prompt from the task's row in `TODOs.md` and the `PLAN.md` section it names, after a short look at the code it will touch. Use this frame:

```text
You are one of several parallel flows working on the anybrew repository (a TypeScript app for
tabletop campaigns: `server` with Fastify, tRPC, SQLite through drizzle and vitest tests; `web`
with React, Vite and Tailwind; browser tests with Playwright in `e2e`). Nobody can answer
questions during this run. Decide what the task leaves open yourself, choose the simpler
option, and name every such decision in the final report.

## Start
Run `git fetch origin main:refs/remotes/origin/main wave-2:refs/remotes/origin/wave-2 &&
git checkout -b <branch> origin/wave-2` (the migration check compares with origin/main). Read `CLAUDE.md`
(Rule 6 is about you) and these parts first: <PLAN.md sections, files>.

## Task <ID>
<What exists today. What to build, in steps. The decisions already made. What is out of scope.>

## Tests
<Server tests to add. A browser test in `e2e` when the task has a screen: write it in the style
of the existing ones, as DM and as a player where visibility matters. You cannot run browser
tests here; do not try to install a browser. CI runs them after the push.>

## Rules
- Work only on the branch `<branch>`. Never commit or push to `main` or `wave-2`.
- Do not edit `website docs/` (TODOs.md, Summary.md, Test-plan.md, PLAN.md, multi-plan.md) or CLAUDE.md.
- Database: <"no database change" or "a table migration with `npm run db:generate -w server` and
  / or a schema change entry in `versions.ts`, then `npm run schema:accept -w server`; follow the
  top of `versions.ts`">.
- Change only what the task needs. Follow the style of the code around it. Use the colour
  tokens and components that exist; no new package without need, and name any you add.
- Before committing, run in the repository root: `npm ci`, `npm run typecheck`, `npm test`,
  `npm run schema:check -w server`, `npm run migrations:check -w server`, `npm run build`.
  All must pass. Do not hide a failure: report it.
- Commit with a message that starts with `<ID>:`, then `git push -u origin <branch>`.
  Do not open a pull request.

## Final report
What was built (files). Every decision you took. The exact results of the checks. The branch
and commit that were pushed. The text for the "Done" table of TODOs.md (one paragraph, in the
style of the existing rows). The steps the owner follows by hand to check it in the app, as a
list to tick. Any new task you noticed.
```

Notes for writing prompts:
- Name the branch after the task, as in Rule 4: `i1-inventory`, `s11-library-browser`.
- Give a flow the file names it will meet others in (the last column of the round's table in `TODOs.md`) and ask it to keep its changes there small.
- For S1, paste the text of the Obsidian notes `_Schema\Spell.md`, `Component.md` and `Quality.md` from `X:\Abyss\D&D Faerun Reboot` into the prompt.
- Anything that shows or hides data from players touches the visibility filter (`server/src/visibility.ts`): say that hidden data must not be sent to the browser, and ask for a server test as a player.
- When a task has an open question that only the owner can answer and that changes the result much, ask the owner before starting that flow; start the others meanwhile.

## 5. Waiting and knowing that a flow is finished

The cloud sends no notice. Start a background wait and you are woken when it ends: the Bash tool with `sleep 540` and `run_in_background: true`. Do not poll in between.

Then, for each flow:
1. `git fetch origin --prune`, then `git ls-remote --heads origin`: a finished flow has pushed its branch.
2. `RemoteTrigger` `list_runs` with the trigger id gives the run's session id and whether it is `running` or `idle`.
3. `get_run_log` with the session id: the last entry is the flow's report. Long reports are cut in the log; what matters is in the branch itself.
4. `gh run list --branch <branch> --limit 1 --json status,conclusion`: the CI run of the push, with the browser tests.

A small task takes a few minutes, a feature task perhaps ten to thirty. Wait again when flows are still running.

## 6. Merging a finished flow into the wave

Rule 6 lets the coordinator do this without asking the owner, when CI is green and the changes are read and run on the PC. One flow at a time; start with the ones that meet nobody, and end with the ones that share files.

1. Check the folder first: `git status --short` on `wave-2`. Other sessions may work in this folder. If there are changes you did not make, leave them alone and do not switch branch or reset; ask the owner.
2. Read the diff: `git diff wave-2...origin/<branch>`. Look for what the task did not ask for, for data sent to players that should be hidden, and for tests that prove little.
3. `git merge --squash origin/<branch>` on `wave-2`. Resolve conflicts by keeping both sides' intent:
   - `server/src/schemas/snapshot.json`: take either side, then `npm run schema:check -w server` and, when it lists nothing missing, `npm run schema:accept -w server`.
   - `versions.ts`: the incoming entry takes the next free version after the wave's last.
   - A table migration with a number the wave already has: remove the incoming `.sql`, its `meta` snapshot and its journal entry, keep the change in `server/src/db/schema.ts`, and make it again with `npm run db:generate -w server`.
4. Run on the PC, before committing: `npm install` when `package.json` changed, `npm run typecheck`, `npm test`, `npm run schema:check -w server`, `npm run migrations:check -w server`, and any command the flow added. A flow never ran on Windows; F15 passed in the cloud and failed here.
5. When something is wrong: fix it yourself when it is small, and say so in the commit. Otherwise undo the merge (`git merge --abort`, or `git restore --staged --worktree` for the files of the merge only) and send the flow back: a new routine whose prompt says to check out the existing branch, what is wrong, and to push again.
6. Commit as one commit: `<ID>: <what the task changed>`, a short body, and the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
7. Write the documents on `wave-2` and commit them (`Docs: <ID> done`):
   - `TODOs.md`: move the row to "Done" with the date and "In `wave-2`"; add the new tasks the flow found; update the "In the wave already" line of the "Wave 2" section; set "Last updated".
   - `Test-plan.md`, section "Wave 2": the task's check as steps to tick, and under it "Decided by the flow" with the decisions from its report.
8. `git push origin wave-2`, then delete the flow's branch: `git push origin --delete <branch>`.

After the last merge of a round: check the CI run of `wave-2` with `gh`, update `Summary.md` so it describes the app as it is now (the owner asked for the documents to be current before each round), and report to the owner: what is in the wave, what was fixed by hand, what the flows decided, what is open. Then ask whether to start the next round.

## 7. Editing the documents safely

- The documents use Windows line endings. Use the Edit tool for changes; it keeps them.
- When a script must edit a document, write the script to a file in `X:\Campaign Manager\tmp` with the Write tool and run it; read and write the document in binary mode and keep `\r\n`. A script passed inline to the shell lost its backslashes and put tab characters into folder paths on 2026-11-28.
- After editing, check that no tab characters and no conflict markers are in the file.

## 8. What the owner decides, and what the coordinator does not do

- The wave goes to `main` only on the owner's explicit word, once, after the owner's check.
- Do not start a task that is listed under "Not in wave 2" in `TODOs.md`.
- Do not change the round a task is in without telling the owner why.
- Deleting anything other than a merged flow branch needs the owner's word.

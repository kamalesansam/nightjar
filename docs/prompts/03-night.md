# Prompt 03: pull requests, SonarQube, memory and the night

Read `docs/design.md` and the code from milestones 1 and 2 first. Build milestone 3: finish the case workflow, add the memory of known flaky tests, and tie the hunt and the cases into one unattended night that survives being killed. Plan first, then build.

## Carry-overs from milestone 2

- **`verify` compares with the baseline.** The first real case ended `needs-human` because the whole-suite check failed on other flaky tests. Change the suite check: the case's own test must pass in every run, and any other test that fails must already be marked flaky by the ledger on the base commit. A failure of a test the ledger has never seen fail still fails the check. Record in the case which known flaky tests failed during verification.
- **Add a Reviewer.** A third Tirion worker, in `--mode ask`, runs after `guard` as its own step, `review`. It reads the diff, the evidence, the diagnosis and the guard rules, and answers in JSON: approve or reject, with reasons. A reject counts like a guard failure. It covers what a text check misses, such as an assertion changed from an exact value to a loose one, or a hand-written retry loop. Keep its instructions in `prompts/reviewer.md`, and give the stand-in worker a Reviewer part.
- **Output schema.** The Claude plan route does not support `--output-schema`, and every process wastes one failed session finding that out. Add a config switch for it, off by default, and validate the answer in code as now.
- **Confinement.** Launch the Fixer with `--access workspace` and `-C <worktree>`, so Tirion's own access rules keep its writes inside the worktree. Say in the README what this does and does not confine.

## Finish the case workflow

Add four tool steps after `verify`. Each must be safe to repeat.

1. `commit_push`. Commit the worktree's change on its `nightjar/<slug>` branch with a message that names the test, the cause and the proof (runs passed), then push the branch. Never force-push. Do nothing if the branch is already pushed at that commit.
2. `open_pr`. Look for an open pull request on the branch. Create one with `gh pr create` only if none exists. The body carries the evidence table (runs, failures, failure rate by setting), the diagnosis, what changed, the verification numbers, and a line saying a coding agent made the change and a human should review it.
3. `sonar_check`. Poll `gh pr checks <number> --json name,state,bucket,link` until a check whose name contains "sonar" (any case) has finished, or the wait in the config runs out (default 20 minutes, polled every 30 seconds). Outcomes: `passed`, `failed`, `timed-out`, and `absent` when no such check ever appears.
4. `record`. Save the case result and update the registry below.

A `failed` SonarQube check sends the case back to `fix` once, with the check's link and summary added to the Fixer's input, and counts toward the same limit of two fix attempts. `timed-out` and `absent` leave the pull request open with status `needs-human`, and the report says why.

Nightjar never merges and never closes a pull request.

## The registry

Use `@future-agi/omega-memory` for a registry of known flaky tests in `state/registry/`: test id, first and last night seen, failure rate, cause, status and pull request link. At the start of a night, load it, so a test with an open pull request does not get a second case, and a test that flakes again after a merged fix is reported as a regression. Read the package's own documentation and types to choose the simplest store that keeps data on disk without a model or a network call.

## The night

`nightjar night --hours <H>` runs unattended until the time is up:

1. Recover: resume every unfinished case, then continue the ledger at the next run number.
2. Loop: one batch of runs, triage, then at most one case at a time for the best candidate without a case.
3. Stop opening new cases when less time is left than the config's reserve (default 25 minutes), and stop rerunning when the time is up.
4. Write the morning report (milestone 4 replaces the plain version you write now) and exit 0.

Budgets from the config: worker sessions per night, fix attempts per test, and a pause between batches so the machine is not pinned all night.

Log every step with its timestamp: each run with its number, settings and counts, each case step when it starts and ends, each worker session with its id and duration, each resume with the step it picked up at.

Handle SIGINT and SIGTERM by finishing the current write and exiting. Nothing can handle SIGKILL, which is the point of the next section.

## Pull the plug

Add `scripts/pull-the-plug.ts`. It starts a night with the stand-in worker, waits until a case is inside `fix`, kills the process with SIGKILL, starts the night again, and prints what happened: the step that was in flight, the checkpoint it resumed from, which steps ran again and which did not, and that the ledger has no repeated run number. Make the same scenario an automated test.

Then do it once for real against the sample target with real Tirion workers, and put the output in your final message.

## CLI

- `nightjar night --hours <H>`
- `nightjar status` prints the night's progress: runs done, flaky tests found, cases and their steps, time left.
- `nightjar registry` prints the known flaky tests.

## Quality

Same rules as before. Keep at least 85% line coverage of the modules you add. The stand-in worker covers every path that would need a model.

## Before you finish

1. `npm run typecheck` and `npm test` pass.
2. Run `nightjar night --hours 0.5` against the sample target with real Tirion workers. Report the runs done, the cases opened and how each ended, and the links to any pull requests.

## Your final message

List the files you created or changed, the commands you ran with their results, and anything you left open.

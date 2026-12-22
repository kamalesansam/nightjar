# Prompt 09b: before the long run

Two sources. The pre-run check of commit `a87fb1c` with real workers and real GitHub ([the record](../trials/2026-12-22-pre-run-check/README.md)) passed and found one fault. A fresh reviewer read the code for what could hurt a six-hour unattended night and found more. Fix the items below at their cause. Plan first, then build. Do not use this folder's `state/` or `runs/`.

Order matters: if you run short, items 1 to 5 come first.

## 1. The cost line misses every session that succeeds

`parseUsage` in `src/usage.ts` only accepts a first part with ` after ` in it. Tirion says `after` for a session it cancelled and `in` for one that completed. Two real lines from a worker's bare environment:

    tirion: cancelled after 8s, 2 tool calls, 2 files, claude-sonnet-5-6, 40,735 input and 866 output tokens, $0.02, session sess_86d22
    tirion: completed in 2s, no tool calls, claude-sonnet-5-6, 16,631 input and 4 output tokens, $0.02, session sess_0ef3b4e297a06453

Read both. Do not tie the parser to the verb: the duration is what follows the first ` in ` or ` after ` of the first part. `no tool calls` means zero. Add both lines to the tests as they are.

## 2. A night that fails must still end like a night

`src/night.ts`, `loop` and `runShift`. Three failed batches in a row end the loop with a throw, and `runShift` leaves through `finally`: no soak comments, no report, no issue, `finished` stays false. Nothing restarts a night started by hand.

- Catch around the loop in `runShift`. Record the error in the night's state and the log, then run the normal ending (comments, report, issue) and exit with a non-zero code. The report says under "What went wrong" that the night stopped early, when and why.
- Give the case and the soak their own `try` inside the loop, so a failure there is logged and reported as what it is, not as "batch failed", and does not count towards the three.
- `killGroup` in `src/command.ts` (and the same pattern in `src/worker.ts`) rethrows any error but `ESRCH` from inside an event handler. On macOS a group whose members are dead but not yet reaped answers `EPERM`. Ignore that too: a kill that finds nothing to kill is not an error.

## 3. Failures that are not the fix's fault

- **GitHub out of reach.** `persist` in `src/publish.ts` gives up after three tries in about 15 seconds. A Wi-Fi drop of 20 seconds during `commit_push` strands a verified fix. Retry with a growing pause for about five minutes in all, and say in the log that it is retrying.
- **A stranded case.** A case left `open` by a step error is only resumed at the next process start. In the night's loop, resume an `open` case that is not being worked on, a few minutes after it stopped, at most three times. After that, close it `needs-human` with the real reason.
- **A worker that did not answer.** A Reviewer session that times out, fails or gives an unusable answer is stored and reported as "The Reviewer rejected the fix", and the second Fixer is told so. Say what happened instead: the Reviewer did not answer. It still approves nothing.

## 4. "The fix broke it", said of tests the fix never touched

`src/verify.ts`, `repeatRun`. Another test fails in a run and the ledger does not know it as flaky. The run is repeated three times with the same seed. An order-dependent flake fails again under the same seed, and a test that is broken on the base commit always fails. Both are charged to the fix.

- Treat tests the ledger marks broken on the base commit like the known flaky ones, in verification and in the soak. List them apart in the pull request ("These tests fail in every run on the base commit").
- Before charging the fix, run the suite once on the base commit, in the target's folder, with the same seed and settings. If the other test fails there too, the fix did not break it: add it to the known set for this verification, record it ("also fails on the base commit with this seed"), and go on. Only a test that fails in the repeats and passes on the base commit is charged to the fix.

## 5. Workers

`src/worker.ts`. Check each flag and tool name against `tirion --help` and the tool list before you use it: a wrong name stops every worker.

- The Detective and the Reviewer are read-only roles, but nothing denies them the tools that write files. Deny those tools for these two roles.
- Workers must not write to Tirion's memory: pass the flag that turns memory auto-save off, and deny the memory, notes and skill-writing tools.

## 6. Smaller, and all of them bite in a real night

- `SESSIONS_PER_CASE` in `src/night.ts` is 3, but a case with a retry uses 5. At 37 of 40 sessions a case starts and then stops half way. Make it 5.
- `postIssue` in `src/report.ts` lists issues in every state and edits one with tonight's title even when it is closed. Only an open issue is tonight's. Otherwise create one.
- **Branch names are reused** (`src/worktree.ts`, `src/publish.ts`). A new case for a test that had a case before finds the old local branch and takes its merge-base as the base, or pushes to a remote branch that is not an ancestor and is rejected after all the work is done. For a new case, cut the branch fresh from the target branch. In `prepare_worktree`, look at the remote: if a branch of that name is there and is not an ancestor of the target branch's commit, take a new name (the slug with a short suffix) before any worker is spent.

## Not now

The reviewer also listed guard rules that can be slipped past, committing exactly what was reviewed, the growth of the ledger and the registry, a lock for `hunt` and `case`, and the deadline as a hard stop. Those wait for the next prompt. Do not start on them.

## Quality

Same rules as before: nothing suppressed, small functions, no duplicated blocks, tests for each item, and no path or command argument built from unchecked input, no `PATH` edits, no regular expression that can backtrack.

## Before you finish

`npm run typecheck` and `npm test` pass. Run `node scripts/pull-the-plug.ts` with the stand-in worker and include its output.

## Your final message

One line for each item and sub-item: what you changed. Name every flag and tool name you added to the workers and where you checked it. Then the files you changed, the commands you ran with their results, and anything you left open.

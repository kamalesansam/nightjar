# Prompt 09: verify with the same runs that found the flake

Read `docs/design.md`, the README and the code first. The second real night (22 December, 30 minutes, real workers, killed once) went well: the workers ran without a shell, the restart took over the dead night's lock, and fixes reached pull requests that SonarQube passed. It also showed that the central claim of a pull request can be false. Fix that first. The other items are smaller. Plan first, then build.

A real night may still be running in this folder while you work. Do not run `night`, `tick`, `hunt`, `case`, `report` or `scripts/pull-the-plug.ts --real` against this folder's `state/` and `runs/`. Use temporary folders, as the tests do.

## 1. What is false

The log of that night says, for `test/api.test.ts::api > lists the products`:

    [verify] p 100%, runs needed 1, runs done 40, chance 0%. The test used to fail on 100% of runs. It passed 40 runs in a row. If nothing had changed, that could not happen.

Both halves are wrong.

- **The rate is biased.** `failingRate` in `src/evidence.ts` divides the failures by the runs under the exact combinations of settings a failure was seen under. Early in a night each combination has one run, so the rate is 100% by construction. This test's real rate is about 26%.
- **The runs are the wrong kind.** `verify` and the soak run the test alone, with `test.one`. This test fails only when another test in its file runs first and leaves a port bound. Alone it always passes, fixed or not, so 40 green runs alone prove nothing, and neither does its soak. A test with shared state errs the other way: alone it always fails before the fix.

The ledger measures one thing: how often the test fails in a run of the whole suite, across the mix of settings the hunt cycles through. Verification has to measure the same thing.

## 2. Verify and soak with whole-suite runs

- **One kind of run.** `verify` runs the whole suite in the fix's worktree, with a new seed each time, cycling through all the hunt's combinations of settings in the hunt's order. Remove `test.one` from the config, the code and the documents.
- **In every run** the case's test must be reported and must pass. That is one stage, not two: drop `verify.suiteRuns`.
- **When another test fails** in a verification run and the ledger does not mark it flaky on the base commit, do not charge the fix yet. A rare flaky test the hunt has not met would sink every fix that way. Repeat that run three times with the same seed and the same settings. If the other test fails in any repeat, the fix broke it: verification fails and names it. If it passes all three, it is flaky itself: keep its name and count in the case, show them in the pull request ("These tests failed once in these runs and passed when the run was repeated"), and go on. The repeats do not count towards the runs in a row.
- **The rate.** Take all the suite runs of the base commit in the ledger: `k` failures of this test in `n` runs. Small numbers lie, so test against the lower end of what the evidence allows: the one-sided 95% Wilson lower bound of `k/n` (z = 1.645). Call it the assumed rate. Runs needed: `ceil(ln(maxLuck) / ln(1 - assumed))`, with the floor and the cap as now. Rename the config keys so they say what they are: `verify.minRuns` (40), `verify.maxRuns` (600), `verify.maxLuck` (0.05).
- **The sentence**, in the log, the case and the pull request, with the counts in it:

      Before the fix the test failed in 73 of 276 suite runs (26%). The true rate could be as low as 22%, so that is the rate this check assumes. After the fix it passed in 40 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.

  When the cap bites, say so, and say what chance remains.
- **The soak** runs the whole suite in the worktree the same way. The case's test failing marks the case `fix-regressed`, as now. Another test failing does not. If the ledger does not know that test as flaky, keep its name and count in the case and show them in the comment and the report.
- **The soak's sentence uses the latest evidence.** By the end of a night the ledger has many more runs of the base commit than when the case was verified. Recompute `k`, `n` and the assumed rate from the ledger for each soak batch, and count the green runs of verification and soak together.
- Remove `failingRate`. Keep the tallies by time zone, load and order: the Detective needs them. Update the workers' instructions and schemas if they name anything that changes.

## 3. Know the suite before judging a fix

A fix is charged with any failure of a test the ledger does not know as flaky. Early in a night the ledger knows little: a test that fails on 2% of runs has usually not failed yet, and it would sink the first fixes.

- Add `thresholds.surveyRuns` (default 60, and 150 in this repository's config). A night opens no case before the ledger has that many runs of the current commit.
- During the survey the night does not pause between batches.
- Log once when the survey is done: how many runs, how many flaky tests.
- `nightjar case open`, by hand, is not held back.

## 4. The morning report arrives by itself

New config `report.issue` (default false, true in this repository's config). When it is true, the night posts the morning report as an issue on the target at the end of the shift, with the same code as `nightjar report --issue`, and logs the issue's address. If posting fails, log why and end the night normally. The report file is already written by then.

## 5. A line every half hour

A six-hour log is thousands of lines. Add a summary line the reader can search for, every `heartbeatMinutes` (default 30). It must not repeat or skip after a restart.

    [heartbeat] 2 h 30 min in, 3 h 45 min left: 1412 runs, 6 flaky tests, 4 pull requests open, 1 case needs a human, 3120 soak runs with 0 failures, 14 of 40 worker sessions used

## 6. What a night cost

Tirion ends each headless session with a summary line on stderr that names the duration, the tool calls, the model, the input and output tokens, the cost and Tirion's own session id.

- Keep those facts with each worker session. A missing or unreadable line must never change whether the session counts as succeeded.
- The morning report totals them under "While you slept": sessions, tokens and cost, "as Tirion reported it". Sessions whose line could not be read are counted as "not reported".

## 7. Small things

- `nightjar`, `nightjar help` and `nightjar --help` print the commands with one line each and exit 0. An unknown command prints the same and exits 2.
- The lock's take-over line prints the dead night's start time in its own format (`Tue Dec 22 09:15:00 2026 UTC`). Use the log's format.

## Documents

Update the README and `docs/design.md` to match: the trust rules, how a night works, the config and the quick start. Leave the report excerpt at the top of the README as it is. It will be replaced after the six-hour run.

## Quality

Same rules as before: small functions, no duplicated blocks, nothing suppressed, at least 85% line coverage of the modules you add or change. Remember the SonarQube rules that bit earlier: no path or command argument built from unchecked input, no `PATH` edits, no regular expression that can backtrack. Put the Wilson bound in the luck module with tests: `k` of 0 and of `n`, small `n`, and a check that the bound never exceeds `k/n`.

## Before you finish

`npm run typecheck` and `npm test` pass. Run `node scripts/pull-the-plug.ts` with the stand-in worker and include its output.

## Your final message

One line for each numbered item: what you changed. Then the files you created or changed, the commands you ran with their results, and anything you left open.

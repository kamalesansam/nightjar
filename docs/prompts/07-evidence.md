# Prompt 07: enough runs to mean something, and a soak for the rest of the night

Read `docs/design.md` and the code first. The first real night found a test that fails on about 2% of runs. A fix for it would pass the fixed 40 verification runs about 45% of the time even if it changed nothing (0.98 to the power 40). So 40 runs prove little for a rare flake. Fix that in two parts. Plan first, then build.

## 1. Verification that scales with the failure rate

Work out how many runs `verify` needs from the evidence:

- Take the test's failure rate under the settings it fails with, from the ledger on the base commit. Call it `p`.
- Find the smallest `n` for which a test that still failed at rate `p` would have less than a 5% chance of passing `n` runs in a row: `n = ceil(ln(0.05) / ln(1 - p))`. The 5% is `verify.maxLuck` in the config.
- Use the larger of `n` and the config's floor (`verify.testRuns`, 40), capped by a new `verify.maxTestRuns` (default 600). If the cap bites, say so in the case and in the pull request, with the chance that remains.
- Keep the whole-suite runs and the baseline rule as they are.

Record in the case and print in the log: `p`, the runs needed, the runs done, and the chance that a test still failing at rate `p` would have passed them all. Put the same sentence in the pull request body, in plain words, for example: "The test used to fail on 2.1% of runs. It passed 142 runs in a row. If nothing had changed, that would happen about 1 time in 20."

Put the calculation in its own small module with tests, including `p` near 0, `p` of 1 and the cap.

## 2. A soak for open fixes

Once the cases are open, a night has hours left. Use them: keep testing each fix that reached a pull request.

- After each hunt batch, when at least one case is `verified` with an open pull request, run one soak batch: pick the open fix with the fewest soak runs, and run its test in its worktree the config's `soak.batchRuns` times (default 20), under the settings it used to fail with.
- Keep the totals in the case: soak runs, soak failures, and the time of the last soak. Recompute the chance sentence from the verification runs plus the soak runs.
- If a soaked test fails, the fix did not hold. Mark the case `fix-regressed`, keep the failure output, log it, and stop soaking that case. Do not send it back to the Fixer in the same night.
- At the end of the night, post one comment on each soaked pull request with the totals. One comment for each pull request per night: update tonight's comment if it exists.
- The soak never starts a new case and never uses a worker session. Stop soaking when the time is up.
- Every soak batch is safe to repeat after a restart: a soak run counts only when its result is saved.

Add the soak totals to the morning report, to `nightjar status` and to `nightjar case list`.

## Documents

Update the README and `docs/design.md` so both describe the scaled verification and the soak: the trust rules, the case steps and the state table. Keep the wording plain and true to the code.

## Quality

Same rules as before: small functions, no duplicated blocks, nothing suppressed, at least 85% line coverage of the modules you add or change. Remember the SonarQube rules that bit earlier: no path or command argument built from unchecked input, no `PATH` edits, no backtracking regular expressions.

## Before you finish

`npm run typecheck` and `npm test` pass. Run `node scripts/pull-the-plug.ts` with the stand-in worker and include its output.

## Your final message

List the files you created or changed, the commands you ran with their results, and anything you left open.

## One more thing: paths in the log

The night log and the morning report are committed as evidence, and the log prints absolute paths from this machine (`/Users/...`). Print paths relative to the config folder everywhere in the log and the report: the target as `../nightjar-sample-shop`, worktrees and case folders as `state/...`. Keep absolute paths out of case records that end up in a pull request body, too.

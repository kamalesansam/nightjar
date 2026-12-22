# Prompt 08: three regular expressions

SonarQube Cloud's quality gate passes on commit `b22fa23`, with three open notes left. Clear them at their cause. Same rules as prompts 05 and 06: nothing suppressed, nothing weakened.

| Rule | Severity | Where | Message |
|---|---|---|---|
| `typescript:S8786` | MAJOR | `src/report.ts:89` | Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. |
| `typescript:S8786` | MAJOR | `src/report.ts:293` | Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. |
| `typescript:S8786` | MAJOR | `test/fixtures/stand-in-gh.ts:77` | Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. |

Rewrite each pattern so it cannot backtrack, or replace it with plain string operations. Then read every other regular expression in `src/`, `scripts/` and `test/` and fix any with the same shape (a repeated group or a lazy or greedy wildcard followed by something it can also match), so the next analysis does not find a fourth.

`src/cli.ts` is at 83.7% line coverage, under the 85% floor. Add tests for its uncovered commands.

## Before you finish

`npm run typecheck` and `npm test` pass, and the report tests give the same output as before.

## Your final message

One line for each pattern: the old pattern, what replaced it, and why it cannot backtrack. Then the commands you ran with their results.

# Prompt 04: the morning report, the schedule and the README

Read `docs/design.md` and the code so far. Build milestone 4. Plan first, then build.

## The morning report

`runs/<night>/morning-report.md`, written at the end of a night and by `nightjar report`. Plain Markdown that reads well in a terminal and on GitHub. Write it from the ledger, the cases, the worker sessions and the log. Nothing in it may be invented, and every number must come from those records.

Sections, in this order:

1. **Title and one-line summary.** The date, the target and its commit, when the shift started and ended, and one sentence with the night's result.
2. **While you slept.** Runs done, tests watched, settings cycled, worker sessions used, total machine time.
3. **Flaky tests.** A table: test, failures out of runs, the setting it fails under, cause, status, pull request link.
4. **What went wrong.** Every restart with its time and the step it resumed at, every fix that failed with the rule or run that failed it, every check that timed out or never appeared. If nothing went wrong, say so in one line.
5. **Needs you.** Pull requests to review, and tests the crew gave up on, with where the evidence is.
6. **Left alone.** Tests that fail on every run. They are broken, not flaky, and the crew did not touch them.
7. **Sign-off.** One line with the time the shift ended.

Voice: short sentences, plain words, first person plural for the crew ("we reran the suite 212 times"). Dry is fine, cute is not. No emojis, no exclamation marks, no em dashes.

`nightjar report --issue` also posts the report as an issue on the target repository, titled "Nightjar morning report, <date>". Post one issue per night: if tonight's exists, update it.

## The schedule

Follow `examples/cookbook/41-nightly-scheduled-agent` in `../omega-reference`: a schedule file that remembers the last night that ran, and a `nightjar tick` command that a cron entry or a LaunchAgent calls. A tick starts tonight's shift if it is due and has not run, and does nothing otherwise, so a repeated or late trigger cannot start two shifts. Document one cron line and one LaunchAgent example in the README. Do not install either on this machine.

## The README

Replace the current README. Keep it short and true to the code. Sections:

1. What Nightjar is, in three sentences.
2. A sample morning report, cut to about 20 lines, from a real run.
3. How a night works: the crew table and the case steps from the design.
4. Why a team could leave it running: the trust rules, each with the file that enforces it.
5. Quick start: requirements, install, configure a target, `nightjar night --hours 6`.
6. Restart behaviour and how to try `scripts/pull-the-plug.ts`.
7. How it uses Omega, with the file for each piece.
8. How it uses Tirion and SonarQube.
9. The sample target and a link to it.
10. Tools used to build it: Tirion wrote the code; Claude Code wrote the design and the prompts in `docs/prompts`, ran the Tirion sessions and checked the results.
11. Licence.

Also add `.env.example`. Nightjar needs no secret of its own: say so in the file, and list only the optional settings.

## Quality

Same rules as before. Test the report builder against fixed records, including a night where nothing flaked and a night with a restart and a failed fix.

## Before you finish

`npm run typecheck` and `npm test` pass. Build a report from the records of the last real night and paste it in your final message.

## Your final message

List the files you created or changed, the commands you ran with their results, and anything you left open.

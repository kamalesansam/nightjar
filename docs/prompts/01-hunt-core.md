# Prompt 01: the hunt core

Read `docs/design.md` first. It is the design for this repository. Build milestone 1 only: the Runner, the ledger and the triage, wired as an Omega workflow. Plan first, then build.

## Stack

- Node 26 (`.nvmrc` with `26`; `engines.node` at least 22.18, which Omega needs), ESM only.
- TypeScript 7.1. Run the sources directly with Node (type stripping), so use erasable syntax only: no enums, no namespaces, no parameter properties. `tsc --noEmit` is the type check.
- `node:test` for tests, with Node's built-in coverage.
- `fast-xml-parser` 5 for JUnit XML.
- `@future-agi/omega-core`, `@future-agi/omega-sdk` and `@future-agi/omega-memory`, version 1.9. Never install anything from the `@omega` scope: the Omega repository imports `@omega/core` internally, and the published name is `@future-agi/omega-core`.
- No other dependencies unless one is truly needed.

For Omega's API, read the cookbook in the Omega repository. Clone `https://github.com/future-agi/omega` at depth 1 into `../omega-reference` (outside this repository, read only) and study `examples/cookbook/39-crash-safe-workflow` and `41-nightly-scheduled-agent`.

## What to build

- `package.json` named `nightjar`, with a `nightjar` bin, and scripts `test`, `coverage`, `typecheck`.
- `nightjar.config.json` plus a loader that validates it and gives clear errors. It names the target repository (a local path and a GitHub slug), the test command as a template with `{seed}` and `{junit}`, the settings to cycle through (time zones, load on or off), the batch size, the evidence thresholds from the design, and the budgets. Ship one that points at `../nightjar-sample-shop`, whose command is `npm run test:junit` with `SEED` and `JUNIT_FILE` in the environment.
- A logger that writes one line per step, with an ISO timestamp that includes the UTC offset, to `runs/<night>/night-shift.log` and to stdout.
- A JUnit XML parser that returns one record per test: a stable id from file and name, status, duration, failure message and output.
- A ledger: append-only JSON lines in `state/ledger.jsonl`, written with fsync, one line per finished run. It gives the next run number and reads runs back.
- The Runner: one run takes the next run number, picks a seed and the next time zone and load setting, runs the command in the target with a timeout and a clean environment (pass only what the command needs), parses the report and appends to the ledger. The load setting, when on, keeps the CPU busy for the length of the run.
- The triage: per-test statistics for the target's current commit, the flaky rule from the design, a failure rate for each setting (so the output can say "fails only with America/Los_Angeles"), and a separate list of tests that always fail.
- The hunt as an Omega workflow of tool steps, `sync` then `run_batch` then `triage`, run by `AgentWorkflowRunner` with a checkpoint saver as in recipe 39. No model is used in this milestone.
- A CLI: `nightjar hunt --runs N` and `nightjar triage`, which prints a plain table.

## Quality

- Small functions, cognitive complexity under 15, no duplicated blocks, no dead code, no TODO comments, no secrets.
- Unit tests for the config loader, the parser, the ledger and the triage, with at least 85% line coverage of those modules.
- Nothing here may edit the target repository's files.

## Before you finish

1. `npm run typecheck` and `npm test` pass.
2. Run `nightjar hunt --runs 12` against `../nightjar-sample-shop`, then `nightjar triage`, and include the table in your final message.

## Your final message

List the files you created, the commands you ran with their results, and anything you left open.

# Prompt 02: cases

Read `docs/design.md` and the code from milestone 1 first. Build milestone 2: the case workflow from `collect_evidence` to `verify`. Plan first, then build.

## The workers are Tirion

Omega has no model key here. The Detective and the Fixer are Tirion, launched by Omega as supervised command-line workers. Study `examples/cookbook/52-supervise-cli-subagents` and `docs/public-docs/how-to/multi-agent/supervise-cli-coding-agents.md` in `../omega-reference`, then use:

- `createShellSubagentProfile` for each role,
- `SubagentSupervisor` with a `FileSubagentSessionStore` at `state/subagent-sessions.json`, so every worker session is recorded, timed and can be cancelled,
- `LocalSandbox({ mode: "local", root, inheritEnv: false })`, so a worker gets nothing from the parent's environment beyond the basics. Pass a `PATH` that finds `tirion`, `node`, `git` and `gh`, and `DO_NOT_TRACK=1`.

How Tirion runs without a screen (`tirion --help` has the full list):

- `tirion --prompt "<text>"` runs one prompt and prints the answer. Text on stdin is added to the prompt, and Omega writes the task to the worker's stdin.
- `-C <dir>` sets the folder it works in.
- `--mode ask` reads and answers and edits nothing. `--mode build` carries out a coding task.
- `--prompt-permission-mode auto-approve-ask` keeps an unattended run from waiting on an approval.
- `--output-schema @file.json` makes the answer satisfy a JSON Schema, and `-o <file>` writes the final answer to a file.
- `--timeout <seconds>` bounds the run. It exits 143 when the time is up.

Keep the role instructions for the two workers in files under `prompts/` in this repository, not inline in code.

## Carry-overs from milestone 1

- The "fails only with <setting>" note appears from two failures on, which is noise. Require at least three failures, all under that one setting, and at least three passing runs under each other setting.
- A worktree has no `node_modules`. Add an install command to the config (default `npm ci`) and run it in `prepare_worktree` when the worktree has no `node_modules` yet.
- The sample target's history was rewritten after milestone 1, so its commit id changed. Start from an empty `state/`.

## The steps

Each step is an Omega tool step in one workflow, run by `AgentWorkflowRunner` with the checkpoint saver from milestone 1. The checkpoint of a case lives in `state/cases/<id>/`.

1. `collect_evidence`. From the ledger, for one test on the current commit: passes and failures, the failure rate for each setting (seed parity is not a setting; time zone and load are), whether it fails only when order is shuffled, the last three failure messages with their output, and the test's file path. Plain code.
2. `diagnose`. The Detective, in `--mode ask`, working in the target clone. It gets the evidence on stdin and must answer in JSON: cause category (timing, shared state, randomness, time zone, teardown, other), the root cause in two sentences, where the fix belongs (test or code), a fix plan, the files it expects to change, and its confidence from 0 to 1.
3. `prepare_worktree`. A git worktree of the target at `state/worktrees/<slug>` on branch `nightjar/<slug>`, cut from the target's main. Reuse both if they exist.
4. `fix`. The Fixer, in `--mode build`, working in the worktree. It gets the evidence and the diagnosis. It must make the smallest change that removes the cause, and it may not skip, delete or weaken any test. It answers in JSON: what it changed and why.
5. `guard`. Plain code over the worktree's diff. Reject a diff that deletes a test, adds `.skip`, `.only` or `.todo`, removes an `expect` or assert line from the flaky test without adding one, adds a retry option or wrapper, raises a timeout past the cap in the config, or touches files outside the target's source and test folders. Say which rule failed.
6. `verify`. Rerun the one test in the worktree the number of times the config says (default 40), under the settings it used to fail with, and then the whole suite (default 5). Every run has to pass. The config needs a second command template for running one test, with `{file}`, `{name}` and `{junit}`.

If `guard` or `verify` fails, run `fix` once more with the reason added to its input. A second failure ends the case with status `needs-human`.

A case that finishes `verify` has status `verified`. Milestone 3 adds the pull request and the SonarQube check.

## Restart safety

Every step must be safe to repeat, because the step that was running when the process died runs again on resume. Add a command `nightjar case resume` that resumes every case whose checkpoint is not finished.

## A stand-in worker for tests

Tests must not call a model. Add a small stand-in command-line worker under `test/fixtures/` that reads the task on stdin and plays the Detective or the Fixer from a script, and let the config or an environment variable swap it in. Test with it: a full case that ends `verified`, a case whose first fix fails `guard` and whose second passes, a case that ends `needs-human`, and a case that is killed during `fix` and resumed without repeating `diagnose`.

## CLI

- `nightjar case open <test-id>` runs one case.
- `nightjar case list` prints every case with its status and current step.
- `nightjar case resume`, as above.

## Quality

Same rules as milestone 1. Keep at least 85% line coverage of the modules you add, the guard rules above all.

## Before you finish

1. `npm run typecheck` and `npm test` pass.
2. Run `nightjar hunt --runs 30` against the sample target, then open a real case, with real Tirion workers, for the flaky test with the highest failure rate. Report how it ended.

## Your final message

List the files you created or changed, the commands you ran with their results, and anything you left open.

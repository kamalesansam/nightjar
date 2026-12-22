# Nightjar: design

Written on 22 December 2026 for the Night Shift hackathon (WeMakeDevs, with Sonar and Future AGI).

## What it is

Nightjar is a night crew for flaky tests. It reruns a repository's test suite for hours, finds the tests that pass and fail on the same commit, has a coding agent explain and fix each one, and accepts a fix only after repeated green runs and a passing SonarQube check. In the morning it leaves a short report that also says what went wrong.

Why this chore fits a night shift: one run cannot show that a test is flaky. Only many runs can, and that takes hours of machine time and no human attention.

## The crew

| Role | Runs as | Job | Hands to |
|---|---|---|---|
| Runner | Omega tool step, no model | Reruns the suite, each time with a new seed, time zone and load setting, and writes every test's result to the ledger | Detective |
| Detective | Tirion worker under Omega's `SubagentSupervisor`, read only | Reads the evidence (pass and fail history, which settings it fails under, failure output, the test's source) and names the cause and a fix plan as JSON | Fixer |
| Fixer | Tirion worker in a git worktree of the target repository | Makes the smallest change that removes the cause. May change the test or the code under test | Verifier |
| Reviewer | Tirion worker under Omega's `SubagentSupervisor`, read only | Reads the diff against the evidence and the guard rules, and approves or rejects it with reasons | Verifier, or back to the Fixer once |
| Verifier | Omega tool steps, no model | Checks the diff against the guard rules, reruns the test and the suite, pushes the branch, opens a pull request and waits for SonarQube's check on it | Reporter, or back to the Fixer once |
| Reporter | Omega tool step | Writes the morning report | The human |

Omega has no model key in this project. Every step that needs a model is a Tirion worker that Omega launches, times, records and can cancel. Every other step is plain code, so its result is the same on a rerun.

## One night

1. Sync the target repository to its main branch and note the commit.
2. Run the suite in batches. Each run gets the next run number, a seed, a time zone and a load setting from the config. Parse the JUnit XML and append one line to the ledger.
3. After each batch, triage. A test is flaky when it has passed and failed on the same commit and meets the evidence threshold. A test that always fails is broken, not flaky: Nightjar reports it and leaves it alone.
4. Open one case at a time for the flaky test with the highest failure rate that has no open case. A case is one Omega workflow run:
   `collect_evidence` then `diagnose` then `prepare_worktree` then `fix` then `guard` then `review` then `verify` then `commit_push` then `open_pr` then `sonar_check` then `record`.
5. If `guard`, `review`, `verify` or `sonar_check` fails, the case goes back to the Fixer once with the reason. A second failure closes the case as "needs a human", with the evidence kept.
6. Keep rerunning until the time budget ends. Rare flakes need many runs, so the hunt does not stop when the first cases close.
7. After each batch, soak one open fix (see below).
8. Post the soak totals on the soaked pull requests, write the morning report and stop.

## How many runs verification needs

A fixed number of green runs proves little for a rare flake: a test that fails on 2% of runs passes 40 in a row about 45% of the time, fixed or not. So `verify` works the number out.

- `p` is the test's failure rate on the base commit, over the ledger's runs under the settings it failed with.
- `n = ceil(ln(maxLuck) / ln(1 - p))` is the smallest number of runs that a test still failing at rate `p` would pass with a chance under `verify.maxLuck` (5%).
- The test runs `n` times, at least `verify.testRuns` (40) and at most `verify.maxTestRuns` (600).
- The case records `p`, `n`, the runs done and the chance, and the log prints them. The pull request says in plain words what the runs prove. When the cap bites, the case and the pull request say so, with the chance that remains.

The chance assumes that runs fail independently of each other, and `p` is an estimate from the runs seen.

## The soak

A night has hours left once its cases are open. After each hunt batch, Nightjar picks the verified fix with an open pull request that has the fewest soak runs, and runs its test in its worktree `soak.batchRuns` (20) times under the settings it used to fail with.

- Each run is saved in the case before the next starts, and counts only once saved.
- The chance is worked out again from the verification runs and the soak runs together.
- A failed or timed out test means the fix did not hold. The case becomes `fix-regressed`, the failure output is kept, and it is not soaked or sent to the Fixer again. The pull request stays open for a person.
- A run that gives no result for the test (no report, the test did not run) is not counted, and that fix is left alone for the rest of the night.
- The soak opens no case, uses no worker session and starts no run after the night's end.
- At the end of the night each soaked pull request gets one comment with the totals. A second post in the same night updates it.

## Omega pieces used

- `defineWorkflow`, `toolStep` and `AgentWorkflowRunner` for the case workflow and the hunt loop.
- A checkpoint saver on the `workflow.checkpointed` event: write to a temp file, then rename, so a kill in the middle of a write keeps the previous checkpoint. `runner.resume` continues from it.
- `SubagentSupervisor`, `FileSubagentSessionStore`, `createShellSubagentProfile` and `LocalSandbox({ inheritEnv: false })` for the Tirion workers. The task goes to the worker on stdin. The worker gets no variables from the parent beyond the basics, so no key can leak to it.
- `@future-agi/omega-memory` for the registry of known flaky tests across nights.
- The nightly schedule after cookbook recipe 41: a schedule file and Omega's durable-task due state, so a repeated or late trigger still runs a night at most once. `nightjar tick` runs the night itself, with no queue or separate worker.

References in the Omega repository: `examples/cookbook/39-crash-safe-workflow`, `41-nightly-scheduled-agent`, `45-triage-handoff-desk`, `46-planner-solver-verifier-team`, `52-supervise-cli-subagents`.

## Tirion and SonarQube

- The project is built with Tirion. The prompts given to it are in `docs/prompts/`, in order.
- At run time every code change in the target repository is made by a Tirion worker. Nightjar never edits target code itself.
- Nightjar never merges. A pull request counts as ready only when SonarQube's check on it has passed, read with `gh pr checks`. A failed check goes back to the Fixer once, with SonarQube's findings.
- This repository's own main branch has to pass the SonarQube quality gate.

## Why a team could leave it running

- **Evidence before action.** A case opens only when a test has at least one failure and at least five passes on the same commit, or a failure rate between 1% and 99% over 20 runs or more. Both numbers are in the config.
- **Guard rules on every fix.** The Verifier rejects a diff that deletes a test, adds a skip, an only or a todo, removes assertions from the flaky test, adds a retry wrapper, or raises a timeout past the cap in the config.
- **A second opinion.** After the guard rules, a Reviewer (a third Tirion worker, read only) reads the diff against the evidence and can reject it. It catches what a text check misses, such as an assertion loosened from an exact value.
- **Proof before a pull request.** The fixed test has to pass, under the settings it used to fail with, as many runs in a row as its failure rate asks for (40 to 600, see above). Then the whole suite runs 5 times, and no test may fail that the ledger had not already marked as flaky on the base commit. (The first version asked for 5 clean suite runs, which no fix can meet while other tests are still flaky. The first real case showed that, on 22 December.)
- **Small blast radius.** It works only on branches named `nightjar/<test-slug>`, one pull request per test, at most two fix attempts per test per night, and a cap on worker runs per night.
- **No secrets to leak.** Workers run without the parent's environment.
- **An honest report.** Restarts, failed fixes and timed-out checks are in the report, with times.

## State on disk

| Path | Holds |
|---|---|
| `state/ledger.jsonl` | One line per finished run: run number, commit, settings, per-test results |
| `state/cases/<id>/` | The case record (with what verification proved and the soak totals), its latest workflow checkpoint, and in `soak/` the output of a failed soak run |
| `state/subagent-sessions.json` | Every Tirion worker session Omega supervised |
| `state/registry/` | The memory of known flaky tests across nights |
| `runs/<night>/night-shift.log` | One timestamped line per step |
| `runs/<night>/morning-report.md` | The morning report |

The log and the report are committed as evidence, so they print paths relative to the config folder: the target as `../<name>`, worktrees and case folders as `state/...`, and anything else in the home folder as `~/...`. Commit messages, pull request bodies and soak comments are treated the same way.

## Restart behaviour

Every side effect has a key, so repeating a step that was in flight when the process died is safe:

- A run counts only when its ledger line is written. After a restart the Runner continues at the next run number.
- `prepare_worktree` reuses the worktree and branch if they exist.
- `open_pr` looks for a pull request on the branch before creating one.
- `record` writes by case id.
- A soak run counts only once its case is saved, and tonight's pull request comment is updated, not posted again.

After a restart, Nightjar first resumes any case whose checkpoint is not finished, then continues the hunt. Finished steps do not run again. The log says where it picked up.

## Out of scope for this entry

A web dashboard, merging on its own, test reports other than JUnit XML, and more than one target repository per night.

## Tools used to build it

Tirion wrote the code. Claude Code wrote this design and the prompts, ran the Tirion sessions and checked their results. Both are listed in the README, as the event's rules ask.

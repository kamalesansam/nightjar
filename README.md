# Nightjar

A night crew for flaky tests.

Nightjar reruns a repository's test suite for hours, finds the tests that pass and fail on the same commit, has a coding agent explain and fix each one, and accepts a fix only after repeated green runs and a passing SonarQube check. In the morning it leaves a short report that also says what went wrong.

Built for the [Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift), 17 to 23 December 2026.

## Status

Under construction during the event. The design is in [docs/design.md](docs/design.md), and the prompts used to build it are in [docs/prompts](docs/prompts), in order.

## Commands

- `nightjar night --hours H`: run unattended for H hours. It resumes unfinished cases, then reruns the suite batch by batch and opens one case at a time.
- `nightjar status`: runs done, flaky tests found, cases and their steps, time left.
- `nightjar registry`: the flaky tests Nightjar remembers across nights.
- `nightjar hunt --runs N`: rerun the target's suite and record every result.
- `nightjar triage`: show the flaky and broken tests of the current commit.
- `nightjar case open <test-id>`: take one flaky test from diagnosis to pull request. The workers are headless Tirion.
- `nightjar case list`: every case with its status and current step.
- `nightjar case resume`: resume every unfinished case.

The config file must be inside the folder you run `nightjar` from, and the target must be inside the config folder's parent. Commands are found on your `PATH` at start-up. Child processes get a shorter `PATH`: the folders of those tools and the system folders.

For a tool that lives somewhere else, give its absolute path in the config, such as `"tools": { "gh": "/opt/tools/bin/gh" }`. It must be an executable file, and it comes before `PATH`. `node` is always the one Nightjar runs on.

The environment variable `NIGHTJAR_WORKER`, a JSON array, replaces the worker command of the config. The tests use it, or the config, to run a stand-in that calls no model.

## A case

`collect_evidence`, `diagnose`, `prepare_worktree`, `fix`, `guard`, `review`, `verify`, `commit_push`, `open_pr`, `sonar_check`, `record`.

A fix that fails the guard rules, the Reviewer or verification gets one more attempt. So does a pull request whose SonarQube check fails: the second fix is a new commit on the same branch. There are at most two attempts. A check that times out (20 minutes) or never appears leaves the pull request open and the case `needs-human`. Nightjar never force-pushes, merges or closes a pull request.

In a suite run of `verify`, the case's test must pass, and another test may fail only if the ledger already marks it flaky on the base commit. The case records which ones did.

## A night

Only one night runs at a time in a folder. `state/night.lock` names the running process and when it started. A second night refuses to start while that process is alive, and takes over the lock of one that is gone, with a line in the log.

No new case opens when less than `budgets.reserveMinutes` (25) is left, or when the night's `budgets.workerSessions` cannot cover one. No run starts after the time is up, but a case that is under way finishes. A night that was stopped, even with `kill -9`, and started again before its end keeps its end time and picks up each case at the step that was in flight. SIGINT and SIGTERM stop it between two writes. Each night writes `runs/<date>/night-shift.log` and `morning-report.md`.

Nightjar does not pull the target. After you merge one of its pull requests, pull the target, so that a test that flakes again is reported as a regression.

To see a kill and a restart, with no model and no GitHub:

```sh
node scripts/pull-the-plug.ts
```

With `--real` it does the same with the config of the current folder, real workers and real pull requests.

## What confines the workers

No worker has a shell. The Detective, the Fixer and the Reviewer read files, the Fixer also edits files in its worktree, and Nightjar runs every test itself in `verify`. Each worker is started with `--deny-tool` for the shell and for every other tool that runs commands, starts another agent or reaches the network (the list is in [src/worker.ts](src/worker.ts)), and with `--no-subagents`.

The Fixer runs with `-C <worktree> --access workspace --prompt-permission-mode fail-on-ask`. Tirion's access rules then allow work inside the worktree, and anything that needs an approval is refused and ends the attempt. In a test with `fail-on-ask`, its edit tool was refused a write outside the folder. The last option matters: with `auto-approve-ask`, `--access workspace` approved writes outside the folder.

This is not a security boundary around the machine:

- It limits what the agent's tools may do, not what the target's own code does. Nightjar runs that code, the suite and the install command, with your user's rights.
- It does not limit what can be read.
- Allow rules in your own Tirion settings widen what may be written. They do not bring back a denied tool.
- The list names the tools Nightjar knows. A Tirion release that adds one needs it added.
- The Detective and the Reviewer run in `--mode ask` with `auto-approve-ask`, so a request of theirs for permission is granted. Their mode and the denied tools are what hold them.

## Tools used

- **Tirion**, Sonar's coding agent, writes the code and does every fix at run time.
- **Omega**, Future AGI's agent framework, runs the crew: workflows, checkpoints, supervised workers and memory.
- **SonarQube Cloud** checks this repository and every pull request Nightjar opens.
- **Claude Code** wrote the design and the prompts, ran the Tirion sessions and checked their results.

## Licence

MIT. See [LICENSE](LICENSE).

# Nightjar

A night crew for flaky tests.

Nightjar reruns a repository's test suite for hours, finds the tests that pass and fail on the same commit, has a coding agent explain and fix each one, and accepts a fix only after repeated green runs and a passing SonarQube check. In the morning it leaves a short report that also says what went wrong.

Built for the [Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift), 17 to 23 December 2026.

## Status

Under construction during the event. The design is in [docs/design.md](docs/design.md), and the prompts used to build it are in [docs/prompts](docs/prompts), in order.

## Commands

- `nightjar hunt --runs N`: rerun the target's suite and record every result.
- `nightjar triage`: show the flaky and broken tests of the current commit.
- `nightjar case open <test-id>`: diagnose, fix and verify one flaky test. The workers are headless Tirion.
- `nightjar case list`: every case with its status and current step.
- `nightjar case resume`: resume every unfinished case.

The config file must be inside the folder you run `nightjar` from, and the target must be inside the config folder's parent. Commands are found on your `PATH` at start-up. Child processes get a shorter `PATH`: the folders of those tools and the system folders.

The environment variable `NIGHTJAR_WORKER`, a JSON array, replaces the worker command of the config. The tests use it, or the config, to run a stand-in that calls no model.

## Tools used

- **Tirion**, Sonar's coding agent, writes the code and does every fix at run time.
- **Omega**, Future AGI's agent framework, runs the crew: workflows, checkpoints, supervised workers and memory.
- **SonarQube Cloud** checks this repository and every pull request Nightjar opens.
- **Claude Code** wrote the design and the prompts, ran the Tirion sessions and checked their results.

## Licence

MIT. See [LICENSE](LICENSE).

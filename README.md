# Nightjar

A night crew for flaky tests. Nightjar reruns a repository's test suite for hours and finds the tests that pass and fail on the same commit. A coding agent explains and fixes each one, a fix is accepted only after repeated green runs and a SonarQube check, and in the morning there is a short report that also says what went wrong.

Built for the [Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift), 17 to 23 December 2026. The design is in [docs/design.md](docs/design.md).

## A morning report

Cut from the report of a real 30 minute night on 22 December 2026:

```
# Nightjar morning report, 2026-12-22

kamalesansam/nightjar-sample-shop at a0309e6604fe. The shift started 2026-12-22 13:22:07 and ended 2026-12-22 13:52:07 (UTC+05:30).
We reran the suite 276 times, found 6 flaky tests, opened 1 pull request and gave up on 2 tests.

## While you slept
- Worker sessions used: 11 (3 detective, 7 fixer, 1 reviewer)
- Total machine time: 6 min 39 s (test runs 2 min 40 s, workers 3 min 34 s, verification 25 s)

## Flaky tests            (3 of 6 rows, fewer columns)
| Test                                        | Failed | Fails under    | Status        |
| stock reserver > gives the stock back ...   | 82/276 | shuffled order | fix proposed  |
| api > lists the products                    | 73/276 | shuffled order | needs a human |
| notifier > delivers a burst of messages ... | 33/276 | load on        | not taken up  |

## What went wrong
- 13:22:38 We were restarted. We resumed `test/discounts.test.ts::...` at the fix step, and the hunt went on at run 7.

## Needs you
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/1 for `test/stock.test.ts::...`. SonarQube passed it.
```

## How a night works

| Role | Runs as | Job |
| --- | --- | --- |
| Runner | tool step, no model | Reruns the suite with a new seed, time zone, load and order, and records every result |
| Detective | Tirion worker, read only | Names the cause and a fix plan |
| Fixer | Tirion worker in a git worktree | Makes the smallest change that removes the cause |
| Reviewer | Tirion worker, read only | Reads the diff against the evidence and approves or rejects it |
| Verifier | tool steps, no model | Checks the guard rules, reruns the suite, pushes, opens the pull request, waits for SonarQube |
| Reporter | tool step, no model | Writes the morning report |

One case is one workflow run:

`collect_evidence`, `diagnose`, `prepare_worktree`, `fix`, `guard`, `review`, `verify`, `commit_push`, `open_pr`, `sonar_check`, `record`.

A night first gets to know the suite: it opens no case before the ledger has `thresholds.surveyRuns` runs of the commit, and does not pause between batches until then. `nightjar case open` is not held back.

`verify` measures what the ledger measures: runs of the whole suite in the fix's worktree, each with a new seed, cycling through the hunt's settings in the hunt's order. A test that only fails after another test of its file passes alone, fixed or not, so the test is never run alone. If the test failed in `k` of the base commit's `n` suite runs, the check assumes the one-sided 95% Wilson lower bound of `k/n`, call it `p`, and runs the suite `ceil(ln(0.05) / ln(1 - p))` times, so that a test still failing at `p` would pass them all less than 1 time in 20 (`verify.maxLuck`). It is never fewer than `verify.minRuns` (40) or more than `verify.maxRuns` (600). The case's test has to be reported and pass in every run. The pull request gives the counts and says what the runs prove, and says so when the cap left a bigger chance.

When another test fails in a verification run and is not known to be flaky on the base commit, that run is repeated three times with the same seed and settings. If the test does not pass a repeat, the suite is run once on the base commit, in the target's folder, with the same seed and settings. A test that fails there too is named as failing on the base commit and is not charged to the fix; otherwise the fix broke it. Tests that fail in every run of the base commit are never charged to a fix and are listed apart in the pull request. If it passes every repeat, it is flaky itself: the case and the pull request name it, and verification goes on.

After each hunt batch the night also soaks one open fix: it runs the whole suite in the worktree of the verified case with an open pull request and the fewest soak runs, `soak.batchRuns` (20) more times. The case's test failing marks the case `fix-regressed` and stops its soak. Another test failing does not, and is named if it is not known to be flaky. The soak judges by what the ledger says at that time, and counts the green runs of verification and soak together.

Every `heartbeatMinutes` (30) the log gets a `[heartbeat]` line with the night so far. With `report.issue` the morning report is posted as an issue on the target at the end of the shift. At the end of the night each soaked pull request gets one comment with the totals, which `status`, `case list` and the morning report show too. The soak uses no worker session.

A fix that fails the guard rules, the Reviewer, verification or SonarQube gets one more attempt. A second failure ends the case as `needs-human`, with the evidence kept in `state/cases/<id>/`. A SonarQube check that times out (20 minutes) or never appears also ends it that way, and leaves the pull request open. A test that fails every time is broken, not flaky: it is reported and left alone. A Reviewer that does not answer approves nothing, and is reported as not having answered.

A case that a step error left `open` is resumed by the night 5 minutes later, at most three times, and then ends as `needs-human`. A night that fails still posts its soak comments, report and issue, says when and why it stopped, and exits with a non-zero code. A step that talks to GitHub is tried again for about five minutes.

## Why a team could leave it running

| Rule | Enforced in |
| --- | --- |
| A case opens only with enough evidence: a failure and five passes on one commit, or a 1% to 99% failure rate over 20 runs (both set in the config) | [src/triage.ts](src/triage.ts) |
| No fix may delete or skip a test, remove assertions from the flaky test, add a retry or raise a timeout past the cap | [src/guard.ts](src/guard.ts) |
| A second worker reviews every diff, and a review that cannot be read approves nothing | [src/case.ts](src/case.ts) |
| The test passes in 40 to 600 suite runs in a row, as the low end of its failure rate asks, and another test that fails must either be known to be flaky or pass three repeats of the run | [src/verify.ts](src/verify.ts) |
| No case is opened before the suite has been run often enough to know its flaky tests | [src/night.ts](src/night.ts) |
| Only `nightjar/<test>` branches (with a short suffix when the remote's has moved on), never a force-push, never a merge | [src/publish.ts](src/publish.ts), [src/worktree.ts](src/worktree.ts) |
| A fix that fails in the soak is marked `fix-regressed` and is not sent to the Fixer again that night | [src/soak.ts](src/soak.ts) |
| The log and the report print paths relative to the config folder | [src/paths.ts](src/paths.ts) |
| At most two fix attempts per case and a cap on worker sessions per night | [src/case.ts](src/case.ts), [src/night.ts](src/night.ts) |
| Workers get no shell, no network tools, no memory or notes, and none of your environment beyond `PATH` and `USER`; the Detective and the Reviewer get no tool that writes files | [src/worker.ts](src/worker.ts) |
| Restarts, failed fixes and timed out checks are in the report, with times | [src/report.ts](src/report.ts) |

This is not a security boundary around your machine:

- Nightjar runs the target's tests and install command with your rights.
- A worker's reads are not limited.
- The Fixer runs with `--access workspace --prompt-permission-mode fail-on-ask`, so a write outside its worktree is refused. Allow rules in your own Tirion settings widen what it may write.
- The Detective and the Reviewer run in `--mode ask` and their permission requests are granted. Their mode and the denied tools are what hold them.
- A tool added by a later Tirion release is not denied until it is added to the list in [src/worker.ts](src/worker.ts).

## Quick start

Requirements:

- macOS or Linux, Node 22.18 or later, npm and git.
- [GitHub CLI](https://cli.github.com) `gh`, signed in, with push rights on the target.
- Tirion, signed in to a model.
- A target repository with SonarQube checks on its pull requests, and a test command that writes JUnit XML.

```sh
npm install
npm link        # puts `nightjar` on your PATH; `node src/cli.ts` works without it
```

Configure the target in [nightjar.config.json](nightjar.config.json): `target` (its path, GitHub `owner/name`, branch, source and test folders), `install`, and `test` (the command that runs the whole suite, with `{seed}` and `{junit}`). The settings that decide how much it takes:

| Key | Default | Meaning |
| --- | --- | --- |
| `thresholds.surveyRuns` | 60 (150 here) | Runs of the commit before a night opens its first case |
| `verify.minRuns`, `verify.maxRuns` | 40, 600 | Fewest and most suite runs a fix is verified with |
| `verify.maxLuck` | 0.05 | The chance of passing by luck to get under |
| `soak.batchRuns` | 20 | Suite runs of one soak batch |
| `heartbeatMinutes` | 30 | Between two summary lines in the log |
| `report.issue` | false (true here) | Post the morning report as an issue on the target |
| `github.retryPausesSeconds` | 5 to 60, 300 in all | Pauses between the tries of a step that talks to GitHub |

Clone the target beside this repository, on its branch and with no uncommitted changes. Then, from this folder:

```sh
nightjar night --hours 6
```

`nightjar help` lists the commands. Others are `status`, `report [--issue]`, `registry`, `tick`, `hunt --runs N`, `triage`, `case open <test-id>`, `case list`, `case resume`. `nightjar report --issue` posts the last night's report as an issue on the target, one per night, and updates it if it is there.

The config file must be inside the folder you run `nightjar` from, and the target must be inside that folder's parent. Programs are found on your `PATH`. For one that lives elsewhere, give its absolute path in the config, such as `"tools": { "gh": "/opt/tools/bin/gh" }`. Optional environment settings are in [.env.example](.env.example). The morning report totals the worker sessions, tokens and cost as Tirion reported them. Nightjar does not pull the target: pull it yourself after you merge a fix, so that a test that flakes again is reported as a regression.

## Running every night

`nightjar tick` starts tonight's shift if it is due and has not run, and does nothing otherwise. The time and length are `schedule` in the config (23:00 local, 6 hours). `state/nightly.schedule.json` remembers the last night that ran. A late tick gets only the time left in the shift, and a tick that finds a scheduled night stopped half way resumes it. So it is safe to call every 15 minutes.

Nightjar installs no schedule. Use one of these, with your own paths. Cron and launchd start with a short `PATH`, so give one that holds `node`, `npm`, `git`, `gh` and `tirion`. Both write to `state/tick.log`, so make the `state` folder first.

Cron, one line:

```
*/15 * * * * cd /path/to/nightjar && PATH=/opt/homebrew/bin:/usr/bin:/bin node src/cli.ts tick >> state/tick.log 2>&1
```

LaunchAgent, as `~/Library/LaunchAgents/dev.nightjar.tick.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.nightjar.tick</string>
  <key>WorkingDirectory</key><string>/path/to/nightjar</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>src/cli.ts</string>
    <string>tick</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string></dict>
  <key>StartInterval</key><integer>900</integer>
  <key>StandardOutPath</key><string>/path/to/nightjar/state/tick.log</string>
  <key>StandardErrorPath</key><string>/path/to/nightjar/state/tick.log</string>
</dict>
</plist>
```

## Restart behaviour

A night that is stopped, even with `kill -9`, and started again before its end keeps its end time. A run counts only once its ledger line is written, each case continues at the step that was in flight, and finished steps do not run again. SIGINT and SIGTERM stop it between two writes. Only one night runs in a folder at a time.

To watch a kill and a restart with a throwaway target, no model and no GitHub:

```sh
node scripts/pull-the-plug.ts
```

With `--real` it uses the config of the current folder, real workers and real pull requests.

## How it uses Omega

| Piece | Where |
| --- | --- |
| `defineWorkflow`, `toolStep`, `AgentWorkflowRunner` for the hunt and the case | [src/hunt.ts](src/hunt.ts), [src/case.ts](src/case.ts) |
| A checkpoint saved on `workflow.checkpointed`, and `runner.resume` | [src/hunt.ts](src/hunt.ts), [src/case.ts](src/case.ts) |
| `SubagentSupervisor`, `FileSubagentSessionStore`, `createShellSubagentProfile`, `LocalSandbox` for the workers | [src/worker.ts](src/worker.ts) |
| `FileMemoryStore` of `omega-memory` for the flaky tests remembered across nights | [src/registry.ts](src/registry.ts) |
| `omegaDurableTaskScheduleDueState` for the nightly schedule, after cookbook recipe 41 | [src/schedule.ts](src/schedule.ts) |

## How it uses Tirion and SonarQube

- Every change to target code is made by a headless Tirion worker ([src/worker.ts](src/worker.ts), with the instructions in [prompts](prompts)). Nightjar never edits target code itself.
- A pull request counts as ready only when SonarQube's check on it passes, read with `gh pr checks` ([src/publish.ts](src/publish.ts)). A failed check goes back to the Fixer once, with its findings.
- SonarQube Cloud also checks this repository.

## The sample target

[kamalesansam/nightjar-sample-shop](https://github.com/kamalesansam/nightjar-sample-shop) is a small shop with flaky tests in it.

## Tools used to build it

Tirion wrote the code. Claude Code wrote the design and the prompts in [docs/prompts](docs/prompts), ran the Tirion sessions and checked the results.

## Licence

MIT. See [LICENSE](LICENSE).

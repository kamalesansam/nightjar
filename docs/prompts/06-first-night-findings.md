# Prompt 06: what the first real night and SonarQube found

The first real night ran on 22 December for 30 minutes against the sample shop, with real Tirion workers, and was killed with SIGKILL during a fix and restarted. It did 276 runs, found all six flaky tests, resumed correctly, and took one case to a pull request that SonarQube passed (kamalesansam/nightjar-sample-shop#1). It also showed the faults below. Fix them at their cause. Plan first, then build.

## 1. The Fixer dies when it reaches for a command

Two of three cases ended `needs-human` for this alone. Under `--prompt-permission-mode fail-on-ask`, the Fixer was cancelled 8 to 18 seconds in, each time it tried to run a command:

    error: non-interactive prompt requested permission; this permission needs an explicit non-interactive choice

The attempt that only edited files succeeded.

Decision: **workers get no shell.** The Detective, the Fixer and the Reviewer read files, and the Fixer also edits files inside its worktree. Nightjar runs every test itself in `verify`, as it does now.

- Deny the shell tool to all three workers with Tirion's own option (`--deny-tool`; `tirion help tool-reference` and `tirion --help` give the exact tool names). Deny any other tool that runs commands or reaches the network, too.
- Keep `fail-on-ask` for the Fixer, so a write outside the worktree still ends the attempt.
- Say it in each worker's instructions: do not run commands, Nightjar runs the tests after you.
- When a worker is cancelled for asking permission, record that as the reason in plain words, not the raw stderr.
- Update the README's confinement section to match.

## 2. The log repeats itself

`[night] less than 25 minutes left, no new case for <test>` was written after every batch, 30 times in 15 minutes. Write it once for each test in a night.

## 3. Two nights at once

Nothing stops a second night from starting while one is running. Add a lock in `state/` that names the process and its start time. A second night refuses to start while the first is alive, and a lock left by a dead process is taken over, with a log line.

## 4. One test depends on the temp folder

`test/case.test.ts:72` compares the worktree path with the worker's arguments. On macOS the temp folder is a symlink (`/var` to `/private/var`), so the comparison fails when `TMPDIR` is not already the real path. Compare real paths. Check the other tests for the same assumption.

## 5. SonarQube's findings on commit `abb0283`

The quality gate still fails on the security rating. Same rules as in prompt 05: nothing suppressed, nothing weakened.

| Rule | Severity | Type | Where | Message |
|---|---|---|---|---|
| `tssecurity:S8705` | MAJOR | VULNERABILITY | `scripts/pull-the-plug.ts:52` | Command Argument Injection via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `scripts/pull-the-plug.ts:52` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8705` | MAJOR | VULNERABILITY | `src/target.ts:6` | Command Argument Injection via faulty LLM-supplied CLI arguments |
| `tssecurity:S8705` | MAJOR | VULNERABILITY | `src/worktree.ts:18` | Command Argument Injection via faulty LLM-supplied CLI arguments |
| `typescript:S4036` | MINOR | VULNERABILITY | `test/fixtures/sandbox.ts:85` | Make sure the "PATH" variable only contains fixed, unwriteable directories. |
| `typescript:S4036` | MINOR | VULNERABILITY | `test/fixtures/sandbox.ts:86` | Make sure the "PATH" variable only contains fixed, unwriteable directories. |
| `typescript:S4036` | MINOR | VULNERABILITY | `test/fixtures/stand-in-gh.ts:55` | Make sure the "PATH" variable only contains fixed, unwriteable directories. |

Flow for `tssecurity:S8705` at `scripts/pull-the-plug.ts:52`:
- scripts/pull-the-plug.ts:52 Sink: this invocation is not safe; a malicious value can be used as argument
- scripts/pull-the-plug.ts:51 A malicious value was previously assigned to field ‘configFile’
- scripts/pull-the-plug.ts:66 Function call: Control is passed to this function, which is on the path to a security sink
- scripts/pull-the-plug.ts:37 A malicious value can be assigned to field ‘configFile’
- scripts/pull-the-plug.ts:37 A malicious value was previously assigned to field ‘config’
- scripts/pull-the-plug.ts:16 Source: an llm can pass malicious data through command-line arguments

Flow for `tssecurity:S8707` at `scripts/pull-the-plug.ts:52`:
- scripts/pull-the-plug.ts:52 Sink: this invocation is not safe; a malicious value can be used as argument
- scripts/pull-the-plug.ts:52 A malicious value can be assigned to field ‘cwd’
- scripts/pull-the-plug.ts:52 A malicious value was previously assigned to field ‘root’
- scripts/pull-the-plug.ts:66 Function call: Control is passed to this function, which is on the path to a security sink
- scripts/pull-the-plug.ts:39 A malicious value can be assigned to field ‘root’
- scripts/pull-the-plug.ts:39 A malicious value was previously assigned to field ‘configFile’
- scripts/pull-the-plug.ts:37 A malicious value can be assigned to field ‘configFile’
- scripts/pull-the-plug.ts:37 A malicious value was previously assigned to field ‘config’
- scripts/pull-the-plug.ts:16 Source: an llm can pass malicious data through command-line arguments

Flow for `tssecurity:S8705` at `src/target.ts:6`:
- src/target.ts:6 Sink: this invocation is not safe; a malicious value can be used as argument
- src/target.ts:6 A malicious value was previously assigned to field ‘path’
- src/target.ts:5 A malicious value can be assigned to field ‘path’
- src/target.ts:22 Function call: Control is passed to this function, which is on the path to a security sink
- src/target.ts:22 A malicious value was previously assigned to field ‘path’
- src/case.ts:436 Function call: Control is passed to this function, which is on the path to a security sink
- src/cli.ts:33 Function call: Control is passed to this function, which is on the path to a security sink
- src/cli.ts:55 Function call: Control is passed to this function, which is on the path to a security sink
- src/config.ts:195 A malicious value can be assigned to field ‘path’
- src/config.ts:195 A malicious value was previously assigned to field ‘path’
- src/config.ts:186 A malicious value can be assigned to field ‘path’
- src/paths.ts:40 A malicious value was previously assigned to field ‘path’


How to fix them:

- **`src/target.ts:6` and `src/worktree.ts:18`.** The checked target path is still passed to `git` as an argument (`-C <path>`), and SonarQube does not accept that. Run `git` with the checked folder as the process's working directory (`cwd`), and pass no path argument where `cwd` can do the job. Where a path must be an argument, such as the worktree to add, pass the value returned by the path check, after `--`.
- **`scripts/pull-the-plug.ts:52`.** The `--config` value reaches a spawned command and a path. Send it through the same config-path check the CLI uses before any use.
- **`test/fixtures/sandbox.ts:85-86` and `test/fixtures/stand-in-gh.ts:55`.** The fixtures put a stand-in `gh` first on `PATH`. Do not edit `PATH` at all. Give Nightjar a way to be told a tool's absolute path, for tests and for users whose tools live somewhere unusual: an optional `tools` map in the config, checked to be an absolute path to an executable file. Point the test config at the stand-in with it.

## Before you finish

`npm run typecheck` and `npm test` pass, also with `TMPDIR=/var/tmp` (a symlink on macOS). Run `node scripts/pull-the-plug.ts` with the stand-in worker and include its output.

## Your final message

One line for each numbered item and each SonarQube finding: what you changed and why that removes the cause. Then the commands you ran with their results, and anything you left open.

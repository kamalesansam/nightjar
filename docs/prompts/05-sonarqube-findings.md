# Prompt 05: SonarQube findings

SonarQube Cloud analyses this repository on every push. After milestone 2 the quality gate on `main` fails: the security and reliability ratings on new code are below A. Fix every open finding below at its cause. Plan first, then build.

## Rules for this task

- Do not suppress anything: no `NOSONAR`, no rule exclusions, no ignore files, and no settings change that hides a finding.
- Do not weaken a check, a test or the guard rules to make a finding go away.
- Keep `npm run typecheck` and `npm test` passing, and add tests for the new validation code.

## What SonarQube reports

Analysis of commit `3f984bd`, read from SonarQube Cloud's public API:

| Rule | Severity | Type | Where | Message |
|---|---|---|---|---|
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/case.ts:260` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/casefile.ts:29` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/casefile.ts:39` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/casefile.ts:41` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/casefile.ts:42` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/casefile.ts:49` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/config.ts:174` | Path Traversal via faulty LLM-supplied CLI arguments |
| `typescript:S5852` | CRITICAL | VULNERABILITY | `src/guard.ts:27` | Fix this regular expression that is vulnerable to exponential backtracking, as it can lead to denial of service. |
| `typescript:S8786` | MAJOR | CODE_SMELL | `src/guard.ts:51` | Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/ledger.ts:31` | Path Traversal via faulty LLM-supplied CLI arguments |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/logger.ts:22` | Path Traversal via faulty LLM-supplied CLI arguments |
| `typescript:S8786` | MAJOR | CODE_SMELL | `src/logger.ts:24` | Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. |
| `tssecurity:S8707` | MAJOR | VULNERABILITY | `src/logger.ts:25` | Path Traversal via faulty LLM-supplied CLI arguments |
| `typescript:S4036` | MINOR | VULNERABILITY | `src/target.ts:5` | Make sure the "PATH" variable only contains fixed, unwriteable directories. |
| `tssecurity:S8705` | MAJOR | VULNERABILITY | `src/target.ts:5` | Command Argument Injection via faulty LLM-supplied CLI arguments |
| `typescript:S4036` | MINOR | VULNERABILITY | `src/worker.ts:51` | Make sure the "PATH" variable only contains fixed, unwriteable directories. |
| `typescript:S4036` | MINOR | VULNERABILITY | `src/worktree.ts:17` | Make sure the "PATH" variable only contains fixed, unwriteable directories. |
| `typescript:S2871` | CRITICAL | BUG | `test/fixtures/stand-in-worker.ts:28` | Provide a compare function that depends on "String.localeCompare", to reliably sort elements alphabetically. |

Flow for `tssecurity:S8707` at `src/case.ts:260`:
- src/case.ts:260 Sink: this invocation is not safe; a malicious value can be used as argument
- src/casefile.ts:25 A malicious value was previously assigned to field ‘root’
- src/casefile.ts:25 A malicious value can be assigned to field ‘root’
- src/case.ts:260 Function call: Control is passed to this function, which is on the path to a security sink
- src/case.ts:260 A malicious value was previously assigned to field ‘root’
- src/cli.ts:28 Function call: Control is passed to this function, which is on the path to a security sink
- src/cli.ts:44 Function call: Control is passed to this function, which is on the path to a security sink
- src/config.ts:140 A malicious value can be assigned to field ‘root’


Flow for `tssecurity:S8707` at `src/casefile.ts:29`:
- src/casefile.ts:29 Sink: this invocation is not safe; a malicious value can be used as argument
- src/casefile.ts:25 A malicious value was previously assigned to field ‘root’
- src/casefile.ts:25 A malicious value can be assigned to field ‘root’
- src/casefile.ts:29 Function call: Control is passed to this function, which is on the path to a security sink
- src/casefile.ts:29 A malicious value was previously assigned to field ‘root’
- src/casefile.ts:27 A malicious value can be assigned to field ‘root’
- src/case.ts:246 Function call: Control is passed to this function, which is on the path to a security sink
- src/case.ts:246 A malicious value was previously assigned to field ‘root’


Flow for `tssecurity:S8707` at `src/casefile.ts:39`:
- src/casefile.ts:39 Sink: this invocation is not safe; a malicious value can be used as argument
- src/casefile.ts:39 A malicious value was previously assigned to field ‘dir’
- src/casefile.ts:38 A malicious value can be assigned to field ‘dir’
- src/casefile.ts:25 A malicious value was previously assigned to field ‘root’
- src/casefile.ts:25 A malicious value can be assigned to field ‘root’
- src/casefile.ts:38 Function call: Control is passed to this function, which is on the path to a security sink
- src/casefile.ts:38 A malicious value was previously assigned to field ‘root’
- src/casefile.ts:36 A malicious value can be assigned to field ‘root’


Flow for `tssecurity:S8707` at `src/casefile.ts:41`:
- src/casefile.ts:41 Sink: this invocation is not safe; a malicious value can be used as argument
- src/casefile.ts:41 This concatenation can propagate malicious content to the newly created string
- src/casefile.ts:41 A malicious value was previously assigned to field ‘file’
- src/casefile.ts:40 A malicious value can be assigned to field ‘file’
- src/casefile.ts:40 A malicious value was previously assigned to field ‘dir’
- src/casefile.ts:38 A malicious value can be assigned to field ‘dir’
- src/casefile.ts:25 A malicious value was previously assigned to field ‘root’
- src/casefile.ts:25 A malicious value can be assigned to field ‘root’

## How to fix each kind

**Path traversal (`tssecurity:S8707`).** Values from the command line and from the config file reach file-system calls unchecked. Add one small module for paths. It resolves a candidate against a base folder, follows symlinks where the path exists, and throws unless the result is the base or inside it. Every path that comes from the command line, the config, a test id or a case id goes through it before any file-system call: the config file, the target folder, `state/`, `runs/`, the case folders, the worktrees. Build file names for cases and tests from a slug that allows only letters, digits, dot, underscore and hyphen. Validate once where the value enters, and pass the validated value on.

**Command argument injection (`tssecurity:S8705`).** Values from the config reach `git` and other commands as arguments. Keep spawning without a shell and with argument arrays. Validate each value against a strict pattern where it enters (branch names, repository slugs, test ids), reject a value that starts with a hyphen, and put `--` before positional arguments where the command supports it.

**`PATH` (`typescript:S4036`).** Commands are found through a `PATH` built at run time. Resolve each tool once at start-up to an absolute path (`git`, `gh`, `npm`, `tirion`, and Node through `process.execPath`), check that it is an absolute path to a file, and spawn by that absolute path. Give child processes a `PATH` made only of fixed system folders plus the folders of the tools you resolved, and build that list in one place. If SonarQube still reports the line after the next push, I will bring you the exact message.

**Regular expressions (`typescript:S5852`, `typescript:S8786`).** Rewrite each pattern so it cannot backtrack, or replace it with plain string operations.

**Sorting (`typescript:S2871`).** Give `sort` a compare function that uses `localeCompare`.

## Before you finish

`npm run typecheck` and `npm test` pass. The analysis only runs after a push, so you cannot see its result from here.

## Your final message

One line for each finding: what you changed and why that removes the cause. Then the commands you ran with their results, and anything you left open.

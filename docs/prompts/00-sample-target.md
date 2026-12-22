# Prompt 00: the sample target

You are in an empty folder that will become a public GitHub repository named `nightjar-sample-shop`. Build a small service whose test suite contains a few tests that fail at random, the way real suites do. A separate tool, Nightjar, will hunt them. Plan first, then build.

## Stack

- Node 26 (the folder should carry an `.nvmrc` with `26`), ESM only.
- TypeScript 7.1, no build step for running tests.
- Vitest 5.1 as the test runner. No other runtime dependencies unless one is truly needed.
- `node:http` for the API. No web framework.
- MIT licence, a `.gitignore`, a README.

## The service

An order desk for a small shop:

- a catalogue with prices in paise (integers),
- a cart with discount rules and tax,
- a stock reserver,
- a delivery-slot planner that works with calendar dates,
- a notifier that batches messages with a debounce,
- a small HTTP API over these.

Keep the code clean and typed. Small functions, no dead code, no TODO comments.

## The tests

Write about 40 tests across 6 to 8 files. Most must be solid: they pass on every run, in any order, in any time zone.

Exactly six tests must be flaky for real, one for each cause below. Write each the way a tired developer would write it. Do not name or comment them as flaky, and do not hint at the cause in the test file.

1. **Timing.** A test waits a fixed number of milliseconds for the debounced notifier. It passes on a quiet machine and fails on roughly 1 run in 5 when the CPU is busy.
2. **Shared state.** Two tests share module-level state. They pass in file order and fail when Vitest shuffles test order.
3. **Random input that finds a real bug.** A test feeds random carts to the discount code. The code has a small rounding bug for some inputs, so the test fails on about 1 run in 12. The right fix is in the code, not in the test.
4. **Time zone.** A test about delivery dates passes with `TZ=UTC` and `TZ=Asia/Kolkata` and fails with `TZ=America/Los_Angeles`.
5. **Teardown.** An API test binds a fixed port and does not wait for the server to close, so it sometimes fails with `EADDRINUSE` depending on what ran before it.
6. **Rare.** One test fails on about 1 run in 50, for a reason of your choice that a real codebase could have. It should take a long night of reruns to catch.

## Scripts

- `npm test` runs `vitest run`.
- `npm run test:junit` runs the suite once and writes `reports/junit.xml`. It must read two optional environment variables: `SEED` (when set, shuffle test order with that seed) and `JUNIT_FILE` (output path, default `reports/junit.xml`).
- `npm run typecheck` runs `tsc --noEmit`.

## README

Say plainly that this is a sample target built for the Night Shift hackathon, that some of its tests fail at random on purpose, and that it is not a real shop. Do not list which tests are flaky anywhere in this repository.

## Before you finish

1. Run `npm run typecheck`.
2. Run the suite 40 times with different `SEED` values, cycling `TZ` through `UTC`, `Asia/Kolkata` and `America/Los_Angeles`. Run half of them with the CPU kept busy by a background loop.
3. Check that every solid test passed in all 40 runs. Fix any that did not.
4. Check that five of the six flaky tests failed at least once, and that none of the six failed every time. The rare one may not show up in 40 runs.

## Your final message

Reply with an answer key and nothing else, as a Markdown table: test file, test name, cause, where the fix belongs (test or code), observed failures out of 40. This key will be stored outside this repository. Do not write it to any file here.

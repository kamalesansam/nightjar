# Nightjar morning report, 2026-12-22

kamalesansam/nightjar-sample-shop at d53b11c3265f. The shift started 2026-12-22 15:57:44 and ended 2026-12-22 23:35:18 (UTC+05:30).
We reran the suite 738 times, found 8 flaky tests, opened 7 pull requests and gave up on 1 test. 10 tests failed every time.

## While you slept

- Runs done: 738, 3 without results
- Tests watched: 66
- Settings cycled: 12 combinations of time zone, load and test order
- Worker sessions used: 24 (8 detective, 9 fixer, 7 reviewer)
- Sessions, tokens and cost, as Tirion reported it: 24 sessions, 1,115,370 input and 20,426 output tokens, $1.23, 2 not reported
- Total machine time: 3 h 57 min (test runs 1 h 6 min, workers 19 min 57 s, verification 24 min 47 s, soak 2 h 5 min)

## Flaky tests

| Test                                                             | Failed  | Fails under             | Cause        | Status        | Pull request                                                 |
| ---------------------------------------------------------------- | ------- | ----------------------- | ------------ | ------------- | ------------------------------------------------------------ |
| delivery slots > labels a delivery day for the customer          | 246/734 | America/Los_Angeles     | time zone    | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/10 |
| stock reserver > gives the stock back when an order is cancelled | 186/734 | shuffled order          | shared state | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/12 |
| api > lists the products                                         | 177/734 | shuffled order          | teardown     | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/11 |
| notifier > delivers a burst of messages as one batch             | 126/734 | no single one           | timing       | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/13 |
| discounts > takes the advertised percentage off any cart         | 67/734  | no single one           | randomness   | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/14 |
| orders > gives every order its own reference                     | 8/734   | no single one           | randomness   | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/16 |
| cart sessions > lasts exactly thirty minutes                     | 8/734   | no single one           | timing       | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/15 |
| receipts > gives both copies of a batch the same stamp           | 1/734   | too few failures to say | timing       | needs a human | none                                                         |

## Soak

We kept testing the fixes in open pull requests. The totals are for all nights.

| Test                                                             | Soak runs | Soak failures | Pull request                                                 |
| ---------------------------------------------------------------- | --------- | ------------- | ------------------------------------------------------------ |
| api > lists the products                                         | 280       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/11 |
| discounts > takes the advertised percentage off any cart         | 280       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/14 |
| notifier > delivers a burst of messages as one batch             | 263       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/13 |
| orders > gives every order its own reference                     | 260       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/16 |
| cart sessions > lasts exactly thirty minutes                     | 278       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/15 |
| delivery slots > labels a delivery day for the customer          | 275       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/10 |
| stock reserver > gives the stock back when an order is cancelled | 261       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/12 |

- `test/api.test.ts::api > lists the products`: Before the fix the test failed in 165 of 696 suite runs (24%). The true rate could be as low as 21%, so that is the rate this check assumes. After the fix it passed in 320 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`: Before the fix the test failed in 63 of 702 suite runs (9%). The true rate could be as low as 7.4%, so that is the rate this check assumes. After the fix it passed in 348 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`: Before the fix the test failed in 119 of 708 suite runs (17%). The true rate could be as low as 15%, so that is the rate this check assumes. After the fix it passed in 303 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/orders.test.ts::orders > gives every order its own reference`: Before the fix the test failed in 8 of 672 suite runs (1.2%). The true rate could be as low as 0.67%, so that is the rate this check assumes. After the fix it passed in 722 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen about 1 time in 130.
- `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`: Before the fix the test failed in 8 of 718 suite runs (1.1%). The true rate could be as low as 0.63%, so that is the rate this check assumes. After the fix it passed in 576 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen about 1 time in 38.
- `test/slots.test.ts::delivery slots > labels a delivery day for the customer`: Before the fix the test failed in 242 of 723 suite runs (33%). The true rate could be as low as 31%, so that is the rate this check assumes. After the fix it passed in 315 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`: Before the fix the test failed in 183 of 728 suite runs (25%). The true rate could be as low as 23%, so that is the rate this check assumes. After the fix it passed in 301 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.

Not known to be flaky, and failed while we soaked `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 1 run

Not known to be flaky, and failed while we soaked `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 1 run

Not known to be flaky, and failed while we soaked `test/orders.test.ts::orders > gives every order its own reference`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 1 run

Not known to be flaky, and failed while we soaked `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 1 run
- `test/receipts.test.ts::receipts > prints the receipts of a placed order over the API`: 1 run

Not known to be flaky, and failed while we soaked `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 1 run

## What went wrong

- 18:23:54 `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`. Fix attempt 1 failed: the fixer worker failed: tirion: session sess_5b6b8d59b5af56fd | tirion: provider retry 1, stream reconnect, retrying in 0s | tirion: failed after 22s, no tool calls, claude-sonnet-5-6, session sess_5b6b8d59b5af56fd | error: provider stream...
- 18:39:32 `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`. Fix attempt 2 failed: the fixer worker timed_out: ion: provider retry 1, stream reconnect, retrying in 0s | warning: terminated; stopping after the current step, and retained background work gets one bounded grace to stop its own child processes; send the signal...
- 18:56:44 `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`. In the soak: no result, not soaked again tonight: timed out
- 19:13:07 Run 712 timed out
- 19:47:29 `test/orders.test.ts::orders > gives every order its own reference`. In the soak: no result, not soaked again tonight: timed out
- 20:05:02 Run 718 timed out
- 20:46:42 `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`. In the soak: no result, not soaked again tonight: timed out
- 21:04:28 Run 724 timed out
- 21:31:44 `test/slots.test.ts::delivery slots > labels a delivery day for the customer`. In the soak: no result, not soaked again tonight: timed out
- 22:14:28 `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`. In the soak: no result, not soaked again tonight: timed out
- 22:32:22 `test/api.test.ts::api > lists the products`. In the soak: no result, not soaked again tonight: timed out

## Needs you

- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/11 for `test/api.test.ts::api > lists the products`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/14 for `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/13 for `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/16 for `test/orders.test.ts::orders > gives every order its own reference`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/15 for `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/10 for `test/slots.test.ts::delivery slots > labels a delivery day for the customer`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/12 for `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`. SonarQube passed it.
- We gave up on `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: the fixer worker timed_out: ion: provider retry 1, stream reconnect, retrying in 0s warning: terminated; stopping after the current step, and retained background work gets one bounded grace to stop its own child processes; send the signal a. The evidence is in `state/cases/test-receipts-test-ts-receipts-gives-both-copies-of-a-batch-48f9bc69/`.

## Left alone

These fail on every run. They are broken, not flaky, and we did not touch them.

- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/api.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/cart.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/catalogue.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/discounts.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/notifier.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/orders.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/receipts.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/sessions.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/slots.test.ts.`: failed 1 of 1 runs
- `vitest unhandled errors::Unhandled Error: [vitest-pool]: Failed to start forks worker for test files ../nightjar-sample-shop/test/stock.test.ts.`: failed 1 of 1 runs

## Sign-off

Shift ended at 2026-12-22 23:35:18.

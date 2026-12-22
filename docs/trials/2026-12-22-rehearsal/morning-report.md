# Nightjar morning report, 2026-12-22

kamalesansam/nightjar-sample-shop at d53b11c3265f. The shift started 2026-12-22 15:47:21 and ended 2026-12-22 15:55:49 (UTC+05:30).
We reran the suite 43 times, found 6 flaky tests, opened 2 pull requests and gave up on 0 tests.

## While you slept

- Runs done: 43
- Tests watched: 56
- Settings cycled: 12 combinations of time zone, load and test order
- Worker sessions used: 6 (2 detective, 2 fixer, 2 reviewer)
- Sessions, tokens and cost, as Tirion reported it: 6 sessions, 279,586 input and 4,564 output tokens, $0.37
- Total machine time: 5 min 30 s (test runs 1 min 4 s, workers 55 s, verification 2 min 5 s, soak 1 min 27 s)

## Flaky tests

| Test                                                             | Failed | Fails under             | Cause         | Status       | Pull request                                                |
| ---------------------------------------------------------------- | ------ | ----------------------- | ------------- | ------------ | ----------------------------------------------------------- |
| delivery slots > labels a delivery day for the customer          | 14/43  | America/Los_Angeles     | time zone     | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/7 |
| api > lists the products                                         | 12/43  | shuffled order          | teardown      | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/8 |
| stock reserver > gives the stock back when an order is cancelled | 11/43  | shuffled order          | not diagnosed | not taken up | none                                                        |
| notifier > delivers a burst of messages as one batch             | 3/43   | load on                 | not diagnosed | not taken up | none                                                        |
| orders > gives every order its own reference                     | 3/43   | UTC                     | not diagnosed | not taken up | none                                                        |
| discounts > takes the advertised percentage off any cart         | 2/43   | too few failures to say | not diagnosed | not taken up | none                                                        |

We did not take up 4 tests. The log says: less than 1 minutes left.

## Soak

We kept testing the fixes in open pull requests. The totals are for all nights.

| Test                                                    | Soak runs | Soak failures | Pull request                                                |
| ------------------------------------------------------- | --------- | ------------- | ----------------------------------------------------------- |
| api > lists the products                                | 40        | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/8 |
| delivery slots > labels a delivery day for the customer | 20        | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/7 |

- `test/api.test.ts::api > lists the products`: Before the fix the test failed in 12 of 42 suite runs (29%). The true rate could be as low as 19%, so that is the rate this check assumes. After the fix it passed in 80 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/slots.test.ts::delivery slots > labels a delivery day for the customer`: Before the fix the test failed in 10 of 30 suite runs (33%). The true rate could be as low as 21%, so that is the rate this check assumes. After the fix it passed in 60 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.

## What went wrong

Nothing went wrong.

## Needs you

- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/8 for `test/api.test.ts::api > lists the products`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/7 for `test/slots.test.ts::delivery slots > labels a delivery day for the customer`. SonarQube passed it.

## Left alone

No test failed on every run.

## Sign-off

Shift ended at 2026-12-22 15:55:49.

# Nightjar morning report, 2026-12-22

kamalesansam/nightjar-sample-shop at a0309e6604fe. The shift started 2026-12-22 14:45:01 and ended 2026-12-22 15:15:06 (UTC+05:30).
We reran the suite 210 times, found 6 flaky tests, opened 3 pull requests and gave up on 0 tests.

## While you slept

- Runs done: 210
- Tests watched: 47
- Settings cycled: 12 combinations of time zone, load and test order
- Worker sessions used: 10 (3 detective, 4 fixer, 3 reviewer)
- Total machine time: 11 min 13 s (test runs 2 min 6 s, workers 1 min 39 s, verification 1 min 18 s, soak 6 min 9 s)

## Flaky tests

| Test                                                             | Failed | Fails under             | Cause         | Status       | Pull request                                                |
| ---------------------------------------------------------------- | ------ | ----------------------- | ------------- | ------------ | ----------------------------------------------------------- |
| delivery slots > labels a delivery day for the customer          | 70/210 | America/Los_Angeles     | time zone     | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/3 |
| api > lists the products                                         | 59/210 | shuffled order          | teardown      | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/2 |
| stock reserver > gives the stock back when an order is cancelled | 56/210 | shuffled order          | shared state  | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/4 |
| notifier > delivers a burst of messages as one batch             | 21/210 | no single one           | not diagnosed | not taken up | none                                                        |
| discounts > takes the advertised percentage off any cart         | 17/210 | no single one           | not diagnosed | not taken up | none                                                        |
| orders > gives every order its own reference                     | 2/210  | too few failures to say | not diagnosed | not taken up | none                                                        |

We did not take up 3 tests. The log says: less than 25 minutes left.

## Soak

We kept testing the fixes in open pull requests. The totals are for all nights.

| Test                                                             | Soak runs | Soak failures | Pull request                                                |
| ---------------------------------------------------------------- | --------- | ------------- | ----------------------------------------------------------- |
| api > lists the products                                         | 220       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/2 |
| delivery slots > labels a delivery day for the customer          | 220       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/3 |
| stock reserver > gives the stock back when an order is cancelled | 220       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/4 |

- `test/api.test.ts::api > lists the products`: The test used to fail on 100% of runs. It passed 260 runs in a row. If nothing had changed, that could not happen.
- `test/slots.test.ts::delivery slots > labels a delivery day for the customer`: The test used to fail on 100% of runs. It passed 260 runs in a row. If nothing had changed, that could not happen.
- `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`: The test used to fail on 75% of runs. It passed 260 runs in a row. If nothing had changed, that would happen less than 1 time in a million.

## What went wrong

- 14:46:04 We were restarted. We resumed `test/api.test.ts::api > lists the products` at the fix step, and the hunt went on at run 13.

## Needs you

- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/2 for `test/api.test.ts::api > lists the products`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/3 for `test/slots.test.ts::delivery slots > labels a delivery day for the customer`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/4 for `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`. SonarQube passed it.

## Left alone

No test failed on every run.

## Sign-off

Shift ended at 2026-12-22 15:15:06.

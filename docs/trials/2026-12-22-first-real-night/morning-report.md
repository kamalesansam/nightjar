# Nightjar morning report, 2026-12-22

kamalesansam/nightjar-sample-shop at a0309e6604fe. The shift started 2026-12-22 13:22:07 and ended 2026-12-22 13:52:07 (UTC+05:30).
We reran the suite 276 times, found 6 flaky tests, opened 1 pull request and gave up on 2 tests.

## While you slept

- Runs done: 276
- Tests watched: 47
- Settings cycled: 12 combinations of time zone, load and test order
- Worker sessions used: 11 (3 detective, 7 fixer, 1 reviewer)
- Total machine time: 6 min 39 s (test runs 2 min 40 s, workers 3 min 34 s, verification 25 s)

## Flaky tests

| Test                                                             | Failed | Fails under         | Cause         | Status        | Pull request                                                |
| ---------------------------------------------------------------- | ------ | ------------------- | ------------- | ------------- | ----------------------------------------------------------- |
| delivery slots > labels a delivery day for the customer          | 92/276 | America/Los_Angeles | not diagnosed | not taken up  | none                                                        |
| stock reserver > gives the stock back when an order is cancelled | 82/276 | shuffled order      | shared state  | fix proposed  | https://github.com/kamalesansam/nightjar-sample-shop/pull/1 |
| api > lists the products                                         | 73/276 | shuffled order      | teardown      | needs a human | none                                                        |
| notifier > delivers a burst of messages as one batch             | 33/276 | load on             | not diagnosed | not taken up  | none                                                        |
| discounts > takes the advertised percentage off any cart         | 24/276 | no single one       | randomness    | needs a human | none                                                        |
| orders > gives every order its own reference                     | 6/276  | no single one       | not diagnosed | not taken up  | none                                                        |

We did not take up 3 tests. The log says: less than 25 minutes left.

## What went wrong

- 13:22:38 We were restarted. We resumed `test/discounts.test.ts::discounts > takes the advertised percentage off any cart` at the fix step, and the hunt went on at run 7.
- 13:22:47 `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`. Fix attempt 1 failed: the fixer worker was cancelled: it asked for a permission that nobody was there to give
- 13:23:05 `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`. Fix attempt 2 failed: the fixer worker was cancelled: it asked for a permission that nobody was there to give
- 13:23:45 `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`. Fix attempt 1 failed: the fixer worker was cancelled: it asked for a permission that nobody was there to give
- 13:27:19 `test/api.test.ts::api > lists the products`. Fix attempt 1 failed: the fixer worker was cancelled: it asked for a permission that nobody was there to give
- 13:27:30 `test/api.test.ts::api > lists the products`. Fix attempt 2 failed: the fixer worker was cancelled: it asked for a permission that nobody was there to give

## Needs you

- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/1 for `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`. SonarQube passed it.
- We gave up on `test/api.test.ts::api > lists the products`: the fixer worker was cancelled: it asked for a permission that nobody was there to give. The evidence is in `state/cases/test-api-test-ts-api-lists-the-products-f4e2759f/`.
- We gave up on `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`: the fixer worker was cancelled: it asked for a permission that nobody was there to give. The evidence is in `state/cases/test-discounts-test-ts-discounts-takes-the-advertised-percen-8ac9de10/`.

## Left alone

No test failed on every run.

## Sign-off

Shift ended at 2026-12-22 13:52:07.

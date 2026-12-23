# Nightjar morning report, 2026-12-23

kamalesansam/nightjar-sample-shop at d53b11c3265f. The shift started 2026-12-23 09:58:43 and ended 2026-12-23 16:28:55 (UTC+05:30).
We reran the suite 1752 times, found 8 flaky tests, opened 8 pull requests and gave up on 0 tests.

## While you slept

- Runs done: 1752
- Tests watched: 56
- Settings cycled: 12 combinations of time zone, load and test order
- Worker sessions used: 24 (8 detective, 8 fixer, 8 reviewer)
- Sessions, tokens and cost, as Tirion reported it: 24 sessions, 1,153,893 input and 21,813 output tokens, $1.45
- Total machine time: 3 h 54 min (test runs 46 min 24 s, workers 5 min 50 s, verification 41 min 51 s, soak 2 h 20 min)

## Flaky tests

| Test                                                             | Failed   | Fails under         | Cause        | Status       | Pull request                                                 |
| ---------------------------------------------------------------- | -------- | ------------------- | ------------ | ------------ | ------------------------------------------------------------ |
| delivery slots > labels a delivery day for the customer          | 584/1752 | America/Los_Angeles | time zone    | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/18 |
| api > lists the products                                         | 440/1752 | shuffled order      | teardown     | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/19 |
| stock reserver > gives the stock back when an order is cancelled | 435/1752 | shuffled order      | shared state | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/20 |
| notifier > delivers a burst of messages as one batch             | 253/1752 | no single one       | timing       | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/22 |
| discounts > takes the advertised percentage off any cart         | 144/1752 | no single one       | randomness   | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/21 |
| orders > gives every order its own reference                     | 35/1752  | no single one       | randomness   | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/23 |
| cart sessions > lasts exactly thirty minutes                     | 13/1752  | no single one       | timing       | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/24 |
| receipts > gives both copies of a batch the same stamp           | 4/1752   | no single one       | timing       | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/25 |

## Soak

We kept testing the fixes in open pull requests. The totals are for all nights.

| Test                                                             | Soak runs | Soak failures | Pull request                                                 |
| ---------------------------------------------------------------- | --------- | ------------- | ------------------------------------------------------------ |
| api > lists the products                                         | 680       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/19 |
| discounts > takes the advertised percentage off any cart         | 680       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/21 |
| notifier > delivers a burst of messages as one batch             | 680       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/22 |
| orders > gives every order its own reference                     | 666       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/23 |
| receipts > gives both copies of a batch the same stamp           | 660       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/25 |
| cart sessions > lasts exactly thirty minutes                     | 660       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/24 |
| delivery slots > labels a delivery day for the customer          | 660       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/18 |
| stock reserver > gives the stock back when an order is cancelled | 660       | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/20 |

- `test/api.test.ts::api > lists the products`: Before the fix the test failed in 436 of 1734 suite runs (25%). The true rate could be as low as 23%, so that is the rate this check assumes. After the fix it passed in 720 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`: Before the fix the test failed in 142 of 1740 suite runs (8.2%). The true rate could be as low as 7.1%, so that is the rate this check assumes. After the fix it passed in 720 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`: Before the fix the test failed in 251 of 1746 suite runs (14%). The true rate could be as low as 13%, so that is the rate this check assumes. After the fix it passed in 748 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/orders.test.ts::orders > gives every order its own reference`: Before the fix the test failed in 35 of 1752 suite runs (2%). The true rate could be as low as 1.5%, so that is the rate this check assumes. After the fix it passed in 838 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen about 1 time in 366756.
- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: Before the fix the test failed in 4 of 1710 suite runs (0.23%). The true rate could be as low as 0.11%, so that is the rate this check assumes. After the fix it passed in 1260 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen about 27% of the time. Bringing that chance under 5% takes 2851 runs in a row.
- `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`: Before the fix the test failed in 13 of 1716 suite runs (0.76%). The true rate could be as low as 0.48%, so that is the rate this check assumes. After the fix it passed in 1260 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen about 1 time in 443.
- `test/slots.test.ts::delivery slots > labels a delivery day for the customer`: Before the fix the test failed in 574 of 1722 suite runs (33%). The true rate could be as low as 31%, so that is the rate this check assumes. After the fix it passed in 700 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.
- `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`: Before the fix the test failed in 429 of 1728 suite runs (25%). The true rate could be as low as 23%, so that is the rate this check assumes. After the fix it passed in 700 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen less than 1 time in a million.

Not known to be flaky, and failed while we soaked `test/api.test.ts::api > lists the products`:

- `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`: 4 runs

Not known to be flaky, and failed while we soaked `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 2 runs

Not known to be flaky, and failed while we soaked `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`:

- `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`: 1 run

Not known to be flaky, and failed while we soaked `test/orders.test.ts::orders > gives every order its own reference`:

- `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`: 3 runs
- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 1 run

Not known to be flaky, and failed while we soaked `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 1 run

Not known to be flaky, and failed while we soaked `test/slots.test.ts::delivery slots > labels a delivery day for the customer`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 2 runs

Not known to be flaky, and failed while we soaked `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`:

- `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`: 3 runs
- `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`: 1 run

## What went wrong

Nothing went wrong.

## Needs you

- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/19 for `test/api.test.ts::api > lists the products`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/21 for `test/discounts.test.ts::discounts > takes the advertised percentage off any cart`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/22 for `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/23 for `test/orders.test.ts::orders > gives every order its own reference`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/25 for `test/receipts.test.ts::receipts > gives both copies of a batch the same stamp`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/24 for `test/sessions.test.ts::cart sessions > lasts exactly thirty minutes`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/18 for `test/slots.test.ts::delivery slots > labels a delivery day for the customer`. SonarQube passed it.
- Review https://github.com/kamalesansam/nightjar-sample-shop/pull/20 for `test/stock.test.ts::stock reserver > gives the stock back when an order is cancelled`. SonarQube passed it.

## Left alone

No test failed on every run.

## Sign-off

Shift ended at 2026-12-23 16:28:55.

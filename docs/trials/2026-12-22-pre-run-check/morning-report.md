# Nightjar morning report, 2026-12-22

kamalesansam/nightjar-sample-shop at ab7c70841044. The shift started 2026-12-22 15:26:47 and ended 2026-12-22 15:30:26 (UTC+05:30).
We reran the suite 23 times, found 5 flaky tests, opened 0 pull requests and gave up on 0 tests.

## While you slept

- Runs done: 23
- Tests watched: 56
- Settings cycled: 12 combinations of time zone, load and test order
- Worker sessions used: 0
- Sessions, tokens and cost, as Tirion reported it: 0 sessions
- Total machine time: 2 min 5 s (test runs 35 s, workers 0 s, verification 0 s, soak 1 min 30 s)

## Flaky tests

| Test                                                             | Failed | Fails under             | Cause         | Status       | Pull request                                                |
| ---------------------------------------------------------------- | ------ | ----------------------- | ------------- | ------------ | ----------------------------------------------------------- |
| delivery slots > labels a delivery day for the customer          | 7/23   | America/Los_Angeles     | not diagnosed | not taken up | none                                                        |
| api > lists the products                                         | 5/23   | shuffled order          | not diagnosed | not taken up | none                                                        |
| stock reserver > gives the stock back when an order is cancelled | 3/23   | shuffled order          | not diagnosed | not taken up | none                                                        |
| notifier > delivers a burst of messages as one batch             | 2/23   | too few failures to say | timing        | fix proposed | https://github.com/kamalesansam/nightjar-sample-shop/pull/5 |
| discounts > takes the advertised percentage off any cart         | 1/23   | too few failures to say | not diagnosed | not taken up | none                                                        |

We did not take up 4 tests. The log says: less than 25 minutes left.

## Soak

We kept testing the fixes in open pull requests. The totals are for all nights.

| Test                                                 | Soak runs | Soak failures | Pull request                                                |
| ---------------------------------------------------- | --------- | ------------- | ----------------------------------------------------------- |
| notifier > delivers a burst of messages as one batch | 60        | 0             | https://github.com/kamalesansam/nightjar-sample-shop/pull/5 |

- `test/notifier.test.ts::notifier > delivers a burst of messages as one batch`: Before the fix the test failed in 22 of 168 suite runs (13%). The true rate could be as low as 9.4%, so that is the rate this check assumes. After the fix it passed in 100 suite runs in a row, under the same mix of time zones, load and test order. If the fix had changed nothing, that would happen about 1 time in 19219.

## What went wrong

Nothing went wrong.

## Needs you

Nothing needs you this morning.

## Left alone

No test failed on every run.

## Sign-off

Shift ended at 2026-12-22 15:30:26.

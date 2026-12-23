# First long run, 22 December 2026

The first attempt at the six-hour run: `nightjar night --hours 6.5` at commit `366413e` against the sample shop at `d53b11c`, with real Tirion workers and real GitHub. It started at 15:57:44 IST.

It does not count as six hours in a row. The laptop was on battery, and at 18:19:13 its lid was closed. macOS slept, and from then until late evening the night only ran in short bursts when the system woke for maintenance. `pmset -g log` shows the "Clamshell Sleep" at that time.

- **15:57 to 18:19, 2 hours 21 minutes without a break.** The survey took 150 runs and found 7 flaky tests. All 7 got a diagnosis, a fix, a review, a verification sized by their failure rate (40 to 462 suite runs) and a pull request that SonarQube passed: #10 to #16 on kamalesansam/nightjar-sample-shop. In that time the night did 702 hunt runs and 1840 soak runs, and no fix failed.
- **From 18:19, asleep with short wake-ups.** An eighth flaky test, a rare one, had just been found. Its Fixer lost its connection when the system slept and then timed out, so that case ended `needs-human`. The half-hourly lines keep coming, late, and the run count hardly moves: 738 hunt runs in all.
- **22:32 to 23:35.** At its end the night could not reach GitHub, retried, and finished once the machine was awake: comments on the seven pull requests, the report, and the report as issue #17.

`night-shift.log` and `morning-report.md` are as the night wrote them. The pull requests and the issue were closed by hand afterwards and the state was cleared, so that the next run starts from a clean repository.

# Second real night, 22 December 2026

A 30-minute trial against the sample shop with real Tirion workers, at commit `de777ef`. It was started with `node scripts/pull-the-plug.ts --real --hours 0.5`, which killed the night with SIGKILL during a fix and started it again.

- `night-shift.log` and `morning-report.md` are as the night wrote them.
- The restart took over the dead night's lock, the workers ran without a shell, and three fixes reached pull requests that SonarQube passed: #2, #3 and #4 on kamalesansam/nightjar-sample-shop. They were closed by hand afterwards so the six-hour run could start from a clean repository.

What this night got wrong is in its `[verify]` and `[soak]` lines. It reran each test alone and worked out the old failure rate from too few runs, so sentences such as "The test used to fail on 100% of runs" are false. [Prompt 09](../../prompts/09-same-runs.md) describes the fault and the fix.

Between about 15:00 and 15:10 the sample's suite was also being run in another working copy on the same machine, for a different check. One of its tests binds a fixed port, so a few failures of the API tests in this log may come from that.

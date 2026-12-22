# Pre-run check, 22 December 2026

A short check of commit `a87fb1c` against the sample shop at `ab7c708`, with real Tirion workers and real GitHub, before the six-hour run. It was run by hand in three steps:

1. `nightjar hunt --runs 150`.
2. `nightjar case open` for the notifier test: one case from the Detective to SonarQube, with the whole-suite verification of prompt 09. Its pull request was #5 on kamalesansam/nightjar-sample-shop.
3. `nightjar night --hours 0.06` with `heartbeatMinutes` set to 1: the soak, the heartbeat, the end-of-night comment, the report and the report issue (#6).

`night-shift.log` holds all three steps and `morning-report.md` is from step 3. The pull request and the issue were closed by hand afterwards, and the state was cleared.

The check found one fault: the report's cost line did not recognise the summary line of a worker session that succeeded. [Prompt 09b](../../prompts/09b-pre-run-check.md) fixes it.

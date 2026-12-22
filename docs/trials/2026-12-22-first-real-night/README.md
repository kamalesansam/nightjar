# First real night, 22 December 2026

A 30-minute trial against the sample shop with real Tirion workers, at commit `abb0283`. It was started with `node scripts/pull-the-plug.ts --real --hours 0.5`, which killed the night with SIGKILL during a fix and started it again.

- `night-shift.log` is the log as the night wrote it, untouched. It prints absolute paths from the machine it ran on. Later versions print relative paths.
- `morning-report.md` was rebuilt afterwards from the same state by the report builder added in milestone 4. The night itself wrote a plainer report.

What the night showed, and what changed because of it, is in [prompt 06](../../prompts/06-first-night-findings.md). Its one pull request, [kamalesansam/nightjar-sample-shop#1](https://github.com/kamalesansam/nightjar-sample-shop/pull/1), was closed by hand so the six-hour run could start from a clean repository.

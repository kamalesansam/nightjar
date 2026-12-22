import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestStatus } from "../src/junit.ts";
import type { NightState } from "../src/night.ts";
import { buildReport, shortReason, type ReportCase, type ReportRecords } from "../src/report.ts";
import { rawConfig, runRecord } from "./helpers.ts";

// The report prints local time.
process.env.TZ = "UTC";

const at = (time: string): string => `2026-12-22T${time}.000Z`;
const logLine = (time: string, step: string, message: string): string => `${at(time)} [${step}] ${message}`;

const state = (fields: Partial<NightState> = {}): NightState => ({
  night: "2026-12-22",
  startedAt: at("01:00:00"),
  deadline: at("02:00:00"),
  endedAt: at("02:00:05"),
  finished: true,
  workerSessions: 0,
  restarts: [],
  regressions: [],
  errors: [],
  passedOver: [],
  ...fields,
});

/** Ten runs, five in UTC and five in Los Angeles. `zone` fails in Los Angeles, `dead` always. */
const runs = (dead = false) =>
  Array.from({ length: 10 }, (_, index) => {
    const la = index % 2 === 1;
    const tests: Record<string, TestStatus> = { zone: la ? "failed" : "passed", steady: "passed" };
    if (dead) tests.dead = "failed";
    return runRecord(tests, {
      run: index + 1,
      startedAt: at(`01:0${index}:00`),
      durationMs: 2000,
      timeZone: la ? "America/Los_Angeles" : "UTC",
    });
  });

const records = (fields: Partial<ReportRecords> = {}): ReportRecords => ({
  repo: "owner/shop",
  state: state(),
  runs: runs(),
  cases: [],
  sessions: [],
  log: "",
  thresholds: { ...rawConfig().thresholds, minPasses: 2 },
  ...fields,
});

const section = (report: string, title: string): string => report.split(`## ${title}\n\n`)[1]!.split("\n\n## ")[0]!;

test("a night where nothing flaked says so, with every section in order", () => {
  const passing = runs().map((run) => ({ ...run, tests: run.tests.filter((entry) => entry.id === "steady") }));
  const report = buildReport(records({ runs: passing }));

  assert.deepEqual(report.match(/^#.*/gm), [
    "# Nightjar morning report, 2026-12-22",
    "## While you slept",
    "## Flaky tests",
    "## What went wrong",
    "## Needs you",
    "## Left alone",
    "## Sign-off",
  ]);
  assert.match(report, /owner\/shop at abc\. The shift started 2026-12-22 01:00:00 and ended 2026-12-22 02:00:05/);
  assert.match(report, /We reran the suite 10 times and nothing flaked\./);
  assert.match(report, /Runs done: 10\n- Tests watched: 1\n- Settings cycled: 2 combinations/);
  assert.match(report, /Total machine time: 20 s \(test runs 20 s, workers 0 s, verification 0 s\)/);
  assert.equal(section(report, "Flaky tests"), "None.");
  assert.equal(section(report, "What went wrong"), "Nothing went wrong.");
  assert.equal(section(report, "Needs you"), "Nothing needs you this morning.");
  assert.equal(section(report, "Left alone"), "No test failed on every run.");
  assert.equal(section(report, "Sign-off"), "Shift ended at 2026-12-22 02:00:05.\n");
  assert.doesNotMatch(report, /[!—]/);
});

test("a night with a restart and a failed fix reports both, with times", () => {
  const record: ReportCase = {
    id: "zone-1",
    testId: "zone",
    commit: "abc",
    status: "needs-human",
    step: "record",
    reason: "verification failed in run 7 of 40",
    updatedAt: at("01:30:00"),
    cause: "time zone",
    pr: { number: 3, url: "https://github.example/pull/3" },
  };
  const log = [
    logLine("00:10:00", "verify", "failed: from an earlier night"),
    logLine("01:00:00", "night", "started; ends later; next run 1"),
    logLine("01:10:00", "night", "restarted, 1 so far; ends later; next run 11"),
    logLine("01:10:01", "case", "resuming zone-1 at fix"),
    logLine("01:11:00", "guard", "case zone-1 started"),
    logLine("01:11:01", "guard", 'guard rule "no-skip" failed: it adds a skip'),
    logLine("01:12:00", "review", "rejected: the assertion — once exact — is loose"),
    logLine("01:13:00", "verify", "failed: the test failed in run 7 of 40 in /home/me/night"),
    logLine("01:13:00", "verify", "case zone-1 finished in 30.0s"),
    logLine("01:14:00", "sonar_check", "SonarQube timed-out https://sonar.example/1"),
    logLine("01:15:00", "sonar_recheck", "SonarQube absent"),
    logLine("01:16:00", "case", "other stopped at diagnose: the detective worker timed out"),
    logLine("01:16:00", "night", "case for other stopped: the detective worker timed out"),
  ].join("\n");
  const timedOut = runRecord({}, { run: 11, startedAt: at("01:20:00"), durationMs: 1000, timedOut: true });
  const report = buildReport(
    records({
      state: state({ restarts: [at("01:10:00")], regressions: ["steady"] }),
      runs: [...runs(true), timedOut],
      cases: [record],
      sessions: [
        { role: "fixer", startedAt: at("01:10:02"), durationMs: 60_000 },
        { role: "fixer", startedAt: at("00:10:00"), durationMs: 99_000 },
      ],
      log,
      hide: [["/home/me", "~"]],
    }),
  );

  assert.match(report, /found 1 flaky test, opened 1 pull request and gave up on 1 test\. 1 test failed every time\./);
  assert.match(report, /Runs done: 11, 1 without results/);
  assert.match(report, /Worker sessions used: 1 \(1 fixer\)/);
  assert.match(report, /test runs 21 s, workers 1 min 0 s, verification 30 s/);
  assert.match(
    section(report, "Flaky tests"),
    /\| zone +\| 5\/10 +\| America\/Los_Angeles +\| time zone +\| needs a human +\| https:\/\/github\.example\/pull\/3 +\|/,
  );
  assert.deepEqual(section(report, "What went wrong").split("\n"), [
    "- 01:10:00 We were restarted. We resumed `zone` at the fix step, and the hunt went on at run 11.",
    '- 01:11:01 `zone`. The fix broke a rule: guard rule "no-skip" failed: it adds a skip',
    "- 01:12:00 `zone`. The Reviewer rejected the fix: the assertion, once exact, is loose",
    "- 01:13:00 `zone`. Verification failed: the test failed in run 7 of 40 in ~/night",
    "- 01:14:00 `zone`. The SonarQube check did not finish in time: https://sonar.example/1",
    "- 01:15:00 `zone`. The SonarQube check never appeared",
    "- 01:16:00 `other`. The case stopped at diagnose: the detective worker timed out",
    "- 01:20:00 Run 11 timed out",
    "- `steady` is flaky again after its fix was merged.",
  ]);
  assert.match(section(report, "Needs you"), /gave up on `zone`: verification failed in run 7 of 40\. .*`state\/cases\/zone-1\/`/);
  assert.match(section(report, "Left alone"), /did not touch them\.\n\n- `dead`: failed 10 of 10 runs/);
});

test("a shift that has not ended says so, and takes its end from the log when the state has none", () => {
  const open = state({ finished: false, endedAt: undefined });
  const running = buildReport(records({ state: open, log: logLine("01:30:00", "triage", "10 runs") }));
  assert.match(running, /and has not ended/);
  assert.match(running, /The last log line is from 2026-12-22 01:30:00\./);

  const old = buildReport(records({ state: open, log: logLine("02:00:00", "night", "done") }));
  assert.match(old, /Shift ended at 2026-12-22 02:00:00\./);
  assert.match(buildReport(records({ runs: [] })), /We finished no run/);
});

test("a reason is one short line", () => {
  const asked = "the fixer worker failed: n was applied\nerror: non-interactive prompt requested permission; more";
  assert.equal(shortReason(asked), "the fixer worker was cancelled: it asked for a permission that nobody was there to give");
  assert.equal(shortReason(`a\n${"b".repeat(400)}`).length, 243);
});

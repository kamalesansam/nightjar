import { createSandbox, sonar, TEST_ID } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { listCases, slugFor } from "../src/casefile.ts";
import { parseConfig } from "../src/config.ts";
import { ledgerFile } from "../src/hunt.ts";
import { openLedger } from "../src/ledger.ts";
import { formatRegistry, formatStatus, readNight, runNight } from "../src/night.ts";
import { reportFile } from "../src/report.ts";
import { openRegistry } from "../src/registry.ts";
import { assertInOrder, assertOnOneLine, quiet, tempDir } from "./helpers.ts";

const CLI = resolve("src/cli.ts");
const SECONDS = 1 / 3600;

function fixture(t: TestContext) {
  const sandbox = createSandbox(tempDir(t), { checks: [[sonar("pass")]] });
  const config = parseConfig(sandbox.raw, sandbox.root);
  return { ...sandbox, config };
}

test("hunts, takes one case to its pull request, and remembers it the next night", async (t) => {
  const { root, config, gh, editGh, git } = fixture(t);
  assert.equal(formatStatus(config), "No night has run.");
  assert.equal(await formatRegistry(config), "No known flaky tests.");
  const output = quiet(t);
  await runNight(config, 6 * SECONDS);
  output.mock.restore();

  assert.deepEqual(listCases(root).map((entry) => [entry.status, entry.sonar]), [["verified", "passed"]]);
  assert.equal(gh().prs.length, 1);
  const state = readNight(root)!;
  assert.deepEqual([state.finished, state.workerSessions, state.restarts], [true, 3, []]);
  const report = readFileSync(reportFile(root, state.night), "utf8");
  assertOnOneLine(report, /\| zone > holds +\| \d+\/\d+ /, /\| fix proposed +\| https:/);
  assert.match(report, /Worker sessions used: 3 \(1 detective, 1 fixer, 1 reviewer\)/);
  assert.match(report, /as Tirion reported it: 3 sessions, 3,000 input and 300 output tokens, \$0\.03\n/);
  assert.equal(gh().issues, undefined);
  assert.match(report, /Review https:\S+ for `test\/zone\.test\.js::zone > holds`\. SonarQube passed it\./);
  assertInOrder(report, "Nothing went wrong.", "Shift ended at ");
  assertInOrder(formatStatus(config), /finished\nruns done: \d+\nflaky tests found: 1/, /verified +record/);
  assertInOrder(await formatRegistry(config), "fix-proposed", "time zone: The code reads", "pull/1 (open)");
  const runs = openLedger(ledgerFile(config)).read().map((record) => record.run);
  assert.equal(new Set(runs).size, runs.length);

  // The pull request is merged, the target holds the merge, and the test still flakes: a regression.
  const merge = git("rev-parse", `refs/heads/${gh().prs[0]!.head}`);
  editGh((saved) => Object.assign(saved.prs[0]!, { state: "MERGED", mergeCommit: { oid: merge } }));
  git("merge", "-q", "--no-ff", "-m", "merge", merge);
  writeFileSync(`${root}/target/src/zone.txt`, "America/Los_Angeles\n");
  git("commit", "-q", "-a", "-m", "flaky again");
  const again = quiet(t);
  await runNight(config, 5 * SECONDS);
  again.mock.restore();

  assert.deepEqual(readNight(root)!.regressions, [TEST_ID]);
  assert.equal((await openRegistry(root).get(TEST_ID))!.status, "fix-proposed", "the new case proposed a new fix");
  assert.equal(gh().prs.length, 2);
});

test("surveys before the first case, posts its report and writes its heartbeats", async (t) => {
  const { root, config, gh } = fixture(t);
  config.thresholds.surveyRuns = 12;
  config.budgets.pauseSeconds = 1;
  config.report.issue = true;
  config.heartbeatMinutes = 2 / 60;
  const output = quiet(t);
  await runNight(config, 6 * SECONDS);
  output.mock.restore();

  const state = readNight(root)!;
  const log = readFileSync(join(root, "runs", state.night, "night-shift.log"), "utf8");
  assertInOrder(log, "run 12 ", "survey done: 12 runs", "[collect_evidence] case ");
  assert.equal(log.match(/survey done/g)!.length, 1);
  assert.equal(log.match(/\[heartbeat\]/g)!.length, 3);
  assertOnOneLine(log, "[heartbeat] ", " left: ", " flaky test", "of 40 worker sessions used");
  assertOnOneLine(log, "[report] issue: https://github.example/owner/shop/issues/1");
  assert.equal(gh().issues![0]!.title, `Nightjar morning report, ${state.night}`);
});

test("ends normally when the report cannot be posted", async (t) => {
  const { root, config, editGh } = fixture(t);
  config.report.issue = true;
  config.thresholds.surveyRuns = 1000;
  // The stand-in `gh` fails on a state it cannot use.
  editGh((state) => Object.assign(state, { issues: 1 }));
  const output = quiet(t);
  await runNight(config, 2 * SECONDS);
  output.mock.restore();

  const state = readNight(root)!;
  assert.equal(state.finished, true);
  assert.deepEqual(listCases(root), [], "no case before the survey is done");
  const log = readFileSync(join(root, "runs", state.night, "night-shift.log"), "utf8");
  assertInOrder(log, "cannot post the issue: ", "[night] done");
});

test("opens no case with too little time or too few sessions left, or while a pull request is open", async (t) => {
  const { root, config, gh } = fixture(t);
  const output = quiet(t);
  config.budgets.reserveMinutes = 25;
  // Several batches, and one line about the test they all found.
  await runNight(config, 6 * SECONDS);
  const state = readNight(root)!;
  const log = readFileSync(join(root, "runs", state.night, "night-shift.log"), "utf8");
  assert.ok(log.match(/\[triage\]/g)!.length > 1);
  assert.equal(log.match(/no new case for/g)!.length, 1);
  config.budgets.reserveMinutes = 0;
  config.budgets.workerSessions = 2;
  await runNight(config, 3 * SECONDS);
  config.budgets.workerSessions = 40;
  await openRegistry(root).save({
    testId: TEST_ID,
    firstSeen: "a",
    lastSeen: "a",
    rate: 0.5,
    status: "needs-human",
    pr: { url: "https://github.example/unreadable", state: "open" },
  });
  await runNight(config, 3 * SECONDS);
  output.mock.restore();

  assert.deepEqual(listCases(root), []);
  assert.deepEqual(gh().prs, []);
  assert.equal((await openRegistry(root).get(TEST_ID))!.firstSeen, "a");
});

test("refuses a second night while one is alive, and takes over a dead one's lock", async (t) => {
  const { root, config, configFile } = fixture(t);
  config.budgets.reserveMinutes = 25;
  const lockFile = join(root, "state", "night.lock");
  const args = [CLI, "night", "--hours", String(60 * SECONDS), "--config", configFile];
  const first = spawn(process.execPath, args, { cwd: root, stdio: "ignore" });
  const exited = new Promise((done) => first.once("exit", done));
  t.after(() => first.kill("SIGKILL"));
  for (let waited = 0; !existsSync(lockFile) || !existsSync(join(root, "state", "night.json")); waited += 50) {
    assert.ok(waited < 30_000, "timed out waiting");
    await sleep(50);
  }
  assert.equal(JSON.parse(readFileSync(lockFile, "utf8")).pid, first.pid);
  await assert.rejects(runNight(config, SECONDS), new RegExp(`already running: process ${first.pid}, started `));
  assert.deepEqual(readNight(root)!.restarts, [], "the refused night changed nothing");

  first.kill("SIGKILL");
  await exited;
  assert.ok(existsSync(lockFile));
  const output = quiet(t);
  config.budgets.pauseSeconds = 0;
  writeFileSync(join(root, "state", "night.json"), JSON.stringify({ ...readNight(root), finished: true }));
  await runNight(config, SECONDS);
  output.mock.restore();

  const log = readFileSync(join(root, "runs", readNight(root)!.night, "night-shift.log"), "utf8");
  assertOnOneLine(log, "took over the lock ", `process ${first.pid},`);
  assert.ok(!existsSync(lockFile), "a night that ends releases its lock");
});

test("gives up on a target whose suite reports nothing, and still ends the night", async (t) => {
  const { root, config, git, gh, target } = fixture(t);
  writeFileSync(`${target}/suite.js`, "process.exit(1);");
  git("commit", "-q", "-a", "-m", "broken");
  config.budgets.pauseSeconds = 0;
  config.report.issue = true;
  const output = quiet(t);
  await assert.rejects(runNight(config, 60 * SECONDS), /none of the 4 runs produced test results/);
  output.mock.restore();

  const state = readNight(root)!;
  assert.equal(state.finished, true);
  assert.match(state.stoppedEarly!.reason, /none of the 4 runs produced test results/);
  const report = readFileSync(reportFile(root, state.night), "utf8");
  assertOnOneLine(report, /- \d\d:\d\d:\d\d The night stopped early: none of the 4 runs/);
  assert.equal(gh().issues!.length, 1);
});

test("does not count a failing case step or soak towards the failed batches", async (t) => {
  const { root, config } = fixture(t);
  // The flaky test's own case file, unreadable: every step that reads it fails.
  const broken = join(root, "state", "cases", slugFor(TEST_ID));
  mkdirSync(broken, { recursive: true });
  writeFileSync(join(broken, "case.json"), "{");
  const output = quiet(t);
  const night = runNight(config, 10 * SECONDS);
  const log = (): string => {
    const state = readNight(root);
    const file = state && join(root, "runs", state.night, "night-shift.log");
    return file && existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  for (let waited = 0; log().split("case step failed: ").length <= 3; waited += 50) {
    assert.ok(waited < 30_000, "timed out waiting");
    await sleep(50);
  }
  rmSync(broken, { recursive: true });
  await night;
  output.mock.restore();

  assertInOrder(log(), "stranded case failed: ", "case step failed: ", "soak failed: ", "[night] done");
  assert.doesNotMatch(log(), /batch failed|stopped early/);
  assert.equal(readNight(root)!.stoppedEarly, undefined);
});

test("starts no case that the sessions left could not finish", async (t) => {
  const { root, config } = fixture(t);
  config.budgets.workerSessions = 4;
  const output = quiet(t);
  await runNight(config, 4 * SECONDS);
  output.mock.restore();

  assert.deepEqual(listCases(root), []);
});

test("stops on SIGTERM between two steps and carries on the same night", async (t) => {
  const { root, config, configFile } = fixture(t);
  const args = [CLI, "night", "--hours", String(60 * SECONDS), "--config", configFile];
  config.budgets.pauseSeconds = 30;
  const night = spawn(process.execPath, args, { cwd: root, stdio: "ignore" });
  const exited = new Promise((done) => night.once("exit", done));
  t.after(() => night.kill("SIGKILL"));
  for (let waited = 0; listCases(root)[0]?.status !== "verified"; waited += 100) {
    assert.ok(waited < 30_000, "timed out waiting");
    await sleep(100);
  }
  night.kill("SIGTERM");
  assert.equal(await exited, 143);
  assert.equal(readNight(root)!.finished, false);
  assert.ok(!existsSync(join(root, "state", "night.lock")), "a night that is told to stop releases its lock");
  const cli = (...more: string[]) =>
    execFileSync(process.execPath, [CLI, ...more, "--config", configFile], { cwd: root, encoding: "utf8" });
  assert.match(cli("status"), /minutes left/);
  assert.match(cli("registry"), /fix-proposed/);
});

test("pulls the plug during fix and picks up where it was", () => {
  const output = execFileSync(process.execPath, [resolve("scripts/pull-the-plug.ts")], { encoding: "utf8" });

  assert.match(output, /Step in flight: +fix\n/);
  assert.match(output, /Steps that ran again: +fix\n/);
  assert.match(output, /Steps not run again: +collect_evidence, diagnose, prepare_worktree\n/);
  assert.match(output, /no run number repeated/);
  assert.match(output, /Case: +verified https:/);
  assert.ok(existsSync(resolve("scripts/pull-the-plug.ts")));
});

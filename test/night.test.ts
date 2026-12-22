import { createSandbox, sonar, TEST_ID } from "./fixtures/sandbox.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { listCases } from "../src/casefile.ts";
import { parseConfig } from "../src/config.ts";
import { ledgerFile } from "../src/hunt.ts";
import { openLedger } from "../src/ledger.ts";
import { formatRegistry, formatStatus, readNight, reportFile, runNight } from "../src/night.ts";
import { openRegistry } from "../src/registry.ts";
import { quiet, tempDir } from "./helpers.ts";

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
  assert.match(report, /verified \(record\): `test\/zone\.test\.js::zone > holds` https:/);
  assert.match(formatStatus(config), /finished\nruns done: \d+\nflaky tests found: 1[\s\S]*verified +record/);
  assert.match(await formatRegistry(config), /fix-proposed[\s\S]*time zone: The code reads[\s\S]*pull\/1 \(open\)/);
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

test("opens no case with too little time or too few sessions left, or while a pull request is open", async (t) => {
  const { root, config, gh } = fixture(t);
  const output = quiet(t);
  config.budgets.reserveMinutes = 25;
  await runNight(config, 3 * SECONDS);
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

test("gives up on a target whose suite reports nothing", async (t) => {
  const { config, git, target } = fixture(t);
  writeFileSync(`${target}/suite.js`, "process.exit(1);");
  git("commit", "-q", "-a", "-m", "broken");
  config.budgets.pauseSeconds = 0;
  const output = quiet(t);
  await assert.rejects(runNight(config, 60 * SECONDS), /none of the 4 runs produced test results/);
  output.mock.restore();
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

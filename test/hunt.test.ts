import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { parseConfig } from "../src/config.ts";
import { hunt, ledgerFile } from "../src/hunt.ts";
import { openLedger } from "../src/ledger.ts";
import { localDate, timestamp } from "../src/logger.ts";
import { runOnce, settingFor } from "../src/runner.ts";
import { syncTarget } from "../src/target.ts";
import { rawConfig, tempDir } from "./helpers.ts";

/** A suite whose one test fails in Los Angeles and reports the environment it was given. */
const SUITE = `
const { writeFileSync } = require("node:fs");
const failed = process.env.TZ === "America/Los_Angeles" ? "<failure/>" : "";
const names = Object.keys(process.env).sort().join(",");
writeFileSync(process.env.JUNIT_FILE,
  '<testsuite><testcase name="zone">' + failed + '<system-out>' + names + '</system-out></testcase></testsuite>');
`;

function fixture(t: TestContext, suite = SUITE) {
  const root = tempDir(t);
  const target = join(root, "target");
  mkdirSync(target);
  writeFileSync(join(target, "suite.js"), suite);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", target, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "suite");
  const config = parseConfig(rawConfig(), root);
  return { root, target, config, git };
}

test("walks every pair of time zone and load", () => {
  const settings = { timeZones: ["a", "b"], load: [false, true], shuffle: [true, false] };
  const pairs = [1, 2, 3, 4, 5].map((run) => settingFor(settings, run));
  assert.deepEqual(pairs.map((pair) => `${pair.timeZone}${Number(pair.load)}`), ["a0", "b0", "a1", "b1", "a0"]);
  assert.deepEqual([1, 4, 5, 8, 9].map((run) => settingFor(settings, run).shuffled), [true, true, false, false, true]);
});

test("writes timestamps with the UTC offset", () => {
  assert.match(timestamp(new Date()), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/);
});

test("hunts in batches, checkpoints the workflow and keeps the parent's variables out", async (t) => {
  const { root, config } = fixture(t);
  process.env.NIGHTJAR_TEST_SECRET = "hidden";
  t.after(() => delete process.env.NIGHTJAR_TEST_SECRET);
  t.mock.method(process.stdout, "write", () => true);
  await hunt(config, 3);
  t.mock.restoreAll();

  const records = openLedger(ledgerFile(config)).read();
  assert.deepEqual(records.map((record) => record.run), [1, 2, 3]);
  assert.deepEqual(records.map((record) => record.tests[0]!.status), ["passed", "failed", "passed"]);
  const names = records[0]!.tests[0]!.output!.split(",");
  assert.ok(["SEED", "JUNIT_FILE", "TZ", "PATH"].every((name) => names.includes(name)));
  assert.ok(!names.includes("NIGHTJAR_TEST_SECRET"));
  const saved = JSON.parse(readFileSync(join(root, "state", "hunt", "checkpoint.json"), "utf8"));
  assert.ok(saved.checkpoint.completedNodeIds.includes("triage"));
  const log = readFileSync(join(root, "runs", localDate(new Date()), "night-shift.log"), "utf8");
  assert.match(log, /\[run_batch\] run 3 /);
  assert.match(log, /\[triage\] 3 runs: /);
});

test("records a run that hangs or writes no report, with the load on", async (t) => {
  const { root, config } = fixture(t, "setInterval(() => {}, 1000);");
  const ledger = openLedger(join(root, "ledger.jsonl"));
  const input = { config, ledger, night: "n", commit: "c" };
  config.budgets.runTimeoutSeconds = 0.2;
  config.settings.load = [true];
  const hung = await runOnce(input);
  assert.deepEqual([hung.timedOut, hung.load, hung.error], [true, true, "timed out"]);
  config.budgets.runTimeoutSeconds = 30;
  config.test.command = ["no-such-command"];
  const missing = await runOnce(input);
  assert.match(missing.error!, /ENOENT/);
  assert.equal(ledger.nextRun(), 3);
});

test("fails the hunt when no run of a batch gives results", async (t) => {
  const { config } = fixture(t, "process.exit(1);");
  t.mock.method(process.stdout, "write", () => true);
  await assert.rejects(hunt(config, 1), /none of the 1 runs produced test results/);
  assert.equal(openLedger(ledgerFile(config)).read()[0]!.error, "no report written, exit code 1");
});

test("refuses a target on another branch or with changes, and leaves it as it was", (t) => {
  const { target, config, git } = fixture(t);
  assert.match(syncTarget(config.target), /^[0-9a-f]{40}$/);
  writeFileSync(join(target, "suite.js"), "// edited");
  assert.throws(() => syncTarget(config.target), /uncommitted changes/);
  git("checkout", "-q", "--", ".");
  git("checkout", "-q", "-b", "other");
  assert.throws(() => syncTarget(config.target), /is on "other", not "main"/);
});
